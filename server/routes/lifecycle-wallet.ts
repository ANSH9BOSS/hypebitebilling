import { Router } from "express"
import { z } from "zod"
import { config } from "../config.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import { addBillingCycle, buildBillingPeriodKey } from "../jobs/renewal-scheduler.ts"
import {
  creditWallet,
  debitWalletForInvoice,
  getAutomationSettings,
} from "../lib/automation.ts"
import { generateId, recordAuditLog } from "../lib/security.ts"
import { requireAuth, requireOnboardingComplete, requireOwner } from "../middleware/auth.ts"
import { pgRateLimit } from "../middleware/security.ts"
import { enqueueNotification } from "../notifications/outbox.ts"

export const walletCustomerRouter = Router()
export const walletAdminRouter = Router()
export const lifecycleAdminRouter = Router()

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] ?? c))
}

function fmtInr(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`
}

// =========================================================
// CUSTOMER WALLET & LIFECYCLE (/api/wallet/* + /api/services/:id/*)
// =========================================================

walletCustomerRouter.get("/wallet", requireAuth, async (req, res) => {
  const userId = req.authCtx!.user.id
  const pool = getPool()
  const [settings, wRes, txRes, pendingRes, aggRes] = await Promise.all([
    getAutomationSettings(pool),
    pool.query(
      `SELECT "balance_paise"::text, "currency", "frozen", "frozen_reason", "updated_at"
       FROM "user_wallets" WHERE "user_id" = $1 LIMIT 1`,
      [userId]
    ),
    pool.query(
      `SELECT "id","amount_paise"::text,"kind","reference_id","description","reason",
              "balance_after_paise"::text,"receipt_number","created_at"
       FROM "wallet_transactions"
       WHERE "user_id" = $1
       ORDER BY "created_at" DESC LIMIT 100`,
      [userId]
    ),
    pool.query(
      `SELECT "id","invoice_number","amount_due_paise","status","status_label","created_at"
       FROM "invoices"
       WHERE "user_id" = $1 AND "invoice_kind" = 'wallet_deposit' AND "status" = 'awaiting_payment'
       ORDER BY "created_at" DESC LIMIT 15`,
      [userId]
    ),
    pool.query(
      `SELECT
         COALESCE(SUM(CASE WHEN "amount_paise" > 0 THEN "amount_paise" ELSE 0 END), 0)::text AS total_credits,
         COALESCE(SUM(CASE WHEN "amount_paise" < 0 THEN ABS("amount_paise") ELSE 0 END), 0)::text AS total_debits,
         COALESCE(SUM(CASE WHEN "kind" = 'promo_credit' THEN "amount_paise" ELSE 0 END), 0)::text AS total_promo,
         COALESCE(SUM(CASE WHEN "kind" = 'refund' THEN "amount_paise" ELSE 0 END), 0)::text AS total_refunds
       FROM "wallet_transactions"
       WHERE "user_id" = $1`,
      [userId]
    ),
  ])

  const w = wRes.rows[0]
  const agg = aggRes.rows[0]
  res.json({
    balancePaise: Number(w?.balance_paise ?? 0),
    currency: String(w?.currency ?? "INR"),
    frozen: Boolean(w?.frozen),
    frozenReason: w?.frozen_reason ?? null,
    minDepositPaise: settings.walletMinDepositPaise,
    maxDepositPaise: settings.walletMaxDepositPaise,
    cashfreeEnv: config.CASHFREE_ENV,
    summary: {
      totalCreditsPaise: Number(agg?.total_credits ?? 0),
      totalDebitsPaise: Number(agg?.total_debits ?? 0),
      totalPromoPaise: Number(agg?.total_promo ?? 0),
      totalRefundsPaise: Number(agg?.total_refunds ?? 0),
    },
    pendingDeposits: pendingRes.rows,
    transactions: txRes.rows.map((t) => ({
      ...t,
      amount_paise: Number(t.amount_paise),
      balance_after_paise: Number(t.balance_after_paise),
    })),
  })
})

walletCustomerRouter.post(
  "/wallet/deposit",
  requireAuth,
  requireOnboardingComplete,
  pgRateLimit({ name: "wallet_deposit", windowSeconds: 60, max: 12 }),
  async (req, res) => {
    try {
      const settings = await getAutomationSettings(getPool())
      const parsed = z.object({ amountPaise: z.number().int() }).safeParse(req.body ?? {})
      if (!parsed.success) {
        res.status(400).json({ error: "Enter a valid INR deposit amount." })
        return
      }
      const amt = parsed.data.amountPaise
      if (amt < settings.walletMinDepositPaise || amt > settings.walletMaxDepositPaise) {
        res.status(400).json({
          error: `Deposit must be between ${fmtInr(settings.walletMinDepositPaise)} and ${fmtInr(settings.walletMaxDepositPaise)}.`,
        })
        return
      }
      const ctx = req.authCtx!
      const pool = getPool()
      const { rows: wRows } = await pool.query<{ frozen: boolean }>(`SELECT "frozen" FROM "user_wallets" WHERE "user_id" = $1 LIMIT 1`, [ctx.user.id])
      if (wRows[0]?.frozen) {
        res.status(403).json({ error: "Your wallet is currently frozen. Contact support." })
        return
      }

      const seqRes = await pool.query<{ num: string }>(`SELECT nextval('invoice_number_seq')::text AS num`)
      const invoiceId = generateId()
      const invoiceNumber = `HB-${seqRes.rows[0].num}`
      const dueAt = new Date(Date.now() + 24 * 60 * 60 * 1000)

      const { rows } = await pool.query(
        `INSERT INTO "invoices" (
           "id","invoice_number","user_id","idempotency_key",
           "invoice_kind","status","status_label","currency","location",
           "product_kind","plan_id","plan_name","selection_json","line_items_json",
           "subtotal_paise","taxes_paise","fees_paise","discount_paise","amount_due_paise",
           "customer_email","customer_name","due_at"
         ) VALUES (
           $1,$2,$3,$4,'wallet_deposit','awaiting_payment','Awaiting payment','INR','Wallet',
           'wallet','wallet-deposit','HypeBite Wallet Top-up',$5::jsonb,$6::jsonb,
           $7,0,0,0,$7,$8,$9,$10
         ) RETURNING "id","invoice_number","amount_due_paise","status"`,
        [
          invoiceId,
          invoiceNumber,
          ctx.user.id,
          `wallet-dep:${invoiceId}`,
          JSON.stringify({ kind: "wallet_deposit", amountPaise: amt }),
          JSON.stringify([{ description: "HypeBite Wallet Funds", detail: "Credit applied only after verified Cashfree payment", amountPaise: amt }]),
          amt,
          ctx.user.email,
          ctx.user.name,
          dueAt,
        ]
      )
      res.status(201).json({ ok: true, invoice: rows[0] })
    } catch (err) {
      console.error("[wallet/deposit] Failed:", (err as Error).message)
      res.status(500).json({ error: "Could not create deposit invoice. Please try again." })
    }
  }
)

walletCustomerRouter.get("/wallet/transactions/:txId/receipt", requireAuth, async (req, res) => {
  const { rows } = await getPool().query(
    `SELECT t.*, u."name" AS customer_name, u."email" AS customer_email
     FROM "wallet_transactions" t
     JOIN "user" u ON u."id" = t."user_id"
     WHERE t."id" = $1 AND t."user_id" = $2 LIMIT 1`,
    [req.params.txId, req.authCtx!.user.id]
  )
  const tx = rows[0]
  if (!tx) {
    res.status(404).send("Receipt not found.")
    return
  }
  const amt = Number(tx.amount_paise)
  const bal = Number(tx.balance_after_paise)
  const dt = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(String(tx.created_at)))
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Receipt ${escapeHtml(String(tx.receipt_number || tx.id))}</title>
<style>body{font-family:system-ui,sans-serif;max-width:600px;margin:40px auto;padding:24px;color:#111}table{width:100%;border-collapse:collapse;margin-top:20px}td{padding:10px 0;border-bottom:1px solid #e4e4e7;font-size:14px}td:last-child{text-align:right;font-weight:600}@media print{button{display:none}}</style></head>
<body><h1>HypeBite Wallet Receipt</h1><p>${escapeHtml(String(tx.receipt_number || tx.id))} · ${escapeHtml(dt)} IST</p>
<table><tr><td>Customer</td><td>${escapeHtml(String(tx.customer_name || tx.customer_email))}</td></tr>
<tr><td>Type</td><td>${escapeHtml(String(tx.kind).replace(/_/g, " "))}</td></tr>
<tr><td>Description</td><td>${escapeHtml(String(tx.description))}</td></tr>
<tr><td>Amount</td><td>${amt >= 0 ? "+" : "-"}${escapeHtml(fmtInr(Math.abs(amt)))}</td></tr>
<tr><td>Balance After</td><td>${escapeHtml(fmtInr(bal))}</td></tr></table>
<p style="margin-top:24px"><button onclick="window.print()">Print / Save PDF</button></p></body></html>`
  res.setHeader("Content-Type", "text/html; charset=utf-8")
  res.send(html)
})

walletCustomerRouter.get("/services/:serviceId/lifecycle", requireAuth, async (req, res) => {
  const pool = getPool()
  const { rows } = await pool.query(
    `SELECT "id","service_name","product_kind","plan_id","location","status","billing_status","billing_cycle",
            "renewal_at","renewal_price_paise","renewal_mode","auto_renew_enabled","renewal_consent_at",
            "expires_at","hourly_activated_at","hourly_auto_extend_enabled","hourly_auto_extend_hours",
            "hourly_spend_limit_paise","hourly_spent_paise","grace_until","retention_ends_at",
            "data_retention_state","suspension_reason_type","scheduled_cancel_at","is_complimentary","claimed_unbilled"
     FROM "services" WHERE "id" = $1 AND "user_id" = $2 LIMIT 1`,
    [req.params.serviceId, req.authCtx!.user.id]
  )
  const svc = rows[0]
  if (!svc) {
    res.status(404).json({ error: "Service not found." })
    return
  }
  const { rows: history } = await pool.query(
    `SELECT "id","invoice_number","amount_due_paise","status","status_label","paid_at","due_at","created_at"
     FROM "invoices" WHERE "service_id" = $1 AND "invoice_kind" IN ('renewal','hourly_extension')
     ORDER BY "created_at" DESC LIMIT 20`,
    [svc.id]
  )
  res.json({ service: svc, history })
})

walletCustomerRouter.put("/services/:serviceId/renewal", requireAuth, requireOnboardingComplete, async (req, res) => {
  const parsed = z
    .object({
      autoRenewEnabled: z.boolean(),
      renewalMode: z.enum(["manual", "wallet", "cashfree_mandate"]),
      consentAccepted: z.boolean().default(false),
    })
    .safeParse(req.body ?? {})
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid renewal preference." })
    return
  }
  if (parsed.data.autoRenewEnabled && parsed.data.renewalMode !== "manual" && !parsed.data.consentAccepted) {
    res.status(400).json({ error: "Explicit consent is required to enable automatic renewal deductions." })
    return
  }
  const { rows } = await getPool().query(
    `UPDATE "services"
     SET "auto_renew_enabled" = $3,
         "renewal_mode" = $4,
         "renewal_consent_at" = CASE WHEN $3 AND $4 <> 'manual' THEN now() ELSE "renewal_consent_at" END,
         "updated_at" = now()
     WHERE "id" = $1 AND "user_id" = $2
     RETURNING "id","auto_renew_enabled","renewal_mode","renewal_consent_at"`,
    [req.params.serviceId, req.authCtx!.user.id, parsed.data.autoRenewEnabled, parsed.data.renewalMode]
  )
  if (!rows[0]) {
    res.status(404).json({ error: "Service not found." })
    return
  }
  res.json({ ok: true, service: rows[0] })
})

walletCustomerRouter.put("/services/:serviceId/hourly-auto-extend", requireAuth, requireOnboardingComplete, async (req, res) => {
  const parsed = z
    .object({
      enabled: z.boolean(),
      hours: z.number().int().min(1).max(12).default(1),
      spendLimitPaise: z.number().int().min(0).max(5_000_000).nullable().optional(),
      consentAccepted: z.boolean().default(false),
    })
    .safeParse(req.body ?? {})
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid hourly auto-extend settings." })
    return
  }
  if (parsed.data.enabled && !parsed.data.consentAccepted) {
    res.status(400).json({ error: "Explicit customer consent is required before enabling automatic wallet extensions." })
    return
  }
  const { rows } = await getPool().query(
    `UPDATE "services"
     SET "hourly_auto_extend_enabled" = $3,
         "hourly_auto_extend_hours" = $4,
         "hourly_spend_limit_paise" = $5,
         "renewal_consent_at" = CASE WHEN $3 THEN now() ELSE "renewal_consent_at" END,
         "updated_at" = now()
     WHERE "id" = $1 AND "user_id" = $2 AND "product_kind" = 'hourly-lab'
     RETURNING "id","hourly_auto_extend_enabled","hourly_auto_extend_hours","hourly_spend_limit_paise"`,
    [
      req.params.serviceId,
      req.authCtx!.user.id,
      parsed.data.enabled,
      parsed.data.hours,
      parsed.data.spendLimitPaise ?? null,
    ]
  )
  if (!rows[0]) {
    res.status(404).json({ error: "Hourly Lab service not found." })
    return
  }
  res.json({ ok: true, service: rows[0] })
})

walletCustomerRouter.post("/services/:serviceId/renew-now", requireAuth, requireOnboardingComplete, async (req, res) => {
  const payWithWallet = Boolean(req.body?.payWithWallet)
  const ctx = req.authCtx!
  const out = await withTransaction(async (client) => {
    const { rows: sRows } = await client.query<{
      id: string
      service_name: string
      product_kind: string
      plan_id: string
      location: string
      billing_cycle: string | null
      renewal_at: Date | null
      renewal_price_paise: number | null
      status: string
      suspension_reason_type: string | null
      pterodactyl_server_id: number | null
    }>(`SELECT * FROM "services" WHERE "id" = $1 AND "user_id" = $2 FOR UPDATE`, [req.params.serviceId, ctx.user.id])
    const svc = sRows[0]
    if (!svc) return { error: "Service not found.", status: 404 as const }
    if (!svc.renewal_price_paise || svc.renewal_price_paise <= 0) {
      return { error: "No renewal price is configured for this service yet.", status: 400 as const }
    }
    const baseDate = svc.renewal_at && new Date(svc.renewal_at) > new Date() ? new Date(svc.renewal_at) : new Date()
    const periodKey = `early:${buildBillingPeriodKey(baseDate, svc.billing_cycle)}`
    const existing = await client.query<{ id: string; invoice_number: string; status: string; amount_due_paise: number }>(
      `SELECT "id","invoice_number","status","amount_due_paise" FROM "invoices"
       WHERE "service_id" = $1 AND "invoice_kind" = 'renewal' AND "status" = 'awaiting_payment' LIMIT 1`,
      [svc.id]
    )
    let invoice = existing.rows[0]
    if (!invoice) {
      const seqRes = await client.query<{ num: string }>(`SELECT nextval('invoice_number_seq')::text AS num`)
      const invoiceId = generateId()
      const invoiceNumber = `HB-${seqRes.rows[0].num}`
      const ins = await client.query<{ id: string; invoice_number: string; status: string; amount_due_paise: number }>(
        `INSERT INTO "invoices" (
           "id","invoice_number","user_id","idempotency_key","invoice_kind","service_id","billing_period_key",
           "status","status_label","currency","location","product_kind","plan_id","plan_name",
           "selection_json","line_items_json","subtotal_paise","taxes_paise","fees_paise","discount_paise","amount_due_paise",
           "customer_email","customer_name","due_at"
         ) VALUES ($1,$2,$3,$4,'renewal',$5,$6,'awaiting_payment','Awaiting payment','INR',$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13,0,0,0,$13,$14,$15,$16)
         RETURNING "id","invoice_number","status","amount_due_paise"`,
        [
          invoiceId, invoiceNumber, ctx.user.id, `renewal:${svc.id}:${periodKey}:${Date.now()}`, svc.id, periodKey,
          svc.location, svc.product_kind, svc.plan_id, `${svc.service_name} (Early Renewal)`,
          JSON.stringify({ source: "early_renewal", serviceId: svc.id }),
          JSON.stringify([{ description: `${svc.service_name} — Early Renewal`, amountPaise: svc.renewal_price_paise }]),
          svc.renewal_price_paise, ctx.user.email, ctx.user.name, baseDate,
        ]
      )
      invoice = ins.rows[0]
    }
    if (payWithWallet) {
      const deb = await debitWalletForInvoice(client, {
        userId: ctx.user.id,
        invoiceId: invoice.id,
        amountPaise: invoice.amount_due_paise,
        kind: "renewal_debit",
        description: `Renewal: ${svc.service_name} (${invoice.invoice_number})`,
      })
      if (!deb.ok) return { error: deb.reason, status: 400 as const }
      const nextRenewal = addBillingCycle(baseDate, svc.billing_cycle)
      const canRestore = !svc.suspension_reason_type || svc.suspension_reason_type === "none" || svc.suspension_reason_type === "billing"
      await client.query(`UPDATE "invoices" SET "status" = 'paid', "status_label" = 'Paid (Wallet)', "paid_at" = now(), "updated_at" = now() WHERE "id" = $1`, [invoice.id])
      await client.query(
        `UPDATE "services" SET "renewal_at" = $2, "grace_until" = NULL, "billing_status" = 'paid',
         "status" = CASE WHEN $3 THEN 'active' ELSE "status" END,
         "lifecycle_state" = CASE WHEN $3 THEN 'active' ELSE "lifecycle_state" END,
         "data_retention_state" = CASE WHEN $3 THEN 'active' ELSE "data_retention_state" END,
         "retention_ends_at" = CASE WHEN $3 THEN NULL ELSE "retention_ends_at" END,
         "suspension_reason_type" = CASE WHEN $3 THEN 'none' ELSE "suspension_reason_type" END,
         "renewal_retry_count" = 0, "renewal_reminder_sent_keys" = '{}'::text[], "updated_at" = now()
         WHERE "id" = $1`,
        [svc.id, nextRenewal, canRestore]
      )
      if (canRestore && svc.status === "suspended" && svc.pterodactyl_server_id && config.PROVISIONING_ENABLED) {
        await client.query(
          `INSERT INTO "provisioning_jobs" ("id","invoice_id","service_id","user_id","kind","external_id","plan_id","location","pterodactyl_server_id","status")
           VALUES ($1,$2,$3,$4,'unsuspend',$5,$6,$7,$8,'pending') ON CONFLICT ("external_id") DO NOTHING`,
          [generateId(), invoice.id, svc.id, ctx.user.id, `unsuspend-wallet-${invoice.id}`, svc.plan_id, svc.location, svc.pterodactyl_server_id]
        )
      }
      return { ok: true as const, paidWithWallet: true, invoice: { ...invoice, status: "paid" } }
    }
    return { ok: true as const, paidWithWallet: false, invoice }
  })
  if ("error" in out) {
    res.status(out.status ?? 400).json({ error: out.error })
    return
  }
  res.json(out)
})

// =========================================================
// OWNER WALLET ADMIN (/api/admin/wallet/*)
// =========================================================

walletAdminRouter.use(requireOnboardingComplete, requireOwner)

walletAdminRouter.get("/", async (req, res) => {
  const q = String(req.query.q ?? "").trim().toLowerCase()
  const pool = getPool()
  const [settings, customersRes, txRes] = await Promise.all([
    getAutomationSettings(pool),
    pool.query(
      `SELECT u."id", u."name", u."email",
              COALESCE(w."balance_paise", 0)::text AS balance_paise,
              COALESCE(w."frozen", false) AS frozen,
              w."frozen_reason", w."updated_at"
       FROM "user" u
       LEFT JOIN "user_wallets" w ON w."user_id" = u."id"
       ORDER BY COALESCE(w."balance_paise", 0) DESC, u."createdAt" DESC
       LIMIT 200`
    ),
    pool.query(
      `SELECT t.*, u."email" AS customer_email, a."email" AS actor_email
       FROM "wallet_transactions" t
       JOIN "user" u ON u."id" = t."user_id"
       LEFT JOIN "user" a ON a."id" = t."actor_user_id"
       ORDER BY t."created_at" DESC LIMIT 100`
    ),
  ])
  const customers = customersRes.rows
    .map((c) => ({ ...c, balance_paise: Number(c.balance_paise) }))
    .filter((c) => !q || `${c.name} ${c.email}`.toLowerCase().includes(q))

  res.json({
    settings: {
      minDepositPaise: settings.walletMinDepositPaise,
      maxDepositPaise: settings.walletMaxDepositPaise,
    },
    customers,
    transactions: txRes.rows.map((t) => ({
      ...t,
      amount_paise: Number(t.amount_paise),
      balance_after_paise: Number(t.balance_after_paise),
    })),
  })
})

walletAdminRouter.post("/:userId/adjust", async (req, res) => {
  const parsed = z
    .object({
      direction: z.enum(["credit", "debit"]),
      kind: z.enum(["credit", "promo_credit", "refund", "adjustment"]).default("adjustment"),
      amountPaise: z.number().int().positive().max(50_000_000),
      reason: z.string().trim().min(4, "Provide a clear reason for this wallet adjustment.").max(300),
    })
    .safeParse(req.body ?? {})
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid wallet adjustment." })
    return
  }
  const actorId = req.authCtx!.user.id
  const targetUserId = req.params.userId
  try {
    const result = await withTransaction(async (client) => {
      if (parsed.data.direction === "credit") {
        return creditWallet(client, {
          userId: targetUserId,
          amountPaise: parsed.data.amountPaise,
          kind: parsed.data.kind,
          description: `Owner ${parsed.data.kind.replace(/_/g, " ")}: ${parsed.data.reason}`,
          actorUserId: actorId,
          reason: parsed.data.reason,
        })
      }
      await client.query(`INSERT INTO "user_wallets" ("user_id","balance_paise") VALUES ($1, 0) ON CONFLICT ("user_id") DO NOTHING`, [targetUserId])
      const { rows: wRows } = await client.query<{ balance_paise: string }>(
        `SELECT "balance_paise"::text FROM "user_wallets" WHERE "user_id" = $1 FOR UPDATE`,
        [targetUserId]
      )
      const current = Number(wRows[0]?.balance_paise ?? 0)
      if (current < parsed.data.amountPaise) throw new Error("Insufficient customer balance for debit.")
      const next = current - parsed.data.amountPaise
      await client.query(`UPDATE "user_wallets" SET "balance_paise" = $2, "updated_at" = now() WHERE "user_id" = $1`, [targetUserId, next])
      const txId = generateId()
      await client.query(
        `INSERT INTO "wallet_transactions" ("id","user_id","amount_paise","kind","description","balance_after_paise","actor_user_id","reason","receipt_number")
         VALUES ($1,$2,$3,'adjustment',$4,$5,$6,$7,$8)`,
        [txId, targetUserId, -parsed.data.amountPaise, `Owner debit: ${parsed.data.reason}`, next, actorId, parsed.data.reason, `WR-${txId.slice(0, 8).toUpperCase()}`]
      )
      return { ok: true, balanceAfterPaise: next, transactionId: txId }
    })
    await recordAuditLog({
      actorUserId: actorId,
      eventType: "owner.wallet_adjusted",
      targetId: targetUserId,
      reason: parsed.data.reason,
      metadata: { direction: parsed.data.direction, kind: parsed.data.kind, amountPaise: parsed.data.amountPaise },
    })
    res.json(result)
  } catch (err) {
    res.status(400).json({ error: (err as Error).message })
  }
})

walletAdminRouter.post("/:userId/freeze", async (req, res) => {
  const parsed = z
    .object({ frozen: z.boolean(), reason: z.string().trim().min(3).max(300) })
    .safeParse(req.body ?? {})
  if (!parsed.success) {
    res.status(400).json({ error: "Provide a reason to freeze or unfreeze this wallet." })
    return
  }
  await getPool().query(
    `INSERT INTO "user_wallets" ("user_id","balance_paise","frozen","frozen_reason","frozen_at","frozen_by_user_id","updated_at")
     VALUES ($1, 0, $2, $3, CASE WHEN $2 THEN now() ELSE NULL END, CASE WHEN $2 THEN $4 ELSE NULL END, now())
     ON CONFLICT ("user_id") DO UPDATE SET
       "frozen" = EXCLUDED."frozen",
       "frozen_reason" = CASE WHEN EXCLUDED."frozen" THEN EXCLUDED."frozen_reason" ELSE NULL END,
       "frozen_at" = EXCLUDED."frozen_at",
       "frozen_by_user_id" = EXCLUDED."frozen_by_user_id",
       "updated_at" = now()`,
    [req.params.userId, parsed.data.frozen, parsed.data.reason, req.authCtx!.user.id]
  )
  await recordAuditLog({
    actorUserId: req.authCtx!.user.id,
    eventType: parsed.data.frozen ? "owner.wallet_frozen" : "owner.wallet_unfrozen",
    targetId: req.params.userId,
    reason: parsed.data.reason,
  })
  res.json({ ok: true })
})

walletAdminRouter.put("/settings", async (req, res) => {
  const parsed = z
    .object({
      minDepositPaise: z.number().int().min(100).max(10_000_000),
      maxDepositPaise: z.number().int().min(1000).max(50_000_000),
    })
    .safeParse(req.body ?? {})
  if (!parsed.success || parsed.data.minDepositPaise >= parsed.data.maxDepositPaise) {
    res.status(400).json({ error: "Min deposit must be smaller than max deposit." })
    return
  }
  await getPool().query(
    `UPDATE "automation_settings"
     SET "wallet_min_deposit_paise" = $1, "wallet_max_deposit_paise" = $2, "updated_by_user_id" = $3, "updated_at" = now()
     WHERE "id" = 'default'`,
    [parsed.data.minDepositPaise, parsed.data.maxDepositPaise, req.authCtx!.user.id]
  )
  res.json({ ok: true })
})

// =========================================================
// OWNER LIFECYCLE CENTER (/api/admin/lifecycle/*)
// =========================================================

lifecycleAdminRouter.use(requireOnboardingComplete, requireOwner)

lifecycleAdminRouter.get("/overview", async (_req, res) => {
  const pool = getPool()
  const [settings, subsRes, expiringRes, suspendedRes, hourlyRes, renewalsRes, workersRes, jobsRes, metricsRes] =
    await Promise.all([
      getAutomationSettings(pool),
      pool.query(
        `SELECT s.*, u."email" AS owner_email, u."name" AS owner_name
         FROM "services" s JOIN "user" u ON u."id" = s."user_id"
         WHERE s."status" IN ('active','provisioning')
         ORDER BY s."renewal_at" ASC NULLS LAST LIMIT 150`
      ),
      pool.query(
        `SELECT s.*, u."email" AS owner_email
         FROM "services" s JOIN "user" u ON u."id" = s."user_id"
         WHERE s."status" = 'active' AND (
           (s."renewal_at" IS NOT NULL AND s."renewal_at" <= now() + interval '7 days') OR
           (s."expires_at" IS NOT NULL AND s."expires_at" <= now() + interval '24 hours')
         )
         ORDER BY COALESCE(s."expires_at", s."renewal_at") ASC LIMIT 100`
      ),
      pool.query(
        `SELECT s.*, u."email" AS owner_email
         FROM "services" s JOIN "user" u ON u."id" = s."user_id"
         WHERE s."status" = 'suspended'
         ORDER BY s."updated_at" DESC LIMIT 100`
      ),
      pool.query(
        `SELECT s.*, u."email" AS owner_email
         FROM "services" s JOIN "user" u ON u."id" = s."user_id"
         WHERE s."product_kind" = 'hourly-lab'
         ORDER BY s."created_at" DESC LIMIT 100`
      ),
      pool.query(
        `SELECT i.*, u."email" AS owner_email
         FROM "invoices" i JOIN "user" u ON u."id" = i."user_id"
         WHERE i."invoice_kind" IN ('renewal','hourly_extension')
         ORDER BY i."created_at" DESC LIMIT 100`
      ),
      pool.query(`SELECT * FROM "worker_heartbeats" ORDER BY "worker_name" ASC`),
      pool.query(`SELECT * FROM "provisioning_jobs" ORDER BY "updated_at" DESC LIMIT 100`),
      pool.query(`
        SELECT
          (SELECT COALESCE(SUM(CASE
             WHEN "billing_cycle" = 'yearly' THEN "renewal_price_paise" / 12
             WHEN "billing_cycle" = 'weekly' THEN "renewal_price_paise" * 4
             ELSE "renewal_price_paise" END), 0)::bigint
           FROM "services" WHERE "status" = 'active' AND "is_complimentary" = false AND "renewal_price_paise" > 0) AS mrr_paise,
          (SELECT COALESCE(SUM("amount_due_paise"), 0)::bigint FROM "invoices" WHERE "status" = 'awaiting_payment' AND "invoice_kind" IN ('renewal','hourly_extension')) AS outstanding_paise,
          (SELECT count(*)::int FROM "invoices" WHERE "status" = 'paid' AND "invoice_kind" = 'renewal') AS successful_renewals,
          (SELECT count(*)::int FROM "invoices" WHERE "status" IN ('failed','expired') AND "invoice_kind" = 'renewal') AS failed_renewals
      `),
    ])

  const m = metricsRes.rows[0] ?? {}
  res.json({
    settings,
    metrics: {
      mrrPaise: Number(m.mrr_paise ?? 0),
      outstandingPaise: Number(m.outstanding_paise ?? 0),
      successfulRenewals: Number(m.successful_renewals ?? 0),
      failedRenewals: Number(m.failed_renewals ?? 0),
      activeSubscriptions: subsRes.rows.length,
      expiringCount: expiringRes.rows.length,
      suspendedCount: suspendedRes.rows.length,
      hourlyCount: hourlyRes.rows.length,
    },
    subscriptions: subsRes.rows,
    expiring: expiringRes.rows,
    suspended: suspendedRes.rows,
    hourlyLabs: hourlyRes.rows,
    renewals: renewalsRes.rows,
    workers: workersRes.rows,
    jobs: jobsRes.rows,
  })
})

lifecycleAdminRouter.put("/pause", async (req, res) => {
  const paused = Boolean(req.body?.paused)
  await getPool().query(
    `UPDATE "automation_settings" SET "automation_paused" = $1, "updated_by_user_id" = $2, "updated_at" = now() WHERE "id" = 'default'`,
    [paused, req.authCtx!.user.id]
  )
  await recordAuditLog({
    actorUserId: req.authCtx!.user.id,
    eventType: paused ? "owner.automation_paused" : "owner.automation_resumed",
  })
  res.json({ ok: true, automationPaused: paused })
})

lifecycleAdminRouter.post("/services/:serviceId/extend", async (req, res) => {
  const parsed = z.object({ hours: z.number().int().min(1).max(8760), reason: z.string().trim().min(3).max(300) }).safeParse(req.body ?? {})
  if (!parsed.success) {
    res.status(400).json({ error: "Provide hours (1-8760) and a reason." })
    return
  }
  const { rows } = await getPool().query(
    `UPDATE "services"
     SET "renewal_at" = CASE WHEN "product_kind" <> 'hourly-lab' THEN COALESCE(GREATEST("renewal_at", now()), now()) + ($2::int * interval '1 hour') ELSE "renewal_at" END,
         "expires_at" = CASE WHEN "product_kind" = 'hourly-lab' OR "expires_at" IS NOT NULL THEN COALESCE(GREATEST("expires_at", now()), now()) + ($2::int * interval '1 hour') ELSE "expires_at" END,
         "grace_until" = NULL,
         "updated_at" = now()
     WHERE "id" = $1
     RETURNING "id","renewal_at","expires_at"`,
    [req.params.serviceId, parsed.data.hours]
  )
  if (!rows[0]) {
    res.status(404).json({ error: "Service not found." })
    return
  }
  await recordAuditLog({
    actorUserId: req.authCtx!.user.id,
    eventType: "owner.service_manually_extended",
    targetId: req.params.serviceId,
    reason: parsed.data.reason,
    metadata: { hours: parsed.data.hours },
  })
  res.json({ ok: true, service: rows[0] })
})

lifecycleAdminRouter.put("/services/:serviceId/expiration", async (req, res) => {
  const parsed = z.object({ expiresAt: z.string().datetime(), reason: z.string().trim().min(3).max(300) }).safeParse(req.body ?? {})
  if (!parsed.success) {
    res.status(400).json({ error: "Provide a valid ISO date and reason." })
    return
  }
  const { rows } = await getPool().query(
    `UPDATE "services"
     SET "renewal_at" = CASE WHEN "product_kind" <> 'hourly-lab' THEN $2::timestamptz ELSE "renewal_at" END,
         "expires_at" = CASE WHEN "product_kind" = 'hourly-lab' THEN $2::timestamptz ELSE COALESCE("expires_at", $2::timestamptz) END,
         "updated_at" = now()
     WHERE "id" = $1
     RETURNING "id","renewal_at","expires_at"`,
    [req.params.serviceId, parsed.data.expiresAt]
  )
  if (!rows[0]) {
    res.status(404).json({ error: "Service not found." })
    return
  }
  await recordAuditLog({
    actorUserId: req.authCtx!.user.id,
    eventType: "owner.service_expiration_updated",
    targetId: req.params.serviceId,
    reason: parsed.data.reason,
    metadata: { expiresAt: parsed.data.expiresAt },
  })
  res.json({ ok: true, service: rows[0] })
})
