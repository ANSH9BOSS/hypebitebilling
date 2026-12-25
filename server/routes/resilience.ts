import { Router } from "express"
import { getPool } from "../db/pool.ts"
import { getAllCircuitBreakers, getCircuitBreaker } from "../lib/circuit-breaker.ts"
import { INSTANCE_ID } from "../lib/idempotency.ts"
import { requirePermission } from "../lib/rbac.ts"
import { getCacheMetrics, getRedisClient } from "../lib/redis-cache.ts"
import { recordAuditLog } from "../lib/security.ts"
import { requireOnboardingComplete } from "../middleware/auth.ts"

export const healthProbesRouter = Router()
export const resilienceAdminRouter = Router()

let shuttingDown = false
export function markShuttingDown() {
  shuttingDown = true
}

// Minimal public liveness probe (zero secrets or internal topology exposed)
healthProbesRouter.get("/health/live", (_req, res) => {
  res.status(shuttingDown ? 503 : 200).json({ ok: !shuttingDown, status: shuttingDown ? "draining" : "live" })
})

// Minimal public readiness probe (DB required; Redis optional since DB fallback exists)
healthProbesRouter.get("/health/ready", async (_req, res) => {
  if (shuttingDown) {
    res.status(503).json({ ok: false, status: "draining" })
    return
  }
  let dbOk = false
  try {
    await getPool().query("SELECT 1")
    dbOk = true
  } catch {
    dbOk = false
  }
  const redis = getRedisClient()
  const redisReady = Boolean(redis && redis.status === "ready")
  res.status(dbOk ? 200 : 503).json({
    ok: dbOk,
    status: dbOk ? "ready" : "not_ready",
    dependencies: {
      database: dbOk ? "up" : "down",
      cache: redisReady ? "up" : "degraded_fallback",
    },
  })
})

healthProbesRouter.get("/health", async (_req, res) => {
  if (shuttingDown) {
    res.status(503).json({ ok: false })
    return
  }
  try {
    await getPool().query("SELECT 1")
    res.status(200).json({ ok: true })
  } catch {
    res.status(503).json({ ok: false })
  }
})

// =========================================================
// ADMIN QUEUES, CIRCUIT BREAKERS & SCALING READINESS API
// =========================================================

resilienceAdminRouter.use(requireOnboardingComplete)

resilienceAdminRouter.get("/queues/overview", requirePermission("analytics.view"), async (_req, res) => {
  const pool = getPool()
  const [notifStats, provStats, deadNotifs, failedProv, workersRes, locksRes] = await Promise.all([
    pool.query<{ status: string; cnt: number }>(
      `SELECT "status", COUNT(*)::int AS cnt FROM "notification_jobs" GROUP BY 1`
    ),
    pool.query<{ status: string; cnt: number }>(
      `SELECT "status", COUNT(*)::int AS cnt FROM "provisioning_jobs" GROUP BY 1`
    ),
    pool.query(
      `SELECT "id","domain","event_type","channel","status","attempts","last_error","updated_at"
       FROM "notification_jobs"
       WHERE "status" IN ('failed','dead_letter')
       ORDER BY "updated_at" DESC LIMIT 25`
    ),
    pool.query(
      `SELECT "id","kind","plan_id","location","status","attempts","last_error","updated_at"
       FROM "provisioning_jobs"
       WHERE "status" IN ('failed','dead_letter')
       ORDER BY "updated_at" DESC LIMIT 25`
    ),
    pool.query(`SELECT * FROM "worker_heartbeats" ORDER BY "last_run_at" DESC LIMIT 30`).catch(() => ({ rows: [] })),
    pool.query(`SELECT "lock_key","owner_instance","expires_at","acquired_at" FROM "distributed_locks" WHERE "expires_at" > now() ORDER BY "acquired_at" DESC LIMIT 20`).catch(() => ({ rows: [] })),
  ])

  const toMap = (rows: Array<{ status: string; cnt: number }>) => {
    const m: Record<string, number> = {}
    for (const r of rows) m[r.status] = Number(r.cnt)
    return m
  }

  res.json({
    instanceId: INSTANCE_ID,
    statelessReady: true,
    cache: getCacheMetrics(),
    queues: {
      notifications: toMap(notifStats.rows),
      provisioning: toMap(provStats.rows),
    },
    deadLetters: {
      notifications: deadNotifs.rows,
      provisioning: failedProv.rows,
    },
    workers: workersRes.rows,
    activeLocks: locksRes.rows,
    circuitBreakers: getAllCircuitBreakers(),
  })
})

resilienceAdminRouter.post("/queues/:queue/:id/retry", requirePermission("servers.provision"), async (req, res) => {
  const queue = req.params.queue === "provisioning" ? "provisioning_jobs" : req.params.queue === "notifications" ? "notification_jobs" : null
  if (!queue) { res.status(400).json({ error: "Unknown queue." }); return }
  const id = String(req.params.id ?? "").trim()
  await getPool().query(
    queue === "notification_jobs"
      ? `UPDATE "notification_jobs" SET "status"='pending',"next_run_at"=now(),"last_error"=NULL,"updated_at"=now() WHERE "id"=$1 AND "status" IN ('failed','dead_letter')`
      : `UPDATE "provisioning_jobs" SET "status"='pending',"last_error"=NULL,"updated_at"=now() WHERE "id"=$1 AND "status" IN ('failed','dead_letter')`,
    [id]
  )
  await recordAuditLog({ userId: req.authCtx!.user.id, eventType: "queue.job_retried", metadata: { queue, id } })
  res.json({ ok: true })
})

resilienceAdminRouter.post("/queues/:queue/:id/cancel", requirePermission("servers.provision"), async (req, res) => {
  const queue = req.params.queue === "provisioning" ? "provisioning_jobs" : req.params.queue === "notifications" ? "notification_jobs" : null
  if (!queue) { res.status(400).json({ error: "Unknown queue." }); return }
  const id = String(req.params.id ?? "").trim()
  await getPool().query(
    `UPDATE "${queue}" SET "status"='cancelled',"updated_at"=now() WHERE "id"=$1 AND "status" IN ('pending','queued','failed','dead_letter')`,
    [id]
  )
  await recordAuditLog({ userId: req.authCtx!.user.id, eventType: "queue.job_cancelled", metadata: { queue, id } })
  res.json({ ok: true })
})

resilienceAdminRouter.get("/circuit-breakers", requirePermission("analytics.view"), (_req, res) => {
  res.json({ items: getAllCircuitBreakers() })
})

resilienceAdminRouter.post("/circuit-breakers/:name/reset", requirePermission("settings.manage"), async (req, res) => {
  const name = String(req.params.name ?? "").trim()
  const cb = getCircuitBreaker(name)
  cb.reset()
  await recordAuditLog({ userId: req.authCtx!.user.id, eventType: "circuit_breaker.reset", metadata: { dependency: name } })
  res.json({ ok: true, breaker: cb.snapshot() })
})
