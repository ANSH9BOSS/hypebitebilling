import type pg from "pg"
import { getPool } from "../db/pool.ts"
import { callPteroBridge, isBridgeConfigured } from "./ptero-bridge.ts"
import { generateId } from "./security.ts"
import { enqueueNotification } from "../notifications/outbox.ts"
import { config } from "../config.ts"

export interface ModificationSettings {
  upgradesEnabled: boolean
  downgradesEnabled: boolean
  migrationsEnabled: boolean
  migrationChargePaise: number
  migrationRequiresApproval: boolean
  migrationEstimatedDowntimeMin: number
  quoteTtlMinutes: number
}

export const DEFAULT_MODIFICATION_SETTINGS: ModificationSettings = {
  upgradesEnabled: true,
  downgradesEnabled: true,
  migrationsEnabled: true,
  migrationChargePaise: 0,
  migrationRequiresApproval: true,
  migrationEstimatedDowntimeMin: 15,
  quoteTtlMinutes: 15,
}

export async function getModificationSettings(
  db: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> } = getPool()
): Promise<ModificationSettings> {
  try {
    const { rows } = await db.query(`SELECT * FROM "modification_settings" WHERE "id" = 'default' LIMIT 1`)
    const r = rows[0]
    if (!r) return { ...DEFAULT_MODIFICATION_SETTINGS }
    return {
      upgradesEnabled: r.upgrades_enabled !== false,
      downgradesEnabled: r.downgrades_enabled !== false,
      migrationsEnabled: r.migrations_enabled !== false,
      migrationChargePaise: Math.max(0, Number(r.migration_charge_paise ?? 0)),
      migrationRequiresApproval: r.migration_requires_approval !== false,
      migrationEstimatedDowntimeMin: Math.max(1, Number(r.migration_estimated_downtime_min ?? 15)),
      quoteTtlMinutes: Math.max(1, Number(r.quote_ttl_minutes ?? 15)),
    }
  } catch {
    return { ...DEFAULT_MODIFICATION_SETTINGS }
  }
}

export function getCycleDurationMs(cycle: string | null | undefined, customDays?: number | null): number {
  if (customDays && Number.isFinite(customDays) && customDays > 0) return customDays * 86_400_000
  if (cycle === "weekly") return 7 * 86_400_000
  if (cycle === "yearly") return 365 * 86_400_000
  return 30 * 86_400_000
}

export interface ProrationBreakdown {
  currentPricePaise: number
  newPricePaise: number
  remainingRatio: number
  remainingDays: number
  unusedCreditPaise: number
  newPeriodCostPaise: number
  discountPaise: number
  payablePaise: number
  nextRenewalPaise: number
}

/**
 * Exact server-side integer-paise prorated calculation.
 * Example: ₹280/mo -> ₹560/mo with 50% remaining:
 *   unusedCreditPaise = 14000, newPeriodCostPaise = 28000, payablePaise = 14000.
 */
export function computeProrationBreakdown(input: {
  currentPricePaise: number
  newPricePaise: number
  remainingMs: number
  totalCycleMs: number
  discountPaise?: number
}): ProrationBreakdown {
  const total = Math.max(1, input.totalCycleMs)
  const clampedRem = Math.max(0, Math.min(total, input.remainingMs))
  const ratio = clampedRem / total
  const unusedCreditPaise = Math.round(Math.max(0, input.currentPricePaise) * ratio)
  const newPeriodCostPaise = Math.round(Math.max(0, input.newPricePaise) * ratio)
  const rawDiff = Math.max(0, newPeriodCostPaise - unusedCreditPaise)
  const discountPaise = Math.min(rawDiff, Math.max(0, Math.round(input.discountPaise ?? 0)))
  const payablePaise = Math.max(0, rawDiff - discountPaise)
  return {
    currentPricePaise: Math.round(input.currentPricePaise),
    newPricePaise: Math.round(input.newPricePaise),
    remainingRatio: Number(ratio.toFixed(6)),
    remainingDays: Number((clampedRem / 86_400_000).toFixed(1)),
    unusedCreditPaise,
    newPeriodCostPaise,
    discountPaise,
    payablePaise,
    nextRenewalPaise: Math.round(input.newPricePaise),
  }
}

export interface DowngradeCompatibility {
  compatible: boolean
  blockers: string[]
  warnings: string[]
}

export function checkDowngradeCompatibility(input: {
  usedDiskMb?: number | null
  existingDatabases?: number | null
  existingAllocations?: number | null
  existingBackups?: number | null
  targetDiskMb: number
  targetDatabases: number
  targetAllocations: number
  targetBackups: number
}): DowngradeCompatibility {
  const blockers: string[] = []
  const warnings: string[] = []
  if (input.usedDiskMb != null && input.usedDiskMb > input.targetDiskMb) {
    blockers.push(`Used storage (${Math.round(input.usedDiskMb / 1024 * 10) / 10} GB) exceeds proposed limit (${Math.round(input.targetDiskMb / 1024 * 10) / 10} GB).`)
  }
  if (input.existingDatabases != null && input.existingDatabases > input.targetDatabases) {
    blockers.push(`Existing databases (${input.existingDatabases}) exceed proposed limit (${input.targetDatabases}).`)
  }
  if (input.existingAllocations != null && input.existingAllocations > input.targetAllocations) {
    blockers.push(`Existing port allocations (${input.existingAllocations}) exceed proposed limit (${input.targetAllocations}).`)
  }
  if (input.existingBackups != null && input.existingBackups > input.targetBackups) {
    blockers.push(`Existing backups (${input.existingBackups}) exceed proposed limit (${input.targetBackups}).`)
  }
  if (blockers.length === 0) {
    warnings.push("Downgrade takes effect at your next renewal date. Server files are preserved.")
  }
  return { compatible: blockers.length === 0, blockers, warnings }
}

/**
 * Applies a paid upgrade or addon resource change via Pterodactyl local bridge.
 * Never deletes customer files/databases/backups. If bridge fails after payment,
 * marks the plan change as `reconciling` and raises a reconciliation issue.
 */
export async function applyPaidModificationTx(
  client: pg.PoolClient,
  planChangeId: string,
  invoiceId: string
): Promise<{ ok: boolean; status: string; error?: string }> {
  const { rows: pcRows } = await client.query<{
    id: string
    service_id: string
    user_id: string
    kind: string
    from_plan_id: string
    to_plan_id: string
    to_billing_cycle: string | null
    prorated_paise: number
    new_specs_json: Record<string, unknown>
    addon_id: string | null
    addon_qty: number | null
    status: string
    keep_renewal_date: boolean
  }>(`SELECT * FROM "service_plan_changes" WHERE "id" = $1 FOR UPDATE`, [planChangeId])
  const pc = pcRows[0]
  if (!pc) return { ok: false, status: "missing", error: "Plan change record not found." }
  if (pc.status === "applied") return { ok: true, status: "applied" }

  const { rows: sRows } = await client.query<{
    id: string
    user_id: string
    service_name: string
    pterodactyl_server_id: number | null
    specs_json: Record<string, unknown>
    renewal_price_paise: number | null
    location: string
  }>(`SELECT "id","user_id","service_name","pterodactyl_server_id","specs_json","renewal_price_paise","location" FROM "services" WHERE "id" = $1 FOR UPDATE`, [pc.service_id])
  const svc = sRows[0]
  if (!svc) return { ok: false, status: "failed", error: "Service not found." }

  const specs = pc.new_specs_json ?? {}
  const targetMemMb = Number(specs.memoryMb ?? 0)
  const targetDiskMb = Number(specs.diskMb ?? 0)
  const targetCpuPct = Number(specs.cpuPercent ?? 0)
  const targetBackups = Number(specs.backups ?? 0)
  const targetDbs = Number(specs.databases ?? 0)
  const targetPorts = Number(specs.ports ?? 0)

  let bridgeErr: string | null = null
  if (svc.pterodactyl_server_id && isBridgeConfigured()) {
    try {
      await callPteroBridge("servers.updateBuild", {
        serverId: svc.pterodactyl_server_id,
        ...(targetMemMb > 0 ? { memoryMb: targetMemMb } : {}),
        ...(targetDiskMb > 0 ? { diskMb: targetDiskMb } : {}),
        ...(targetCpuPct > 0 ? { cpuPercent: targetCpuPct } : {}),
        ...(targetBackups >= 0 ? { backups: targetBackups } : {}),
        ...(targetDbs >= 0 ? { databases: targetDbs } : {}),
        ...(targetPorts >= 1 ? { allocationLimit: targetPorts } : {}),
      })
    } catch (err) {
      bridgeErr = (err as Error).message
    }
  }

  if (bridgeErr) {
    await client.query(
      `UPDATE "service_plan_changes" SET "status" = 'reconciling', "error_message" = $2, "updated_at" = now() WHERE "id" = $1`,
      [pc.id, bridgeErr.slice(0, 300)]
    )
    await client.query(
      `INSERT INTO "service_reconciliation_issues" ("id","service_id","issue_type","severity","summary","detail_json")
       VALUES ($1,$2,'modification_failed','critical',$3,$4::jsonb)`,
      [
        generateId(),
        svc.id,
        `Paid ${pc.kind} could not be applied to Pterodactyl; flagged for Owner review.`,
        JSON.stringify({ planChangeId: pc.id, invoiceId, error: bridgeErr }),
      ]
    )
    return { ok: false, status: "reconciling", error: bridgeErr }
  }

  if (pc.kind === "upgrade") {
    const nextRenewalPrice = Number(specs.newRenewalPricePaise ?? svc.renewal_price_paise ?? 0)
    await client.query(
      `UPDATE "services"
       SET "plan_id" = $2,
           "billing_cycle" = COALESCE($3, "billing_cycle"),
           "renewal_price_paise" = CASE WHEN $4 > 0 THEN $4 ELSE "renewal_price_paise" END,
           "specs_json" = COALESCE("specs_json",'{}'::jsonb) || $5::jsonb,
           "updated_at" = now()
       WHERE "id" = $1`,
      [svc.id, pc.to_plan_id, pc.to_billing_cycle, nextRenewalPrice, JSON.stringify(specs)]
    )
  } else if (pc.kind === "addon" && pc.addon_id) {
    await client.query(
      `UPDATE "service_addons" SET "status" = 'active', "updated_at" = now() WHERE "invoice_id" = $1`,
      [invoiceId]
    )
    await client.query(
      `UPDATE "catalog_addons" SET "sold_count" = "sold_count" + $2 WHERE "id" = $1`,
      [pc.addon_id, Math.max(1, Number(pc.addon_qty ?? 1))]
    )
    await client.query(
      `UPDATE "services" SET "specs_json" = COALESCE("specs_json",'{}'::jsonb) || $2::jsonb, "updated_at" = now() WHERE "id" = $1`,
      [svc.id, JSON.stringify(specs)]
    )
  } else if (pc.kind === "cycle_change" && pc.to_billing_cycle) {
    const nextRenewalPrice = Number(specs.newRenewalPricePaise ?? svc.renewal_price_paise ?? 0)
    await client.query(
      `UPDATE "services" SET "billing_cycle" = $2, "renewal_price_paise" = CASE WHEN $3 > 0 THEN $3 ELSE "renewal_price_paise" END, "updated_at" = now() WHERE "id" = $1`,
      [svc.id, pc.to_billing_cycle, nextRenewalPrice]
    )
  }

  await client.query(
    `UPDATE "service_plan_changes" SET "status" = 'applied', "applied_at" = now(), "error_message" = NULL, "updated_at" = now() WHERE "id" = $1`,
    [pc.id]
  )
  await client.query(
    `INSERT INTO "service_activity_logs" ("id","service_id","user_id","action","summary")
     VALUES ($1,$2,$3,$4,$5)`,
    [generateId(), svc.id, svc.user_id, `mod.${pc.kind}_applied`, `Applied ${pc.kind.replace(/_/g, " ")} (${pc.from_plan_id} → ${pc.to_plan_id}).`]
  )

  const { rows: uRows } = await client.query<{ email: string; emailVerified: boolean; name: string }>(
    `SELECT "email","emailVerified","name" FROM "user" WHERE "id" = $1 LIMIT 1`,
    [svc.user_id]
  )
  const { rows: dpRows } = await client.query<{ discord_user_id: string }>(
    `SELECT "discord_user_id" FROM "discord_profiles" WHERE "user_id" = $1 LIMIT 1`,
    [svc.user_id]
  )
  const evt = pc.kind === "addon" ? "hosting.addon_purchased" : pc.kind === "cycle_change" ? "hosting.cycle_changed" : "hosting.upgrade_completed"
  const payload = {
    serviceId: svc.id,
    serviceName: svc.service_name,
    fromPlanName: pc.from_plan_id,
    toPlanName: pc.to_plan_id,
    amountPaise: pc.prorated_paise,
    location: svc.location,
    customerName: uRows[0]?.name,
    serviceUrl: `${config.canonicalAppUrl}/dashboard/services/${encodeURIComponent(svc.id)}`,
    occurredAt: new Date().toISOString(),
  }
  if (uRows[0]?.email) {
    await enqueueNotification(
      { idempotencyKey: `mod:${evt}:email:${pc.id}`, domain: "hosting", eventType: evt, channel: "email", recipientUserId: svc.user_id, recipientAddress: uRows[0].email, payload },
      client
    )
  }
  if (dpRows[0]?.discord_user_id) {
    await enqueueNotification(
      { idempotencyKey: `mod:${evt}:discord:${pc.id}`, domain: "hosting", eventType: evt, channel: "discord_dm", recipientUserId: svc.user_id, recipientAddress: dpRows[0].discord_user_id, fallbackEmail: uRows[0]?.emailVerified ? uRows[0].email : null, payload },
      client
    )
  }
  return { ok: true, status: "applied" }
}
