import { Router } from "express"
import { z } from "zod"
import { config } from "../config.ts"
import { getPool } from "../db/pool.ts"
import { getInvoiceExpirationTtlMinutes } from "../jobs/pending-invoice-cleanup.ts"
import { syncPterodactylInfrastructure } from "../jobs/provisioning-worker.ts"
import { fetchCashfreeOrderPayments, isCashfreeActive } from "../lib/cashfree.ts"
import { callPteroBridge, isBridgeConfigured, type BridgeEggDetail } from "../lib/ptero-bridge.ts"
import { generateId, recordAuditLog } from "../lib/security.ts"
import { requireOnboardingComplete, requireOwner } from "../middleware/auth.ts"
import { applyVerifiedCashfreePayment } from "./payments.ts"

export const ownerOpsRouter = Router()
ownerOpsRouter.use(requireOnboardingComplete, requireOwner)

function csvEscape(val: unknown): string {
  const s = String(val ?? "")
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s
  return `"${safe.replace(/"/g, '""')}"`
}

// ---------- PHASE 2: LOCAL BRIDGE INFRASTRUCTURE DISCOVERY ----------

ownerOpsRouter.get("/infrastructure", async (_req, res) => {
  const pool = getPool()
  let bridgeHealth: Record<string, unknown> | null = null
  const bridgeOnline = isBridgeConfigured()
  if (bridgeOnline) {
    try {
      bridgeHealth = await callPteroBridge<Record<string, unknown>>("ping", {}, 5_000)
    } catch (err) {
      bridgeHealth = { ok: false, error: (err as Error).message }
    }
  }

  const [locations, nodes, eggs, mappings] = await Promise.all([
    pool.query(`SELECT * FROM "pterodactyl_locations_cache" ORDER BY "id"`),
    pool.query(`SELECT * FROM "pterodactyl_nodes_cache" ORDER BY "id"`),
    pool.query(`SELECT * FROM "pterodactyl_eggs_cache" ORDER BY "nest_id", "id"`),
    pool.query(`SELECT * FROM "pterodactyl_plan_mappings" ORDER BY "plan_id"`),
  ])

  res.json({
    bridge: {
      configured: bridgeOnline,
      online: Boolean(bridgeHealth?.ok),
      socket: config.PTERO_BRIDGE_SOCKET,
      health: bridgeHealth,
    },
    provisioningEnabled: config.PROVISIONING_ENABLED,
    locations: locations.rows,
    nodes: nodes.rows,
    eggs: eggs.rows,
    mappings: mappings.rows,
  })
})

ownerOpsRouter.post("/infrastructure/sync", async (req, res) => {
  try {
    const summary = await syncPterodactylInfrastructure()
    await recordAuditLog({
      actorUserId: req.authCtx!.user.id,
      eventType: "owner.infrastructure_synced",
      metadata: { ...summary },
    })
    res.json({ ok: true, summary })
  } catch (err) {
    res.status(503).json({ error: (err as Error).message, code: "BRIDGE_SYNC_FAILED" })
  }
})

ownerOpsRouter.get("/infrastructure/nests/:nestId/eggs/:eggId", async (req, res) => {
  const nestId = Number(req.params.nestId)
  const eggId = Number(req.params.eggId)
  if (!Number.isInteger(nestId) || !Number.isInteger(eggId) || nestId <= 0 || eggId <= 0) {
    res.status(400).json({ error: "Invalid nest/egg ID." })
    return
  }
  try {
    const data = await callPteroBridge<{ egg: BridgeEggDetail }>("eggs.get", { nestId, eggId })
    res.json(data)
  } catch (err) {
    res.status(503).json({ error: (err as Error).message, code: "BRIDGE_ERROR" })
  }
})

ownerOpsRouter.put("/infrastructure/mappings", async (req, res) => {
  const ctx = req.authCtx!
  const parsed = z
    .object({
      planId: z.string().trim().min(2).max(120),
      softwareKey: z.string().trim().min(2).max(40).default("paper"),
      nestId: z.number().int().positive(),
      eggId: z.number().int().positive(),
      eligibleLocationIds: z.record(z.string(), z.number().int().positive()).default({}),
      eligibleNodeIds: z.array(z.number().int().positive()).min(1),
      memoryMb: z.number().int().min(128).max(524288),
      cpuPercent: z.number().int().min(10).max(6400),
      diskMb: z.number().int().min(512).max(20000000),
      backups: z.number().int().min(0).max(50).default(2),
      databases: z.number().int().min(0).max(50).default(1),
      extraPorts: z.number().int().min(0).max(20).default(1),
      allocationStrategy: z.enum(["most_free_ram", "least_allocated", "round_robin"]).default("most_free_ram"),
      dockerImage: z.string().trim().max(300).default(""),
      startup: z.string().trim().max(1000).default(""),
      environmentJson: z.record(z.string(), z.string()).default({}),
      isAvailable: z.boolean().default(true),
    })
    .strict()
    .safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid plan mapping payload." })
    return
  }
  const d = parsed.data
  let eggName = ""
  let dockerImage = d.dockerImage
  let dockerImagesJson: Record<string, string> | string[] = {}
  let startup = d.startup
  let requiredEnv: string[] = []
  let verified = false

  if (isBridgeConfigured()) {
    try {
      const { egg } = await callPteroBridge<{ egg: BridgeEggDetail }>("eggs.get", { nestId: d.nestId, eggId: d.eggId })
      eggName = egg.name
      if (!dockerImage) dockerImage = egg.dockerImage
      dockerImagesJson = egg.dockerImages ?? {}
      if (!startup) startup = egg.startup
      requiredEnv = egg.variables.filter((v) => v.rules.includes("required")).map((v) => v.envVariable)
      verified = true
    } catch (err) {
      res.status(400).json({ error: `Bridge egg check failed: ${(err as Error).message}` })
      return
    }
  }

  const { rows } = await getPool().query(
    `INSERT INTO "pterodactyl_plan_mappings" (
       "id","plan_id","software_key","nest_id","egg_id","egg_name","docker_image","docker_images_json",
       "startup","environment_json","required_env_json","eligible_location_ids","eligible_node_ids",
       "allocation_strategy","memory_mb","cpu_percent","disk_mb","backups","databases","extra_ports",
       "is_available","verified","verified_at","verified_by_user_id","updated_at"
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10::jsonb,$11::jsonb,$12::jsonb,$13::int[],$14,$15,$16,$17,$18,$19,$20,$21,$22,CASE WHEN $22 THEN now() ELSE NULL END,$23,now())
     ON CONFLICT ("plan_id", "software_key") DO UPDATE SET
       "nest_id"=EXCLUDED."nest_id","egg_id"=EXCLUDED."egg_id","egg_name"=EXCLUDED."egg_name",
       "docker_image"=EXCLUDED."docker_image","docker_images_json"=EXCLUDED."docker_images_json",
       "startup"=EXCLUDED."startup","environment_json"=EXCLUDED."environment_json",
       "required_env_json"=EXCLUDED."required_env_json","eligible_location_ids"=EXCLUDED."eligible_location_ids",
       "eligible_node_ids"=EXCLUDED."eligible_node_ids","allocation_strategy"=EXCLUDED."allocation_strategy",
       "memory_mb"=EXCLUDED."memory_mb","cpu_percent"=EXCLUDED."cpu_percent","disk_mb"=EXCLUDED."disk_mb",
       "backups"=EXCLUDED."backups","databases"=EXCLUDED."databases","extra_ports"=EXCLUDED."extra_ports",
       "is_available"=EXCLUDED."is_available","verified"=EXCLUDED."verified",
       "verified_at"=EXCLUDED."verified_at","verified_by_user_id"=EXCLUDED."verified_by_user_id","updated_at"=now()
     RETURNING *`,
    [
      generateId(), d.planId, d.softwareKey, d.nestId, d.eggId, eggName, dockerImage,
      JSON.stringify(dockerImagesJson), startup, JSON.stringify(d.environmentJson),
      JSON.stringify(requiredEnv), JSON.stringify(d.eligibleLocationIds), d.eligibleNodeIds,
      d.allocationStrategy, d.memoryMb, d.cpuPercent, d.diskMb, d.backups, d.databases, d.extraPorts,
      d.isAvailable, verified, verified ? ctx.user.id : null,
    ]
  )
  await recordAuditLog({
    actorUserId: ctx.user.id,
    targetId: `${d.planId}:${d.softwareKey}`,
    eventType: "owner.infra_mapping_saved",
    metadata: { nestId: d.nestId, eggId: d.eggId, nodeIds: d.eligibleNodeIds, memoryMb: d.memoryMb, verified },
  })
  res.json({ mapping: rows[0] })
})

// ---------- PHASE 4: OWNER-CONFIGURABLE INVOICE EXPIRATION TTL ----------

ownerOpsRouter.get("/settings/invoice-expiration", async (_req, res) => {
  const ttlMinutes = await getInvoiceExpirationTtlMinutes()
  res.json({ ttlMinutes })
})

ownerOpsRouter.put("/settings/invoice-expiration", async (req, res) => {
  const parsed = z.object({ ttlMinutes: z.number().int().min(0).max(10080) }).strict().safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "ttlMinutes must be an integer between 0 and 10080." })
    return
  }
  await getPool().query(
    `INSERT INTO "owner_settings" ("key", "value_json", "updated_by_user_id", "updated_at")
     VALUES ('pending_invoice_ttl_minutes', $1::jsonb, $2, now())
     ON CONFLICT ("key") DO UPDATE SET
       "value_json" = EXCLUDED."value_json",
       "updated_by_user_id" = EXCLUDED."updated_by_user_id",
       "updated_at" = now()`,
    [JSON.stringify({ minutes: parsed.data.ttlMinutes }), req.authCtx!.user.id]
  )
  await recordAuditLog({
    actorUserId: req.authCtx!.user.id,
    eventType: "owner.invoice_expiration_updated",
    metadata: { ttlMinutes: parsed.data.ttlMinutes },
  })
  res.json({ ok: true, ttlMinutes: parsed.data.ttlMinutes })
})

// ---------- PHASE 6: OWNER PAYMENT CENTER ----------

ownerOpsRouter.get("/payment-center", async (req, res) => {
  const pool = getPool()
  const q = typeof req.query.q === "string" ? req.query.q.trim() : ""
  const envFilter = req.query.env === "production" || req.query.env === "sandbox" ? req.query.env : ""
  const statusFilter = typeof req.query.status === "string" ? req.query.status.trim() : ""

  const conds: string[] = []
  const params: unknown[] = []
  if (envFilter) {
    params.push(envFilter)
    conds.push(`p."environment" = $${params.length}`)
  }
  if (statusFilter) {
    params.push(statusFilter)
    conds.push(`p."status" = $${params.length}`)
  }
  if (q) {
    params.push(`%${q}%`)
    conds.push(`(i."invoice_number" ILIKE $${params.length} OR u."email" ILIKE $${params.length} OR p."provider_payment_id" ILIKE $${params.length})`)
  }
  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : ""

  const [metricsRes, refundsRes, couponsRes, txRes, webhooksRes, exceptionsRes, expiredInvRes, ttlMinutes] =
    await Promise.all([
      pool.query<{
        total_revenue_paise: string
        today_revenue_paise: string
        monthly_revenue_paise: string
        success_count: string
        failed_count: string
        flagged_count: string
      }>(
        `SELECT
           COALESCE(SUM("amount_paise") FILTER (WHERE "status" = 'success' AND "environment" = 'production'), 0)::text AS total_revenue_paise,
           COALESCE(SUM("amount_paise") FILTER (WHERE "status" = 'success' AND "environment" = 'production' AND "paid_at" >= date_trunc('day', now())), 0)::text AS today_revenue_paise,
           COALESCE(SUM("amount_paise") FILTER (WHERE "status" = 'success' AND "environment" = 'production' AND "paid_at" >= date_trunc('month', now())), 0)::text AS monthly_revenue_paise,
           count(*) FILTER (WHERE "status" = 'success')::text AS success_count,
           count(*) FILTER (WHERE "status" IN ('failed','user_dropped'))::text AS failed_count,
           count(*) FILTER (WHERE "flagged_for_review" = true)::text AS flagged_count
         FROM "payments"`
      ),
      pool.query<{ refund_total_paise: string; refund_count: string }>(
        `SELECT COALESCE(SUM("amount_paise"), 0)::text AS refund_total_paise, count(*)::text AS refund_count FROM "refunds"`
      ),
      pool.query<{ discount_total_paise: string }>(
        `SELECT COALESCE(SUM("discount_paise"), 0)::text AS discount_total_paise FROM "coupon_redemptions" WHERE "status" = 'consumed'`
      ),
      pool.query(
        `SELECT p."id", p."provider_payment_id", p."environment", p."amount_paise", p."currency", p."status",
                p."payment_method", p."flagged_for_review", p."flag_reason", p."paid_at", p."created_at",
                i."invoice_number", i."plan_name", u."email" AS customer_email, po."order_id"
         FROM "payments" p
         JOIN "invoices" i ON i."id" = p."invoice_id"
         JOIN "user" u ON u."id" = p."user_id"
         LEFT JOIN "payment_orders" po ON po."id" = p."payment_order_id"
         ${where}
         ORDER BY p."created_at" DESC LIMIT 50`,
        params
      ),
      pool.query(
        `SELECT "id","event_type","environment","order_id","signature_valid","outcome","error_message","processed_at","created_at"
         FROM "webhook_events" ORDER BY "created_at" DESC LIMIT 40`
      ),
      pool.query(
        `SELECT p."id", p."provider_payment_id", p."environment", p."amount_paise", p."flag_reason", p."created_at",
                i."invoice_number", i."status" AS invoice_status
         FROM "payments" p
         JOIN "invoices" i ON i."id" = p."invoice_id"
         WHERE p."flagged_for_review" = true
         ORDER BY p."created_at" DESC LIMIT 25`
      ),
      pool.query<{ pending_orders: string; expired_invoices: string }>(
        `SELECT
           (SELECT count(*)::text FROM "payment_orders" WHERE "status" IN ('created','active')) AS pending_orders,
           (SELECT count(*)::text FROM "invoices" WHERE "status" = 'expired') AS expired_invoices`
      ),
      getInvoiceExpirationTtlMinutes(),
    ])

  const m = metricsRes.rows[0]
  res.json({
    gateway: {
      provider: "cashfree",
      mode: config.CASHFREE_ENV,
      apiVersion: config.CASHFREE_API_VERSION,
      credentialsSet: Boolean(config.CASHFREE_CLIENT_ID && config.CASHFREE_CLIENT_SECRET),
      liveLatchEnabled: config.CASHFREE_LIVE_ENABLED,
      autoDebitEnabled: config.CASHFREE_AUTODEBIT_ENABLED,
      active: isCashfreeActive(),
      webhookUrl: `${config.canonicalAppUrl}/api/webhooks/cashfree`,
    },
    invoiceExpirationTtlMinutes: ttlMinutes,
    metrics: {
      totalRevenuePaise: Number(m?.total_revenue_paise ?? 0),
      todayRevenuePaise: Number(m?.today_revenue_paise ?? 0),
      monthlyRevenuePaise: Number(m?.monthly_revenue_paise ?? 0),
      successCount: Number(m?.success_count ?? 0),
      failedCount: Number(m?.failed_count ?? 0),
      pendingOrdersCount: Number(expiredInvRes.rows[0]?.pending_orders ?? 0),
      expiredInvoicesCount: Number(expiredInvRes.rows[0]?.expired_invoices ?? 0),
      refundCount: Number(refundsRes.rows[0]?.refund_count ?? 0),
      refundTotalPaise: Number(refundsRes.rows[0]?.refund_total_paise ?? 0),
      couponDiscountPaise: Number(couponsRes.rows[0]?.discount_total_paise ?? 0),
      flaggedCount: Number(m?.flagged_count ?? 0),
    },
    transactions: txRes.rows,
    webhooks: webhooksRes.rows,
    exceptions: exceptionsRes.rows,
  })
})

ownerOpsRouter.get("/payment-center/export.csv", async (req, res) => {
  const { rows } = await getPool().query(
    `SELECT p."created_at", i."invoice_number", u."email", p."provider_payment_id", p."environment",
            p."status", p."amount_paise", p."currency", p."payment_method", p."flagged_for_review"
     FROM "payments" p
     JOIN "invoices" i ON i."id" = p."invoice_id"
     JOIN "user" u ON u."id" = p."user_id"
     ORDER BY p."created_at" DESC LIMIT 1000`
  )
  const header = "Date,Invoice,CustomerEmail,ProviderPaymentId,Environment,Status,AmountINR,Currency,Method,Flagged"
  const lines = rows.map((r) =>
    [
      csvEscape(new Date(r.created_at).toISOString()),
      csvEscape(r.invoice_number),
      csvEscape(r.email),
      csvEscape(r.provider_payment_id),
      csvEscape(r.environment),
      csvEscape(r.status),
      csvEscape((Number(r.amount_paise) / 100).toFixed(2)),
      csvEscape(r.currency),
      csvEscape(r.payment_method ?? ""),
      csvEscape(r.flagged_for_review ? "yes" : "no"),
    ].join(",")
  )
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, eventType: "owner.payments_csv_exported", metadata: { rows: rows.length } })
  res.setHeader("Content-Type", "text/csv; charset=utf-8")
  res.setHeader("Content-Disposition", `attachment; filename="hypebite-payments-${new Date().toISOString().slice(0, 10)}.csv"`)
  res.send([header, ...lines].join("\n"))
})

ownerOpsRouter.post("/payment-center/orders/:orderId/reconcile", async (req, res) => {
  const orderId = String(req.params.orderId ?? "").trim()
  if (!isCashfreeActive()) {
    res.status(503).json({ error: "Cashfree is not active." })
    return
  }
  try {
    const cfPayments = await fetchCashfreeOrderPayments(orderId)
    const outcomes: string[] = []
    for (const p of cfPayments) {
      if (!p.cf_payment_id || !p.payment_status) continue
      const out = await applyVerifiedCashfreePayment({
        orderId,
        providerPaymentId: String(p.cf_payment_id),
        paymentStatus: p.payment_status,
        paymentAmount: p.payment_amount,
        paymentCurrency: p.payment_currency,
        paymentGroup: p.payment_group,
        paymentTime: p.payment_time,
        paymentMessage: p.payment_message,
      })
      outcomes.push(out.outcome)
    }
    res.json({ ok: true, orderId, outcomes })
  } catch (err) {
    res.status(502).json({ error: (err as Error).message })
  }
})
