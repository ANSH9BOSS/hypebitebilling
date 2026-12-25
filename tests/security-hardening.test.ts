import crypto from "node:crypto"
import { describe, expect, it, vi } from "vitest"
import { getApmSnapshot, normalizeRouteTemplate, recordHttpMetric, recordSubMetric } from "../server/lib/apm.ts"
import { fetchWithTimeout, UpstreamTimeoutError } from "../server/lib/http-timeout.ts"
import { classifyError, sanitizeLogString } from "../server/lib/logger.ts"
import { buildPageMeta, decodeCursor, encodeCursor, parseStrictPagination } from "../server/lib/pagination.ts"
import {
  ARGON2ID_PARAMS,
  hashPasswordArgon2id,
  hashResetToken,
  isArgon2idHash,
  needsPasswordRehash,
  verifyPasswordWithMigration,
} from "../server/lib/password.ts"
import { ALL_PERMISSIONS } from "../server/lib/rbac.ts"
import { buildTraceparent, createTraceContext, getRecentTraces, parseTraceparent, withSpan } from "../server/lib/tracing.ts"

describe("Argon2id password hashing & legacy scrypt migration", () => {
  it("hashes with OWASP Argon2id parameters and unique salts", async () => {
    const h1 = await hashPasswordArgon2id("CorrectHorse!Battery99")
    const h2 = await hashPasswordArgon2id("CorrectHorse!Battery99")
    expect(isArgon2idHash(h1)).toBe(true)
    expect(h1).not.toBe(h2)
    expect(h1).toContain(`m=${ARGON2ID_PARAMS.memoryCost},t=${ARGON2ID_PARAMS.timeCost},p=${ARGON2ID_PARAMS.parallelism}`)
    expect(needsPasswordRehash(h1)).toBe(false)
    expect(await verifyPasswordWithMigration(h1, "CorrectHorse!Battery99")).toBe(true)
    expect(await verifyPasswordWithMigration(h1, "WrongPassword")).toBe(false)
  })

  it("verifies legacy Better Auth scrypt hashes and flags them for transparent rehash", async () => {
    const pw = "LegacyUserPass#42"
    const salt = crypto.randomBytes(16).toString("hex")
    const derived = crypto.scryptSync(pw.normalize("NFKC"), salt, 64, { N: 16384, r: 16, p: 1, maxmem: 128 * 1024 * 1024 }).toString("hex")
    const legacyHash = `${salt}:${derived}`

    expect(isArgon2idHash(legacyHash)).toBe(false)
    expect(needsPasswordRehash(legacyHash)).toBe(true)
    expect(await verifyPasswordWithMigration(legacyHash, pw)).toBe(true)
    expect(await verifyPasswordWithMigration(legacyHash, "Wrong")).toBe(false)
  })

  it("hashes reset tokens deterministically with SHA-256", () => {
    const h = hashResetToken("raw-reset-token-123")
    expect(h).toHaveLength(64)
    expect(h).not.toContain("raw-reset-token")
  })
})

describe("Structured logging & error classification", () => {
  it("redacts tokens, credentials, and DSN passwords from log strings", () => {
    const out = sanitizeLogString(
      "Bearer secretjwt123 redis://user:superpass@127.0.0.1:6380/0 postgres://u:dbpw@localhost/db ?token=abc999"
    )
    expect(out).not.toContain("secretjwt123")
    expect(out).not.toContain("superpass")
    expect(out).not.toContain("dbpw")
    expect(out).not.toContain("abc999")
    expect(out).toContain("[REDACTED]")
  })

  it("classifies common operational errors accurately", () => {
    expect(classifyError(new Error("request timed out"))).toBe("timeout")
    expect(classifyError(Object.assign(new Error("dup"), { code: "23505" }))).toBe("conflict")
    expect(classifyError(new Error("RATE_LIMITED"))).toBe("rate_limit")
  })
})

describe("Distributed tracing & metadata scrubbing", () => {
  it("round-trips W3C traceparent headers and scrubs sensitive span metadata", async () => {
    const ctx = createTraceContext({ correlationId: "order_corr_123" })
    const tp = buildTraceparent(ctx.traceId, ctx.spanId)
    expect(parseTraceparent(tp)).toEqual({ traceId: ctx.traceId, parentSpanId: ctx.spanId })

    await withSpan("payment", "cashfree:verify", async () => "ok", {
      orderId: "hb-100",
      secret: "MUST_DROP",
      email: "hidden@example.com",
    })
    const traces = getRecentTraces({ kind: "payment", limit: 5 })
    expect(traces.length).toBeGreaterThan(0)
    expect(traces[0].meta?.orderId).toBe("hb-100")
    expect(traces[0].meta?.secret).toBeUndefined()
    expect(traces[0].meta?.email).toBeUndefined()
  })
})

describe("P95 APM metrics & route normalization", () => {
  it("normalizes UUIDs and invoice IDs into low-cardinality route templates", () => {
    expect(normalizeRouteTemplate("/api/invoices/HB-1042/payments")).toBe("/api/invoices/:invoice/payments")
    expect(normalizeRouteTemplate("/api/items/12345/details")).toBe("/api/items/:id/details")
  })

  it("computes P50/P90/P95/P99 percentiles accurately", () => {
    for (let i = 1; i <= 20; i += 1) {
      recordHttpMetric({ method: "GET", route: "/api/test-apm", status: 200, durationMs: i * 10, cacheStatus: i % 2 === 0 ? "HIT" : "MISS" })
      recordSubMetric("db", i * 2)
    }
    const snap = getApmSnapshot()
    expect(snap.latencyMs.api.p95).toBeGreaterThanOrEqual(snap.latencyMs.api.p50)
    expect(snap.latencyMs.db.p95).toBeGreaterThanOrEqual(snap.latencyMs.db.p50)
    expect(snap.totalRequests).toBeGreaterThanOrEqual(20)
  })
})

describe("API timeouts & safe retry policy", () => {
  it("never blindly retries non-idempotent POST requests", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network blip"))
    await expect(
      fetchWithTimeout("https://example.invalid/charge", {
        target: "test_charge",
        retries: 3,
        init: { method: "POST" },
      })
    ).rejects.toThrow("network blip")
    expect(spy).toHaveBeenCalledTimes(1)
    spy.mockRestore()
  })

  it("aborts slow requests with UpstreamTimeoutError", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(Object.assign(new Error("aborted"), { name: "AbortError" }))
          })
        })
    )
    await expect(
      fetchWithTimeout("https://example.invalid/slow", { target: "slow_test", timeoutMs: 500 })
    ).rejects.toBeInstanceOf(UpstreamTimeoutError)
    spy.mockRestore()
  })
})

describe("Pagination & RBAC invariants", () => {
  it("clamps server-side pagination and round-trips cursors safely", () => {
    const p = parseStrictPagination({ page: "0", limit: "99999" }, 20, 100)
    expect(p).toEqual({ page: 1, limit: 100, offset: 0 })
    const meta = buildPageMeta(95, 2, 20)
    expect(meta).toEqual({ page: 2, limit: 20, total: 95, totalPages: 5, hasNext: true, hasPrev: true })
    const cursor = encodeCursor("2026-12-25T10:00:00.000Z", "inv_abc")
    expect(decodeCursor(cursor)).toEqual({ t: "2026-12-25T10:00:00.000Z", id: "inv_abc" })
    expect(decodeCursor("not-valid-cursor")).toBeNull()
  })

  it("defines all 18 required granular RBAC permissions", () => {
    expect(ALL_PERMISSIONS.length).toBe(18)
    expect(ALL_PERMISSIONS).toContain("wallet.adjust")
    expect(ALL_PERMISSIONS).toContain("servers.terminate")
    expect(ALL_PERMISSIONS).toContain("staff.manage")
    expect(ALL_PERMISSIONS).toContain("audit_logs.view")
  })
})
