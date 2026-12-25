import Redis from "ioredis"
import { config } from "../config.ts"
import { recordSubMetric } from "./apm.ts"

export const CACHE_TTLS = {
  plans: 60 * 10, // 10 minutes
  categories: 60 * 15, // 15 minutes
  pricing: 60 * 5, // 5 minutes
  website: 60 * 15, // 15 minutes
  kb: 60 * 30, // 30 minutes
  blog: 60 * 30, // 30 minutes
  publicStats: 60, // 60 seconds
  nodeSummary: 15, // 15 seconds
  adminAnalytics: 60, // 60 seconds
} as const

interface CacheMetrics {
  enabled: boolean
  connected: boolean
  hits: number
  misses: number
  sets: number
  invalidations: number
  errors: number
  stampedeCoalesced: number
  fallbacks: number
  lastErrorAt: string | null
  lastErrorMessage: string | null
}

const metrics: CacheMetrics = {
  enabled: false,
  connected: false,
  hits: 0,
  misses: 0,
  sets: 0,
  invalidations: 0,
  errors: 0,
  stampedeCoalesced: 0,
  fallbacks: 0,
  lastErrorAt: null,
  lastErrorMessage: null,
}

let client: Redis | null = null
let initAttempted = false
let lastErrorLogMs = 0

// Single-flight map to prevent cache stampede (thundering herd) on concurrent misses
const inFlight = new Map<string, Promise<unknown>>()

function keyPrefix(): string {
  const raw = config.REDIS_KEY_PREFIX || "hb:cache:"
  return raw.endsWith(":") ? raw : `${raw}:`
}

function fullKey(key: string): string {
  const clean = key.replace(/^:+/, "")
  const prefix = keyPrefix()
  return clean.startsWith(prefix) ? clean : `${prefix}${clean}`
}

function recordError(err: unknown) {
  metrics.errors += 1
  const msg = err instanceof Error ? err.message : String(err)
  metrics.lastErrorAt = new Date().toISOString()
  metrics.lastErrorMessage = msg.slice(0, 180)
  const now = Date.now()
  if (now - lastErrorLogMs > 60_000) {
    lastErrorLogMs = now
    console.warn("[redis-cache] Fallback active:", msg.slice(0, 160))
  }
}

export function getRedisClient(): Redis | null {
  if (!config.redisCacheConfigured) {
    metrics.enabled = false
    metrics.connected = false
    return null
  }
  if (client) return client
  if (initAttempted) return null
  initAttempted = true
  metrics.enabled = true

  const instance = new Redis(config.REDIS_URL!, {
    lazyConnect: false,
    // Disable INFO-based readyCheck so least-privilege ACL users without INFO permission connect cleanly with zero warnings
    enableReadyCheck: false,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: config.REDIS_CONNECT_TIMEOUT_MS,
    commandTimeout: 1500,
    retryStrategy(times) {
      if (times > 10) return 30_000
      return Math.min(250 * times, 5_000)
    },
    reconnectOnError() {
      return false
    },
  })

  instance.on("ready", () => {
    metrics.connected = true
  })
  instance.on("close", () => {
    metrics.connected = false
  })
  instance.on("end", () => {
    metrics.connected = false
  })
  instance.on("error", (err) => {
    metrics.connected = false
    recordError(err)
  })

  client = instance
  return client
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  const redis = getRedisClient()
  if (!redis || redis.status !== "ready") {
    if (config.redisCacheConfigured) metrics.fallbacks += 1
    return null
  }
  const start = performance.now()
  try {
    const raw = await redis.get(fullKey(key))
    recordSubMetric("redis", performance.now() - start)
    if (raw === null) {
      metrics.misses += 1
      return null
    }
    metrics.hits += 1
    return JSON.parse(raw) as T
  } catch (err) {
    recordSubMetric("redis", performance.now() - start)
    metrics.fallbacks += 1
    recordError(err)
    return null
  }
}

export async function cacheSet(key: string, value: unknown, ttlSeconds: number): Promise<void> {
  const redis = getRedisClient()
  if (!redis || redis.status !== "ready") return
  const safeTtl = Math.max(5, Math.min(86_400, Math.floor(ttlSeconds)))
  try {
    const serialized = JSON.stringify(value)
    // Skip caching unusually large payloads (>2MB) to keep memory predictable
    if (serialized.length > 2 * 1024 * 1024) return
    await redis.set(fullKey(key), serialized, "EX", safeTtl)
    metrics.sets += 1
  } catch (err) {
    recordError(err)
  }
}

/**
 * Cache-aside helper with single-flight stampede protection and graceful DB fallback.
 * NEVER use for authoritative balances, payments, auth, permissions, or reservations.
 */
export async function cacheAside<T>(
  key: string,
  ttlSeconds: number,
  loader: () => Promise<T>
): Promise<{ data: T; cacheStatus: "HIT" | "MISS" | "BYPASS" }> {
  const fk = fullKey(key)

  const cached = await cacheGet<T>(key)
  if (cached !== null) {
    return { data: cached, cacheStatus: "HIT" }
  }

  const existing = inFlight.get(fk) as Promise<T> | undefined
  if (existing) {
    metrics.stampedeCoalesced += 1
    const data = await existing
    return { data, cacheStatus: "HIT" }
  }

  const promise = (async () => {
    try {
      const fresh = await loader()
      if (fresh !== undefined && fresh !== null) {
        await cacheSet(key, fresh, ttlSeconds)
      }
      return fresh
    } finally {
      inFlight.delete(fk)
    }
  })()

  inFlight.set(fk, promise)
  const data = await promise
  return {
    data,
    cacheStatus: config.redisCacheConfigured && metrics.connected ? "MISS" : "BYPASS",
  }
}

export async function invalidateCacheKeys(...keys: string[]): Promise<number> {
  const redis = getRedisClient()
  if (!redis || redis.status !== "ready" || keys.length === 0) return 0
  try {
    const deleted = await redis.unlink(...keys.map(fullKey))
    metrics.invalidations += deleted
    return deleted
  } catch (err) {
    recordError(err)
    return 0
  }
}

export async function invalidateCachePrefix(prefix: string): Promise<number> {
  const redis = getRedisClient()
  if (!redis || redis.status !== "ready") return 0
  const pattern = `${fullKey(prefix)}*`
  let cursor = "0"
  let totalDeleted = 0
  try {
    do {
      const [nextCursor, batch] = await redis.scan(cursor, "MATCH", pattern, "COUNT", 100)
      cursor = nextCursor
      if (batch.length > 0) {
        totalDeleted += await redis.unlink(...batch)
      }
    } while (cursor !== "0")
    metrics.invalidations += totalDeleted
    return totalDeleted
  } catch (err) {
    recordError(err)
    return 0
  }
}

export function getCacheMetrics(): CacheMetrics & {
  hitRatePercent: number
  keyPrefix: string
} {
  const total = metrics.hits + metrics.misses
  const hitRatePercent = total > 0 ? Math.round((metrics.hits / total) * 1000) / 10 : 0
  return {
    ...metrics,
    connected: Boolean(client && client.status === "ready"),
    hitRatePercent,
    keyPrefix: keyPrefix(),
  }
}

export async function closeRedisCache(): Promise<void> {
  if (!client) return
  const current = client
  client = null
  initAttempted = false
  metrics.connected = false
  try {
    await current.quit()
  } catch {
    current.disconnect()
  }
}
