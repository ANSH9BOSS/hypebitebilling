import { recordSubMetric, recordTimeoutFailure } from "./apm.ts"
import { getCircuitBreaker } from "./circuit-breaker.ts"
import { buildTraceparent, getTraceContext, withSpan } from "./tracing.ts"

export interface FetchTimeoutOptions {
  target: string
  timeoutMs?: number
  breakerName?: string
  /**
   * ONLY set retries > 0 for strictly safe/idempotent read operations (GET/HEAD).
   * NEVER enable automatic retries for financial charges, refunds, or server creation.
   */
  retries?: number
  baseDelayMs?: number
  maxDelayMs?: number
  init?: RequestInit
}

export class UpstreamTimeoutError extends Error {
  readonly code = "UPSTREAM_TIMEOUT"
  readonly target: string
  readonly timeoutMs: number

  constructor(target: string, timeoutMs: number) {
    super(`Request to ${target} timed out after ${timeoutMs}ms. Please try again.`)
    this.name = "UpstreamTimeoutError"
    this.target = target
    this.timeoutMs = timeoutMs
  }
}

export async function fetchWithTimeout(url: string, opts: FetchTimeoutOptions): Promise<Response> {
  const runner = async (): Promise<Response> => {
  const timeoutMs = Math.max(500, Math.min(60_000, opts.timeoutMs ?? 8_000))
  const method = (opts.init?.method || "GET").toUpperCase()
  const safeIdempotent = method === "GET" || method === "HEAD"
  const maxRetries = safeIdempotent ? Math.min(3, Math.max(0, opts.retries ?? 0)) : 0
  const baseDelayMs = Math.max(100, opts.baseDelayMs ?? 250)
  const maxDelayMs = Math.max(baseDelayMs, opts.maxDelayMs ?? 3_000)

  let lastErr: unknown
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const start = performance.now()

    const traceCtx = getTraceContext()
    const headers = new Headers(opts.init?.headers)
    if (traceCtx && !headers.has("traceparent")) {
      headers.set("traceparent", buildTraceparent(traceCtx.traceId, traceCtx.spanId))
    }
    if (traceCtx && !headers.has("x-request-id")) {
      headers.set("x-request-id", traceCtx.requestId)
    }

    try {
      const response = await withSpan("external", `http:${opts.target}:${method}`, async () => {
        return fetch(url, {
          ...opts.init,
          headers,
          signal: controller.signal,
        })
      }, { target: opts.target, attempt })

      recordSubMetric("external", performance.now() - start)
      if (response.status >= 500 && attempt < maxRetries) {
        const jitter = Math.floor(Math.random() * 150)
        const waitMs = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt + jitter)
        await new Promise((r) => setTimeout(r, waitMs))
        continue
      }
      return response
    } catch (err) {
      recordSubMetric("external", performance.now() - start)
      const isAbort = err instanceof Error && (err.name === "AbortError" || /abort/i.test(err.message))
      if (isAbort) {
        recordTimeoutFailure(opts.target)
        lastErr = new UpstreamTimeoutError(opts.target, timeoutMs)
      } else {
        lastErr = err
      }
      if (attempt < maxRetries) {
        const jitter = Math.floor(Math.random() * 150)
        const waitMs = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt + jitter)
        await new Promise((r) => setTimeout(r, waitMs))
        continue
      }
      throw lastErr
    } finally {
      clearTimeout(timer)
    }
  }
  throw lastErr
  }
  if (opts.breakerName) {
    return getCircuitBreaker(opts.breakerName).execute(runner)
  }
  return runner()
}

export async function withDeadline<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          recordTimeoutFailure(label)
          reject(new UpstreamTimeoutError(label, timeoutMs))
        }, timeoutMs)
        timer.unref?.()
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}
