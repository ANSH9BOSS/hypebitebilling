import fs from "node:fs"
import { Router } from "express"
import { z } from "zod"
import { config } from "../config.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import { runPaymentReconciliationSweep } from "../jobs/payment-reconciler.ts"
import { getCacheMetrics, invalidateCachePrefix } from "../lib/redis-cache.ts"
import { generateId, recordAuditLog } from "../lib/security.ts"
import { requireOnboardingComplete, requireOwner, requireRecentAuth } from "../middleware/auth.ts"

export const opsReadinessRouter = Router()
opsReadinessRouter.use(requireOnboardingComplete, requireOwner)

// =========================================================
// PHASE 1: BACKUP & DISASTER RECOVERY DASHBOARD
// =========================================================

opsReadinessRouter.get("/cache/metrics", (_req, res) => {
  res.json(getCacheMetrics())
})

opsReadinessRouter.post("/cache/invalidate", async (req, res) => {
  const prefix = typeof req.body?.prefix === "string" ? req.body.prefix.trim() : ""
  const allowed = new Set(["website:", "catalog:", "kb:", "node:", "analytics:"])
  const targets = prefix && allowed.has(prefix) ? [prefix] : Array.from(allowed)
  let deleted = 0
  for (const t of targets) {
    deleted += await invalidateCachePrefix(t)
  }
  res.json({ ok: true, clearedPrefixes: targets, deletedKeys: deleted })
})

opsReadinessRouter.get("/backups/full", async (_req, res) => {
  const pool = getPool()
  const [settingsRes, runsRes, drRes, failedRes] = await Promise.all([
    pool.query(`SELECT * FROM "backup_settings" WHERE "id" = 'default' LIMIT 1`),
    pool.query(
      `SELECT "id","tier","filename","encrypted","size_bytes","sha256","status","offsite_status","error_message","duration_ms","started_at","completed_at","verified_at","expires_at"
       FROM "backup_runs" WHERE "tier" <> 'secrets' ORDER BY "started_at" DESC LIMIT 50`
    ),
    pool.query(
      `SELECT * FROM "dr_recovery_tests" ORDER BY "started_at" DESC LIMIT 20`
    ),
    pool.query(
      `SELECT "id","tier","filename","status","error_message","started_at"
       FROM "backup_runs" WHERE "status" IN ('failed','corrupted') ORDER BY "started_at" DESC LIMIT 20`
    ),
  ])

  const lastSuccess = runsRes.rows.find(
    (r) => (r.status === "verified" || r.status === "success") && ["6h", "daily", "weekly", "monthly", "manual"].includes(String(r.tier))
  ) ?? null
  const settings = settingsRes.rows[0] ?? {
    keep_6h_hours: 48,
    keep_daily_days: 14,
    keep_weekly_weeks: 8,
    keep_monthly_months: 12,
    low_disk_threshold_pct: 85,
    missed_backup_alert_hours: 8,
    offsite_enabled: false,
    offsite_remote: "",
    auto_weekly_dr_test: true,
    estimated_rto_seconds: 300,
    discord_alerts_enabled: true,
  }

  // Next scheduled 6h UTC boundary (00:00, 06:00, 12:00, 18:00)
  const now = new Date()
  const nextUtcHour = (Math.floor(now.getUTCHours() / 6) + 1) * 6
  const nextScheduled = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), nextUtcHour, 0, 0))

  // Disk stats (safe statfs without invoking shell)
  let diskUsedPct = 0
  let diskFreeBytes = 0
  let diskTotalBytes = 0
  try {
    const st = fs.statfsSync("/")
    diskTotalBytes = Number(st.bsize) * Number(st.blocks)
    diskFreeBytes = Number(st.bsize) * Number(st.bavail)
    diskUsedPct = diskTotalBytes > 0 ? Math.round(((diskTotalBytes - diskFreeBytes) / diskTotalBytes) * 100) : 0
  } catch {
    // Ignore on non-POSIX dev platforms
  }

  const totalBackupBytes = runsRes.rows
    .filter((r) => r.status === "verified" || r.status === "success")
    .reduce((acc, r) => acc + Number(r.size_bytes ?? 0), 0)

  const missedHrs = Number(settings.missed_backup_alert_hours ?? 8)
  const lastAgeHours = lastSuccess?.completed_at
    ? (Date.now() - new Date(String(lastSuccess.completed_at)).getTime()) / 3_600_000
    : Infinity
  const health =
    failedRes.rows.some((r) => r.status === "corrupted")
      ? "corrupted"
      : !lastSuccess
        ? "missing"
        : lastAgeHours > missedHrs
          ? "stale"
          : diskUsedPct >= Number(settings.low_disk_threshold_pct ?? 85)
            ? "low_disk"
            : "healthy"

  res.json({
    health,
    lastSuccessfulBackup: lastSuccess,
    nextScheduledAt: nextScheduled.toISOString(),
    totalBackupBytes,
    disk: { totalBytes: diskTotalBytes, freeBytes: diskFreeBytes, usedPct: diskUsedPct },
    discordWebhookConfigured: Boolean(process.env.BACKUP_DISCORD_WEBHOOK_URL),
    settings,
    runs: runsRes.rows,
    recoveryTests: drRes.rows,
    failedLogs: failedRes.rows,
  })
})

opsReadinessRouter.put("/backups/settings", async (req, res) => {
  const parsed = z.object({
    keep_6h_hours: z.number().int().min(6).max(720),
    keep_daily_days: z.number().int().min(1).max(365),
    keep_weekly_weeks: z.number().int().min(1).max(104),
    keep_monthly_months: z.number().int().min(1).max(60),
    low_disk_threshold_pct: z.number().int().min(50).max(98),
    missed_backup_alert_hours: z.number().int().min(2).max(72),
    offsite_enabled: z.boolean(),
    offsite_remote: z.string().trim().max(200),
    auto_weekly_dr_test: z.boolean(),
    discord_alerts_enabled: z.boolean(),
  }).safeParse(req.body ?? {})
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid backup retention settings." })
    return
  }
  const d = parsed.data
  await getPool().query(
    `UPDATE "backup_settings"
     SET "keep_6h_hours"=$1,"keep_daily_days"=$2,"keep_weekly_weeks"=$3,"keep_monthly_months"=$4,
         "low_disk_threshold_pct"=$5,"missed_backup_alert_hours"=$6,"offsite_enabled"=$7,
         "offsite_remote"=$8,"auto_weekly_dr_test"=$9,"discord_alerts_enabled"=$10,
         "updated_by_user_id"=$11,"updated_at"=now()
     WHERE "id"='default'`,
    [
      d.keep_6h_hours, d.keep_daily_days, d.keep_weekly_weeks, d.keep_monthly_months,
      d.low_disk_threshold_pct, d.missed_backup_alert_hours, d.offsite_enabled,
      d.offsite_remote, d.auto_weekly_dr_test, d.discord_alerts_enabled,
      req.authCtx!.user.id,
    ]
  )
  await recordAuditLog({
    userId: req.authCtx!.user.id,
    actorUserId: req.authCtx!.user.id,
    eventType: "admin.backup_settings_updated",
    metadata: { keep_6h_hours: d.keep_6h_hours, keep_daily_days: d.keep_daily_days, offsite_enabled: d.offsite_enabled },
  })
  res.json({ ok: true })
})

// Queues a manual backup safely for the root cron dispatcher (zero shell exec in web process)
opsReadinessRouter.post("/backups/run", requireRecentAuth, async (req, res) => {
  const id = `bk_req_${Date.now()}`
  await getPool().query(
    `INSERT INTO "backup_runs" ("id","tier","encrypted","status","requested_by_user_id","started_at")
     VALUES ($1,'manual',true,'requested',$2,now())`,
    [id, req.authCtx!.user.id]
  )
  await recordAuditLog({
    userId: req.authCtx!.user.id,
    actorUserId: req.authCtx!.user.id,
    targetId: id,
    eventType: "admin.backup_requested",
  })
  res.status(202).json({ ok: true, id, message: "Encrypted manual backup queued. It will start within 60 seconds." })
})

opsReadinessRouter.post("/backups/dr-test", requireRecentAuth, async (req, res) => {
  const id = `dr_req_${Date.now()}`
  await getPool().query(
    `INSERT INTO "dr_recovery_tests" ("id","status","requested_by_user_id","started_at")
     VALUES ($1,'requested',$2,now())`,
    [id, req.authCtx!.user.id]
  )
  await recordAuditLog({
    userId: req.authCtx!.user.id,
    actorUserId: req.authCtx!.user.id,
    targetId: id,
    eventType: "admin.dr_test_requested",
  })
  res.status(202).json({ ok: true, id, message: "Isolated DR restore test queued. Production DB will not be modified." })
})

// =========================================================
// PHASE 2: PAYMENT RECONCILIATION, DISPUTES & WEBHOOK REPROCESS
// =========================================================

opsReadinessRouter.get("/payments/reconciliation", async (_req, res) => {
  const pool = getPool()
  const [runsRes, discRes, disputesRes, gatewayRes, rateRes] = await Promise.all([
    pool.query(`SELECT * FROM "payment_reconciliation_runs" ORDER BY "started_at" DESC LIMIT 20`),
    pool.query(
      `SELECT d.*, i."invoice_number"
       FROM "payment_discrepancies" d
       LEFT JOIN "invoices" i ON i."id" = d."invoice_id"
       ORDER BY CASE WHEN d."status"='open' THEN 0 ELSE 1 END, d."detected_at" DESC
       LIMIT 50`
    ),
    pool.query(
      `SELECT d.*, i."invoice_number", p."provider_payment_id"
       FROM "payment_disputes" d
       LEFT JOIN "invoices" i ON i."id" = d."invoice_id"
       LEFT JOIN "payments" p ON p."id" = d."payment_id"
       ORDER BY d."created_at" DESC LIMIT 50`
    ),
    pool.query(
      `SELECT "provider",
              count(*) FILTER (WHERE "status"='success')::int AS success_count,
              count(*) FILTER (WHERE "status" IN ('failed','user_dropped'))::int AS failed_count,
              COALESCE(SUM("amount_paise") FILTER (WHERE "status"='success'), 0)::bigint AS revenue_paise
       FROM "payments"
       GROUP BY "provider"`
    ),
    pool.query<{ total: number; succeeded: number }>(
      `SELECT count(*)::int AS total, count(*) FILTER (WHERE "status"='success')::int AS succeeded FROM "payments"`
    ),
  ])
  const total = Number(rateRes.rows[0]?.total ?? 0)
  const succeeded = Number(rateRes.rows[0]?.succeeded ?? 0)
  const successRatePct = total > 0 ? Math.round((succeeded / total) * 1000) / 10 : 100

  res.json({
    successRatePct,
    gatewayBreakdown: gatewayRes.rows,
    runs: runsRes.rows,
    discrepancies: discRes.rows,
    disputes: disputesRes.rows,
  })
})

opsReadinessRouter.post("/payments/reconcile/run", async (req, res) => {
  const summary = await runPaymentReconciliationSweep("manual")
  await recordAuditLog({
    userId: req.authCtx!.user.id,
    actorUserId: req.authCtx!.user.id,
    targetId: summary.runId,
    eventType: "admin.payment_reconciliation_run",
    metadata: summary as unknown as Record<string, unknown>,
  })
  res.json({ ok: true, summary })
})

opsReadinessRouter.post("/payments/discrepancies/:id/resolve", async (req, res) => {
  const note = String(req.body?.note ?? "Reviewed by Owner").trim().slice(0, 500)
  const status = req.body?.status === "ignored" ? "ignored" : "resolved"
  const { rowCount } = await getPool().query(
    `UPDATE "payment_discrepancies"
     SET "status"=$2,"resolution_note"=$3,"resolved_by_user_id"=$4,"resolved_at"=now()
     WHERE "id"=$1 AND "status"='open'`,
    [req.params.id, status, note, req.authCtx!.user.id]
  )
  if (!rowCount) {
    res.status(404).json({ error: "Open discrepancy not found." })
    return
  }
  await recordAuditLog({
    userId: req.authCtx!.user.id,
    actorUserId: req.authCtx!.user.id,
    targetId: String(req.params.id),
    eventType: `admin.payment_discrepancy_${status}`,
    reason: note,
  })
  res.json({ ok: true })
})

opsReadinessRouter.post("/payments/disputes", requireRecentAuth, async (req, res) => {
  const parsed = z.object({
    invoiceId: z.string().trim().min(1).max(120).optional(),
    paymentId: z.string().trim().min(1).max(120).optional(),
    kind: z.enum(["refund", "partial_refund", "chargeback"]),
    amountPaise: z.number().int().positive(),
    reason: z.string().trim().min(3).max(500),
    providerRef: z.string().trim().max(120).optional(),
  }).safeParse(req.body ?? {})
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid dispute or refund record." })
    return
  }
  const d = parsed.data
  const id = generateId()
  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO "payment_disputes" ("id","payment_id","invoice_id","kind","amount_paise","status","reason","provider_ref","created_by_user_id")
       VALUES ($1,$2,$3,$4,$5,'open',$6,$7,$8)`,
      [id, d.paymentId ?? null, d.invoiceId ?? null, d.kind, d.amountPaise, d.reason, d.providerRef ?? null, req.authCtx!.user.id]
    )
    // Reverse pending/approved referral commission when refunded/charged back
    if (d.invoiceId) {
      await client.query(
        `UPDATE "referral_commissions"
         SET "status" = CASE WHEN "status" = 'paid' THEN 'flagged' ELSE 'reversed' END,
             "review_reason" = $2, "updated_at" = now()
         WHERE "invoice_id" = $1 AND "status" IN ('pending','approved','paid')`,
        [d.invoiceId, `Dispute/refund recorded: ${d.kind}`]
      )
    }
  })
  await recordAuditLog({
    userId: req.authCtx!.user.id,
    actorUserId: req.authCtx!.user.id,
    targetId: id,
    eventType: `admin.payment_dispute_created`,
    reason: d.reason,
    metadata: { kind: d.kind, amountPaise: d.amountPaise, invoiceId: d.invoiceId ?? null },
  })
  res.status(201).json({ ok: true, id })
})

// =========================================================
// PHASE 3: PRODUCT LIFECYCLE POLICIES
// =========================================================

opsReadinessRouter.get("/lifecycle-policies", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "product_lifecycle_policies" ORDER BY "product_kind" ASC`)
  res.json({
    provisioningEnabled: config.PROVISIONING_ENABLED,
    policies: rows,
  })
})

opsReadinessRouter.put("/lifecycle-policies/:productKind", requireRecentAuth, async (req, res) => {
  const parsed = z.object({
    reminder_days: z.array(z.number().int().min(1).max(60)).max(10),
    suspend_after_hours: z.number().int().min(0).max(720),
    termination_eligible_days: z.number().int().min(1).max(180),
    auto_suspend_enabled: z.boolean(),
    auto_terminate_enabled: z.boolean(),
    confirmAutoTerminate: z.string().optional(),
  }).safeParse(req.body ?? {})
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid lifecycle policy." })
    return
  }
  const d = parsed.data
  if (d.auto_terminate_enabled && d.confirmAutoTerminate !== "I_APPROVE_AUTO_TERMINATION") {
    res.status(400).json({ error: "Explicit confirmation is required before enabling destructive auto-termination." })
    return
  }
  const { rows } = await getPool().query(
    `UPDATE "product_lifecycle_policies"
     SET "reminder_days"=$2,"suspend_after_hours"=$3,"termination_eligible_days"=$4,
         "auto_suspend_enabled"=$5,"auto_terminate_enabled"=$6,"updated_by_user_id"=$7,"updated_at"=now()
     WHERE "product_kind"=$1
     RETURNING *`,
    [
      req.params.productKind, d.reminder_days, d.suspend_after_hours, d.termination_eligible_days,
      d.auto_suspend_enabled, d.auto_terminate_enabled, req.authCtx!.user.id,
    ]
  )
  if (!rows[0]) {
    res.status(404).json({ error: "Product kind policy not found." })
    return
  }
  await recordAuditLog({
    userId: req.authCtx!.user.id,
    actorUserId: req.authCtx!.user.id,
    targetId: String(req.params.productKind),
    eventType: "admin.lifecycle_policy_updated",
    metadata: { auto_suspend_enabled: d.auto_suspend_enabled, auto_terminate_enabled: d.auto_terminate_enabled },
  })
  res.json({ ok: true, policy: rows[0] })
})
