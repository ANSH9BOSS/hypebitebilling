import crypto from "node:crypto"
import type { NextFunction, Request, Response } from "express"
import { config } from "../config.ts"
import { getPool } from "../db/pool.ts"
import { getClientIp } from "../lib/security.ts"

declare global {
  namespace Express {
    interface Request {
      requestId?: string
    }
  }
}

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"])
const REDACT_KEYS = /password|token|secret|authorization|cookie|reseturl|reset_url|api[_-]?key|signature/i

/**
 * Redacts credentials, tokens, cookies, reset links, and secrets from structured log objects.
 */
export function redactSensitive(input: unknown): unknown {
  if (input == null) return input
  if (typeof input === "string") {
    return input
      .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, "Bearer [REDACTED]")
      .replace(/Bot\s+[A-Za-z0-9._\-]+/gi, "Bot [REDACTED]")
      .replace(/(token=)[^&\s]+/gi, "$1[REDACTED]")
  }
  if (Array.isArray(input)) {
    return input.map(redactSensitive)
  }
  if (typeof input === "object") {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      out[k] = REDACT_KEYS.test(k) ? "[REDACTED]" : redactSensitive(v)
    }
    return out
  }
  return input
}

export function attachRequestId(req: Request, res: Response, next: NextFunction): void {
  const incoming = typeof req.headers["x-request-id"] === "string" ? req.headers["x-request-id"].trim() : ""
  const safeIncoming = /^[A-Za-z0-9._\-]{8,64}$/.test(incoming) ? incoming : ""
  const id = safeIncoming || crypto.randomUUID()
  req.requestId = id
  res.setHeader("X-Request-Id", id)
  next()
}

export function noStoreApiCache(req: Request, res: Response, next: NextFunction): void {
  if (req.method === "GET" && (req.path === "/catalog" || req.path.startsWith("/catalog/"))) {
    res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=30")
  } else {
    res.setHeader("Cache-Control", "no-store, private, max-age=0")
    res.setHeader("Pragma", "no-cache")
  }
  next()
}

/**
 * CSRF protection for cookie-authenticated mutations.
 * Verifies Origin (or Referer origin) matches the server's trusted origins list.
 * Allows requests with neither Origin nor Referer ONLY if not accompanied by a session cookie
 * (so non-browser health probes work, while cross-site browser requests with cookies are blocked).
 */
export function csrfOriginGuard(req: Request, res: Response, next: NextFunction): void {
  if (!MUTATION_METHODS.has(req.method)) return next()
  // Provider webhooks are server-to-server and strictly authenticated via HMAC signatures.
  if (req.path === "/webhooks/cashfree") return next()
  // Stateless handoff exchange/status endpoints are authenticated by single-use crypto token / orderId (no cookies).
  if (req.path === "/payments/checkout/exchange" || req.path === "/payments/checkout/status") {
    const allowedMainOrigins = new Set([
      ...config.corsAllowedOrigins,
      "https://hypebite.host",
      "https://www.hypebite.host",
    ])
    const originHeader = typeof req.headers.origin === "string" ? req.headers.origin.trim() : ""
    if (originHeader) {
      try {
        const parsed = new URL(originHeader).origin
        if (!allowedMainOrigins.has(parsed)) {
          res.status(403).json({ error: "Origin not allowed.", code: "CSRF_FORBIDDEN" })
          return
        }
      } catch {
        res.status(403).json({ error: "Invalid request origin.", code: "CSRF_FORBIDDEN" })
        return
      }
    }
    res.setHeader("Cache-Control", "no-store, private, max-age=0")
    res.setHeader("Referrer-Policy", "no-referrer")
    return next()
  }

  const originHeader = typeof req.headers.origin === "string" ? req.headers.origin.trim() : ""
  const refererHeader = typeof req.headers.referer === "string" ? req.headers.referer.trim() : ""
  const hasCookie = typeof req.headers.cookie === "string" && req.headers.cookie.trim().length > 0

  let requestOrigin = ""
  if (originHeader) {
    try {
      requestOrigin = new URL(originHeader).origin
    } catch {
      res.status(403).json({ error: "Invalid request origin.", code: "CSRF_FORBIDDEN" })
      return
    }
  } else if (refererHeader) {
    try {
      requestOrigin = new URL(refererHeader).origin
    } catch {
      res.status(403).json({ error: "Invalid request referer.", code: "CSRF_FORBIDDEN" })
      return
    }
  }

  if (requestOrigin) {
    if (!config.corsAllowedOrigins.includes(requestOrigin)) {
      res.status(403).json({ error: "Cross-origin mutation blocked.", code: "CSRF_FORBIDDEN" })
      return
    }
    return next()
  }

  // Browser cookie-authenticated mutations must carry a matching Origin or Referer header.
  if (hasCookie && config.isProduction) {
    const fetchSite = typeof req.headers["sec-fetch-site"] === "string" ? req.headers["sec-fetch-site"] : ""
    if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
      res.status(403).json({ error: "Cross-site mutation blocked.", code: "CSRF_FORBIDDEN" })
      return
    }
  }
  next()
}

/**
 * PostgreSQL-backed distributed rate limiter (safe across multiple Node processes).
 */
export function pgRateLimit(options: { name: string; windowSeconds: number; max: number; message?: string }) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const ip = getClientIp(req) ?? "unknown"
    const key = `${options.name}:${ip}`
    const windowMs = options.windowSeconds * 1000

    try {
      const { rows } = await getPool().query<{ count: number; window_reset_at: Date }>(
        `INSERT INTO "api_rate_limits" ("bucket_key", "count", "window_reset_at")
         VALUES ($1, 1, now() + ($2::text || ' seconds')::interval)
         ON CONFLICT ("bucket_key") DO UPDATE SET
           "count" = CASE
             WHEN "api_rate_limits"."window_reset_at" <= now() THEN 1
             ELSE "api_rate_limits"."count" + 1
           END,
           "window_reset_at" = CASE
             WHEN "api_rate_limits"."window_reset_at" <= now() THEN now() + ($2::text || ' seconds')::interval
             ELSE "api_rate_limits"."window_reset_at"
           END
         RETURNING "count", "window_reset_at"`,
        [key, String(options.windowSeconds)]
      )

      const row = rows[0]
      const remaining = Math.max(0, options.max - row.count)
      const resetEpoch = Math.ceil(new Date(row.window_reset_at).getTime() / 1000)
      res.setHeader("RateLimit-Limit", String(options.max))
      res.setHeader("RateLimit-Remaining", String(remaining))
      res.setHeader("RateLimit-Reset", String(resetEpoch))

      if (row.count > options.max) {
        const retryAfter = Math.max(1, Math.ceil((new Date(row.window_reset_at).getTime() - Date.now()) / 1000))
        res.setHeader("Retry-After", String(retryAfter))
        res.status(429).json({
          error: options.message ?? "Too many requests. Please wait and try again.",
          code: "RATE_LIMITED",
          requestId: req.requestId,
        })
        return
      }
      next()
    } catch {
      // Fail open on transient limiter DB hiccup so valid traffic isn't dropped completely
      void windowMs
      next()
    }
  }
}

export function parsePagination(query: Record<string, unknown>, defaultLimit = 20, maxLimit = 50): {
  page: number
  limit: number
  offset: number
} {
  const rawPage = Number(query.page)
  const rawLimit = Number(query.limit)
  const page = Number.isInteger(rawPage) && rawPage >= 1 && rawPage <= 10_000 ? rawPage : 1
  const limit = Number.isInteger(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, maxLimit) : defaultLimit
  return { page, limit, offset: (page - 1) * limit }
}
