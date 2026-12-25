import { Router } from "express"
import { z } from "zod"
import { computeHourlyLabTotalPaise } from "../../src/catalog/pricing.ts"
import { MINECRAFT_TIERS } from "../../src/catalog/data.ts"
import type { MinecraftTierId } from "../../src/catalog/types.ts"
import { config } from "../config.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import { runProvisioningWorkerSweep } from "../jobs/provisioning-worker.ts"
import { runRenewalSchedulerSweep } from "../jobs/renewal-scheduler.ts"
import { runServerSyncSweep } from "../jobs/server-sync-worker.ts"
import {
  computeCanonicalLifecycleState,
  explainJobError,
  getAutomationSettings,
  LIFECYCLE_LABELS,
} from "../lib/automation.ts"
import { generateId, recordAuditLog } from "../lib/security.ts"
import { requireAuth, requireOnboardingComplete, requireOwner } from "../middleware/auth.ts"
import { enqueueNotification } from "../notifications/outbox.ts"

export const adminAutomationCenterRouter = Router()
export const customerAutomationRouter = Router()

adminAutomationCenterRouter.use(requireOnboardingComplete, requireOwner)

// ---------- OWNER AUTOMATION CENTER ----------

adminAutomationCenterRouter.get("/", async (_req, res) => {
  const pool = getPool()
  const [settings, workersRes, jobCountsRes, jobsRes, issuesRes, notifFailRes, hourlyRes] =
    await Promise.all([
      getAutomationSettings(pool),
      pool.query(`SELECT * FROM "worker_heartbeats" ORDER BY "worker_name" ASC`).catch(() => ({ rows: [] })),
      pool
        .query(`SELECT "status", count(*)::int AS cnt FROM "provisioning_jobs" GROUP BY "status"`)
        .catch(() => ({ rows: [] })),
      pool
        .query(
          `SELECT * FROM "provisioning_jobs" ORDER BY "updated_at" DESC LIMIT 80`
        )
        .catch(() => ({ rows: [] })),
      pool
        .query(
          `SELECT i.*, s."service_name", s."location"
           FROM "service_reconciliation_issues" i
           LEFT JOIN "services" s ON s."id" = i."service_id"
           WHERE i."status" = 'open'
           ORDER BY i."created_at" DESC LIMIT 50`
        )
        .catch(() => ({ rows: [] })),
      pool
        .query(
          `SELECT "id","domain","event_type","channel","status","attempts","last_error","created_at","updated_at"
           FROM "notification_jobs"
           WHERE "status" IN ('failed','dead_letter')
           ORDER BY "updated_at" DESC LIMIT 40`
        )
        .catch(() => ({ rows: [] })),
      pool
        .query(
          `SELECT "id","service_name","plan_id","location","status","billing_status","provisioning_status","lifecycle_state","expires_at","hourly_activated_at","updated_at"
           FROM "services"
           WHERE "product_kind" = 'hourly-lab'
           ORDER BY "updated_at" DESC LIMIT 30`
        )
        .catch(() => ({ rows: [] })),
    ])

  const counts: Record<string, number> = {
    pending: 0,
    processing: 0,
    completed: 0,
    failed: 0,
    needs_capacity: 0,
  }
  for (const r of jobCountsRes.rows as Array<{ status: string; cnt: number }>) {
    counts[r.status] = Number(r.cnt)
  }

  const now = Date.now()
  const workers = (workersRes.rows as Array<Record<string, unknown>>).map((w) => {
    const lastRunMs = new Date(String(w.last_run_at)).getTime()
    const ageSec = Math.max(0, Math.round((now - lastRunMs) / 1000))
    return {
      name: String(w.worker_name),
      lastRunAt: w.last_run_at,
      lastOkAt: w.last_ok_at,
      lastError: w.last_error ? String(w.last_error) : null,
      itemsProcessedTotal: Number(w.items_processed_total ?? 0),
      lastDurationMs: w.last_duration_ms != null ? Number(w.last_duration_ms) : null,
      ageSeconds: ageSec,
      healthy: ageSec < 12 * 60 && !w.last_error,
      meta: w.meta_json ?? {},
    }
  })

  res.json({
    settings,
    safetyLatches: {
      provisioningEnabled: config.PROVISIONING_ENABLED,
      cashfreeEnv: config.CASHFREE_ENV,
      cashfreeLiveEnabled: config.CASHFREE_LIVE_ENABLED,
      cashfreeAutoDebit: Boolean(config.CASHFREE_AUTODEBIT_ENABLED),
    },
    jobCounts: counts,
    jobs: (jobsRes.rows as Array<Record<string, unknown>>).map((j) => ({
      ...j,
      errorExplanation: j.last_error ? explainJobError(String(j.last_error)) : null,
    })),
    workers,
    reconciliationIssues: issuesRes.rows,
    notificationFailures: notifFailRes.rows,
    hourlyLabs: (hourlyRes.rows as Array<Record<string, unknown>>).map((s) => {
      const state = computeCanonicalLifecycleState(s)
      return {
        ...s,
        lifecycleState: state,
        lifecycleLabel: LIFECYCLE_LABELS[state],
      }
    }),
  })
})

const settingsSchema = z.object({
  renewalInvoiceLeadDays: z.number().int().min(1).max(30),
  renewalReminderDays: z.array(z.number().int().min(0).max(30)).max(8),
  renewalReminderHours: z.array(z.number().int().min(1).max(72)).max(6).optional(),
  renewalGraceHours: z.number().int().min(0).max(720),
  renewalRetryHours: z.number().int().min(1).max(168),
  renewalMaxRetries: z.number().int().min(0).max(10),
  autoSuspendEnabled: z.boolean(),
  dataRetentionDays: z.number().int().min(1).max(365),
  autoDeleteEnabled: z.boolean().optional(),
  automationPaused: z.boolean().optional(),
  walletMinDepositPaise: z.number().int().min(100).max(100_000_00).optional(),
  walletMaxDepositPaise: z.number().int().min(1000).max(500_000_00).optional(),
  hourlyMaxHours: z.number().int().min(1).max(720).optional(),
  provisioningMaxAttempts: z.number().int().min(1).max(15),
  provisioningBackoffBaseSec: z.number().int().min(10).max(600),
  checkoutCapacityReserveMinutes: z.number().int().min(0).max(60),
  capacityLowThresholdPct: z.number().int().min(50).max(99),
  hourlyReminderMinutes: z.array(z.number().int().min(1).max(720)).max(6),
  hourlyDataRetentionHours: z.number().int().min(1).max(720),
  hourlyAutoSuspendEnabled: z.boolean(),
  maintenanceAutoPauseSales: z.boolean(),
})

adminAutomationCenterRouter.put("/settings", async (req, res) => {
  const parsed = settingsSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid automation settings.",
      code: "VALIDATION_ERROR",
      issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    })
    return
  }
  const d = parsed.data
  const ctx = req.authCtx!
  const current = await getAutomationSettings(getPool())
  await getPool().query(
    `INSERT INTO "automation_settings" (
       "id","renewal_invoice_lead_days","renewal_reminder_days","renewal_reminder_hours","renewal_grace_hours",
       "renewal_retry_hours","renewal_max_retries","auto_suspend_enabled","data_retention_days",
       "auto_delete_enabled","automation_paused","wallet_min_deposit_paise","wallet_max_deposit_paise","hourly_max_hours",
       "provisioning_max_attempts","provisioning_backoff_base_sec","checkout_capacity_reserve_minutes",
       "capacity_low_threshold_pct","hourly_reminder_minutes","hourly_data_retention_hours",
       "hourly_auto_suspend_enabled","maintenance_auto_pause_sales","updated_by_user_id","updated_at"
     ) VALUES (
       'default',$1,$2::int[],$3::int[],$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::int[],$19,$20,$21,$22,now()
     )
     ON CONFLICT ("id") DO UPDATE SET
       "renewal_invoice_lead_days" = EXCLUDED."renewal_invoice_lead_days",
       "renewal_reminder_days" = EXCLUDED."renewal_reminder_days",
       "renewal_reminder_hours" = EXCLUDED."renewal_reminder_hours",
       "renewal_grace_hours" = EXCLUDED."renewal_grace_hours",
       "renewal_retry_hours" = EXCLUDED."renewal_retry_hours",
       "renewal_max_retries" = EXCLUDED."renewal_max_retries",
       "auto_suspend_enabled" = EXCLUDED."auto_suspend_enabled",
       "data_retention_days" = EXCLUDED."data_retention_days",
       "auto_delete_enabled" = EXCLUDED."auto_delete_enabled",
       "automation_paused" = EXCLUDED."automation_paused",
       "wallet_min_deposit_paise" = EXCLUDED."wallet_min_deposit_paise",
       "wallet_max_deposit_paise" = EXCLUDED."wallet_max_deposit_paise",
       "hourly_max_hours" = EXCLUDED."hourly_max_hours",
       "provisioning_max_attempts" = EXCLUDED."provisioning_max_attempts",
       "provisioning_backoff_base_sec" = EXCLUDED."provisioning_backoff_base_sec",
       "checkout_capacity_reserve_minutes" = EXCLUDED."checkout_capacity_reserve_minutes",
       "capacity_low_threshold_pct" = EXCLUDED."capacity_low_threshold_pct",
       "hourly_reminder_minutes" = EXCLUDED."hourly_reminder_minutes",
       "hourly_data_retention_hours" = EXCLUDED."hourly_data_retention_hours",
       "hourly_auto_suspend_enabled" = EXCLUDED."hourly_auto_suspend_enabled",
       "maintenance_auto_pause_sales" = EXCLUDED."maintenance_auto_pause_sales",
       "updated_by_user_id" = EXCLUDED."updated_by_user_id",
       "updated_at" = now()`,
    [
      d.renewalInvoiceLeadDays,
      d.renewalReminderDays,
      d.renewalReminderHours ?? current.renewalReminderHours,
      d.renewalGraceHours,
      d.renewalRetryHours,
      d.renewalMaxRetries,
      d.autoSuspendEnabled,
      d.dataRetentionDays,
      d.autoDeleteEnabled ?? current.autoDeleteEnabled,
      d.automationPaused ?? current.automationPaused,
      d.walletMinDepositPaise ?? current.walletMinDepositPaise,
      d.walletMaxDepositPaise ?? current.walletMaxDepositPaise,
      d.hourlyMaxHours ?? current.hourlyMaxHours,
      d.provisioningMaxAttempts,
      d.provisioningBackoffBaseSec,
      d.checkoutCapacityReserveMinutes,
      d.capacityLowThresholdPct,
      d.hourlyReminderMinutes,
      d.hourlyDataRetentionHours,
      d.hourlyAutoSuspendEnabled,
      d.maintenanceAutoPauseSales,
      ctx.user.id,
    ]
  )
  await recordAuditLog({
    userId: ctx.user.id,
    eventType: "owner.automation_settings_updated",
    metadata: { renewalGraceHours: d.renewalGraceHours, autoSuspendEnabled: d.autoSuspendEnabled },
  })
  res.json({ ok: true, settings: await getAutomationSettings() })
})

adminAutomationCenterRouter.post("/jobs/:id/retry", async (req, res) => {
  const jobId = String(req.params.id ?? "").trim()
  const { rows } = await getPool().query(
    `UPDATE "provisioning_jobs"
     SET "status" = 'pending', "attempts" = 0, "next_retry_at" = now(), "last_error" = NULL, "updated_at" = now()
     WHERE "id" = $1 AND "status" IN ('failed','needs_capacity','processing')
     RETURNING "id","status"`,
    [jobId]
  )
  if (!rows[0]) {
    res.status(404).json({ error: "Retryable job not found.", code: "NOT_FOUND" })
    return
  }
  await recordAuditLog({
    userId: req.authCtx!.user.id,
    eventType: "owner.provisioning_job_retried",
    targetId: jobId,
  })
  res.json({ ok: true, job: rows[0] })
})

adminAutomationCenterRouter.post("/reconcile/:issueId/resolve", async (req, res) => {
  const issueId = String(req.params.issueId ?? "").trim()
  const { rows } = await getPool().query(
    `UPDATE "service_reconciliation_issues"
     SET "status" = 'resolved', "resolved_at" = now(), "resolved_by_user_id" = $2
     WHERE "id" = $1 AND "status" = 'open'
     RETURNING "id"`,
    [issueId, req.authCtx!.user.id]
  )
  if (!rows[0]) {
    res.status(404).json({ error: "Open reconciliation issue not found.", code: "NOT_FOUND" })
    return
  }
  res.json({ ok: true })
})

adminAutomationCenterRouter.post("/notifications/:id/retry", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const { rows } = await getPool().query(
    `UPDATE "notification_jobs"
     SET "status" = 'pending', "attempts" = 0, "next_attempt_at" = now(), "last_error" = NULL, "updated_at" = now()
     WHERE "id" = $1 AND "status" IN ('failed','dead_letter')
     RETURNING "id"`,
    [id]
  )
  if (!rows[0]) {
    res.status(404).json({ error: "Failed notification job not found.", code: "NOT_FOUND" })
    return
  }
  res.json({ ok: true })
})

adminAutomationCenterRouter.post("/run-sweep", async (req, res) => {
  const kind = String(req.body?.kind ?? "sync")
  if (kind === "renewal") {
    res.json({ ok: true, kind, result: await runRenewalSchedulerSweep() })
    return
  }
  if (kind === "provisioning") {
    res.json({ ok: true, kind, result: await runProvisioningWorkerSweep() })
    return
  }
  res.json({ ok: true, kind: "sync", result: await runServerSyncSweep() })
})

// ---------- CUSTOMER WALLET & HOURLY EXTENSION ----------

customerAutomationRouter.get("/me/wallet", requireAuth, async (req, res) => {
  const pool = getPool()
  const userId = req.authCtx!.user.id
  const [wRes, txRes] = await Promise.all([
    pool.query(`SELECT "balance_paise","currency","updated_at" FROM "user_wallets" WHERE "user_id" = $1 LIMIT 1`, [userId]),
    pool.query(
      `SELECT "id","amount_paise","kind","reference_id","description","balance_after_paise","created_at"
       FROM "wallet_transactions"
       WHERE "user_id" = $1
       ORDER BY "created_at" DESC LIMIT 25`,
      [userId]
    ),
  ])
  res.json({
    balancePaise: Number(wRes.rows[0]?.balance_paise ?? 0),
    currency: String(wRes.rows[0]?.currency ?? "INR"),
    transactions: txRes.rows,
  })
})

customerAutomationRouter.post("/services/:serviceId/extend-hourly", requireOnboardingComplete, async (req, res) => {
  const parsed = z
    .object({
      hours: z.number().int().min(1).max(24),
      idempotencyKey: z.string().min(8).max(128).optional(),
    })
    .safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Select between 1 and 24 extension hours.", code: "INVALID_HOURS" })
    return
  }

  const ctx = req.authCtx!
  const serviceId = String(req.params.serviceId ?? "").trim()
  const idempotencyKey =
    (typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"].trim() : "") ||
    parsed.data.idempotencyKey ||
    `hourly-ext:${serviceId}:${generateId().slice(0, 12)}`

  const out = await withTransaction(async (client) => {
    // Check idempotency first
    const existing = await client.query(
      `SELECT "id","invoice_number","amount_due_paise","status" FROM "invoices" WHERE "user_id" = $1 AND "idempotency_key" = $2 LIMIT 1`,
      [ctx.user.id, idempotencyKey]
    )
    if (existing.rows[0]) {
      return { reused: true as const, invoice: existing.rows[0] }
    }

    const { rows: sRows } = await client.query<{
      id: string
      user_id: string
      product_kind: string
      plan_id: string
      service_name: string
      location: string
      status: string
      suspension_reason_type: string | null
      specs_json: { ramGb?: number; tier?: string } | null
    }>(`SELECT * FROM "services" WHERE "id" = $1 AND "user_id" = $2 FOR UPDATE`, [serviceId, ctx.user.id])
    const svc = sRows[0]
    if (!svc || svc.product_kind !== "hourly-lab") {
      return { error: "Hourly Lab service not found.", status: 404 as const }
    }
    if (svc.suspension_reason_type === "abuse" || svc.suspension_reason_type === "owner") {
      return { error: "This service cannot be extended automatically. Contact support.", status: 403 as const }
    }

    const rawTier = String(svc.specs_json?.tier ?? (svc.plan_id.includes("premium") ? "premium" : svc.plan_id.includes("standard") ? "standard" : "budget"))
    const tier: MinecraftTierId =
      rawTier === "premium" || rawTier === "standard" ? rawTier : "budget"
    const ramGb = Math.max(1, Math.min(128, Number(svc.specs_json?.ramGb ?? 2)))
    const ratePaise = MINECRAFT_TIERS[tier].hourlyRatePerGbPaise
    const amountPaise = computeHourlyLabTotalPaise(ramGb, ratePaise, parsed.data.hours)

    const seqRes = await client.query<{ num: string }>(`SELECT nextval('invoice_number_seq')::text AS num`)
    const invoiceId = generateId()
    const invoiceNumber = `HB-${seqRes.rows[0].num}`
    const dueAt = new Date(Date.now() + 15 * 60 * 1000)

    const { rows: ins } = await client.query(
      `INSERT INTO "invoices" (
         "id","invoice_number","user_id","idempotency_key",
         "invoice_kind","service_id","status","status_label","currency","location",
         "product_kind","plan_id","plan_name","selection_json","line_items_json",
         "subtotal_paise","taxes_paise","fees_paise","discount_paise","amount_due_paise",
         "customer_email","customer_name","due_at"
       ) VALUES (
         $1,$2,$3,$4,'hourly_extension',$5,'awaiting_payment','Awaiting payment','INR',$6,
         'hourly-lab',$7,$8,$9::jsonb,$10::jsonb,$11,0,0,0,$11,$12,$13,$14
       ) RETURNING "id","invoice_number","amount_due_paise","status"`,
      [
        invoiceId,
        invoiceNumber,
        ctx.user.id,
        idempotencyKey,
        svc.id,
        svc.location,
        svc.plan_id,
        `${svc.service_name} (+${parsed.data.hours}h extension)`,
        JSON.stringify({ kind: "hourly-lab", serviceId: svc.id, hours: parsed.data.hours, ramGb, tier }),
        JSON.stringify([
          {
            description: `Hourly Lab Extension — ${svc.service_name} (+${parsed.data.hours}h)`,
            detail: `${ramGb} GB × ${parsed.data.hours}h (${tier}) · ${svc.location}`,
            quantity: parsed.data.hours,
            unitPaise: ramGb * ratePaise,
            amountPaise,
          },
        ]),
        amountPaise,
        ctx.user.email,
        ctx.user.name,
        dueAt,
      ]
    )

    await enqueueNotification(
      {
        idempotencyKey: `billing:hourly_ext_inv:email:${invoiceId}`,
        domain: "billing",
        eventType: "billing.invoice_created",
        channel: "email",
        recipientUserId: ctx.user.id,
        recipientAddress: ctx.user.email,
        payload: {
          invoiceId,
          invoiceNumber,
          amountPaise,
          amountInr: amountPaise / 100,
          serviceName: `${svc.service_name} (+${parsed.data.hours}h)`,
          location: svc.location,
          dueDate: dueAt.toISOString(),
          invoiceUrl: `${config.canonicalAppUrl}/invoices/${encodeURIComponent(invoiceId)}`,
          customerName: ctx.user.name,
        },
      },
      client
    )

    return { reused: false as const, invoice: ins[0] }
  })

  if ("error" in out) {
    res.status(out.status ?? 400).json({ error: out.error })
    return
  }
  res.status(out.reused ? 200 : 201).json(out)
})
