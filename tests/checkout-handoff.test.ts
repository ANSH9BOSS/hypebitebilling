import crypto from "node:crypto"
import { describe, expect, it } from "vitest"
import { sha256Hex } from "../server/lib/security.ts"
import { verifyCashfreeWebhookSignature } from "../server/lib/cashfree.ts"

describe("Cross-domain Cashfree checkout handoff", () => {
  it("hashes 256-bit handoff tokens deterministically without storing raw tokens", () => {
    const raw = crypto.randomBytes(32).toString("base64url")
    const h1 = sha256Hex(`checkout-handoff:${raw}`)
    const h2 = sha256Hex(`checkout-handoff:${raw}`)
    expect(h1).toBe(h2)
    expect(h1).not.toContain(raw)
    expect(h1.length).toBe(64)
  })

  it("rejects tampered webhook payloads and accepts valid raw-body HMAC signatures", () => {
    const secret = "test_secret_123"
    const ts = String(Math.floor(Date.now() / 1000))
    const rawBody = Buffer.from(JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK", data: { order: { order_id: "HB-1" } } }))
    const validSig = crypto.createHmac("sha256", secret).update(ts + rawBody.toString("utf8")).digest("base64")

    expect(verifyCashfreeWebhookSignature({ rawBody, timestamp: ts, signature: validSig, secret }).valid).toBe(true)
    expect(verifyCashfreeWebhookSignature({ rawBody: Buffer.from("{}"), timestamp: ts, signature: validSig, secret }).valid).toBe(false)
    expect(verifyCashfreeWebhookSignature({ rawBody, timestamp: ts, signature: "bad", secret }).valid).toBe(false)
  })
})
