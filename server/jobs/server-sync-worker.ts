import { config } from "../config.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import { getAutomationSettings, recordWorkerHeartbeat } from "../lib/automation.ts"
import { findPanelServerByExternalId, getPterodactylConfig } from "../lib/pterodactyl.ts"
import { isBridgeConfigured } from "../lib/ptero-bridge.ts"
import { generateId, recordAuditLog } from "../lib/security.ts"
import { enqueueNotification } from "../notifications/outbox.ts"
import { syncAllPterodactylInventory } from "../routes/pterodactyl-sync.ts"

let lastFullInventorySyncMs = 0

/**
 * Background reconciliation & Hourly Lab auto-expiration worker.
 * - Expires Hourly Lab sessions at `expires_at` (never auto-renews).
 * - Surfaces missing/failed/discrepant servers to Owners in `service_reconciliation_issues`.
 * - Never destructively deletes or modifies customer files automatically.
 */
export async function runServerSyncSweep(): Promise<{
  expiredHourly: number
  hourlyRemindersSent: number
  discrepanciesFound: number
  scheduledCancelsApplied: number
}> {
  const startedAt = Date.now()
  const settings = await getAutomationSettings(getPool())
  if (settings.automationPaused) {
    await recordWorkerHeartbeat("server_sync", {
      ok: true,
      durationMs: Date.now() - startedAt,
      processed: 0,
      meta: { paused: true },
    })
    return { expiredHourly: 0, hourlyRemindersSent: 0, discrepanciesFound: 0, scheduledCancelsApplied: 0 }
  }
  let expiredHourly = 0
  let hourlyRemindersSent = 0
  let discrepanciesFound = 0
  let scheduledCancelsApplied = 0

  // 0. Hourly Lab expiration reminders (deduplicated per configured minute mark)
  if (settings.hourlyReminderMinutes.length > 0) {
    await withTransaction(async (client) => {
      for (const mins of settings.hourlyReminderMinutes) {
        const key = `${mins}m`
        const { rows: remRows } = await client.query<{
          id: string
          user_id: string
          service_name: string
          email: string
          emailVerified: boolean
          discord_user_id: string | null
        }>(
          `SELECT s."id", s."user_id", s."service_name", u."email", u."emailVerified", dp."discord_user_id"
           FROM "services" s
           JOIN "user" u ON u."id" = s."user_id"
           LEFT JOIN "discord_profiles" dp ON dp."user_id" = s."user_id"
           WHERE s."product_kind" = 'hourly-lab'
             AND s."status" = 'active'
             AND s."expires_at" IS NOT NULL
             AND s."expires_at" > now()
             AND s."expires_at" <= now() + ($1::int * interval '1 minute')
             AND NOT ($2 = ANY(COALESCE(s."hourly_reminder_sent_keys", '{}'::text[])))
           LIMIT 30
           FOR UPDATE OF s SKIP LOCKED`,
          [mins, key]
        )
        for (const r of remRows) {
          await client.query(
            `UPDATE "services"
             SET "hourly_reminder_sent_keys" = array_append(COALESCE("hourly_reminder_sent_keys",'{}'::text[]), $2),
                 "lifecycle_state" = 'expiring_soon'
             WHERE "id" = $1`,
            [r.id, key]
          )
          await enqueueNotification(
            {
              idempotencyKey: `hosting:hourly_rem:${r.id}:${key}`,
              domain: "hosting",
              eventType: "hosting.hourly_reminder",
              channel: "email",
              recipientUserId: r.user_id,
              recipientAddress: r.email,
              payload: {
                serviceId: r.id,
                serviceName: r.service_name,
                title: `Hourly Lab ending in ${mins}m`,
                message: `Your session (${r.service_name}) expires in ~${mins} minutes. Extend it from your dashboard to keep it running.`,
                url: `${config.canonicalAppUrl}/dashboard/services/${encodeURIComponent(r.id)}/billing`,
              },
            },
            client
          )
          hourlyRemindersSent++
        }
      }
    })
  }

  // 1. Auto-expire Hourly Lab sessions whose purchased window ended (respecting Owner setting)
  expiredHourly = !settings.hourlyAutoSuspendEnabled
    ? 0
    : await withTransaction(async (client) => {
    const { rows } = await client.query<{
      id: string
      user_id: string
      service_name: string
      plan_id: string
      location: string
      pterodactyl_server_id: number | null
      email: string
      emailVerified: boolean
      discord_user_id: string | null
    }>(
      `SELECT s."id", s."user_id", s."service_name", s."plan_id", s."location", s."pterodactyl_server_id",
              u."email", u."emailVerified", dp."discord_user_id"
       FROM "services" s
       JOIN "user" u ON u."id" = s."user_id"
       LEFT JOIN "discord_profiles" dp ON dp."user_id" = s."user_id"
       WHERE s."product_kind" = 'hourly-lab'
         AND s."expires_at" IS NOT NULL
         AND s."expires_at" <= now()
         AND s."billing_status" <> 'expired'
       LIMIT 30
       FOR UPDATE OF s SKIP LOCKED`
    )

    for (const s of rows) {
      await client.query(
        `UPDATE "services"
         SET "status" = 'suspended',
             "billing_status" = 'expired',
             "runtime_status" = 'suspended',
             "lifecycle_state" = 'suspended',
             "data_retention_state" = 'suspended',
             "retention_ends_at" = now() + ($2::int * interval '1 hour'),
             "suspension_reason_type" = 'hourly_expired',
             "updated_at" = now()
         WHERE "id" = $1`,
        [s.id, settings.hourlyDataRetentionHours]
      )
      await client.query(
        `INSERT INTO "service_activity_logs" ("id","service_id","user_id","action","summary")
         VALUES ($1,$2,$3,'hourly_expired','Hourly Lab session reached its purchased end time and was expired.')`,
        [generateId(), s.id, s.user_id]
      )
      if (s.pterodactyl_server_id && config.PROVISIONING_ENABLED) {
        await client.query(
          `INSERT INTO "provisioning_jobs" ("id","service_id","user_id","kind","external_id","plan_id","location","pterodactyl_server_id","status")
           VALUES ($1,$2,$3,'suspend',$4,$5,$6,$7,'pending')
           ON CONFLICT ("external_id") DO NOTHING`,
          [generateId(), s.id, s.user_id, `hourly-exp-${s.id}`, s.plan_id, s.location, s.pterodactyl_server_id]
        )
      }
      const payload = {
        serviceId: s.id,
        serviceName: s.service_name,
        title: "Hourly Lab session expired",
        message: `Your hourly session (${s.service_name}) has ended and been suspended.`,
        url: `${config.canonicalAppUrl}/dashboard/services/${encodeURIComponent(s.id)}`,
      }
      await enqueueNotification(
        {
          idempotencyKey: `hosting:hourly_expired:email:${s.id}`,
          domain: "hosting",
          eventType: "hosting.hourly_expired",
          channel: "email",
          recipientUserId: s.user_id,
          recipientAddress: s.email,
          payload,
        },
        client
      )
      if (s.discord_user_id) {
        await enqueueNotification(
          {
            idempotencyKey: `hosting:hourly_expired:discord:${s.id}`,
            domain: "hosting",
            eventType: "hosting.hourly_expired",
            channel: "discord_dm",
            recipientUserId: s.user_id,
            recipientAddress: s.discord_user_id,
            fallbackEmail: s.emailVerified ? s.email : null,
            payload,
          },
          client
        )
      }
    }
    return rows.length
  })

  // 2. Apply scheduled cancellations whose effective date arrived
  scheduledCancelsApplied = await withTransaction(async (client) => {
    const { rows } = await client.query<{ id: string; user_id: string }>(
      `UPDATE "services"
       SET "status" = 'suspended',
           "billing_status" = 'cancelled',
           "runtime_status" = 'suspended',
           "auto_renew_enabled" = false,
           "suspension_reason_type" = 'billing',
           "updated_at" = now()
       WHERE "billing_status" = 'pending_cancellation'
         AND "scheduled_cancel_at" IS NOT NULL
         AND "scheduled_cancel_at" <= now()
       RETURNING "id", "user_id"`
    )
    for (const r of rows) {
      await client.query(
        `INSERT INTO "service_activity_logs" ("id","service_id","user_id","action","summary")
         VALUES ($1,$2,$3,'cancellation_applied','Scheduled cancellation took effect at end of billing period.')`,
        [generateId(), r.id, r.user_id]
      )
    }
    return rows.length
  })

  // 3. Reconcile failed provisioning jobs & missing panel servers (non-destructive!)
  await withTransaction(async (client) => {
    const { rows: failedJobs } = await client.query<{ id: string; service_id: string | null; last_error: string | null }>(
      `SELECT "id", "service_id", "last_error" FROM "provisioning_jobs" WHERE "status" = 'failed' LIMIT 20`
    )
    for (const fj of failedJobs) {
      const exists = await client.query(
        `SELECT 1 FROM "service_reconciliation_issues" WHERE "issue_type" = 'failed_install' AND "detail_json"->>'jobId' = $1 AND "status" = 'open' LIMIT 1`,
        [fj.id]
      )
      if (exists.rowCount === 0) {
        await client.query(
          `INSERT INTO "service_reconciliation_issues" ("id","service_id","issue_type","severity","summary","detail_json")
           VALUES ($1,$2,'failed_install','critical','Provisioning job failed and requires Owner review.',$3::jsonb)`,
          [generateId(), fj.service_id, JSON.stringify({ jobId: fj.id, error: fj.last_error ?? "Unknown error" })]
        )
        discrepanciesFound++
      }
    }

    // Surface orphaned services (non-complimentary, non-claimed services with no linked invoice)
    const { rows: orphans } = await client.query<{ id: string }>(
      `SELECT "id" FROM "services"
       WHERE "invoice_id" IS NULL
         AND "is_complimentary" = false
         AND "claimed_unbilled" = false
         AND "status" IN ('active','suspended')
       LIMIT 20`
    )
    for (const o of orphans) {
      const exists = await client.query(
        `SELECT 1 FROM "service_reconciliation_issues" WHERE "service_id" = $1 AND "issue_type" = 'orphaned_service' AND "status" = 'open' LIMIT 1`,
        [o.id]
      )
      if (exists.rowCount === 0) {
        await client.query(
          `INSERT INTO "service_reconciliation_issues" ("id","service_id","issue_type","severity","summary","detail_json")
           VALUES ($1,$2,'orphaned_service','warning','Active service has no linked billing invoice.',$3::jsonb)`,
          [generateId(), o.id, JSON.stringify({ serviceId: o.id })]
        )
        discrepanciesFound++
      }
    }

    // Verify linked server existence over local bridge or fallback HTTP API
    if (getPterodactylConfig().configured) {
      const { rows: svcs } = await client.query<{ id: string; external_id: string; status: string }>(
        `SELECT "id","external_id","status" FROM "services"
         WHERE "external_id" IS NOT NULL AND "status" IN ('active','suspended')
         ORDER BY COALESCE("last_synced_at", '1970-01-01'::timestamptz) ASC
         LIMIT 10`
      )
      for (const svc of svcs) {
        try {
          const panel = await findPanelServerByExternalId(svc.external_id)
          if (!panel) {
            await client.query(
              `INSERT INTO "service_reconciliation_issues" ("id","service_id","issue_type","severity","summary","detail_json")
               VALUES ($1,$2,'missing_server','critical','Linked server was not found on Pterodactyl panel.',$3::jsonb)`,
              [generateId(), svc.id, JSON.stringify({ externalId: svc.external_id })]
            )
            discrepanciesFound++
          } else {
            const expectedSusp = svc.status === "suspended"
            if (panel.suspended !== expectedSusp) {
              await client.query(
                `UPDATE "services" SET "sync_discrepancy" = $2, "last_synced_at" = now() WHERE "id" = $1`,
                [svc.id, `panel_suspended=${panel.suspended}, billing_status=${svc.status}`]
              )
              discrepanciesFound++
            } else {
              await client.query(
                `UPDATE "services" SET "runtime_status" = CASE WHEN $2 THEN 'suspended' ELSE "runtime_status" END,
                 "sync_discrepancy" = NULL, "last_synced_at" = now() WHERE "id" = $1`,
                [svc.id, panel.suspended]
              )
            }
          }
        } catch {
          // Node/panel unreachable — leave existing state untouched and retry next sweep
        }
      }
    }
  })

  // 4. Automatic background Pterodactyl inventory + install->ready delivery sync (every ~5 min)
  if (isBridgeConfigured() && Date.now() - lastFullInventorySyncMs >= 5 * 60_000) {
    lastFullInventorySyncMs = Date.now()
    try {
      await syncAllPterodactylInventory(null, "auto")
    } catch {
      // Non-fatal: bridge may be restarting during deploys; retry next sweep
    }
  }

  if (expiredHourly > 0 || discrepanciesFound > 0 || scheduledCancelsApplied > 0) {
    await recordAuditLog({
      eventType: "hosting.sync_sweep",
      metadata: { expiredHourly, discrepanciesFound, scheduledCancelsApplied },
    })
  }
  await recordWorkerHeartbeat("server_sync", {
    ok: true,
    durationMs: Date.now() - startedAt,
    processed: expiredHourly + hourlyRemindersSent + scheduledCancelsApplied + discrepanciesFound,
    meta: { expiredHourly, hourlyRemindersSent, scheduledCancelsApplied, discrepanciesFound },
  })
  return { expiredHourly, hourlyRemindersSent, discrepanciesFound, scheduledCancelsApplied }
}

export function startServerSyncLoop(): () => void {
  let stopped = false
  let running = false
  const tick = async () => {
    if (stopped || running) return
    running = true
    try {
      await runServerSyncSweep()
    } catch (err) {
      console.error("[server-sync] Sweep failed:", (err as Error).message)
    } finally {
      running = false
    }
  }
  const initial = setTimeout(() => void tick(), 20_000)
  const interval = setInterval(() => void tick(), 2 * 60_000)
  return () => {
    stopped = true
    clearTimeout(initial)
    clearInterval(interval)
  }
}
