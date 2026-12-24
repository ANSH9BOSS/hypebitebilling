import crypto from "node:crypto"
import { describe, expect, it } from "vitest"
import {
  getCashfreeBaseUrl,
  inrToPaise,
  paiseToInrNumber,
  verifyCashfreeWebhookSignature,
} from "../server/lib/cashfree.ts"

describe("cashfree helpers", () => {
  it("converts integer paise to INR decimal and back accurately", () => {
    expect(paiseToInrNumber(7000)).toBe(70)
    expect(paiseToInrNumber(42050)).toBe(420.5)
    expect(inrToPaise(70)).toBe(7000)
    expect(inrToPaise("70.00")).toBe(7000)
    expect(inrToPaise("420.50")).toBe(42050)
    expect(inrToPaise(-1)).toBeNull()
    expect(inrToPaise("not-a-number")).toBeNull()
  })

  it("selects sandbox vs production endpoints separately", () => {
    expect(getCashfreeBaseUrl("sandbox")).toBe("https://sandbox.cashfree.com/pg")
    expect(getCashfreeBaseUrl("production")).toBe("https://api.cashfree.com/pg")
  })

  it("verifies valid webhook signatures and rejects tampered/missing/skewed ones", () => {
    const secret = "cf_test_secret_12345"
    const timestamp = "1735000000"
    const rawBody = Buffer.from(JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK", data: { order: { order_id: "HB-1001" } } }))
    const validSig = crypto.createHmac("sha256", secret).update(timestamp + rawBody.toString("utf8")).digest("base64")

    expect(
      verifyCashfreeWebhookSignature({ rawBody, timestamp, signature: validSig, secret }).valid
    ).toBe(true)

    expect(
      verifyCashfreeWebhookSignature({
        rawBody: Buffer.from(rawBody.toString("utf8") + " "),
        timestamp,
        signature: validSig,
        secret,
      }).valid
    ).toBe(false)

    expect(
      verifyCashfreeWebhookSignature({ rawBody, timestamp, signature: "bad-sig", secret }).valid
    ).toBe(false)

    expect(
      verifyCashfreeWebhookSignature({ rawBody, timestamp: undefined, signature: validSig, secret }).valid
    ).toBe(false)

    expect(
      verifyCashfreeWebhookSignature({
        rawBody,
        timestamp,
        signature: validSig,
        secret,
        maxSkewSeconds: 300,
        nowMs: (1735000000 + 600) * 1000,
      }).valid
    ).toBe(false)
  })
})
