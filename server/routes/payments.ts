import crypto from "node:crypto"
import { Router, type Request, type Response } from "express"
import type pg from "pg"
import { z } from "zod"
import { config } from "../config.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import { addBillingCycle } from "../jobs/renewal-scheduler.ts"
import { creditWallet, debitWalletForInvoice } from "../lib/automation.ts"
import { applyPaidModificationTx } from "../lib/server-modifications.ts"
import { canAutoReactivateOnPayment } from "../lib/pterodactyl-client.ts"
import {
  createCashfreeOrder,
  fetchCashfreeOrderPayments,
  inrToPaise,
  isCashfreeActive,
  verifyCashfreeWebhookSignature,
} from "../lib/cashfree.ts"
import { generateId, getClientIp, getUserAgent, recordAuditLog, sha256Hex } from "../lib/security.ts"
import { requireAuth, requireOnboardingComplete } from "../middleware/auth.ts"
import { pgRateLimit } from "../middleware/security.ts"
import { enqueueNotification } from "../notifications/outbox.ts"
import { loadUserProfile } from "./profile.ts"

export const paymentsRouter = Router()

const payCreateLimiter = pgRateLimit({ name: "cashfree_create_order", windowSeconds: 60, max: 12 })
const reconcileLimiter = pgRateLimit({ name: "cashfree_reconcile", windowSeconds: 60, max: 20 })

interface InvoiceRow {
  id: string
  invoice_number: string
  user_id: string
  status: string
  status_label: string
  amount_due_paise: number
  currency: string
  plan_name: string
  plan_id?: string
  location: string
  customer_email: string
  customer_name: string
  invoice_kind?: string
  due_at: Date
}

async function finalizePaidInvoiceTx(
  client: pg.PoolClient,
  inv: InvoiceRow,
  opts: { paymentMethod: string; environment: "sandbox" | "production" }
): Promise<void> {
  await client.query(
    `INSERT INTO "in_app_notifications" ("id","user_id","category","title","body","href")
     VALUES ($1,$2,'billing',$3,$4,$5)
     ON CONFLICT DO NOTHING`,
    [
      `ian_paid_${inv.id}`,
      inv.user_id,
      `Payment received — ${inv.invoice_number}`,
      `Your invoice ${inv.invoice_number} is now paid (${opts.paymentMethod}). Check Services for server status.`,
      `/invoices/${encodeURIComponent(inv.id)}`,
    ]
  )

  const { rows: dpRows } = await client.query<{ discord_user_id: string }>(
    `SELECT "discord_user_id" FROM "discord_profiles" WHERE "user_id" = $1 LIMIT 1`,
    [inv.user_id]
  )
  const { rows: uRows } = await client.query<{ emailVerified: boolean }>(
    `SELECT "emailVerified" FROM "user" WHERE "id" = $1 LIMIT 1`,
    [inv.user_id]
  )

  const receiptPayload = {
    invoiceId: inv.id,
    invoiceNumber: inv.invoice_number,
    amountPaise: inv.amount_due_paise,
    amountInr: inv.amount_due_paise / 100,
    serviceName: inv.plan_name,
    planName: inv.plan_name,
    location: inv.location,
    paymentMethod: opts.paymentMethod,
    paidAt: new Date().toISOString(),
    invoiceUrl: `${config.canonicalAppUrl}/invoices/${encodeURIComponent(inv.id)}`,
    customerName: inv.customer_name,
  }

  await enqueueNotification(
    {
      idempotencyKey: `billing:invoice_paid:email:${inv.id}`,
      domain: "billing",
      eventType: "billing.invoice_paid",
      channel: "email",
      recipientUserId: inv.user_id,
      recipientAddress: inv.customer_email,
      payload: receiptPayload,
    },
    client
  )

  if (dpRows[0]?.discord_user_id) {
    await enqueueNotification(
      {
        idempotencyKey: `billing:invoice_paid:discord:${inv.id}`,
        domain: "billing",
        eventType: "billing.invoice_paid",
        channel: "discord_dm",
        recipientUserId: inv.user_id,
        recipientAddress: dpRows[0].discord_user_id,
        fallbackEmail: uRows[0]?.emailVerified ? inv.customer_email : null,
        payload: receiptPayload,
      },
      client
    )
  }

  // Consume any reserved coupon tied to this invoice atomically
  await client.query(
    `UPDATE "coupon_redemptions" SET "status" = 'consumed' WHERE "invoice_id" = $1 AND "status" = 'reserved'`,
    [inv.id]
  )

  // Dispatch post-payment fulfillment based on invoice kind
  const { rows: invMeta } = await client.query<{
    invoice_kind: string
    service_id: string | null
    selection_json: { hours?: number } | null
  }>(`SELECT "invoice_kind", "service_id", "selection_json" FROM "invoices" WHERE "id" = $1 LIMIT 1`, [inv.id])
  if (invMeta[0]?.invoice_kind === "wallet_deposit" && opts.paymentMethod !== "HypeBite Wallet") {
    // Atomic idempotent wallet deposit — NEVER triggers provisioning, duplicate webhooks cannot double-credit
    await creditWallet(client, {
      userId: inv.user_id,
      amountPaise: inv.amount_due_paise,
      kind: "deposit",
      referenceId: inv.id,
      description: `Wallet deposit via Cashfree (${inv.invoice_number})`,
    })
  } else if (
    (invMeta[0]?.invoice_kind === "upgrade" || invMeta[0]?.invoice_kind === "addon" || invMeta[0]?.invoice_kind === "cycle_change") &&
    (invMeta[0].selection_json as { planChangeId?: string } | null)?.planChangeId
  ) {
    const pcId = String((invMeta[0].selection_json as { planChangeId?: string }).planChangeId)
    await applyPaidModificationTx(client, pcId, inv.id)
  } else if (invMeta[0]?.invoice_kind === "hourly_extension" && invMeta[0].service_id) {
    const extHours = Math.max(1, Math.min(24, Number(invMeta[0].selection_json?.hours ?? 1)))
    const { rows: hRows } = await client.query<{
      id: string
      expires_at: Date | null
      status: string
      suspension_reason_type: string | null
      pterodactyl_server_id: number | null
      plan_id: string
      location: string
    }>(`SELECT "id","expires_at","status","suspension_reason_type","pterodactyl_server_id","plan_id","location" FROM "services" WHERE "id" = $1 FOR UPDATE`, [
      invMeta[0].service_id,
    ])
    const hs = hRows[0]
    if (hs && canAutoReactivateOnPayment(hs.suspension_reason_type)) {
      const base = hs.expires_at && new Date(hs.expires_at) > new Date() ? new Date(hs.expires_at) : new Date()
      const nextExp = new Date(base.getTime() + extHours * 3600 * 1000)
      await client.query(
        `UPDATE "services"
         SET "expires_at" = $2,
             "billing_status" = 'paid',
             "status" = 'active',
             "lifecycle_state" = 'active',
             "data_retention_state" = 'active',
             "retention_ends_at" = NULL,
             "suspension_reason_type" = 'none',
             "hourly_reminder_sent_keys" = '{}'::text[],
             "updated_at" = now()
         WHERE "id" = $1`,
        [hs.id, nextExp]
      )
      await client.query(
        `INSERT INTO "service_activity_logs" ("id","service_id","user_id","action","summary")
         VALUES ($1,$2,$3,'hourly_extended',$4)`,
        [generateId(), hs.id, inv.user_id, `Extended Hourly Lab session by +${extHours}h after verified payment.`]
      )
      if (hs.status === "suspended" && hs.pterodactyl_server_id && config.PROVISIONING_ENABLED) {
        await client.query(
          `INSERT INTO "provisioning_jobs" ("id","invoice_id","service_id","user_id","kind","external_id","plan_id","location","pterodactyl_server_id","status")
           VALUES ($1,$2,$3,$4,'unsuspend',$5,$6,$7,$8,'pending')
           ON CONFLICT ("external_id") DO NOTHING`,
          [generateId(), inv.id, hs.id, inv.user_id, `hourly-unsusp-${inv.id}`, hs.plan_id, hs.location, hs.pterodactyl_server_id]
        )
      }
    }
  } else if (invMeta[0]?.invoice_kind === "renewal" && invMeta[0].service_id) {
    const { rows: svcRows } = await client.query<{
      id: string
      billing_cycle: string | null
      renewal_at: Date | null
      status: string
      suspension_reason_type: string | null
      pterodactyl_server_id: number | null
      plan_id: string
      location: string
    }>(`SELECT "id","billing_cycle","renewal_at","status","suspension_reason_type","pterodactyl_server_id","plan_id","location" FROM "services" WHERE "id" = $1 FOR UPDATE`, [
      invMeta[0].service_id,
    ])
    const svc = svcRows[0]
    if (svc) {
      const baseDate = svc.renewal_at && new Date(svc.renewal_at) > new Date() ? new Date(svc.renewal_at) : new Date()
      const nextRenewal = addBillingCycle(baseDate, svc.billing_cycle)
      const allowReactivate = canAutoReactivateOnPayment(svc.suspension_reason_type)
      await client.query(
        `UPDATE "services"
         SET "renewal_at" = $2,
             "grace_until" = NULL,
             "billing_status" = 'paid',
             "status" = CASE WHEN $3 THEN 'active' ELSE "status" END,
             "lifecycle_state" = CASE WHEN $3 THEN 'active' ELSE "lifecycle_state" END,
             "data_retention_state" = CASE WHEN $3 THEN 'active' ELSE "data_retention_state" END,
             "retention_ends_at" = CASE WHEN $3 THEN NULL ELSE "retention_ends_at" END,
             "renewal_retry_count" = 0,
             "suspension_reason_type" = CASE WHEN $3 THEN 'none' ELSE "suspension_reason_type" END,
             "renewal_reminder_sent_keys" = '{}'::text[],
             "updated_at" = now()
         WHERE "id" = $1`,
        [svc.id, nextRenewal, allowReactivate]
      )
      if (allowReactivate && svc.status === "suspended" && svc.pterodactyl_server_id && config.PROVISIONING_ENABLED) {
        await client.query(
          `INSERT INTO "provisioning_jobs" ("id","invoice_id","service_id","user_id","kind","external_id","plan_id","location","pterodactyl_server_id","status")
           VALUES ($1,$2,$3,$4,'unsuspend',$5,$6,$7,$8,'pending')
           ON CONFLICT ("external_id") DO NOTHING`,
          [generateId(), inv.id, svc.id, inv.user_id, `unsuspend-${inv.id}`, svc.plan_id, svc.location, svc.pterodactyl_server_id]
        )
      }
    }
  } else if (opts.environment === "production" && config.PROVISIONING_ENABLED) {
    // STRICT ISOLATION: ONLY verified PRODUCTION payments can create provisioning jobs!
    await client.query(
      `INSERT INTO "provisioning_jobs" ("id","invoice_id","user_id","kind","environment","external_id","plan_id","location","status")
       VALUES ($1,$2,$3,'provision','production',$4,$5,$6,'pending')
       ON CONFLICT ("external_id") DO NOTHING`,
      [generateId(), inv.id, inv.user_id, `hb-inv-${inv.id}`, inv.plan_id ?? inv.plan_name, inv.location]
    )
  }
}

interface PaymentOrderRow {
  id: string
  invoice_id: string
  user_id: string
  provider: string
  environment: "sandbox" | "production"
  order_id: string
  cf_order_id: string | null
  payment_session_id: string | null
  amount_paise: number
  currency: string
  status: string
  expires_at: Date
}

export interface ProcessPaymentResult {
  outcome:
    | "paid"
    | "duplicate_event"
    | "flagged_duplicate_paid"
    | "failed"
    | "user_dropped"
    | "pending"
    | "amount_mismatch"
    | "currency_mismatch"
    | "order_not_found"
    | "ignored_out_of_order"
  invoiceId?: string
  invoiceStatus?: string
}

/**
 * Shared atomic payment processor invoked by both Cashfree webhooks and server-side reconciliation.
 * Never trusts frontend inputs. Always verifies order, amount, currency, and provider payment ID uniqueness.
 */
export async function applyVerifiedCashfreePayment(input: {
  orderId: string
  providerPaymentId: string
  paymentStatus: string
  paymentAmount: unknown
  paymentCurrency?: string
  paymentGroup?: string
  paymentTime?: string
  paymentMessage?: string
}): Promise<ProcessPaymentResult> {
  const cfStatus = input.paymentStatus.trim().toUpperCase()
  const amountPaise = inrToPaise(input.paymentAmount)
  const currency = (input.paymentCurrency ?? "").trim().toUpperCase()

  return withTransaction(async (client) => {
    const { rows: orderRows } = await client.query<PaymentOrderRow>(
      `SELECT * FROM "payment_orders" WHERE "order_id" = $1 LIMIT 1 FOR UPDATE`,
      [input.orderId]
    )
    const order = orderRows[0]
    if (!order) {
      return { outcome: "order_not_found" as const }
    }
    if (order.environment !== config.CASHFREE_ENV) {
      return { outcome: "ignored_out_of_order" as const, invoiceId: order.invoice_id }
    }

    const { rows: invRows } = await client.query<InvoiceRow>(
      `SELECT * FROM "invoices" WHERE "id" = $1 LIMIT 1 FOR UPDATE`,
      [order.invoice_id]
    )
    const inv = invRows[0]
    if (!inv) {
      return { outcome: "order_not_found" as const }
    }

    // Strict deduplication by provider_payment_id
    const { rows: existingPay } = await client.query<{ id: string; status: string }>(
      `SELECT "id", "status" FROM "payments" WHERE "provider_payment_id" = $1 LIMIT 1`,
      [input.providerPaymentId]
    )
    if (existingPay.length > 0) {
      return { outcome: "duplicate_event" as const, invoiceId: inv.id, invoiceStatus: inv.status }
    }

    const summaryJson = JSON.stringify({
      orderId: order.order_id,
      cfPaymentId: input.providerPaymentId,
      cfStatus,
      paymentGroup: input.paymentGroup ?? null,
      paymentTime: input.paymentTime ?? null,
      paymentMessage: input.paymentMessage ? String(input.paymentMessage).slice(0, 200) : null,
    })

    if (cfStatus === "SUCCESS") {
      if (currency !== "INR" || currency !== inv.currency) {
        return { outcome: "currency_mismatch" as const, invoiceId: inv.id, invoiceStatus: inv.status }
      }
      if (amountPaise === null || amountPaise !== order.amount_paise || amountPaise !== inv.amount_due_paise) {
        return { outcome: "amount_mismatch" as const, invoiceId: inv.id, invoiceStatus: inv.status }
      }

      // If invoice is ALREADY paid and a DISTINCT provider_payment_id succeeded -> flag for review, NO 2nd receipt!
      if (inv.status === "paid") {
        await client.query(
          `INSERT INTO "payments" (
             "id", "invoice_id", "payment_order_id", "user_id", "provider", "environment",
             "provider_payment_id", "amount_paise", "currency", "status", "payment_method",
             "flagged_for_review", "flag_reason", "raw_summary_json", "paid_at"
           ) VALUES ($1,$2,$3,$4,'cashfree',$5,$6,$7,'INR','flagged_duplicate_paid',$8,true,$9,$10::jsonb,now())`,
          [
            generateId(),
            inv.id,
            order.id,
            inv.user_id,
            order.environment,
            input.providerPaymentId,
            amountPaise,
            input.paymentGroup ?? null,
            "Distinct successful payment received for an already-paid invoice.",
            summaryJson,
          ]
        )
        return { outcome: "flagged_duplicate_paid" as const, invoiceId: inv.id, invoiceStatus: "paid" }
      }

      if (inv.status !== "awaiting_payment") {
        await client.query(
          `INSERT INTO "payments" (
             "id", "invoice_id", "payment_order_id", "user_id", "provider", "environment",
             "provider_payment_id", "amount_paise", "currency", "status", "payment_method",
             "flagged_for_review", "flag_reason", "raw_summary_json", "paid_at"
           ) VALUES ($1,$2,$3,$4,'cashfree',$5,$6,$7,'INR','flagged_duplicate_paid',$8,true,$9,$10::jsonb,now())`,
          [
            generateId(),
            inv.id,
            order.id,
            inv.user_id,
            order.environment,
            input.providerPaymentId,
            amountPaise,
            input.paymentGroup ?? null,
            `Successful payment received while invoice status was ${inv.status}.`,
            summaryJson,
          ]
        )
        return { outcome: "flagged_duplicate_paid" as const, invoiceId: inv.id, invoiceStatus: inv.status }
      }

      // First verified payment: atomic transition -> paid + ONE receipt email + ONE Discord DM
      await client.query(
        `INSERT INTO "payments" (
           "id", "invoice_id", "payment_order_id", "user_id", "provider", "environment",
           "provider_payment_id", "amount_paise", "currency", "status", "payment_method",
           "flagged_for_review", "raw_summary_json", "paid_at"
         ) VALUES ($1,$2,$3,$4,'cashfree',$5,$6,$7,'INR','success',$8,false,$9::jsonb,now())`,
        [
          generateId(),
          inv.id,
          order.id,
          inv.user_id,
          order.environment,
          input.providerPaymentId,
          amountPaise,
          input.paymentGroup ?? null,
          summaryJson,
        ]
      )
      await client.query(
        `UPDATE "invoices" SET "status" = 'paid', "status_label" = 'Paid', "paid_at" = now(), "updated_at" = now() WHERE "id" = $1`,
        [inv.id]
      )
      await client.query(
        `UPDATE "payment_orders" SET "status" = 'paid', "updated_at" = now() WHERE "id" = $1`,
        [order.id]
      )
      await finalizePaidInvoiceTx(client, inv, {
        paymentMethod: input.paymentGroup || "Cashfree",
        environment: order.environment,
      })

      // Server provisioning runs only when PROVISIONING_ENABLED=true.
      return { outcome: "paid" as const, invoiceId: inv.id, invoiceStatus: "paid" }
    }

    // Out-of-order failed/dropped events MUST NEVER revert a paid invoice!
    if (inv.status === "paid") {
      return { outcome: "ignored_out_of_order" as const, invoiceId: inv.id, invoiceStatus: "paid" }
    }

    if (cfStatus === "FAILED" || cfStatus === "USER_DROPPED") {
      const mappedStatus = cfStatus === "USER_DROPPED" ? "user_dropped" : "failed"
      await client.query(
        `INSERT INTO "payments" (
           "id", "invoice_id", "payment_order_id", "user_id", "provider", "environment",
           "provider_payment_id", "amount_paise", "currency", "status", "payment_method",
           "flagged_for_review", "raw_summary_json"
         ) VALUES ($1,$2,$3,$4,'cashfree',$5,$6,$7,'INR',$8,$9,false,$10::jsonb)`,
        [
          generateId(),
          inv.id,
          order.id,
          inv.user_id,
          order.environment,
          input.providerPaymentId,
          amountPaise ?? order.amount_paise,
          mappedStatus,
          input.paymentGroup ?? null,
          summaryJson,
        ]
      )
      await client.query(
        `UPDATE "payment_orders" SET "status" = $2, "updated_at" = now() WHERE "id" = $1`,
        [order.id, mappedStatus === "user_dropped" ? "cancelled" : "failed"]
      )
      return { outcome: mappedStatus, invoiceId: inv.id, invoiceStatus: inv.status }
    }

    return { outcome: "pending" as const, invoiceId: inv.id, invoiceStatus: inv.status }
  })
}

// Public safe payment configuration (never exposes credentials!)
paymentsRouter.get("/payments/config", (_req, res) => {
  res.json({
    enabled: isCashfreeActive(),
    provider: "cashfree",
    mode: config.CASHFREE_ENV,
  })
})

// GET /api/invoices/:invoiceId/payments — scoped customer payment history for one invoice
paymentsRouter.get("/invoices/:invoiceId/payments", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const lookup = String(req.params.invoiceId ?? "").trim()
  const pool = getPool()
  const { rows: invRows } = await pool.query<{ id: string }>(
    `SELECT "id" FROM "invoices" WHERE "user_id" = $1 AND ("id" = $2 OR upper("invoice_number") = upper($2)) LIMIT 1`,
    [ctx.user.id, lookup]
  )
  if (!invRows[0]) {
    res.status(404).json({ error: "Invoice not found.", code: "NOT_FOUND" })
    return
  }
  const { rows } = await pool.query(
    `SELECT "id","provider","environment","provider_payment_id","amount_paise","currency","status","payment_method","flagged_for_review","paid_at","created_at"
     FROM "payments" WHERE "invoice_id" = $1 AND "user_id" = $2 ORDER BY "created_at" DESC LIMIT 25`,
    [invRows[0].id, ctx.user.id]
  )
  res.json({ items: rows })
})

// POST /api/invoices/:invoiceId/payments/wallet — atomic server-authoritative wallet payment
paymentsRouter.post(
  "/invoices/:invoiceId/payments/wallet",
  payCreateLimiter,
  requireOnboardingComplete,
  async (req, res) => {
    const ctx = req.authCtx!
    const lookup = String(req.params.invoiceId ?? "").trim()
    if (!lookup) {
      res.status(400).json({ error: "A valid invoiceId is required.", code: "INVALID_REQUEST" })
      return
    }

    const result = await withTransaction(async (client) => {
      const { rows: invRows } = await client.query<InvoiceRow>(
        `SELECT * FROM "invoices"
         WHERE "user_id" = $1 AND ("id" = $2 OR upper("invoice_number") = upper($2))
         LIMIT 1
         FOR UPDATE`,
        [ctx.user.id, lookup]
      )
      const inv = invRows[0]
      if (!inv) {
        return { ok: false as const, status: 404, code: "NOT_FOUND", error: "Invoice not found." }
      }
      if (inv.status === "paid") {
        return { ok: false as const, status: 409, code: "ALREADY_PAID", error: "This invoice is already paid." }
      }
      if (inv.status === "expired") {
        return { ok: false as const, status: 409, code: "INVOICE_EXPIRED", error: "This invoice has expired. Start a new checkout to continue." }
      }
      if (inv.status !== "awaiting_payment") {
        return { ok: false as const, status: 409, code: "INVOICE_NOT_PAYABLE", error: "This invoice is not payable." }
      }
      if (inv.invoice_kind === "wallet_deposit") {
        return {
          ok: false as const,
          status: 400,
          code: "WALLET_DEPOSIT_UNSUPPORTED",
          error: "Wallet deposit invoices cannot be paid using your wallet balance.",
        }
      }
      if (inv.amount_due_paise <= 0) {
        return {
          ok: false as const,
          status: 400,
          code: "ZERO_TOTAL",
          error: "This invoice is ₹0 and requires no wallet deduction.",
        }
      }

      const deb = await debitWalletForInvoice(client, {
        userId: ctx.user.id,
        invoiceId: inv.id,
        amountPaise: inv.amount_due_paise,
        kind: inv.invoice_kind === "hourly_extension" ? "hourly_extension_debit" : "renewal_debit",
        description: `Paid invoice ${inv.invoice_number} — ${inv.plan_name}`,
      })
      if (!deb.ok) {
        const isFrozen = deb.reason.toLowerCase().includes("frozen")
        return {
          ok: false as const,
          status: 400,
          code: isFrozen ? "WALLET_FROZEN" : "INSUFFICIENT_BALANCE",
          error: deb.reason,
        }
      }

      await client.query(
        `INSERT INTO "payments" (
           "id", "invoice_id", "user_id", "provider", "environment",
           "provider_payment_id", "amount_paise", "currency", "status", "payment_method",
           "flagged_for_review", "raw_summary_json", "paid_at"
         ) VALUES ($1,$2,$3,'wallet',$4,$5,$6,'INR','success','HypeBite Wallet',false,$7::jsonb,now())`,
        [
          generateId(),
          inv.id,
          ctx.user.id,
          config.CASHFREE_ENV,
          `wallet-${deb.transactionId}`,
          inv.amount_due_paise,
          JSON.stringify({ transactionId: deb.transactionId, balanceAfterPaise: deb.balanceAfterPaise }),
        ]
      )
      await client.query(
        `UPDATE "invoices" SET "status" = 'paid', "status_label" = 'Paid (Wallet)', "paid_at" = now(), "updated_at" = now()
         WHERE "id" = $1`,
        [inv.id]
      )

      await finalizePaidInvoiceTx(client, inv, {
        paymentMethod: "HypeBite Wallet",
        environment: config.CASHFREE_ENV,
      })

      return {
        ok: true as const,
        invoiceId: inv.id,
        invoiceNumber: inv.invoice_number,
        invoiceStatus: "paid" as const,
        amountPaise: inv.amount_due_paise,
        balanceAfterPaise: deb.balanceAfterPaise,
        transactionId: deb.transactionId,
      }
    })

    if (!result.ok) {
      res.status(result.status).json({ error: result.error, code: result.code })
      return
    }

    await recordAuditLog({
      userId: ctx.user.id,
      actorUserId: ctx.user.id,
      targetId: result.invoiceId,
      eventType: "billing.invoice_paid_wallet",
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      metadata: {
        invoiceNumber: result.invoiceNumber,
        amountPaise: result.amountPaise,
        balanceAfterPaise: result.balanceAfterPaise,
        transactionId: result.transactionId,
      },
    }).catch(() => undefined)

    res.json(result)
  }
)

// POST /api/invoices/:invoiceId/payments/cashfree — create or reuse a payable Cashfree order
paymentsRouter.post(
  "/invoices/:invoiceId/payments/cashfree",
  payCreateLimiter,
  requireOnboardingComplete,
  async (req, res) => {
    const ctx = req.authCtx!
    if (!isCashfreeActive()) {
      res.status(503).json({
        error: "Online payments are not active yet.",
        code: "PAYMENTS_DISABLED",
      })
      return
    }

    const lookup = String(req.params.invoiceId ?? "").trim()
    const pool = getPool()
    const { rows: invRows } = await pool.query<InvoiceRow>(
      `SELECT * FROM "invoices"
       WHERE "user_id" = $1 AND ("id" = $2 OR upper("invoice_number") = upper($2))
       LIMIT 1`,
      [ctx.user.id, lookup]
    )
    const inv = invRows[0]
    if (!inv) {
      res.status(404).json({ error: "Invoice not found.", code: "NOT_FOUND" })
      return
    }
    if (inv.status === "paid") {
      res.status(409).json({ error: "This invoice is already paid.", code: "ALREADY_PAID" })
      return
    }
    if (inv.status === "expired") {
      res.status(409).json({ error: "This invoice has expired. Start a new checkout to continue.", code: "INVOICE_EXPIRED" })
      return
    }
    if (inv.status !== "awaiting_payment") {
      res.status(409).json({ error: "This invoice is not payable.", code: "INVOICE_NOT_PAYABLE" })
      return
    }
    if (inv.amount_due_paise <= 0) {
      // Never send order_amount <= 0 to Cashfree: settle free invoices directly and trigger fulfillment.
      await withTransaction(async (client) => {
        await client.query(
          `UPDATE "invoices" SET "status" = 'paid', "status_label" = 'Paid (Free)', "paid_at" = now(), "updated_at" = now()
           WHERE "id" = $1 AND "status" = 'awaiting_payment'`,
          [inv.id]
        )
        await client.query(
          `UPDATE "coupon_redemptions" SET "status" = 'consumed' WHERE "invoice_id" = $1 AND "status" = 'reserved'`,
          [inv.id]
        )
        await client.query(
          `INSERT INTO "payments" (
             "id", "invoice_id", "user_id", "provider", "environment",
             "provider_payment_id", "amount_paise", "currency", "status", "payment_method",
             "flagged_for_review", "raw_summary_json", "paid_at"
           ) VALUES ($1,$2,$3,'coupon',$4,$5,0,'INR','success','100% Coupon / Free',false,'{"zeroTotal":true}'::jsonb,now())
           ON CONFLICT ("provider_payment_id") DO NOTHING`,
          [generateId(), inv.id, inv.user_id, config.CASHFREE_ENV, `free-${inv.id}`]
        )
        if (config.PROVISIONING_ENABLED) {
          await client.query(
            `INSERT INTO "provisioning_jobs" ("id","invoice_id","user_id","kind","environment","external_id","plan_id","location","status")
             VALUES ($1,$2,$3,'provision',$4,$5,$6,$7,'pending')
             ON CONFLICT ("external_id") DO NOTHING`,
            [generateId(), inv.id, inv.user_id, config.CASHFREE_ENV, `hb-inv-${inv.id}`, inv.plan_id ?? inv.plan_name, inv.location]
          )
        }
      })
      res.status(409).json({
        error: "No payment required for a ₹0 invoice. It has been marked Paid.",
        code: "ZERO_TOTAL_PAID",
      })
      return
    }

    // Reuse an existing valid active order for double-clicks / retries
    const { rows: existingOrders } = await pool.query<PaymentOrderRow>(
      `SELECT * FROM "payment_orders"
       WHERE "invoice_id" = $1 AND "environment" = $2 AND "amount_paise" = $3
         AND "status" = 'active' AND "payment_session_id" IS NOT NULL AND "expires_at" > now() + interval '2 minutes'
       ORDER BY "created_at" DESC
       LIMIT 1`,
      [inv.id, config.CASHFREE_ENV, inv.amount_due_paise]
    )
    if (existingOrders[0]) {
      const o = existingOrders[0]
      res.json({
        orderId: o.order_id,
        cfOrderId: o.cf_order_id,
        paymentSessionId: o.payment_session_id,
        environment: o.environment,
        amountPaise: o.amount_paise,
        currency: o.currency,
        reused: true,
      })
      return
    }

    const profile = await loadUserProfile(ctx.user.id, ctx.user.name)
    const orderId = `HB-${inv.invoice_number.replace(/[^A-Za-z0-9]/g, "")}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`
    const idempotencyKey = `cf-${inv.id}-${Math.floor(Date.now() / 60_000)}`
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000)

    const returnUrl = `${config.canonicalAppUrl}/invoices/${encodeURIComponent(inv.id)}?payment_return=1&order_id={order_id}`
    const notifyUrl = `${config.canonicalAppUrl}/api/webhooks/cashfree`

    let cfOrder
    try {
      cfOrder = await createCashfreeOrder({
        orderId,
        amountPaise: inv.amount_due_paise,
        currency: "INR",
        idempotencyKey,
        customerId: ctx.user.id,
        customerName: inv.customer_name || ctx.user.name,
        customerEmail: inv.customer_email || ctx.user.email,
        customerPhone: profile.phoneNumber,
        returnUrl,
        notifyUrl,
        orderNote: `HypeBite ${inv.invoice_number}`,
        orderExpiryIso: expiresAt.toISOString(),
      })
    } catch (err) {
      res.status(502).json({
        error: "Could not start Cashfree checkout right now. Please try again.",
        code: "PROVIDER_ERROR",
      })
      console.error("[cashfree] create order failed:", req.requestId, (err as Error).message)
      return
    }

    if (!cfOrder.payment_session_id) {
      res.status(502).json({ error: "Payment session unavailable.", code: "PROVIDER_ERROR" })
      return
    }

    await pool.query(
      `INSERT INTO "payment_orders" (
         "id", "invoice_id", "user_id", "provider", "environment", "order_id",
         "cf_order_id", "payment_session_id", "amount_paise", "currency",
         "status", "idempotency_key", "expires_at"
       ) VALUES ($1,$2,$3,'cashfree',$4,$5,$6,$7,$8,'INR','active',$9,$10)`,
      [
        generateId(),
        inv.id,
        ctx.user.id,
        config.CASHFREE_ENV,
        cfOrder.order_id,
        cfOrder.cf_order_id != null ? String(cfOrder.cf_order_id) : null,
        cfOrder.payment_session_id,
        inv.amount_due_paise,
        idempotencyKey,
        expiresAt,
      ]
    )

    await recordAuditLog({
      userId: ctx.user.id,
      eventType: "billing.payment_order_created",
      requestId: req.requestId,
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      metadata: {
        invoiceId: inv.id,
        orderId: cfOrder.order_id,
        environment: config.CASHFREE_ENV,
        amountPaise: inv.amount_due_paise,
      },
    })

    res.status(201).json({
      orderId: cfOrder.order_id,
      cfOrderId: cfOrder.cf_order_id != null ? String(cfOrder.cf_order_id) : null,
      paymentSessionId: cfOrder.payment_session_id,
      environment: config.CASHFREE_ENV,
      amountPaise: inv.amount_due_paise,
      currency: "INR",
      reused: false,
    })
  }
)

// POST /api/invoices/:invoiceId/payments/reconcile — server-side Cashfree status check (never trusts return URL!)
paymentsRouter.post(
  "/invoices/:invoiceId/payments/reconcile",
  reconcileLimiter,
  requireAuth,
  async (req, res) => {
    const ctx = req.authCtx!
    const lookup = String(req.params.invoiceId ?? "").trim()
    const pool = getPool()

    const { rows: invRows } = await pool.query<InvoiceRow>(
      `SELECT * FROM "invoices"
       WHERE "user_id" = $1 AND ("id" = $2 OR upper("invoice_number") = upper($2))
       LIMIT 1`,
      [ctx.user.id, lookup]
    )
    const inv = invRows[0]
    if (!inv) {
      res.status(404).json({ error: "Invoice not found.", code: "NOT_FOUND" })
      return
    }

    if (inv.status === "paid") {
      res.json({ invoiceStatus: "paid", paymentStatus: "success", canRetry: false })
      return
    }

    const { rows: orders } = await pool.query<PaymentOrderRow>(
      `SELECT * FROM "payment_orders" WHERE "invoice_id" = $1 ORDER BY "created_at" DESC LIMIT 1`,
      [inv.id]
    )
    const latestOrder = orders[0]
    if (!latestOrder || !isCashfreeActive()) {
      res.json({
        invoiceStatus: inv.status,
        paymentStatus: latestOrder?.status ?? "none",
        canRetry: inv.status === "awaiting_payment" && isCashfreeActive(),
      })
      return
    }

    try {
      const cfPayments = await fetchCashfreeOrderPayments(latestOrder.order_id)
      let latestPaymentStatus = "pending"
      for (const p of cfPayments) {
        if (!p.cf_payment_id || !p.payment_status) continue
        const result = await applyVerifiedCashfreePayment({
          orderId: latestOrder.order_id,
          providerPaymentId: String(p.cf_payment_id),
          paymentStatus: p.payment_status,
          paymentAmount: p.payment_amount,
          paymentCurrency: p.payment_currency,
          paymentGroup: p.payment_group,
          paymentTime: p.payment_time,
          paymentMessage: p.payment_message,
        })
        if (result.outcome === "paid") {
          latestPaymentStatus = "success"
          break
        }
        if (result.outcome === "failed" || result.outcome === "user_dropped") {
          latestPaymentStatus = result.outcome
        }
      }

      const { rows: refreshed } = await pool.query<{ status: string }>(
        `SELECT "status" FROM "invoices" WHERE "id" = $1 LIMIT 1`,
        [inv.id]
      )
      const finalInvStatus = refreshed[0]?.status ?? inv.status
      res.json({
        invoiceStatus: finalInvStatus,
        paymentStatus: finalInvStatus === "paid" ? "success" : latestPaymentStatus,
        canRetry: finalInvStatus === "awaiting_payment",
      })
    } catch {
      res.json({
        invoiceStatus: inv.status,
        paymentStatus: "pending",
        canRetry: inv.status === "awaiting_payment",
      })
    }
  }
)

/**
 * POST /api/webhooks/cashfree — mounted BEFORE global express.json() with express.raw().
 */
export async function cashfreeWebhookHandler(req: Request, res: Response): Promise<void> {
  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from("")
  const timestamp = typeof req.headers["x-webhook-timestamp"] === "string" ? req.headers["x-webhook-timestamp"] : undefined
  const signature = typeof req.headers["x-webhook-signature"] === "string" ? req.headers["x-webhook-signature"] : undefined

  const check = verifyCashfreeWebhookSignature({
    rawBody,
    timestamp,
    signature,
    secret: config.CASHFREE_CLIENT_SECRET,
  })

  if (!check.valid) {
    res.status(401).json({ error: "Invalid webhook signature.", code: "INVALID_SIGNATURE" })
    return
  }

  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(rawBody.toString("utf8")) as Record<string, unknown>
  } catch {
    res.status(400).json({ error: "Invalid JSON payload." })
    return
  }

  const eventType = String(parsed.type ?? "UNKNOWN")
  const data = (parsed.data ?? {}) as Record<string, unknown>
  const orderObj = (data.order ?? {}) as Record<string, unknown>
  const payObj = (data.payment ?? {}) as Record<string, unknown>
  const orderId = String(orderObj.order_id ?? "")
  const cfPaymentId = payObj.cf_payment_id != null ? String(payObj.cf_payment_id) : ""
  const paymentStatus = String(payObj.payment_status ?? "")

  const dedupKey = cfPaymentId
    ? `cashfree:${eventType}:${cfPaymentId}`
    : `cashfree:${eventType}:${crypto.createHash("sha256").update(rawBody).digest("hex")}`

  const pool = getPool()
  const { rows: insertedEvent } = await pool.query<{ id: string }>(
    `INSERT INTO "webhook_events" ("id", "provider", "environment", "order_id", "dedup_key", "event_type", "signature_valid", "outcome", "http_status")
     VALUES ($1, 'cashfree', $2, $3, $4, $5, true, 'received', 200)
     ON CONFLICT ("dedup_key") DO NOTHING
     RETURNING "id"`,
    [generateId(), config.CASHFREE_ENV, orderId || null, dedupKey, eventType]
  )

  if (insertedEvent.length === 0) {
    res.status(200).json({ ok: true, duplicate: true })
    return
  }
  const eventRowId = insertedEvent[0].id

  try {
    // Handle Cashfree refund webhooks explicitly
    if (eventType.includes("REFUND")) {
      const refObj = (data.refund ?? {}) as Record<string, unknown>
      const refId = refObj.cf_refund_id != null ? String(refObj.cf_refund_id) : ""
      const refAmtPaise = inrToPaise(refObj.refund_amount) ?? 0
      const refStatus = String(refObj.refund_status ?? "pending").toLowerCase()
      if (refId) {
        const { rows: ordRow } = await pool.query<{ invoice_id: string; environment: string }>(
          `SELECT "invoice_id","environment" FROM "payment_orders" WHERE "order_id" = $1 LIMIT 1`,
          [orderId]
        )
        await pool.query(
          `INSERT INTO "refunds" ("id","invoice_id","environment","provider","provider_refund_id","amount_paise","status","reason")
           VALUES ($1,$2,$3,'cashfree',$4,$5,$6,$7)
           ON CONFLICT ("provider_refund_id") DO UPDATE SET "status"=EXCLUDED."status","updated_at"=now()`,
          [
            generateId(),
            ordRow[0]?.invoice_id ?? null,
            ordRow[0]?.environment ?? config.CASHFREE_ENV,
            refId,
            refAmtPaise,
            refStatus,
            typeof refObj.refund_note === "string" ? refObj.refund_note.slice(0, 200) : null,
          ]
        )
        // On confirmed refund, reverse pending/approved referral commission (flag already-paid for Owner review)
        if ((refStatus === "success" || refStatus === "processed") && ordRow[0]?.invoice_id) {
          await pool.query(
            `UPDATE "referral_commissions"
             SET "status" = CASE WHEN "status" = 'paid' THEN 'flagged' ELSE 'reversed' END,
                 "review_reason" = 'Reversed automatically due to gateway refund webhook.',
                 "updated_at" = now()
             WHERE "invoice_id" = $1 AND "status" IN ('pending','approved','paid')`,
            [ordRow[0].invoice_id]
          ).catch(() => undefined)
        }
      }
      await pool.query(`UPDATE "webhook_events" SET "outcome" = 'refund_recorded', "processed_at" = now() WHERE "id" = $1`, [eventRowId])
      res.status(200).json({ ok: true, outcome: "refund_recorded" })
      return
    }

    if (!orderId || !cfPaymentId || !paymentStatus) {
      await pool.query(
        `UPDATE "webhook_events" SET "outcome" = 'ignored_missing_fields', "processed_at" = now() WHERE "id" = $1`,
        [eventRowId]
      )
      res.status(200).json({ ok: true, outcome: "ignored_missing_fields" })
      return
    }

    const result = await applyVerifiedCashfreePayment({
      orderId,
      providerPaymentId: cfPaymentId,
      paymentStatus,
      paymentAmount: payObj.payment_amount ?? orderObj.order_amount,
      paymentCurrency: String(payObj.payment_currency ?? orderObj.order_currency ?? ""),
      paymentGroup: typeof payObj.payment_group === "string" ? payObj.payment_group : undefined,
      paymentTime: typeof payObj.payment_time === "string" ? payObj.payment_time : undefined,
      paymentMessage: typeof payObj.payment_message === "string" ? payObj.payment_message : undefined,
    })

    await pool.query(
      `UPDATE "webhook_events" SET "outcome" = $2, "processed_at" = now() WHERE "id" = $1`,
      [eventRowId, result.outcome]
    )

    if (result.outcome === "paid" || result.outcome === "flagged_duplicate_paid" || result.outcome === "amount_mismatch") {
      await recordAuditLog({
        userId: null,
        eventType:
          result.outcome === "paid"
            ? "billing.invoice_paid"
            : result.outcome === "flagged_duplicate_paid"
              ? "billing.duplicate_payment_flagged"
              : "billing.payment_amount_mismatch",
        requestId: req.requestId,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        metadata: { invoiceId: result.invoiceId, orderId, cfPaymentId, outcome: result.outcome },
      })
    }

    res.status(200).json({ ok: true, outcome: result.outcome })
  } catch (err) {
    await pool.query(
      `UPDATE "webhook_events" SET "outcome" = 'error', "error_message" = $2, "processed_at" = now() WHERE "id" = $1`,
      [eventRowId, (err as Error).message.slice(0, 300)]
    )
    res.status(500).json({ error: "Webhook processing failed." })
  }
}

// ==================================================
// CROSS-DOMAIN CHECKOUT HANDOFF (billing.hypebite.host -> approved main site hypebite.host/pay)
// ==================================================

const MAIN_CHECKOUT_ORIGIN = "https://www.hypebite.host"
const HANDOFF_TTL_MS = 5 * 60 * 1000 // 5 minutes, single-use
const STATUS_TOKEN_TTL_MS = 2 * 60 * 60 * 1000 // 2 hours

const handoffCreateLimiter = pgRateLimit({ name: "cf_handoff_create", windowSeconds: 60, max: 15 })
const handoffExchangeLimiter = pgRateLimit({ name: "cf_handoff_exchange", windowSeconds: 60, max: 20 })
const handoffStatusLimiter = pgRateLimit({ name: "cf_handoff_status", windowSeconds: 60, max: 40 })

function signStatusToken(orderId: string, invoiceId: string, expMs: number): string {
  const payload = `${orderId}.${invoiceId}.${expMs}`
  const sig = crypto
    .createHmac("sha256", `${config.authSecret}:cf-status-token`)
    .update(payload)
    .digest("base64url")
  return `${expMs}.${sig}`
}

function verifyStatusToken(orderId: string, invoiceId: string, token: string | undefined): boolean {
  if (!token || !token.includes(".")) return false
  const [expRaw, sig] = token.split(".", 2)
  const expMs = Number(expRaw)
  if (!Number.isFinite(expMs) || expMs <= Date.now() || !sig) return false
  const expected = signStatusToken(orderId, invoiceId, expMs).split(".", 2)[1]
  const a = Buffer.from(sig)
  const b = Buffer.from(expected)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

function formatBillingDuration(selection: Record<string, unknown> | null): string {
  if (!selection) return "One-time"
  if (selection.kind === "hourly-lab" && selection.hours) {
    const h = Number(selection.hours)
    return `${h} ${h === 1 ? "hour" : "hours"} (Hourly Lab)`
  }
  const cycle = typeof selection.cycle === "string" ? selection.cycle.toLowerCase() : ""
  if (cycle === "weekly") return "Weekly"
  if (cycle === "monthly") return "Monthly"
  if (cycle === "yearly") return "Yearly"
  return cycle ? cycle.charAt(0).toUpperCase() + cycle.slice(1) : "Monthly"
}

function extractSafeSpecs(selection: Record<string, unknown> | null, location: string): string[] {
  const specs: string[] = []
  if (selection) {
    if (selection.ramGb) specs.push(`${Number(selection.ramGb)} GB RAM`)
    if (selection.cpuPercent) specs.push(`${Number(selection.cpuPercent)}% CPU`)
    if (selection.storageGb) specs.push(`${Number(selection.storageGb)} GB NVMe`)
    if (typeof selection.ramLabel === "string") specs.push(selection.ramLabel)
    if (typeof selection.cpuLabel === "string") specs.push(selection.cpuLabel)
    if (typeof selection.storageLabel === "string") specs.push(selection.storageLabel)
    if (typeof selection.eggName === "string") specs.push(selection.eggName)
  }
  if (location) specs.push(location)
  return specs
}

// POST /api/payments/checkout/create — authenticated on billing.hypebite.host
// Creates or reuses a Cashfree order and issues a short-lived, single-use handoff token for https://hypebite.host/pay#<token>
paymentsRouter.post(
  "/payments/checkout/create",
  handoffCreateLimiter,
  requireOnboardingComplete,
  async (req, res) => {
    const parsed = z.object({ invoiceId: z.string().trim().min(1).max(120) }).strict().safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: "A valid invoiceId is required.", code: "INVALID_REQUEST" })
      return
    }
    if (!isCashfreeActive()) {
      res.status(503).json({ error: "Online payments are not active yet.", code: "PAYMENTS_DISABLED" })
      return
    }

    const ctx = req.authCtx!
    const pool = getPool()
    const { rows: invRows } = await pool.query<InvoiceRow>(
      `SELECT * FROM "invoices"
       WHERE "user_id" = $1 AND ("id" = $2 OR upper("invoice_number") = upper($2))
       LIMIT 1`,
      [ctx.user.id, parsed.data.invoiceId]
    )
    const inv = invRows[0]
    if (!inv) {
      res.status(404).json({ error: "Invoice not found.", code: "NOT_FOUND" })
      return
    }
    if (inv.status === "paid") {
      res.status(409).json({ error: "This invoice is already paid.", code: "ALREADY_PAID" })
      return
    }
    if (inv.status === "expired") {
      res.status(409).json({ error: "This invoice has expired. Start a new checkout to continue.", code: "INVOICE_EXPIRED" })
      return
    }
    if (inv.status !== "awaiting_payment") {
      res.status(409).json({ error: "This invoice is not payable.", code: "INVOICE_NOT_PAYABLE" })
      return
    }

    // ₹0 orders skip payment completely
    if (inv.amount_due_paise <= 0) {
      await withTransaction(async (client) => {
        await client.query(
          `UPDATE "invoices" SET "status" = 'paid', "status_label" = 'Paid (Free)', "paid_at" = now(), "updated_at" = now()
           WHERE "id" = $1 AND "status" = 'awaiting_payment'`,
          [inv.id]
        )
        await client.query(
          `UPDATE "coupon_redemptions" SET "status" = 'consumed' WHERE "invoice_id" = $1 AND "status" = 'reserved'`,
          [inv.id]
        )
        await client.query(
          `INSERT INTO "payments" (
             "id", "invoice_id", "user_id", "provider", "environment",
             "provider_payment_id", "amount_paise", "currency", "status", "payment_method",
             "flagged_for_review", "raw_summary_json", "paid_at"
           ) VALUES ($1,$2,$3,'coupon',$4,$5,0,'INR','success','100% Coupon / Free',false,'{"zeroTotal":true}'::jsonb,now())
           ON CONFLICT ("provider_payment_id") DO NOTHING`,
          [generateId(), inv.id, inv.user_id, config.CASHFREE_ENV, `free-${inv.id}`]
        )
        if (config.PROVISIONING_ENABLED) {
          await client.query(
            `INSERT INTO "provisioning_jobs" ("id","invoice_id","user_id","kind","environment","external_id","plan_id","location","status")
             VALUES ($1,$2,$3,'provision',$4,$5,$6,$7,'pending')
             ON CONFLICT ("external_id") DO NOTHING`,
            [generateId(), inv.id, inv.user_id, config.CASHFREE_ENV, `hb-inv-${inv.id}`, inv.plan_id ?? inv.plan_name, inv.location]
          )
        }
      })
      res.json({ zeroTotalPaid: true, invoiceId: inv.id, returnUrl: `${config.canonicalAppUrl}/invoices/${encodeURIComponent(inv.id)}` })
      return
    }

    // Reuse valid active order for double-clicks / retries
    const { rows: existingOrders } = await pool.query<PaymentOrderRow>(
      `SELECT * FROM "payment_orders"
       WHERE "invoice_id" = $1 AND "environment" = $2 AND "amount_paise" = $3
         AND "status" = 'active' AND "payment_session_id" IS NOT NULL AND "expires_at" > now() + interval '2 minutes'
       ORDER BY "created_at" DESC
       LIMIT 1`,
      [inv.id, config.CASHFREE_ENV, inv.amount_due_paise]
    )

    let paymentOrderId: string
    let orderId: string
    if (existingOrders[0]) {
      paymentOrderId = existingOrders[0].id
      orderId = existingOrders[0].order_id
    } else {
      const profile = await loadUserProfile(ctx.user.id, ctx.user.name)
      orderId = `HB-${inv.invoice_number.replace(/[^A-Za-z0-9]/g, "")}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`
      const idempotencyKey = `cf-${inv.id}-${Math.floor(Date.now() / 60_000)}`
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000)
      // Return URL points to the Cashfree-approved main domain (https://hypebite.host/pay)
      const returnUrl = `${MAIN_CHECKOUT_ORIGIN}/pay?order_id={order_id}`
      const notifyUrl = `${config.canonicalAppUrl}/api/webhooks/cashfree`

      let cfOrder
      try {
        cfOrder = await createCashfreeOrder({
          orderId,
          amountPaise: inv.amount_due_paise,
          currency: "INR",
          idempotencyKey,
          customerId: ctx.user.id,
          customerName: inv.customer_name || ctx.user.name,
          customerEmail: inv.customer_email || ctx.user.email,
          customerPhone: profile.phoneNumber,
          returnUrl,
          notifyUrl,
          orderNote: `HypeBite ${inv.invoice_number}`,
          orderExpiryIso: expiresAt.toISOString(),
        })
      } catch (err) {
        console.error("[cashfree] handoff create order failed:", req.requestId, (err as Error).message)
        res.status(502).json({ error: "Could not start Cashfree checkout right now. Please try again.", code: "PROVIDER_ERROR" })
        return
      }
      if (!cfOrder.payment_session_id) {
        res.status(502).json({ error: "Payment session unavailable.", code: "PROVIDER_ERROR" })
        return
      }
      paymentOrderId = generateId()
      orderId = cfOrder.order_id
      await pool.query(
        `INSERT INTO "payment_orders" (
           "id", "invoice_id", "user_id", "provider", "environment", "order_id",
           "cf_order_id", "payment_session_id", "amount_paise", "currency",
           "status", "idempotency_key", "expires_at"
         ) VALUES ($1,$2,$3,'cashfree',$4,$5,$6,$7,$8,'INR','active',$9,$10)`,
        [
          paymentOrderId,
          inv.id,
          ctx.user.id,
          config.CASHFREE_ENV,
          orderId,
          cfOrder.cf_order_id != null ? String(cfOrder.cf_order_id) : null,
          cfOrder.payment_session_id,
          inv.amount_due_paise,
          idempotencyKey,
          expiresAt,
        ]
      )
    }

    // Issue single-use, 5-minute handoff token (only SHA-256 hash stored in PostgreSQL)
    const rawToken = crypto.randomBytes(32).toString("base64url")
    const tokenHash = sha256Hex(`checkout-handoff:${rawToken}`)
    const ipHash = getClientIp(req) ? sha256Hex(`${config.authSecret}:ip:${getClientIp(req)}`).slice(0, 32) : null
    await pool.query(
      `INSERT INTO "checkout_handoff_tokens" ("id", "token_hash", "invoice_id", "user_id", "payment_order_id", "environment", "expires_at", "ip_hash")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [generateId(), tokenHash, inv.id, ctx.user.id, paymentOrderId, config.CASHFREE_ENV, new Date(Date.now() + HANDOFF_TTL_MS), ipHash]
    )

    await recordAuditLog({
      userId: ctx.user.id,
      eventType: "billing.checkout_handoff_created",
      requestId: req.requestId,
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      metadata: { invoiceId: inv.id, orderId, environment: config.CASHFREE_ENV },
    })

    // Deliver raw token strictly via URL fragment (#) so it is never sent in HTTP requests, access logs, or Referer headers.
    res.setHeader("Cache-Control", "no-store, private, max-age=0")
    res.setHeader("Referrer-Policy", "no-referrer")
    res.status(201).json({
      checkoutUrl: `${MAIN_CHECKOUT_ORIGIN}/pay#${rawToken}`,
      orderId,
      environment: config.CASHFREE_ENV,
      expiresInSeconds: Math.round(HANDOFF_TTL_MS / 1000),
    })
  }
)

// POST /api/payments/checkout/exchange — single-use handoff token exchange (invoked via Vercel rewrite on hypebite.host)
paymentsRouter.post("/payments/checkout/exchange", handoffExchangeLimiter, async (req, res) => {
  res.setHeader("Cache-Control", "no-store, private, max-age=0")
  res.setHeader("Referrer-Policy", "no-referrer")
  const parsed = z.object({ token: z.string().trim().min(32).max(128) }).strict().safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid checkout token.", code: "INVALID_TOKEN" })
    return
  }

  const tokenHash = sha256Hex(`checkout-handoff:${parsed.data.token}`)
  const pool = getPool()

  // Atomically consume the single-use token (prevents replay & race conditions)
  const { rows } = await pool.query<{
    invoice_id: string
    payment_order_id: string
    invoice_number: string
    invoice_status: string
    product_kind: string
    plan_name: string
    location: string
    selection_json: Record<string, unknown> | null
    subtotal_paise: number
    discount_paise: number
    coupon_code: string | null
    amount_due_paise: number
    currency: string
    order_id: string
    payment_session_id: string | null
    environment: "sandbox" | "production"
    order_expires_at: Date
  }>(
    `WITH consumed AS (
       UPDATE "checkout_handoff_tokens"
       SET "consumed_at" = now()
       WHERE "token_hash" = $1 AND "consumed_at" IS NULL AND "expires_at" > now()
       RETURNING "invoice_id", "payment_order_id"
     )
     SELECT
       c."invoice_id", c."payment_order_id",
       i."invoice_number", i."status" AS invoice_status, i."product_kind", i."plan_name", i."location",
       i."selection_json", i."subtotal_paise", i."discount_paise", i."coupon_code", i."amount_due_paise", i."currency",
       po."order_id", po."payment_session_id", po."environment", po."expires_at" AS order_expires_at
     FROM consumed c
     JOIN "invoices" i ON i."id" = c."invoice_id"
     JOIN "payment_orders" po ON po."id" = c."payment_order_id"`,
    [tokenHash]
  )

  const row = rows[0]
  if (!row) {
    res.status(401).json({
      error: "This checkout link has expired or was already used. Return to billing and click Pay Now again.",
      code: "TOKEN_INVALID_OR_EXPIRED",
    })
    return
  }

  const returnToBillingUrl = `${config.canonicalAppUrl}/invoices/${encodeURIComponent(row.invoice_id)}`
  const statusToken = signStatusToken(row.order_id, row.invoice_id, Date.now() + STATUS_TOKEN_TTL_MS)

  res.json({
    invoiceNumber: row.invoice_number,
    invoiceStatus: row.invoice_status,
    productName:
      row.product_kind === "minecraft"
        ? "Minecraft Hosting"
        : row.product_kind === "hourly-lab"
          ? "Hourly Testing Lab"
          : row.product_kind === "discord-bot"
            ? "Discord Bot Hosting"
            : row.product_kind === "game"
              ? "Game Server Hosting"
              : row.plan_name,
    planName: row.plan_name,
    specs: extractSafeSpecs(row.selection_json, row.location),
    billingDuration: formatBillingDuration(row.selection_json),
    subtotalPaise: row.subtotal_paise,
    discountPaise: row.discount_paise,
    couponCode: row.coupon_code,
    amountDuePaise: row.amount_due_paise,
    currency: row.currency,
    orderId: row.order_id,
    paymentSessionId: row.invoice_status === "awaiting_payment" ? row.payment_session_id : null,
    environment: row.environment,
    expiresAt: row.order_expires_at,
    returnToBillingUrl,
    statusToken,
  })
})

// POST /api/payments/checkout/status — server-authoritative status check for hypebite.host/pay?order_id=...
paymentsRouter.post("/payments/checkout/status", handoffStatusLimiter, async (req, res) => {
  res.setHeader("Cache-Control", "no-store, private, max-age=0")
  res.setHeader("Referrer-Policy", "no-referrer")
  const parsed = z
    .object({
      orderId: z.string().trim().min(6).max(80).regex(/^[A-Za-z0-9\-_]+$/),
      statusToken: z.string().trim().max(200).optional(),
    })
    .strict()
    .safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid order reference.", code: "INVALID_ORDER_ID" })
    return
  }

  const pool = getPool()
  const { rows } = await pool.query<{
    order_id: string
    invoice_id: string
    invoice_number: string
    invoice_status: string
    order_status: string
    environment: "sandbox" | "production"
    amount_due_paise: number
    currency: string
  }>(
    `SELECT po."order_id", po."invoice_id", i."invoice_number", i."status" AS invoice_status,
            po."status" AS order_status, po."environment", i."amount_due_paise", i."currency"
     FROM "payment_orders" po
     JOIN "invoices" i ON i."id" = po."invoice_id"
     WHERE po."order_id" = $1
     LIMIT 1`,
    [parsed.data.orderId]
  )
  const row = rows[0]
  if (!row) {
    res.status(404).json({ error: "Payment order not found.", code: "ORDER_NOT_FOUND" })
    return
  }

  let invoiceStatus = row.invoice_status
  let paymentStatus = invoiceStatus === "paid" ? "success" : row.order_status

  // Reconcile server-side with Cashfree if invoice is still awaiting payment (never trusts URL parameters)
  if (invoiceStatus === "awaiting_payment" && isCashfreeActive() && row.environment === config.CASHFREE_ENV) {
    try {
      const cfPayments = await fetchCashfreeOrderPayments(row.order_id)
      for (const p of cfPayments) {
        if (!p.cf_payment_id || !p.payment_status) continue
        const result = await applyVerifiedCashfreePayment({
          orderId: row.order_id,
          providerPaymentId: String(p.cf_payment_id),
          paymentStatus: p.payment_status,
          paymentAmount: p.payment_amount,
          paymentCurrency: p.payment_currency,
          paymentGroup: p.payment_group,
          paymentTime: p.payment_time,
          paymentMessage: p.payment_message,
        })
        if (result.outcome === "paid") {
          invoiceStatus = "paid"
          paymentStatus = "success"
          break
        }
        if (result.outcome === "failed" || result.outcome === "user_dropped") {
          paymentStatus = result.outcome
        }
      }
    } catch {
      // Keep DB status if Cashfree is temporarily unreachable
    }
  }

  const hasValidStatusToken = verifyStatusToken(row.order_id, row.invoice_id, parsed.data.statusToken)
  res.json({
    orderId: row.order_id,
    invoiceStatus,
    paymentStatus,
    environment: row.environment,
    returnToBillingUrl: `${config.canonicalAppUrl}/invoices/${encodeURIComponent(row.invoice_id)}`,
    // Only include invoice details when caller presents the matching HMAC statusToken issued during exchange
    ...(hasValidStatusToken
      ? {
          invoiceNumber: row.invoice_number,
          amountDuePaise: row.amount_due_paise,
          currency: row.currency,
        }
      : {}),
  })
})
