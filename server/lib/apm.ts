import os from "node:os"
import { monitorEventLoopDelay } from "node:perf_hooks"

const MAX_SAMPLES = 2000
const MAX_ENDPOINT_SAMPLES = 250

const loopMonitor = monitorEventLoopDelay({ resolution: 20 })
loopMonitor.enable()

interface EndpointStats {
  samples: number[]
  count: number
  errors: number
  cachedHits: number
  lastStatus: number
  lastSeenAt: string
}

const allApiSamples: number[] = []
const cachedApiSamples: number[] = []
const dbSamples: number[] = []
const redisSamples: number[] = []
const externalSamples: number[] = []
const jobSamples: number[] = []
const paymentSamples: number[] = []
const provisioningSamples: number[] = []
const timeoutCounts = new Map<string, number>()
const endpointMap = new Map<string, EndpointStats>()

let totalRequests = 0
let totalErrors = 0
const requestTimestamps: number[] = []
const startedAtMs = Date.now()

export const apmThresholds = {
  cachedApiP95Ms: Number(process.env.APM_CACHED_API_P95_MS || 150),
  standardApiP95Ms: Number(process.env.APM_STANDARD_API_P95_MS || 500),
  dbP95Ms: Number(process.env.APM_DB_P95_MS || 100),
  errorRateWarnPct: Number(process.env.APM_ERROR_RATE_WARN_PCT || 1),
}

function pushBounded(arr: number[], value: number, max = MAX_SAMPLES): void {
  arr.push(value)
  if (arr.length > max) arr.shift()
}

function percentile(values: number[], pct: number): number {
  if (values.length === 0) return 0
  const sorted = values.slice().sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1))
  return Math.round(sorted[idx] * 100) / 100
}

function summarize(values: number[]) {
  return {
    count: values.length,
    p50: percentile(values, 50),
    p90: percentile(values, 90),
    p95: percentile(values, 95),
    p99: percentile(values, 99),
  }
}

export function normalizeRouteTemplate(rawPath: string): string {
  return (rawPath || "/")
    .split("?")[0]
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":uuid")
    .replace(/HB-\d+/gi, ":invoice")
    .replace(/\/[0-9]+(?=\/|$)/g, "/:id")
    .replace(/\/[A-Za-z0-9_-]{20,}(?=\/|$)/g, "/:id")
    .slice(0, 120)
}

export function recordHttpMetric(opts: {
  method: string
  route: string
  status: number
  durationMs: number
  cacheStatus?: string
}): void {
  const now = Date.now()
  totalRequests += 1
  if (opts.status >= 500) totalErrors += 1
  requestTimestamps.push(now)
  const cutoff = now - 60_000
  while (requestTimestamps.length > 0 && requestTimestamps[0] < cutoff) {
    requestTimestamps.shift()
  }

  pushBounded(allApiSamples, opts.durationMs)
  if (opts.cacheStatus === "HIT") {
    pushBounded(cachedApiSamples, opts.durationMs)
  }

  const key = `${opts.method.toUpperCase()} ${normalizeRouteTemplate(opts.route)}`
  let stat = endpointMap.get(key)
  if (!stat) {
    if (endpointMap.size > 200) {
      const oldest = endpointMap.keys().next().value
      if (oldest) endpointMap.delete(oldest)
    }
    stat = {
      samples: [],
      count: 0,
      errors: 0,
      cachedHits: 0,
      lastStatus: opts.status,
      lastSeenAt: new Date(now).toISOString(),
    }
    endpointMap.set(key, stat)
  }
  stat.count += 1
  if (opts.status >= 500) stat.errors += 1
  if (opts.cacheStatus === "HIT") stat.cachedHits += 1
  stat.lastStatus = opts.status
  stat.lastSeenAt = new Date(now).toISOString()
  pushBounded(stat.samples, opts.durationMs, MAX_ENDPOINT_SAMPLES)
}

export function recordSubMetric(
  kind: "db" | "redis" | "external" | "job" | "payment" | "provisioning",
  durationMs: number
): void {
  if (kind === "db") pushBounded(dbSamples, durationMs)
  else if (kind === "redis") pushBounded(redisSamples, durationMs)
  else if (kind === "external") pushBounded(externalSamples, durationMs)
  else if (kind === "job") pushBounded(jobSamples, durationMs)
  else if (kind === "payment") pushBounded(paymentSamples, durationMs)
  else if (kind === "provisioning") pushBounded(provisioningSamples, durationMs)
}

export function recordTimeoutFailure(target: string): void {
  timeoutCounts.set(target, (timeoutCounts.get(target) ?? 0) + 1)
}

export function getApmSnapshot() {
  const now = Date.now()
  const cutoff = now - 60_000
  const recentCount = requestTimestamps.filter((t) => t >= cutoff).length
  const rps = Math.round((recentCount / 60) * 100) / 100
  const errorRatePct = totalRequests > 0 ? Math.round((totalErrors / totalRequests) * 10000) / 100 : 0

  const api = summarize(allApiSamples)
  const cachedApi = summarize(cachedApiSamples)
  const db = summarize(dbSamples)
  const redis = summarize(redisSamples)
  const external = summarize(externalSamples)
  const jobs = summarize(jobSamples)
  const payments = summarize(paymentSamples)
  const provisioning = summarize(provisioningSamples)

  const mem = process.memoryUsage()
  const totalMem = os.totalmem()
  const freeMem = os.freemem()
  const load1m = os.loadavg()[0] ?? 0
  const cpuPct = Math.min(100, Math.round((load1m / Math.max(1, os.cpus().length)) * 10000) / 100)
  const eventLoopLagMs = Math.round((loopMonitor.mean / 1e6) * 100) / 100

  const slowestEndpoints = Array.from(endpointMap.entries())
    .map(([endpoint, stat]) => ({
      endpoint,
      errors: stat.errors,
      cachedHits: stat.cachedHits,
      lastStatus: stat.lastStatus,
      lastSeenAt: stat.lastSeenAt,
      ...summarize(stat.samples),
      count: stat.count,
    }))
    .sort((a, b) => b.p95 - a.p95)
    .slice(0, 20)

  const alerts: Array<{ level: "warning" | "critical"; metric: string; message: string }> = []
  if (cachedApi.count >= 5 && cachedApi.p95 > apmThresholds.cachedApiP95Ms) {
    alerts.push({
      level: "warning",
      metric: "cached_api_p95",
      message: `Cached API P95 (${cachedApi.p95}ms) exceeds target (${apmThresholds.cachedApiP95Ms}ms).`,
    })
  }
  if (api.count >= 5 && api.p95 > apmThresholds.standardApiP95Ms) {
    alerts.push({
      level: api.p95 > apmThresholds.standardApiP95Ms * 2 ? "critical" : "warning",
      metric: "api_p95",
      message: `API P95 (${api.p95}ms) exceeds target (${apmThresholds.standardApiP95Ms}ms).`,
    })
  }
  if (db.count >= 5 && db.p95 > apmThresholds.dbP95Ms) {
    alerts.push({
      level: "warning",
      metric: "db_p95",
      message: `PostgreSQL P95 (${db.p95}ms) exceeds target (${apmThresholds.dbP95Ms}ms).`,
    })
  }
  if (totalRequests >= 20 && errorRatePct > apmThresholds.errorRateWarnPct) {
    alerts.push({
      level: errorRatePct >= 5 ? "critical" : "warning",
      metric: "error_rate",
      message: `API 5xx error rate (${errorRatePct}%) exceeds target (${apmThresholds.errorRateWarnPct}%).`,
    })
  }

  return {
    collectedAt: new Date(now).toISOString(),
    uptimeSeconds: Math.floor((now - startedAtMs) / 1000),
    totalRequests,
    totalErrors,
    rps,
    errorRatePct,
    thresholds: apmThresholds,
    latencyMs: {
      api,
      cachedApi,
      db,
      redis,
      external,
      jobs,
      payments,
      provisioning,
    },
    timeoutsByTarget: Object.fromEntries(timeoutCounts.entries()),
    runtime: {
      rssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
      heapUsedMb: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
      systemRamUsedPct: totalMem > 0 ? Math.round(((totalMem - freeMem) / totalMem) * 10000) / 100 : 0,
      cpuLoadPct: cpuPct,
      eventLoopLagMs,
      load1m: Math.round(load1m * 100) / 100,
    },
    slowestEndpoints,
    alerts,
  }
}
