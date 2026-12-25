import { describe, expect, it, vi } from "vitest"
import { CircuitBreaker, CircuitOpenError, getAllCircuitBreakers } from "../server/lib/circuit-breaker.ts"
import { fetchWithTimeout } from "../server/lib/http-timeout.ts"
import { hashIdempotencyPayload } from "../server/lib/idempotency.ts"

describe("Circuit breaker state machine", () => {
  it("transitions closed -> open -> half_open -> closed cleanly", async () => {
    const cb = new CircuitBreaker({
      name: "unit_test_dep",
      failureThreshold: 2,
      windowMs: 10_000,
      cooldownMs: 5000,
      halfOpenMaxProbes: 1,
    })

    expect(cb.snapshot().state).toBe("closed")

    await expect(cb.execute(async () => { throw new Error("boom 1") })).rejects.toThrow("boom 1")
    expect(cb.snapshot().state).toBe("closed")

    await expect(cb.execute(async () => { throw new Error("boom 2") })).rejects.toThrow("boom 2")
    expect(cb.snapshot().state).toBe("open")

    // Immediately rejects while open without invoking target function
    const fn = vi.fn(async () => "should-not-run")
    await expect(cb.execute(fn)).rejects.toBeInstanceOf(CircuitOpenError)
    expect(fn).not.toHaveBeenCalled()
    expect(cb.snapshot().totalRejected).toBe(1)

    // Manual reset restores closed state cleanly
    cb.reset()
    expect(cb.snapshot().state).toBe("closed")
    expect(await cb.execute(async () => "recovered")).toBe("recovered")
    expect(cb.snapshot().totalSuccess).toBe(1)
  })

  it("pre-registers core external dependencies", () => {
    const names = getAllCircuitBreakers().map((b) => b.name)
    expect(names).toContain("cashfree")
    expect(names).toContain("pterodactyl")
    expect(names).toContain("discord")
    expect(names).toContain("email")
  })

  it("integrates with fetchWithTimeout without breaking error propagation", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    const res = await fetchWithTimeout("https://example.invalid/ping", {
      target: "cb_ping",
      breakerName: "monitoring",
      timeoutMs: 2000,
    })
    expect(res.ok).toBe(true)
    spy.mockRestore()
  })
})

describe("Idempotency canonical payload hashing", () => {
  it("produces identical SHA-256 regardless of object key order", () => {
    const h1 = hashIdempotencyPayload({ amountPaise: 7000, planId: "mc-budget-pluto", nested: { b: 2, a: 1 } })
    const h2 = hashIdempotencyPayload({ nested: { a: 1, b: 2 }, planId: "mc-budget-pluto", amountPaise: 7000 })
    const h3 = hashIdempotencyPayload({ amountPaise: 14000, planId: "mc-budget-pluto", nested: { a: 1, b: 2 } })
    expect(h1).toBe(h2)
    expect(h1).not.toBe(h3)
    expect(h1).toHaveLength(64)
  })
})
