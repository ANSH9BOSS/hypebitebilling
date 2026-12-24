import crypto from "node:crypto"
import { describe, expect, it, vi } from "vitest"
import { sanitizeReturnTo, buildSafeUrl } from "../server/lib/redirect.ts"
import { hasAnyRole, hasRoleAtLeast, isStaffRole, normalizeRole } from "../server/lib/roles.ts"
import { createCodeChallengeS256, decryptSecret, encryptSecret, isValidEmail, maskEmail, normalizeEmail, sha256Hex } from "../server/lib/security.ts"
import { sendDiscordDm } from "../server/notifications/discord-sender.ts"
import { renderDiscordDm, renderEmail } from "../server/notifications/templates.ts"
import { computeBackoffMs } from "../server/notifications/worker.ts"
import { verifyTotpCode } from "../server/routes/account.ts"

describe("redirect validation", () => {
  it("preserves safe internal paths like /checkout", () => {
    expect(sanitizeReturnTo("/checkout")).toBe("/checkout")
    expect(sanitizeReturnTo("/checkout?plan=nvme-8g#summary")).toBe("/checkout?plan=nvme-8g#summary")
    expect(sanitizeReturnTo("/account/security")).toBe("/account/security")
  })

  it("blocks open redirects, protocol-relative URLs, backslashes, and auth loops", () => {
    expect(sanitizeReturnTo("https://evil.example/steal")).toBe("/dashboard")
    expect(sanitizeReturnTo("//evil.example/steal")).toBe("/dashboard")
    expect(sanitizeReturnTo("/\\evil.example")).toBe("/dashboard")
    expect(sanitizeReturnTo("/login?next=/dashboard")).toBe("/dashboard")
    expect(sanitizeReturnTo("/onboarding")).toBe("/dashboard")
    expect(sanitizeReturnTo("javascript:alert(1)")).toBe("/dashboard")
    expect(sanitizeReturnTo("/foo\r\nSet-Cookie: a=b")).toBe("/dashboard")
  })

  it("builds safe query URLs omitting empty values", () => {
    expect(buildSafeUrl("/login", { error: "discord_canceled", next: "/checkout", empty: undefined })).toBe(
      "/login?error=discord_canceled&next=%2Fcheckout"
    )
  })
})

describe("roles & RBAC helpers", () => {
  it("defaults unknown roles to customer", () => {
    expect(normalizeRole("superadmin")).toBe("customer")
    expect(normalizeRole(null)).toBe("customer")
  })

  it("identifies owner role strictly (legacy roles map to customer)", () => {
    expect(isStaffRole("customer")).toBe(false)
    expect(isStaffRole("support")).toBe(false)
    expect(isStaffRole("admin")).toBe(false)
    expect(isStaffRole("owner")).toBe(true)
  })

  it("enforces two-role hierarchy (customer < owner)", () => {
    expect(hasRoleAtLeast("customer", "owner")).toBe(false)
    expect(hasRoleAtLeast("owner", "customer")).toBe(true)
    expect(hasRoleAtLeast("owner", "owner")).toBe(true)
    expect(hasAnyRole("owner", ["owner"])).toBe(true)
    expect(hasAnyRole("admin", ["owner"])).toBe(false)
    expect(hasAnyRole("support", ["owner"])).toBe(false)
  })
})

describe("security utilities", () => {
  it("encrypts and decrypts secrets using AES-256-GCM", () => {
    const raw = "discord-access-token-secret-xyz"
    const enc = encryptSecret(raw)
    expect(enc).not.toContain(raw)
    expect(decryptSecret(enc)).toBe(raw)
  })

  it("computes deterministic sha256 and PKCE S256 challenge", () => {
    expect(sha256Hex("abc")).toBe(sha256Hex("abc"))
    expect(sha256Hex("abc")).not.toBe(sha256Hex("abd"))
    expect(createCodeChallengeS256("test-verifier")).toMatch(/^[A-Za-z0-9\-_]+$/)
  })

  it("validates, normalizes, and masks emails", () => {
    expect(normalizeEmail("  User@Example.COM ")).toBe("user@example.com")
    expect(isValidEmail("user@example.com")).toBe(true)
    expect(isValidEmail("not-an-email")).toBe(false)
    expect(maskEmail("alex@hypebite.host")).toBe("al***@hypebite.host")
  })

  it("verifies RFC 6238 TOTP 6-digit codes", () => {
    // Known Base32 secret "JBSWY3DPEHPK3PXP"
    const secret = "JBSWY3DPEHPK3PXP"
    const nowMs = 1_700_000_000_000
    const counter = Math.floor(nowMs / 1000 / 30)
    const key = Buffer.from("Hello!\xde\xad\xbe\xef", "binary")
    const buf = Buffer.alloc(8)
    buf.writeBigUInt64BE(BigInt(counter))
    const hmac = crypto.createHmac("sha1", key).update(buf).digest()
    const offset = hmac[hmac.length - 1] & 0x0f
    const bin =
      ((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)
    const expected = String(bin % 1_000_000).padStart(6, "0")

    expect(verifyTotpCode(secret, expected, nowMs)).toBe(true)
    expect(verifyTotpCode(secret, expected === "000000" ? "111111" : "000000", nowMs)).toBe(false)
  })
})

describe("notification templates & Discord DM sender", () => {
  it("renders sign-in Discord DM with method, time, and Account Security link", () => {
    const dm = renderDiscordDm("auth.signin", {
      method: "Discord OAuth",
      occurredAt: "2026-12-24T12:00:00.000Z",
    })
    const embed = dm.embeds[0]
    expect(embed.title).toContain("sign-in")
    expect(embed.description).toContain("/account/security")
    expect(embed.fields?.some((f) => f.value === "Discord OAuth")).toBe(true)
  })

  it("renders password reset & verification emails with canonical URLs", () => {
    const reset = renderEmail("auth.password_reset_request", {
      url: "https://billing.hypebite.host/reset-password?token=abc",
      expiresMinutes: 30,
    })
    expect(reset.html).toContain("https://billing.hypebite.host/reset-password?token=abc")
    expect(reset.text).toContain("30 minutes")

    const fallback = renderEmail("auth.signin", {
      method: "Email & Password",
      dmFallback: true,
    })
    expect(fallback.subject.toLowerCase()).toContain("discord dm unavailable")
  })

  it("handles Discord 50007 blocked DM as permanent_blocked (triggers email fallback)", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ id: "dm-channel-1" }), { status: 200 })
    ).mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 50007, message: "Cannot send messages to this user" }), { status: 403 })
    )

    const outcome = await sendDiscordDm("1234567890", renderDiscordDm("auth.signin", {}), {
      botToken: "test-bot-token",
      fetchFn: fetchMock as typeof fetch,
    })
    expect(outcome.kind).toBe("permanent_blocked")
    if (outcome.kind === "permanent_blocked") {
      expect(outcome.errorCode).toBe("50007")
    }
  })

  it("handles Discord 429 rate limit with Retry-After header", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ message: "You are being rate limited.", retry_after: 2.5 }), {
        status: 429,
        headers: { "Retry-After": "3" },
      })
    )

    const outcome = await sendDiscordDm("1234567890", renderDiscordDm("auth.signin", {}), {
      botToken: "test-bot-token",
      fetchFn: fetchMock as typeof fetch,
    })
    expect(outcome.kind).toBe("rate_limited")
    if (outcome.kind === "rate_limited") {
      expect(outcome.retryAfterMs).toBe(3000)
    }
  })

  it("returns not_configured when bot token is missing", async () => {
    const outcome = await sendDiscordDm("1234567890", renderDiscordDm("auth.signin", {}), {
      botToken: "",
    })
    expect(outcome.kind).toBe("not_configured")
  })

  it("uses exponential backoff with jitter", () => {
    const a1 = computeBackoffMs(1)
    const a3 = computeBackoffMs(3)
    expect(a1).toBeGreaterThanOrEqual(5_000)
    expect(a3).toBeGreaterThanOrEqual(20_000)
  })
})
