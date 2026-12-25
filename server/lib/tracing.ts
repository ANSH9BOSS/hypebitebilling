import { AsyncLocalStorage } from "node:async_hooks"
import crypto from "node:crypto"

export interface TraceSpan {
  traceId: string
  spanId: string
  parentSpanId?: string
  correlationId: string
  service: string
  name: string
  kind: "http" | "db" | "redis" | "external" | "job" | "payment" | "provisioning"
  startedAt: string
  durationMs: number
  status: "ok" | "error"
  errorCategory?: string
  meta?: Record<string, string | number | boolean>
}

export interface TraceContext {
  traceId: string
  spanId: string
  correlationId: string
  requestId: string
}

const storage = new AsyncLocalStorage<TraceContext>()
const MAX_STORED_SPANS = 500
const recentSpans: TraceSpan[] = []
const SAFE_META_KEY = /^[a-zA-Z0-9_]{1,40}$/
const BLOCKED_META_KEY = /pass|token|secret|auth|cookie|email|otp|card|cvv|key|sig|body|payload/i

function genHex(bytes: number): string {
  return crypto.randomBytes(bytes).toString("hex")
}

export function parseTraceparent(header: unknown): { traceId: string; parentSpanId: string } | null {
  if (typeof header !== "string") return null
  const m = header.trim().match(/^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/i)
  if (!m) return null
  return { traceId: m[1].toLowerCase(), parentSpanId: m[2].toLowerCase() }
}

export function buildTraceparent(traceId: string, spanId: string): string {
  return `00-${traceId.padEnd(32, "0").slice(0, 32)}-${spanId.padEnd(16, "0").slice(0, 16)}-01`
}

export function createTraceContext(opts?: {
  traceparent?: unknown
  correlationId?: unknown
  requestId?: string
}): TraceContext {
  const parsed = parseTraceparent(opts?.traceparent)
  const incomingCorr =
    typeof opts?.correlationId === "string" && /^[A-Za-z0-9._\-]{6,64}$/.test(opts.correlationId.trim())
      ? opts.correlationId.trim()
      : null
  const traceId = parsed?.traceId ?? genHex(16)
  const spanId = genHex(8)
  const requestId = opts?.requestId ?? crypto.randomUUID()
  return {
    traceId,
    spanId,
    correlationId: incomingCorr ?? requestId,
    requestId,
  }
}

export function getTraceContext(): TraceContext | undefined {
  return storage.getStore()
}

export function runWithTrace<T>(ctx: TraceContext, fn: () => T): T {
  return storage.run(ctx, fn)
}

function sanitizeMeta(meta?: Record<string, string | number | boolean>): Record<string, string | number | boolean> | undefined {
  if (!meta) return undefined
  const out: Record<string, string | number | boolean> = {}
  for (const [k, v] of Object.entries(meta)) {
    if (!SAFE_META_KEY.test(k) || BLOCKED_META_KEY.test(k)) continue
    out[k] = typeof v === "string" ? v.slice(0, 120) : v
  }
  return Object.keys(out).length > 0 ? out : undefined
}

export function recordSpan(span: TraceSpan): void {
  recentSpans.push({
    ...span,
    meta: sanitizeMeta(span.meta),
  })
  if (recentSpans.length > MAX_STORED_SPANS) {
    recentSpans.splice(0, recentSpans.length - MAX_STORED_SPANS)
  }
}

export async function withSpan<T>(
  kind: TraceSpan["kind"],
  name: string,
  fn: () => Promise<T>,
  meta?: Record<string, string | number | boolean>
): Promise<T> {
  const parent = getTraceContext()
  const traceId = parent?.traceId ?? genHex(16)
  const spanId = genHex(8)
  const startedAt = new Date().toISOString()
  const start = performance.now()
  const sampleRate = Math.max(0, Math.min(1, Number(process.env.TRACE_SAMPLE_RATE ?? "1") || 1))
  const shouldRecord = Math.random() <= sampleRate

  try {
    const result = await storage.run(
      {
        traceId,
        spanId,
        correlationId: parent?.correlationId ?? traceId,
        requestId: parent?.requestId ?? spanId,
      },
      fn
    )
    if (shouldRecord) {
      recordSpan({
        traceId,
        spanId,
        parentSpanId: parent?.spanId,
        correlationId: parent?.correlationId ?? traceId,
        service: process.env.SERVICE_NAME || "hypebite-billing",
        name,
        kind,
        startedAt,
        durationMs: Math.round((performance.now() - start) * 100) / 100,
        status: "ok",
        meta,
      })
    }
    return result
  } catch (err) {
    recordSpan({
      traceId,
      spanId,
      parentSpanId: parent?.spanId,
      correlationId: parent?.correlationId ?? traceId,
      service: process.env.SERVICE_NAME || "hypebite-billing",
      name,
      kind,
      startedAt,
      durationMs: Math.round((performance.now() - start) * 100) / 100,
      status: "error",
      errorCategory: err instanceof Error ? err.name : "error",
      meta,
    })
    throw err
  }
}

export function getRecentTraces(filter?: { traceId?: string; kind?: string; status?: string; limit?: number }): TraceSpan[] {
  const limit = Math.min(200, Math.max(1, filter?.limit ?? 50))
  let out = recentSpans.slice().reverse()
  if (filter?.traceId) out = out.filter((s) => s.traceId === filter.traceId || s.correlationId === filter.traceId)
  if (filter?.kind) out = out.filter((s) => s.kind === filter.kind)
  if (filter?.status) out = out.filter((s) => s.status === filter.status)
  return out.slice(0, limit)
}
