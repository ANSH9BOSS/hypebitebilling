import { describe, expect, it } from "vitest"
import {
  attachRequestId,
  csrfOriginGuard,
  noStoreApiCache,
  parsePagination,
  redactSensitive,
} from "../server/middleware/security.ts"
import type { NextFunction, Request, Response } from "express"

function mockRes() {
  const headers: Record<string, string> = {}
  let statusCode = 200
  let jsonBody: unknown = null
  const res = {
    setHeader: (k: string, v: string) => {
      headers[k.toLowerCase()] = String(v)
    },
    status: (code: number) => {
      statusCode = code
      return res
    },
    json: (body: unknown) => {
      jsonBody = body
      return res
    },
  } as unknown as Response
  return { res, headers, getStatus: () => statusCode, getBody: () => jsonBody }
}

describe("security middleware hardening", () => {
  it("redacts passwords, tokens, auth headers, and reset link tokens", () => {
    const out = redactSensitive({
      password: "secret-password",
      authorization: "Bearer abc.def.ghi",
      discordBotToken: "Bot xyz123",
      message: "Failed calling Bearer tok123 and https://billing.hypebite.host/reset-password?token=RAWTOKEN&foo=1",
      safeField: "HB-1001",
    }) as Record<string, unknown>

    expect(out.password).toBe("[REDACTED]")
    expect(out.authorization).toBe("[REDACTED]")
    expect(out.discordBotToken).toBe("[REDACTED]")
    expect(String(out.message)).not.toContain("tok123")
    expect(String(out.message)).not.toContain("RAWTOKEN")
    expect(String(out.message)).toContain("[REDACTED]")
    expect(out.safeField).toBe("HB-1001")
  })

  it("attaches valid X-Request-Id or generates a UUID", () => {
    const m1 = mockRes()
    const req1 = { headers: { "x-request-id": "req_valid_123456" } } as unknown as Request
    let called = false
    attachRequestId(req1, m1.res, (() => {
      called = true
    }) as NextFunction)
    expect(called).toBe(true)
    expect(req1.requestId).toBe("req_valid_123456")
    expect(m1.headers["x-request-id"]).toBe("req_valid_123456")

    const m2 = mockRes()
    const req2 = { headers: { "x-request-id": "bad\r\ninjection" } } as unknown as Request
    attachRequestId(req2, m2.res, (() => {}) as NextFunction)
    expect(req2.requestId).toMatch(/^[0-9a-f-]{36}$/)
  })

  it("sets no-store cache headers for personalized/auth routes and public cache only for catalog", () => {
    const mAuth = mockRes()
    noStoreApiCache({ method: "GET", path: "/me" } as Request, mAuth.res, (() => {}) as NextFunction)
    expect(mAuth.headers["cache-control"]).toContain("no-store")
    expect(mAuth.headers["cache-control"]).toContain("private")

    const mCat = mockRes()
    noStoreApiCache({ method: "GET", path: "/catalog" } as Request, mCat.res, (() => {}) as NextFunction)
    expect(mCat.headers["cache-control"]).toContain("public")
  })

  it("blocks cross-origin mutations with CSRF guard", () => {
    const mBad = mockRes()
    let nextCalled = false
    csrfOriginGuard(
      { method: "POST", headers: { origin: "https://evil.example", cookie: "hypebite.session_token=x" } } as unknown as Request,
      mBad.res,
      (() => {
        nextCalled = true
      }) as NextFunction
    )
    expect(nextCalled).toBe(false)
    expect(mBad.getStatus()).toBe(403)

    const mGood = mockRes()
    let allowed = false
    csrfOriginGuard(
      { method: "POST", headers: { origin: "http://localhost:3000" } } as unknown as Request,
      mGood.res,
      (() => {
        allowed = true
      }) as NextFunction
    )
    expect(allowed).toBe(true)
  })

  it("caps pagination limits cleanly", () => {
    expect(parsePagination({ page: "2", limit: "999" }, 20, 50)).toEqual({ page: 2, limit: 50, offset: 50 })
    expect(parsePagination({ page: "-5", limit: "0" }, 20, 50)).toEqual({ page: 1, limit: 20, offset: 0 })
  })
})
