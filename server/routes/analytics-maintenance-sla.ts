import { Router } from "express"
import { z } from "zod"
import { getPool, withTransaction } from "../db/pool.ts"
import { creditWallet } from "../lib/automation.ts"
import { CACHE_TTLS, cacheAside } from "../lib/redis-cache.ts"
import { generateId, recordAuditLog } from "../lib/security.ts"
import { requireAuth, requireOnboardingComplete, requireOwner } from "../middleware/auth.ts"

export const publicMaintRouter = Router()
export const adminAnalyticsMaintSlaRouter = Router()

// =========================================================
// PUBLIC MAINTENANCE STATUS (never blocks webhooks/workers)
// =========================================================

publicMaintRouter.get("/maintenance/status", async (_req, res) => {
  const { data, cacheStatus } = await cacheAside("website:maintenance", CACHE_TTLS.publicStats, async () => {
    const pool = getPool()
    const [stateRes, winRes] = await Promise.all([
      pool.query(`SELECT "global_enabled","title","message","estimated_end_at","updated_at" FROM "maintenance_state" WHERE "id" = 'default' LIMIT 1`),
      pool.query(
        `SELECT "id","title","description","location","scope","affected_categories","starts_at","ends_at","estimated_completion_at","status"
         FROM "maintenance_windows"
         WHERE "status" IN ('scheduled','active') AND "ends_at" >= now()
         ORDER BY "starts_at" ASC LIMIT 20`
      ),
    ])
    return {
      global: stateRes.rows[0] ?? { global_enabled: false, title: "Scheduled Maintenance", message: "", estimated_end_at: null },
      windows: winRes.rows,
    }
  })
  res.setHeader("X-Cache", cacheStatus)
  res.setHeader("Cache-Control", "public, max-age=30")
  res.json(data)
})

adminAnalyticsMaintSlaRouter.use(requireOnboardingComplete, requireOwner)

// =========================================================
// PHASE 3: ADVANCED ANALYTICS & OPERATING EXPENSES
// =========================================================

adminAnalyticsMaintSlaRouter.get("/analytics/full", async (req, res) => {
  const days = Math.max(1, Math.min(365, Number(req.query.days ?? 30) || 30))
  const { data, cacheStatus } = await cacheAside(`analytics:full:${days}`, CACHE_TTLS.adminAnalytics, async () => {
    const pool = getPool()
    const [revRes, prevRevRes, expRes, custRes, svcRes, topPlansRes, catRevRes, feesRes] = await Promise.all([
      pool.query(
        `SELECT
           COALESCE(SUM("amount_due_paise"), 0)::bigint AS gross_paise,
           COUNT(*)::int AS paid_invoices
         FROM "invoices"
         WHERE "status" = 'paid' AND COALESCE("paid_at","updated_at") >= now() - ($1::int * interval '1 day')`,
        [days]
      ),
      pool.query(
        `SELECT COALESCE(SUM("amount_due_paise"), 0)::bigint AS prev_gross_paise
         FROM "invoices"
         WHERE "status" = 'paid'
           AND COALESCE("paid_at","updated_at") >= now() - ($1::int * 2 * interval '1 day')
           AND COALESCE("paid_at","updated_at") < now() - ($1::int * interval '1 day')`,
        [days]
      ),
      pool.query(
        `SELECT
           COALESCE(SUM(CASE
             WHEN "recurring" AND "billing_cycle" = 'yearly' THEN ("amount_paise" * $1::numeric / 365)::bigint
             WHEN "recurring" AND "billing_cycle" = 'weekly' THEN ("amount_paise" * $1::numeric / 7)::bigint
             WHEN "recurring" THEN ("amount_paise" * $1::numeric / 30)::bigint
             WHEN "incurred_at" >= now() - ($1::int * interval '1 day') THEN "amount_paise"
             ELSE 0 END), 0)::bigint AS expenses_paise
         FROM "operating_expenses"`,
        [days]
      ),
      pool.query(
        `SELECT
           COUNT(*)::int AS total_customers,
           COUNT(*) FILTER (WHERE "createdAt" >= now() - ($1::int * interval '1 day'))::int AS new_customers,
           (SELECT COUNT(DISTINCT "user_id")::int FROM "services" WHERE "status" = 'active') AS active_customers,
           (SELECT COUNT(*)::int FROM (SELECT "user_id" FROM "invoices" WHERE "status" = 'paid' GROUP BY "user_id" HAVING COUNT(*) > 1) t) AS returning_customers,
           (SELECT COUNT(*)::int FROM "invoices" WHERE "status" = 'refunded') AS refunded_count,
           (SELECT COALESCE(SUM("amount_due_paise"), 0)::bigint FROM "invoices" WHERE "status" = 'refunded') AS refunded_paise,
           (SELECT COALESCE(SUM("amount_due_paise"), 0)::bigint FROM "invoices" WHERE "status" = 'awaiting_payment') AS outstanding_paise
         FROM "user"`,
        [days]
      ),
      pool.query(
        `SELECT
           COUNT(*) FILTER (WHERE "status" = 'active')::int AS active_services,
           COUNT(*) FILTER (WHERE "status" = 'suspended')::int AS suspended_services,
           COUNT(*) FILTER (WHERE "billing_status" = 'expired')::int AS expired_services,
           COALESCE(SUM(CASE
             WHEN "status" = 'active' AND "is_complimentary" = false AND "renewal_price_paise" > 0 THEN
               CASE WHEN "billing_cycle" = 'yearly' THEN "renewal_price_paise" / 12
                    WHEN "billing_cycle" = 'weekly' THEN "renewal_price_paise" * 4
                    ELSE "renewal_price_paise" END
             ELSE 0 END), 0)::bigint AS mrr_paise
         FROM "services"`
      ),
      pool.query(
        `SELECT COALESCE("plan_id",'unknown') AS plan_id, COALESCE("plan_name",'Plan') AS plan_name,
                COUNT(*)::int AS sales, COALESCE(SUM("amount_due_paise"), 0)::bigint AS revenue_paise
         FROM "invoices" WHERE "status" = 'paid'
         GROUP BY 1, 2 ORDER BY revenue_paise DESC LIMIT 8`
      ),
      pool.query(
        `SELECT COALESCE("product_kind",'other') AS category,
                COUNT(*)::int AS sales, COALESCE(SUM("amount_due_paise"), 0)::bigint AS revenue_paise
         FROM "invoices" WHERE "status" = 'paid'
         GROUP BY 1 ORDER BY revenue_paise DESC`
      ),
      pool.query(
        `SELECT COALESCE(SUM("fees_paise"), 0)::bigint AS fees_paise
         FROM "invoices" WHERE "status" = 'paid' AND COALESCE("paid_at","updated_at") >= now() - ($1::int * interval '1 day')`,
        [days]
      ),
    ])

    const grossPaise = Number(revRes.rows[0]?.gross_paise ?? 0)
    const prevGrossPaise = Number(prevRevRes.rows[0]?.prev_gross_paise ?? 0)
    const expensesPaise = Number(expRes.rows[0]?.expenses_paise ?? 0)
    const feesPaise = Number(feesRes.rows[0]?.fees_paise ?? 0)
    const refundedPaise = Number(custRes.rows[0]?.refunded_paise ?? 0)
    const netPaise = grossPaise - feesPaise - refundedPaise
    const profitPaise = netPaise - expensesPaise
    const mrrPaise = Number(svcRes.rows[0]?.mrr_paise ?? 0)
    const arrPaise = mrrPaise * 12
    const totalCustomers = Math.max(1, Number(custRes.rows[0]?.total_customers ?? 0))

    return {
      rangeDays: days,
      financial: {
        grossRevenuePaise: grossPaise,
        prevPeriodGrossPaise: prevGrossPaise,
        gatewayFeesPaise: feesPaise,
        refundedPaise,
        netRevenuePaise: netPaise,
        expensesPaise,
        profitPaise,
        profitMarginPct: netPaise > 0 ? Number(((profitPaise / netPaise) * 100).toFixed(1)) : 0,
        mrrPaise,
        arrPaise,
        forecastNextMonthPaise: mrrPaise,
        forecastIsEstimate: true,
        arpuPaise: Math.round(grossPaise / totalCustomers),
        outstandingPaise: Number(custRes.rows[0]?.outstanding_paise ?? 0),
        paidInvoices: Number(revRes.rows[0]?.paid_invoices ?? 0),
      },
      customers: {
        total: Number(custRes.rows[0]?.total_customers ?? 0),
        newInPeriod: Number(custRes.rows[0]?.new_customers ?? 0),
        active: Number(custRes.rows[0]?.active_customers ?? 0),
        returning: Number(custRes.rows[0]?.returning_customers ?? 0),
      },
      hosting: {
        activeServices: Number(svcRes.rows[0]?.active_services ?? 0),
        suspendedServices: Number(svcRes.rows[0]?.suspended_services ?? 0),
        expiredServices: Number(svcRes.rows[0]?.expired_services ?? 0),
        topPlans: topPlansRes.rows.map((r) => ({ ...r, revenue_paise: Number(r.revenue_paise) })),
        byCategory: catRevRes.rows.map((r) => ({ ...r, revenue_paise: Number(r.revenue_paise) })),
      },
    }
  })

  res.setHeader("X-Cache", cacheStatus)
  res.json(data)
})

adminAnalyticsMaintSlaRouter.get("/expenses", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "operating_expenses" ORDER BY "incurred_at" DESC LIMIT 200`)
  res.json({ items: rows.map((r) => ({ ...r, amount_paise: Number(r.amount_paise) })) })
})

adminAnalyticsMaintSlaRouter.post("/expenses", async (req, res) => {
  const parsed = z.object({
    category: z.string().trim().min(2).max(60),
    title: z.string().trim().min(2).max(120),
    amountPaise: z.number().int().min(0).max(500_000_000),
    recurring: z.boolean().default(false),
    billingCycle: z.enum(["one_time", "weekly", "monthly", "yearly"]).default("monthly"),
    notes: z.string().trim().max(400).default(""),
  }).safeParse(req.body ?? {})
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid expense." }); return }
  const d = parsed.data
  const { rows } = await getPool().query(
    `INSERT INTO "operating_expenses" ("id","category","title","amount_paise","recurring","billing_cycle","notes","created_by_user_id")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [generateId(), d.category, d.title, d.amountPaise, d.recurring, d.billingCycle, d.notes, req.authCtx!.user.id]
  )
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, eventType: "owner.expense_recorded", targetId: String(rows[0].id), metadata: { amountPaise: d.amountPaise, category: d.category } })
  res.status(201).json({ expense: { ...rows[0], amount_paise: Number(rows[0].amount_paise) } })
})

adminAnalyticsMaintSlaRouter.delete("/expenses/:id", async (req, res) => {
  await getPool().query(`DELETE FROM "operating_expenses" WHERE "id" = $1`, [req.params.id])
  res.json({ ok: true })
})

adminAnalyticsMaintSlaRouter.get("/analytics/export.csv", async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT "invoice_number","product_kind","plan_name","amount_due_paise","fees_paise","status","created_at"
     FROM "invoices" ORDER BY "created_at" DESC LIMIT 500`
  )
  const header = "invoice_number,category,plan,amount_inr,fees_inr,status,created_at"
  const lines = rows.map((r) => [
    r.invoice_number, r.product_kind, `"${String(r.plan_name ?? "").replace(/"/g, '""')}"`,
    (Number(r.amount_due_paise) / 100).toFixed(2), (Number(r.fees_paise) / 100).toFixed(2), r.status, new Date(r.created_at).toISOString(),
  ].join(","))
  res.setHeader("Content-Type", "text/csv; charset=utf-8")
  res.setHeader("Content-Disposition", `attachment; filename="hypebite-analytics.csv"`)
  res.send([header, ...lines].join("\n"))
})

// =========================================================
// PHASE 4: MAINTENANCE MODE
// =========================================================

adminAnalyticsMaintSlaRouter.get("/maintenance", async (_req, res) => {
  const pool = getPool()
  const [stateRes, winRes] = await Promise.all([
    pool.query(`SELECT * FROM "maintenance_state" WHERE "id" = 'default' LIMIT 1`),
    pool.query(`SELECT * FROM "maintenance_windows" ORDER BY "starts_at" DESC LIMIT 60`),
  ])
  res.json({ state: stateRes.rows[0] ?? null, windows: winRes.rows })
})

adminAnalyticsMaintSlaRouter.put("/maintenance/state", async (req, res) => {
  const parsed = z.object({
    globalEnabled: z.boolean(),
    title: z.string().trim().min(2).max(120),
    message: z.string().trim().min(4).max(600),
    estimatedEndAt: z.string().nullable().optional(),
    staffBypassEnabled: z.boolean().default(true),
  }).safeParse(req.body ?? {})
  if (!parsed.success) { res.status(400).json({ error: "Invalid maintenance configuration." }); return }
  const d = parsed.data
  await getPool().query(
    `INSERT INTO "maintenance_state" ("id","global_enabled","title","message","estimated_end_at","staff_bypass_enabled","updated_by_user_id","updated_at")
     VALUES ('default',$1,$2,$3,$4,$5,$6,now())
     ON CONFLICT ("id") DO UPDATE SET
       "global_enabled"=EXCLUDED."global_enabled","title"=EXCLUDED."title","message"=EXCLUDED."message",
       "estimated_end_at"=EXCLUDED."estimated_end_at","staff_bypass_enabled"=EXCLUDED."staff_bypass_enabled",
       "updated_by_user_id"=EXCLUDED."updated_by_user_id","updated_at"=now()`,
    [d.globalEnabled, d.title, d.message, d.estimatedEndAt || null, d.staffBypassEnabled, req.authCtx!.user.id]
  )
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, eventType: d.globalEnabled ? "owner.maintenance_enabled" : "owner.maintenance_disabled", metadata: { title: d.title } })
  res.json({ ok: true })
})

adminAnalyticsMaintSlaRouter.post("/maintenance/windows", async (req, res) => {
  const parsed = z.object({
    title: z.string().trim().min(2).max(120),
    description: z.string().trim().max(500).default(""),
    location: z.string().trim().default("all"),
    scope: z.enum(["global", "partial"]).default("partial"),
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
  }).safeParse(req.body ?? {})
  if (!parsed.success) { res.status(400).json({ error: "Provide valid title and ISO timestamps." }); return }
  const d = parsed.data
  const { rows } = await getPool().query(
    `INSERT INTO "maintenance_windows" ("id","title","description","location","scope","starts_at","ends_at","estimated_completion_at","status","created_by_user_id")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$7,'scheduled',$8) RETURNING *`,
    [generateId(), d.title, d.description, d.location, d.scope, d.startsAt, d.endsAt, req.authCtx!.user.id]
  )
  res.status(201).json({ window: rows[0] })
})

adminAnalyticsMaintSlaRouter.put("/maintenance/windows/:id/status", async (req, res) => {
  const parsed = z.object({ status: z.enum(["scheduled", "active", "completed", "cancelled"]) }).safeParse(req.body ?? {})
  if (!parsed.success) { res.status(400).json({ error: "Invalid status." }); return }
  await getPool().query(`UPDATE "maintenance_windows" SET "status" = $2, "updated_at" = now() WHERE "id" = $1`, [req.params.id, parsed.data.status])
  res.json({ ok: true })
})

// =========================================================
// PHASE 5: AUTOMATIC SLA COMPENSATION (OFF by default)
// =========================================================

adminAnalyticsMaintSlaRouter.get("/sla", async (_req, res) => {
  const pool = getPool()
  const [settingsRes, eventsRes, claimsRes] = await Promise.all([
    pool.query(`SELECT * FROM "sla_settings" WHERE "id" = 'default' LIMIT 1`),
    pool.query(`SELECT * FROM "sla_downtime_events" ORDER BY "started_at" DESC LIMIT 50`),
    pool.query(
      `SELECT c.*, s."service_name", u."email" AS customer_email
       FROM "sla_compensation_claims" c
       JOIN "services" s ON s."id" = c."service_id"
       JOIN "user" u ON u."id" = c."user_id"
       ORDER BY c."created_at" DESC LIMIT 80`
    ),
  ])
  res.json({ settings: settingsRes.rows[0] ?? null, events: eventsRes.rows, claims: claimsRes.rows })
})

adminAnalyticsMaintSlaRouter.put("/sla/settings", async (req, res) => {
  const parsed = z.object({
    autoPayoutEnabled: z.boolean().default(false),
    targetUptimePct: z.number().min(90).max(100).default(99.9),
    maxCreditPct: z.number().int().min(0).max(100).default(30),
    compensationMethod: z.enum(["wallet_credit", "service_extension"]).default("wallet_credit"),
    excludeScheduledMaintenance: z.boolean().default(true),
    excludeCustomerCaused: z.boolean().default(true),
  }).safeParse(req.body ?? {})
  if (!parsed.success) { res.status(400).json({ error: "Invalid SLA settings." }); return }
  const d = parsed.data
  await getPool().query(
    `UPDATE "sla_settings" SET "auto_payout_enabled"=$1,"target_uptime_pct"=$2,"max_credit_pct"=$3,"compensation_method"=$4,"exclude_scheduled_maintenance"=$5,"exclude_customer_caused"=$6,"updated_by_user_id"=$7,"updated_at"=now() WHERE "id"='default'`,
    [d.autoPayoutEnabled, d.targetUptimePct, d.maxCreditPct, d.compensationMethod, d.excludeScheduledMaintenance, d.excludeCustomerCaused, req.authCtx!.user.id]
  )
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, eventType: "owner.sla_settings_updated", metadata: d })
  res.json({ ok: true })
})

adminAnalyticsMaintSlaRouter.post("/sla/events", async (req, res) => {
  const parsed = z.object({
    nodeId: z.number().int().positive().nullable().optional(),
    serviceId: z.string().nullable().optional(),
    cause: z.enum(["infrastructure", "network", "scheduled_maintenance", "customer_caused"]).default("infrastructure"),
    startedAt: z.string().datetime(),
    endedAt: z.string().datetime(),
    verified: z.boolean().default(false),
    summary: z.string().trim().min(3).max(300),
  }).safeParse(req.body ?? {})
  if (!parsed.success) { res.status(400).json({ error: "Provide valid downtime event timestamps and summary." }); return }
  const d = parsed.data
  const { rows } = await getPool().query(
    `INSERT INTO "sla_downtime_events" ("id","node_id","service_id","cause","started_at","ended_at","verified","summary","created_by_user_id")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [generateId(), d.nodeId ?? null, d.serviceId ?? null, d.cause, d.startedAt, d.endedAt, d.verified, d.summary, req.authCtx!.user.id]
  )
  res.status(201).json({ event: rows[0] })
})

adminAnalyticsMaintSlaRouter.post("/sla/claims/:id/approve", async (req, res) => {
  const actorId = req.authCtx!.user.id
  const out = await withTransaction(async (client) => {
    const { rows } = await client.query<{ id: string; user_id: string; service_id: string; credit_paise: number; status: string }>(
      `SELECT * FROM "sla_compensation_claims" WHERE "id" = $1 FOR UPDATE`, [req.params.id]
    )
    const c = rows[0]
    if (!c) return { ok: false, error: "Claim not found." }
    if (c.status === "paid") return { ok: true, duplicate: true }
    const cred = await creditWallet(client, {
      userId: c.user_id,
      amountPaise: c.credit_paise,
      kind: "refund",
      referenceId: `sla:${c.id}`,
      description: `SLA downtime compensation (${c.id.slice(0, 8)})`,
      actorUserId: actorId,
      reason: "Approved SLA compensation claim",
    })
    await client.query(`UPDATE "sla_compensation_claims" SET "status"='paid',"wallet_tx_id"=$2,"reviewed_by_user_id"=$3,"reviewed_at"=now() WHERE "id"=$1`, [c.id, cred.transactionId, actorId])
    return { ok: true, walletTxId: cred.transactionId }
  })
  res.status(out.ok ? 200 : 400).json(out)
})

adminAnalyticsMaintSlaRouter.post("/sla/claims/:id/reject", async (req, res) => {
  await getPool().query(`UPDATE "sla_compensation_claims" SET "status"='rejected',"reviewed_by_user_id"=$2,"reviewed_at"=now() WHERE "id"=$1 AND "status"='pending_approval'`, [req.params.id, req.authCtx!.user.id])
  res.json({ ok: true })
})
