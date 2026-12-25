import type pg from "pg"
import { getPool } from "../db/pool.ts"
import { generateId } from "./security.ts"

export interface AutomationSettings {
  renewalInvoiceLeadDays: number
  renewalReminderDays: number[]
  renewalReminderHours: number[]
  renewalGraceHours: number
  renewalRetryHours: number
  renewalMaxRetries: number
  autoSuspendEnabled: boolean
  dataRetentionDays: number
  autoDeleteEnabled: boolean
  automationPaused: boolean
  walletMinDepositPaise: number
  walletMaxDepositPaise: number
  hourlyMaxHours: number
  provisioningMaxAttempts: number
  provisioningBackoffBaseSec: number
  checkoutCapacityReserveMinutes: number
  capacityLowThresholdPct: number
  hourlyReminderMinutes: number[]
  hourlyDataRetentionHours: number
  hourlyAutoSuspendEnabled: boolean
  maintenanceAutoPauseSales: boolean
  updatedAt: string | null
}

export const DEFAULT_AUTOMATION_SETTINGS: AutomationSettings = {
  renewalInvoiceLeadDays: 7,
  renewalReminderDays: [7, 3, 1],
  renewalReminderHours: [24, 6, 1],
  renewalGraceHours: 72,
  renewalRetryHours: 24,
  renewalMaxRetries: 3,
  autoSuspendEnabled: true,
  dataRetentionDays: 14,
  autoDeleteEnabled: false,
  automationPaused: false,
  walletMinDepositPaise: 5000,
  walletMaxDepositPaise: 5000000,
  hourlyMaxHours: 72,
  provisioningMaxAttempts: 5,
  provisioningBackoffBaseSec: 30,
  checkoutCapacityReserveMinutes: 10,
  capacityLowThresholdPct: 85,
  hourlyReminderMinutes: [30, 15, 5, 1],
  hourlyDataRetentionHours: 24,
  hourlyAutoSuspendEnabled: true,
  maintenanceAutoPauseSales: true,
  updatedAt: null,
}

export type CanonicalLifecycleState =
  | "pending_payment"
  | "payment_confirmed"
  | "queued"
  | "provisioning"
  | "installing"
  | "active"
  | "expiring_soon"
  | "grace_period"
  | "suspended"
  | "cancelled"
  | "terminated"
  | "provisioning_failed"

export const LIFECYCLE_LABELS: Record<CanonicalLifecycleState, string> = {
  pending_payment: "Pending Payment",
  payment_confirmed: "Payment Confirmed",
  queued: "Queued",
  provisioning: "Provisioning",
  installing: "Installing",
  active: "Active",
  expiring_soon: "Expiring Soon",
  grace_period: "Grace Period",
  suspended: "Suspended",
  cancelled: "Cancelled",
  terminated: "Terminated",
  provisioning_failed: "Provisioning Failed",
}

export function computeCanonicalLifecycleState(svc: {
  status?: string | null
  billing_status?: string | null
  provisioning_status?: string | null
  renewal_at?: Date | string | null
  grace_until?: Date | string | null
  expires_at?: Date | string | null
}): CanonicalLifecycleState {
  const status = String(svc.status ?? "").toLowerCase()
  const billing = String(svc.billing_status ?? "").toLowerCase()
  const prov = String(svc.provisioning_status ?? "").toLowerCase()

  if (status === "terminated" || billing === "terminated") return "terminated"
  if (billing === "cancelled" || status === "cancelled") return "cancelled"
  if (prov === "failed" || prov === "provisioning_failed") return "provisioning_failed"
  if (status === "suspended" || billing === "expired") return "suspended"
  if (prov === "installing") return "installing"
  if (prov === "provisioning") return "provisioning"
  if (prov === "queued") return "queued"
  if (billing === "awaiting_payment" || billing === "pending_payment") return "pending_payment"
  if (billing === "payment_confirmed") return "payment_confirmed"

  const now = Date.now()
  if (svc.grace_until && new Date(svc.grace_until).getTime() > now) {
    if (svc.renewal_at && new Date(svc.renewal_at).getTime() <= now) return "grace_period"
  }
  if (svc.expires_at) {
    const msLeft = new Date(svc.expires_at).getTime() - now
    if (msLeft > 0 && msLeft <= 60 * 60 * 1000) return "expiring_soon"
  }
  if (svc.renewal_at) {
    const msLeft = new Date(svc.renewal_at).getTime() - now
    if (msLeft > 0 && msLeft <= 72 * 60 * 60 * 1000) return "expiring_soon"
  }
  return "active"
}

function mapSettingsRow(row: Record<string, unknown>): AutomationSettings {
  return {
    renewalInvoiceLeadDays: Number(row.renewal_invoice_lead_days ?? 7),
    renewalReminderDays: Array.isArray(row.renewal_reminder_days)
      ? (row.renewal_reminder_days as unknown[]).map(Number).filter((n) => Number.isFinite(n) && n >= 0)
      : [7, 3, 1],
    renewalReminderHours: Array.isArray(row.renewal_reminder_hours)
      ? (row.renewal_reminder_hours as unknown[]).map(Number).filter((n) => Number.isFinite(n) && n > 0)
      : [24, 6, 1],
    renewalGraceHours: Number(row.renewal_grace_hours ?? 72),
    renewalRetryHours: Number(row.renewal_retry_hours ?? 24),
    renewalMaxRetries: Number(row.renewal_max_retries ?? 3),
    autoSuspendEnabled: row.auto_suspend_enabled !== false,
    dataRetentionDays: Number(row.data_retention_days ?? 14),
    autoDeleteEnabled: row.auto_delete_enabled === true,
    automationPaused: row.automation_paused === true,
    walletMinDepositPaise: Number(row.wallet_min_deposit_paise ?? 5000),
    walletMaxDepositPaise: Number(row.wallet_max_deposit_paise ?? 5000000),
    hourlyMaxHours: Number(row.hourly_max_hours ?? 72),
    provisioningMaxAttempts: Number(row.provisioning_max_attempts ?? 5),
    provisioningBackoffBaseSec: Number(row.provisioning_backoff_base_sec ?? 30),
    checkoutCapacityReserveMinutes: Number(row.checkout_capacity_reserve_minutes ?? 10),
    capacityLowThresholdPct: Number(row.capacity_low_threshold_pct ?? 85),
    hourlyReminderMinutes: Array.isArray(row.hourly_reminder_minutes)
      ? (row.hourly_reminder_minutes as unknown[]).map(Number).filter((n) => Number.isFinite(n) && n > 0)
      : [30, 15, 5, 1],
    hourlyDataRetentionHours: Number(row.hourly_data_retention_hours ?? 24),
    hourlyAutoSuspendEnabled: row.hourly_auto_suspend_enabled !== false,
    maintenanceAutoPauseSales: row.maintenance_auto_pause_sales !== false,
    updatedAt: row.updated_at ? new Date(String(row.updated_at)).toISOString() : null,
  }
}

export async function getAutomationSettings(
  db: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> } = getPool()
): Promise<AutomationSettings> {
  try {
    const { rows } = await db.query(`SELECT * FROM "automation_settings" WHERE "id" = 'default' LIMIT 1`)
    if (!rows[0]) return { ...DEFAULT_AUTOMATION_SETTINGS }
    return mapSettingsRow(rows[0])
  } catch {
    return { ...DEFAULT_AUTOMATION_SETTINGS }
  }
}

export async function recordWorkerHeartbeat(
  workerName: string,
  info: {
    ok: boolean
    durationMs?: number
    processed?: number
    error?: string | null
    meta?: Record<string, unknown>
  }
): Promise<void> {
  try {
    await getPool().query(
      `INSERT INTO "worker_heartbeats" (
         "worker_name","last_run_at","last_ok_at","last_error","items_processed_total","last_duration_ms","meta_json"
       ) VALUES (
         $1, now(), CASE WHEN $2 THEN now() ELSE NULL END, $3, $4, $5, $6::jsonb
       )
       ON CONFLICT ("worker_name") DO UPDATE SET
         "last_run_at" = now(),
         "last_ok_at" = CASE WHEN $2 THEN now() ELSE "worker_heartbeats"."last_ok_at" END,
         "last_error" = CASE WHEN $2 THEN NULL ELSE $3 END,
         "items_processed_total" = "worker_heartbeats"."items_processed_total" + $4,
         "last_duration_ms" = $5,
         "meta_json" = $6::jsonb`,
      [
        workerName,
        info.ok,
        info.error ? String(info.error).slice(0, 400) : null,
        Math.max(0, Math.round(info.processed ?? 0)),
        info.durationMs != null ? Math.max(0, Math.round(info.durationMs)) : null,
        JSON.stringify(info.meta ?? {}),
      ]
    )
  } catch {
    // Heartbeat must never crash the worker loop
  }
}

export function explainJobError(raw: string | null | undefined): string {
  const s = String(raw ?? "").trim()
  if (!s) return "No error details recorded."
  const lower = s.toLowerCase()
  if (lower.includes("no active pterodactyl plan mapping")) {
    return "This plan has no enabled deployment mapping for the selected location. Configure it in Admin → Mappings."
  }
  if (lower.includes("no eligible node has free")) {
    return "All eligible nodes for this location are full or missing free allocations. Add capacity or enable another node."
  }
  if (lower.includes("recovered after worker restart")) {
    return "The background worker restarted while processing this job; it was safely re-queued automatically."
  }
  if (lower.includes("econnrefused") || lower.includes("bridge") || lower.includes("socket")) {
    return "Could not reach the local Pterodactyl bridge. Check hypebite-ptero-bridge service status."
  }
  if (lower.includes("allocation")) {
    return "No free network port allocation was available on the target node."
  }
  return s
}

/**
 * Atomic wallet debit using SELECT ... FOR UPDATE.
 * Strictly refuses to debit if balance_paise < amountPaise. Never mints unbacked balance.
 */
export async function debitWalletForInvoice(
  client: pg.PoolClient,
  params: {
    userId: string
    invoiceId: string
    amountPaise: number
    kind: "renewal_debit" | "hourly_extension_debit"
    description: string
  }
): Promise<{ ok: true; balanceAfterPaise: number; transactionId: string } | { ok: false; reason: string }> {
  if (!Number.isInteger(params.amountPaise) || params.amountPaise <= 0) {
    return { ok: false, reason: "Invalid debit amount." }
  }
  const { rows: wRows } = await client.query<{ balance_paise: string; frozen?: boolean }>(
    `SELECT "balance_paise"::text, "frozen" FROM "user_wallets" WHERE "user_id" = $1 FOR UPDATE`,
    [params.userId]
  )
  if (wRows[0]?.frozen) {
    return { ok: false, reason: "Wallet is frozen." }
  }
  const current = Number(wRows[0]?.balance_paise ?? 0)
  if (!wRows[0] || current < params.amountPaise) {
    return { ok: false, reason: "Insufficient wallet balance." }
  }
  const next = current - params.amountPaise
  await client.query(
    `UPDATE "user_wallets" SET "balance_paise" = $2, "updated_at" = now() WHERE "user_id" = $1`,
    [params.userId, next]
  )
  const txId = generateId()
  const receiptNumber = `WR-${txId.slice(0, 8).toUpperCase()}`
  await client.query(
    `INSERT INTO "wallet_transactions" ("id","user_id","amount_paise","kind","reference_id","description","balance_after_paise","receipt_number")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [txId, params.userId, -params.amountPaise, params.kind, params.invoiceId, params.description, next, receiptNumber]
  )
  return { ok: true, balanceAfterPaise: next, transactionId: txId }
}

/**
 * Atomic idempotent wallet credit using SELECT ... FOR UPDATE.
 * Uses unique (kind, reference_id) to guarantee duplicate webhooks never double-credit.
 */
export async function creditWallet(
  client: pg.PoolClient,
  params: {
    userId: string
    amountPaise: number
    kind: "deposit" | "credit" | "promo_credit" | "refund" | "adjustment"
    referenceId?: string | null
    description: string
    actorUserId?: string | null
    reason?: string | null
  }
): Promise<{ ok: true; balanceAfterPaise: number; transactionId: string; duplicate: boolean }> {
  if (!Number.isInteger(params.amountPaise) || params.amountPaise <= 0) {
    throw new Error("Credit amount must be a positive integer in paise.")
  }
  if (params.referenceId) {
    const existing = await client.query<{ id: string; balance_after_paise: string }>(
      `SELECT "id","balance_after_paise"::text FROM "wallet_transactions" WHERE "kind" = $1 AND "reference_id" = $2 LIMIT 1`,
      [params.kind, params.referenceId]
    )
    if (existing.rows[0]) {
      return {
        ok: true,
        balanceAfterPaise: Number(existing.rows[0].balance_after_paise),
        transactionId: existing.rows[0].id,
        duplicate: true,
      }
    }
  }
  await client.query(
    `INSERT INTO "user_wallets" ("user_id","balance_paise") VALUES ($1, 0) ON CONFLICT ("user_id") DO NOTHING`,
    [params.userId]
  )
  const { rows: wRows } = await client.query<{ balance_paise: string }>(
    `SELECT "balance_paise"::text FROM "user_wallets" WHERE "user_id" = $1 FOR UPDATE`,
    [params.userId]
  )
  const next = Number(wRows[0]?.balance_paise ?? 0) + params.amountPaise
  await client.query(
    `UPDATE "user_wallets" SET "balance_paise" = $2, "updated_at" = now() WHERE "user_id" = $1`,
    [params.userId, next]
  )
  const txId = generateId()
  const receiptNumber = `WR-${txId.slice(0, 8).toUpperCase()}`
  await client.query(
    `INSERT INTO "wallet_transactions" (
       "id","user_id","amount_paise","kind","reference_id","description",
       "balance_after_paise","actor_user_id","reason","receipt_number"
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      txId,
      params.userId,
      params.amountPaise,
      params.kind,
      params.referenceId ?? null,
      params.description,
      next,
      params.actorUserId ?? null,
      params.reason ?? null,
      receiptNumber,
    ]
  )
  return { ok: true, balanceAfterPaise: next, transactionId: txId, duplicate: false }
}

/**
 * Safely reserves capacity in `capacity_reservations` during checkout invoice creation.
 * Uses a PostgreSQL SAVEPOINT so any unexpected error cannot abort the surrounding transaction.
 */
export async function reserveCheckoutCapacity(
  client: pg.PoolClient,
  params: {
    invoiceId: string
    userId?: string | null
    locationNameOrSlug: string
    memoryMb: number
    diskMb: number
    ttlMinutes: number
  }
): Promise<void> {
  if (params.ttlMinutes <= 0) return
  try {
    await client.query("SAVEPOINT sp_capacity_reserve")
    const { rows: locs } = await client.query<{ id: string }>(
      `SELECT "id" FROM "billing_locations" WHERE lower("name") = lower($1) OR lower("slug") = lower($1) LIMIT 1`,
      [params.locationNameOrSlug]
    )
    if (!locs[0]) {
      await client.query("RELEASE SAVEPOINT sp_capacity_reserve")
      return
    }
    const expiresAt = new Date(Date.now() + params.ttlMinutes * 60_000)
    await client.query(
      `INSERT INTO "capacity_reservations" ("id","location_id","user_id","memory_mb","disk_mb","status","expires_at")
       VALUES ($1,$2,$3,$4,$5,'active',$6)`,
      [
        `resv_${params.invoiceId}`,
        locs[0].id,
        params.userId ?? null,
        Math.max(0, Math.round(params.memoryMb)),
        Math.max(0, Math.round(params.diskMb)),
        expiresAt,
      ]
    )
    await client.query("RELEASE SAVEPOINT sp_capacity_reserve")
  } catch {
    await client.query("ROLLBACK TO SAVEPOINT sp_capacity_reserve").catch(() => undefined)
  }
}
