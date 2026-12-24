import os from "node:os"
import { config } from "../config.ts"
import { getPool } from "../db/pool.ts"
import { generateId } from "../lib/security.ts"
import { sendDiscordDm, type DeliveryOutcome } from "./discord-sender.ts"
import { sendEmail } from "./email-sender.ts"
import { enqueueNotification } from "./outbox.ts"
import { renderDiscordDm, renderEmail, type NotificationChannel, type NotificationDomain } from "./templates.ts"

export interface NotificationJobRow {
  id: string
  idempotency_key: string
  domain: NotificationDomain
  event_type: string
  channel: NotificationChannel
  recipient_user_id: string | null
  recipient_address: string
  fallback_email: string | null
  payload: Record<string, unknown>
  status: string
  attempts: number
  max_attempts: number
}

export interface WorkerDeps {
  sendDiscord?: (recipientId: string, payload: ReturnType<typeof renderDiscordDm>) => Promise<DeliveryOutcome>
  sendEmailFn?: (to: string, message: ReturnType<typeof renderEmail>, eventType: string) => Promise<DeliveryOutcome>
}

export function computeBackoffMs(attempt: number): number {
  const base = Math.min(60_000 * 5, 5_000 * Math.pow(2, Math.max(0, attempt - 1)))
  const jitter = Math.floor(Math.random() * 1500)
  return base + jitter
}

export async function claimDueJobs(workerId: string, limit = config.WORKER_BATCH_SIZE): Promise<NotificationJobRow[]> {
  const pool = getPool()
  const { rows } = await pool.query<NotificationJobRow>(
    `WITH due AS (
       SELECT "id"
       FROM "notification_jobs"
       WHERE (
         "status" IN ('pending', 'failed') AND "next_run_at" <= now()
       ) OR (
         "status" = 'processing' AND "locked_at" < now() - ($2::text || ' seconds')::interval
       )
       ORDER BY "next_run_at" ASC, "created_at" ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     )
     UPDATE "notification_jobs" j
     SET
       "status" = 'processing',
       "locked_at" = now(),
       "locked_by" = $3,
       "attempts" = j."attempts" + 1,
       "updated_at" = now()
     FROM due
     WHERE j."id" = due."id"
     RETURNING
       j."id", j."idempotency_key", j."domain", j."event_type", j."channel",
       j."recipient_user_id", j."recipient_address", j."fallback_email",
       j."payload", j."status", j."attempts", j."max_attempts"`,
    [limit, String(config.WORKER_LOCK_TIMEOUT_SECONDS), workerId]
  )
  return rows
}

async function updateWelcomeDmStatus(
  job: NotificationJobRow,
  status: "sent" | "failed" | "blocked_fallback_sent" | "not_configured",
  error?: string
): Promise<void> {
  if (!job.recipient_user_id || job.event_type !== "auth.discord_linked" || job.channel !== "discord_dm") return
  await getPool().query(
    `UPDATE "discord_profiles"
     SET "welcome_dm_status" = $2,
         "welcome_dm_job_id" = $3,
         "welcome_dm_last_attempt_at" = now(),
         "welcome_dm_error" = $4,
         "updated_at" = now()
     WHERE "user_id" = $1`,
    [job.recipient_user_id, status, job.id, error ?? null]
  )
}

async function recordAttempt(
  job: NotificationJobRow,
  outcome: DeliveryOutcome,
  durationMs: number
): Promise<void> {
  await getPool().query(
    `INSERT INTO "notification_attempts" (
       "id", "job_id", "attempt_number", "provider", "outcome",
       "http_status", "error_code", "error_message", "duration_ms"
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      generateId(),
      job.id,
      job.attempts,
      outcome.provider,
      outcome.kind,
      "httpStatus" in outcome ? outcome.httpStatus ?? null : null,
      "errorCode" in outcome ? outcome.errorCode ?? null : null,
      outcome.kind === "sent" ? null : outcome.error,
      durationMs,
    ]
  )
}

async function scheduleEmailFallbackIfNeeded(job: NotificationJobRow, reason: string): Promise<boolean> {
  if (job.channel !== "discord_dm" || !job.fallback_email) return false
  // Only fall back to email for sign-in, welcome, and security alerts
  await enqueueNotification({
    idempotencyKey: `fallback:${job.idempotency_key}`,
    domain: job.domain,
    eventType: job.event_type,
    channel: "email",
    recipientUserId: job.recipient_user_id,
    recipientAddress: job.fallback_email,
    payload: {
      ...job.payload,
      dmFallback: true,
      dmFallbackReason: reason,
    },
  })
  return true
}

export async function processJob(job: NotificationJobRow, deps: WorkerDeps = {}): Promise<DeliveryOutcome> {
  const pool = getPool()
  const started = Date.now()
  let outcome: DeliveryOutcome

  try {
    if (job.channel === "discord_dm") {
      const dmPayload = renderDiscordDm(job.event_type, job.payload)
      outcome = await (deps.sendDiscord ?? sendDiscordDm)(job.recipient_address, dmPayload)
    } else {
      const emailPayload = renderEmail(job.event_type, job.payload)
      outcome = await (deps.sendEmailFn ?? sendEmail)(job.recipient_address, emailPayload, job.event_type)
    }
  } catch (err) {
    outcome = {
      kind: "temporary_error",
      provider: job.channel,
      error: (err as Error).message,
    }
  }

  const durationMs = Date.now() - started
  await recordAttempt(job, outcome, durationMs)

  if (outcome.kind === "sent") {
    await pool.query(
      `UPDATE "notification_jobs"
       SET "status" = 'sent', "sent_at" = now(), "provider_message_id" = $2,
           "last_error" = NULL, "locked_at" = NULL, "locked_by" = NULL, "updated_at" = now()
       WHERE "id" = $1`,
      [job.id, outcome.messageId]
    )
    await updateWelcomeDmStatus(job, "sent")
    return outcome
  }

  if (outcome.kind === "not_configured") {
    await pool.query(
      `UPDATE "notification_jobs"
       SET "status" = 'dead_letter', "last_error" = $2,
           "locked_at" = NULL, "locked_by" = NULL, "updated_at" = now()
       WHERE "id" = $1`,
      [job.id, outcome.error]
    )
    await updateWelcomeDmStatus(job, "not_configured", outcome.error)
    return outcome
  }

  if (outcome.kind === "permanent_blocked") {
    await pool.query(
      `UPDATE "notification_jobs"
       SET "status" = 'dead_letter', "last_error" = $2,
           "locked_at" = NULL, "locked_by" = NULL, "updated_at" = now()
       WHERE "id" = $1`,
      [job.id, outcome.error]
    )
    const fellBack = await scheduleEmailFallbackIfNeeded(job, outcome.error)
    await updateWelcomeDmStatus(job, fellBack ? "blocked_fallback_sent" : "failed", outcome.error)
    return outcome
  }

  if (outcome.kind === "permanent_error" || job.attempts >= job.max_attempts) {
    await pool.query(
      `UPDATE "notification_jobs"
       SET "status" = 'dead_letter', "last_error" = $2,
           "locked_at" = NULL, "locked_by" = NULL, "updated_at" = now()
       WHERE "id" = $1`,
      [job.id, outcome.error]
    )
    const fellBack = await scheduleEmailFallbackIfNeeded(job, outcome.error)
    await updateWelcomeDmStatus(job, fellBack ? "blocked_fallback_sent" : "failed", outcome.error)
    return outcome
  }

  const delayMs = outcome.kind === "rate_limited" ? outcome.retryAfterMs : computeBackoffMs(job.attempts)
  await pool.query(
    `UPDATE "notification_jobs"
     SET "status" = 'failed', "last_error" = $2,
         "next_run_at" = now() + ($3::text || ' milliseconds')::interval,
         "locked_at" = NULL, "locked_by" = NULL, "updated_at" = now()
     WHERE "id" = $1`,
    [job.id, outcome.error, String(delayMs)]
  )
  return outcome
}

export async function runWorkerBatch(workerId = `${os.hostname()}-${process.pid}`, deps: WorkerDeps = {}): Promise<number> {
  const jobs = await claimDueJobs(workerId)
  for (const job of jobs) {
    await processJob(job, deps)
  }
  return jobs.length
}

export function startNotificationWorkerLoop(): () => void {
  const workerId = `${os.hostname()}-${process.pid}`
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null

  const tick = async () => {
    if (stopped) return
    try {
      const count = await runWorkerBatch(workerId)
      const nextDelay = count >= config.WORKER_BATCH_SIZE ? 100 : config.WORKER_POLL_INTERVAL_MS
      if (!stopped) timer = setTimeout(tick, nextDelay)
    } catch (err) {
      console.error("[worker] Batch error:", (err as Error).message)
      if (!stopped) timer = setTimeout(tick, config.WORKER_POLL_INTERVAL_MS * 2)
    }
  }

  console.log(`[worker] Starting notification worker (${workerId})`)
  void tick()

  return () => {
    stopped = true
    if (timer) clearTimeout(timer)
  }
}
