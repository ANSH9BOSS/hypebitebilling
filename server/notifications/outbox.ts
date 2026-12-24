import type pg from "pg"
import { config } from "../config.ts"
import { getPool } from "../db/pool.ts"
import { generateId } from "../lib/security.ts"
import type { NotificationChannel, NotificationDomain } from "./templates.ts"

export interface EnqueueNotificationInput {
  idempotencyKey: string
  domain: NotificationDomain
  eventType: string
  channel: NotificationChannel
  recipientUserId?: string | null
  recipientAddress: string
  fallbackEmail?: string | null
  payload?: Record<string, unknown>
  maxAttempts?: number
  delayMs?: number
}

export interface EnqueueResult {
  id: string | null
  deduplicated: boolean
}

export async function enqueueNotification(
  input: EnqueueNotificationInput,
  client?: pg.PoolClient
): Promise<EnqueueResult> {
  const executor = client ?? getPool()
  const id = generateId()
  const nextRunAt = new Date(Date.now() + (input.delayMs ?? 0))

  const { rows } = await executor.query<{ id: string }>(
    `INSERT INTO "notification_jobs" (
      "id", "idempotency_key", "domain", "event_type", "channel",
      "recipient_user_id", "recipient_address", "fallback_email",
      "payload", "status", "max_attempts", "next_run_at"
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, 'pending', $10, $11)
    ON CONFLICT ("idempotency_key") DO NOTHING
    RETURNING "id"`,
    [
      id,
      input.idempotencyKey,
      input.domain,
      input.eventType,
      input.channel,
      input.recipientUserId ?? null,
      input.recipientAddress,
      input.fallbackEmail ?? null,
      JSON.stringify({
        occurredAt: new Date().toISOString(),
        ...input.payload,
      }),
      input.maxAttempts ?? config.WORKER_MAX_ATTEMPTS,
      nextRunAt,
    ]
  )

  if (rows.length === 0) {
    return { id: null, deduplicated: true }
  }
  return { id: rows[0].id, deduplicated: false }
}

/**
 * Helper used after a completed session creation (email/password without MFA, MFA verify, or Discord OAuth).
 * Deduplicated strictly by session ID so each new session triggers at most ONE sign-in alert.
 */
export async function enqueueSignInAlert(params: {
  sessionId: string
  userId: string
  email: string
  emailVerified: boolean
  method: string
  ipAddress?: string | null
  discordUserId?: string | null
}): Promise<void> {
  const payload = {
    method: params.method,
    ipAddress: params.ipAddress ?? undefined,
    occurredAt: new Date().toISOString(),
  }

  if (params.discordUserId) {
    await enqueueNotification({
      idempotencyKey: `auth:signin:discord:${params.sessionId}`,
      domain: "auth",
      eventType: "auth.signin",
      channel: "discord_dm",
      recipientUserId: params.userId,
      recipientAddress: params.discordUserId,
      fallbackEmail: params.emailVerified ? params.email : null,
      payload,
    })
  } else if (params.emailVerified) {
    // No Discord linked yet (e.g. during onboarding): send email alert directly
    await enqueueNotification({
      idempotencyKey: `auth:signin:email:${params.sessionId}`,
      domain: "auth",
      eventType: "auth.signin",
      channel: "email",
      recipientUserId: params.userId,
      recipientAddress: params.email,
      payload,
    })
  }
}

export async function enqueueSecurityEventAlert(params: {
  eventType: "auth.password_reset_done" | "auth.email_changed" | "auth.discord_replaced"
  idempotencySuffix: string
  userId: string
  verifiedEmail?: string | null
  discordUserId?: string | null
  payload?: Record<string, unknown>
}): Promise<void> {
  const basePayload = {
    occurredAt: new Date().toISOString(),
    ...params.payload,
  }

  if (params.discordUserId) {
    await enqueueNotification({
      idempotencyKey: `${params.eventType}:discord:${params.idempotencySuffix}`,
      domain: "auth",
      eventType: params.eventType,
      channel: "discord_dm",
      recipientUserId: params.userId,
      recipientAddress: params.discordUserId,
      fallbackEmail: params.verifiedEmail ?? null,
      payload: basePayload,
    })
  }

  if (params.verifiedEmail) {
    await enqueueNotification({
      idempotencyKey: `${params.eventType}:email:${params.idempotencySuffix}`,
      domain: "auth",
      eventType: params.eventType,
      channel: "email",
      recipientUserId: params.userId,
      recipientAddress: params.verifiedEmail,
      payload: basePayload,
    })
  }
}
