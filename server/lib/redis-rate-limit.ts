import type { NextFunction, Request, Response } from "express"
import { config } from "../config.ts"
import { getPool } from "../db/pool.ts"
import { getRedisClient } from "./redis-cache.ts"
import { getClientIp } from "./security.ts"
import { logger } from "./logger.ts"

export interface RateLimitRule {
  name: string
  windowSeconds: number
  max: number
  byAccount?: boolean
  cooldownSeconds?: number
  progressiveDelayMs?: number
  message?: string
}

const abuseStats = new Map<string, { hits: number; blocked: number; lastBlockedAt: string | null }>()

function trackAbuse(rule: string, blocked: boolean): void {
  const prev = abuseStats.get(rule) ?? { hits: 0, blocked: 0, lastBlockedAt: null }
  prev.hits += 1
  if (blocked) {
    prev.blocked += 1
    prev.lastBlockedAt = new Date().toISOString()
  }
  abuseStats.set(rule, prev)
}

export function getRateLimitAbuseMetrics() {
  return Array.from(abuseStats.entries()).map(([rule, s]) => ({
    rule,
    ...s,
  }))
}

export function distributedRateLimit(rule: RateLimitRule) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const ip = getClientIp(req) ?? "unknown"
    const accountId = rule.byAccount && req.authCtx?.user?.id ? `:u:${req.authCtx.user.id}` : ""
    const prefix = (config.REDIS_KEY_PREFIX || "hb:cache:").endsWith(":")
      ? (config.REDIS_KEY_PREFIX || "hb:cache:")
      : `${config.REDIS_KEY_PREFIX}:`
    const bucketKey = `${prefix}rl:${rule.name}:${ip}${accountId}`
    const cooldownKey = `${prefix}rl:cool:${rule.name}:${ip}${accountId}`

    const redis = getRedisClient()
    if (redis && redis.status === "ready") {
      try {
        if (rule.cooldownSeconds && rule.cooldownSeconds > 0) {
          const ttl = await redis.ttl(cooldownKey)
          if (ttl > 0) {
            trackAbuse(rule.name, true)
            res.setHeader("Retry-After", String(ttl))
            res.status(429).json({
              error: rule.message ?? "Too many requests. Temporary cooldown active.",
              code: "RATE_LIMITED",
              retryAfterSeconds: ttl,
              requestId: req.requestId,
            })
            return
          }
        }

        const count = await redis.incr(bucketKey)
        if (count === 1) {
          await redis.expire(bucketKey, rule.windowSeconds)
        }
        const ttl = Math.max(1, await redis.ttl(bucketKey))
        const remaining = Math.max(0, rule.max - count)

        res.setHeader("RateLimit-Limit", String(rule.max))
        res.setHeader("RateLimit-Remaining", String(remaining))
        res.setHeader("RateLimit-Reset", String(Math.ceil(Date.now() / 1000) + ttl))
        res.setHeader("X-RateLimit-Store", "redis")

        if (count > rule.max) {
          trackAbuse(rule.name, true)
          let retryAfter = ttl
          if (rule.cooldownSeconds && rule.cooldownSeconds > 0) {
            await redis.set(cooldownKey, "1", "EX", rule.cooldownSeconds)
            retryAfter = rule.cooldownSeconds
          }
          res.setHeader("Retry-After", String(retryAfter))
          logger.warn({ event: "rate_limit.blocked", rule: rule.name, count, max: rule.max, requestId: req.requestId })
          res.status(429).json({
            error: rule.message ?? "Too many requests. Please wait and try again.",
            code: "RATE_LIMITED",
            retryAfterSeconds: retryAfter,
            requestId: req.requestId,
          })
          return
        }

        trackAbuse(rule.name, false)
        // Progressive slowdown when approaching limit (>75%)
        if (rule.progressiveDelayMs && count > Math.floor(rule.max * 0.75)) {
          const delay = Math.min(1500, rule.progressiveDelayMs * (count - Math.floor(rule.max * 0.75)))
          await new Promise((r) => setTimeout(r, delay))
        }
        next()
        return
      } catch {
        // Fall through cleanly to PostgreSQL limiter
      }
    }

    // Graceful fallback to PostgreSQL-backed rate limiter when Redis is unavailable
    try {
      const pgKey = `${rule.name}:${ip}${accountId}`
      const { rows } = await getPool().query<{ count: number; window_reset_at: Date }>(
        `INSERT INTO "api_rate_limits" ("bucket_key", "count", "window_reset_at")
         VALUES ($1, 1, now() + ($2::text || ' seconds')::interval)
         ON CONFLICT ("bucket_key") DO UPDATE SET
           "count" = CASE WHEN "api_rate_limits"."window_reset_at" <= now() THEN 1 ELSE "api_rate_limits"."count" + 1 END,
           "window_reset_at" = CASE WHEN "api_rate_limits"."window_reset_at" <= now() THEN now() + ($2::text || ' seconds')::interval ELSE "api_rate_limits"."window_reset_at" END
         RETURNING "count", "window_reset_at"`,
        [pgKey, String(rule.windowSeconds)]
      )
      const row = rows[0]
      res.setHeader("RateLimit-Limit", String(rule.max))
      res.setHeader("RateLimit-Remaining", String(Math.max(0, rule.max - row.count)))
      res.setHeader("X-RateLimit-Store", "postgres-fallback")
      if (row.count > rule.max) {
        const retryAfter = Math.max(1, Math.ceil((new Date(row.window_reset_at).getTime() - Date.now()) / 1000))
        trackAbuse(rule.name, true)
        res.setHeader("Retry-After", String(retryAfter))
        res.status(429).json({
          error: rule.message ?? "Too many requests. Please wait and try again.",
          code: "RATE_LIMITED",
          retryAfterSeconds: retryAfter,
          requestId: req.requestId,
        })
        return
      }
      trackAbuse(rule.name, false)
      next()
    } catch {
      // Fail open on simultaneous Redis + DB limiter outage so legitimate webhooks/traffic aren't dropped
      next()
    }
  }
}
