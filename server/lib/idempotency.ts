import crypto from "node:crypto"
import os from "node:os"
import { getPool } from "../db/pool.ts"

export const INSTANCE_ID =
  process.env.INSTANCE_ID || `${os.hostname()}-${process.pid}-${crypto.randomBytes(3).toString("hex")}`

export function hashIdempotencyPayload(payload: unknown): string {
  const canonical = JSON.stringify(payload ?? {}, (_k, v) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      return Object.keys(v as Record<string, unknown>)
        .sort()
        .reduce<Record<string, unknown>>((acc, key) => {
          acc[key] = (v as Record<string, unknown>)[key]
          return acc
        }, {})
    }
    return v
  })
  return crypto.createHash("sha256").update(canonical).digest("hex")
}

export type IdempotencyClaimResult =
  | { state: "acquired"; requestHash: string }
  | { state: "replayed"; statusCode: number; body: unknown }
  | { state: "conflict"; message: string }
  | { state: "in_progress"; message: string }

/**
 * Atomically claims an idempotency key in PostgreSQL (never relies solely on Redis locks).
 */
export async function claimIdempotencyKey(params: {
  principalId: string
  operation: string
  idempotencyKey: string
  payload: unknown
  ttlHours?: number
}): Promise<IdempotencyClaimResult> {
  const pool = getPool()
  const requestHash = hashIdempotencyPayload(params.payload)
  const ttlHours = Math.max(1, Math.min(168, Math.floor(params.ttlHours ?? 24)))

  const ins = await pool.query(
    `INSERT INTO "idempotency_keys" (
       "principal_id", "operation", "idempotency_key", "request_hash", "status", "expires_at"
     ) VALUES ($1, $2, $3, $4, 'processing', now() + ($5::text || ' hours')::interval)
     ON CONFLICT ("principal_id", "operation", "idempotency_key") DO NOTHING
     RETURNING "idempotency_key"`,
    [params.principalId, params.operation, params.idempotencyKey, requestHash, String(ttlHours)]
  )
  if (ins.rowCount && ins.rowCount > 0) {
    return { state: "acquired", requestHash }
  }

  const { rows } = await pool.query<{
    request_hash: string
    status: string
    response_status: number | null
    response_json: unknown
  }>(
    `SELECT "request_hash", "status", "response_status", "response_json"
     FROM "idempotency_keys"
     WHERE "principal_id" = $1 AND "operation" = $2 AND "idempotency_key" = $3
     LIMIT 1`,
    [params.principalId, params.operation, params.idempotencyKey]
  )
  const existing = rows[0]
  if (!existing) {
    return { state: "in_progress", message: "Request is being processed. Please retry shortly." }
  }
  if (existing.request_hash !== requestHash) {
    return {
      state: "conflict",
      message: "Idempotency-Key was already used with a different request payload.",
    }
  }
  if (existing.status === "completed" && existing.response_status !== null) {
    return {
      state: "replayed",
      statusCode: existing.response_status,
      body: existing.response_json,
    }
  }
  return {
    state: "in_progress",
    message:
      existing.status === "uncertain"
        ? "Previous attempt outcome is uncertain and pending reconciliation. Do not resubmit yet."
        : "Identical request is already in progress.",
  }
}

export async function finalizeIdempotencyKey(params: {
  principalId: string
  operation: string
  idempotencyKey: string
  status: "completed" | "uncertain" | "failed"
  responseStatus?: number
  responseBody?: unknown
}): Promise<void> {
  await getPool()
    .query(
      `UPDATE "idempotency_keys"
       SET "status" = $4,
           "response_status" = $5,
           "response_json" = $6::jsonb,
           "updated_at" = now()
       WHERE "principal_id" = $1 AND "operation" = $2 AND "idempotency_key" = $3`,
      [
        params.principalId,
        params.operation,
        params.idempotencyKey,
        params.status,
        params.responseStatus ?? null,
        params.responseBody !== undefined ? JSON.stringify(params.responseBody) : null,
      ]
    )
    .catch(() => undefined)
}

/**
 * Distributed PostgreSQL lease lock ensuring scheduled tasks (renewals, cleanup, sync, backups)
 * run on ONLY ONE worker instance at a time in horizontally scaled deployments.
 */
export async function withDistributedLock<T>(
  lockKey: string,
  leaseSeconds: number,
  fn: () => Promise<T>
): Promise<{ acquired: boolean; result?: T }> {
  const pool = getPool()
  const safeLease = Math.max(5, Math.min(3600, Math.floor(leaseSeconds)))
  const acquire = await pool.query(
    `INSERT INTO "distributed_locks" ("lock_key", "owner_instance", "expires_at", "acquired_at")
     VALUES ($1, $2, now() + ($3::text || ' seconds')::interval, now())
     ON CONFLICT ("lock_key") DO UPDATE SET
       "owner_instance" = EXCLUDED."owner_instance",
       "expires_at" = EXCLUDED."expires_at",
       "acquired_at" = now()
     WHERE "distributed_locks"."expires_at" <= now()
        OR "distributed_locks"."owner_instance" = EXCLUDED."owner_instance"
     RETURNING "lock_key"`,
    [lockKey, INSTANCE_ID, String(safeLease)]
  )
  if (!acquire.rowCount || acquire.rowCount === 0) {
    return { acquired: false }
  }
  try {
    const result = await fn()
    return { acquired: true, result }
  } finally {
    await pool
      .query(`DELETE FROM "distributed_locks" WHERE "lock_key" = $1 AND "owner_instance" = $2`, [
        lockKey,
        INSTANCE_ID,
      ])
      .catch(() => undefined)
  }
}
