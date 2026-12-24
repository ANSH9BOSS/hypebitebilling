import { describe, expect, it } from "vitest"
import {
  formatAuthMethodLabel,
  formatSecurityEvent,
  maskIpAddress,
  parseDeviceLabel,
} from "../server/lib/security-helpers.ts"

describe("account security display helpers", () => {
  it("formats readable device/browser labels without guessing locations", () => {
    expect(parseDeviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36")).toBe(
      "Chrome on Windows"
    )
    expect(parseDeviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) AppleWebKit/605.1.15 Safari/604.1")).toBe(
      "Safari on iPhone"
    )
    expect(parseDeviceLabel("Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Firefox/132.0")).toBe("Firefox on Linux")
    expect(parseDeviceLabel(null)).toBe("Browser session")
  })

  it("masks IPv4 and IPv6 addresses by default", () => {
    expect(maskIpAddress("79.182.11.5")).toBe("79.182.•••.•••")
    expect(maskIpAddress("2606:4700:3031::1")).toBe("2606:4700:••••")
    expect(maskIpAddress(null)).toBeNull()
  })

  it("formats security audit events and auth methods cleanly", () => {
    expect(formatSecurityEvent("auth.password_changed").title).toBe("Password changed")
    expect(formatSecurityEvent("auth.mfa_recovery_regenerated").title).toBe("Recovery codes regenerated")
    expect(formatSecurityEvent("unknown.internal_event").title).toBe("Account activity")
    expect(formatAuthMethodLabel("discord+mfa")).toBe("Discord + MFA")
    expect(formatAuthMethodLabel("password+mfa")).toBe("Password + MFA")
  })
})
