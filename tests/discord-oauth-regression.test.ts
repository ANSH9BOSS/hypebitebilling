import { describe, expect, it } from "vitest"
import { computeOnboardingBlockers } from "../server/middleware/auth.ts"
import type { AuthenticatedContext } from "../server/auth.ts"

function makeCtx(overrides: Partial<AuthenticatedContext["session"]> & { role?: "customer" | "owner"; emailVerified?: boolean; hasDiscord?: boolean }): AuthenticatedContext {
  return {
    user: {
      id: "u1",
      name: "Test User",
      email: "owner@example.com",
      emailVerified: overrides.emailVerified ?? true,
      image: null,
      role: overrides.role ?? "owner",
      twoFactorEnabled: false,
      createdAt: new Date(),
    },
    session: {
      id: "s1",
      token: "tok",
      expiresAt: new Date(Date.now() + 3600_000),
      ipAddress: "127.0.0.1",
      userAgent: "vitest",
      mfaVerified: overrides.mfaVerified ?? false,
      authMethod: overrides.authMethod ?? "discord",
      recentAuthAt: new Date(),
    },
    discord:
      overrides.hasDiscord === false
        ? null
        : {
            discordUserId: "1234567890",
            username: "tester",
            globalName: "Tester",
            avatar: null,
            linkedAt: new Date(),
            welcomeDmStatus: "sent",
            welcomeDmLastAttemptAt: null,
            welcomeDmError: null,
            guildMembershipStatus: "already_member",
            guildMembershipCheckedAt: null,
            guildMembershipError: null,
          },
  }
}

describe("Discord OAuth + OTP / MFA onboarding blockers", () => {
  it("allows owner verified via discord+email_otp", () => {
    expect(computeOnboardingBlockers(makeCtx({ role: "owner", authMethod: "discord+email_otp", mfaVerified: true }))).toEqual([])
    expect(computeOnboardingBlockers(makeCtx({ role: "owner", authMethod: "discord+email_otp", mfaVerified: false }))).toEqual([])
  })

  it("allows owner verified via discord+mfa", () => {
    expect(computeOnboardingBlockers(makeCtx({ role: "owner", authMethod: "discord+mfa", mfaVerified: true }))).toEqual([])
  })

  it("allows owner verified via password+email_otp", () => {
    expect(computeOnboardingBlockers(makeCtx({ role: "owner", authMethod: "password+email_otp", mfaVerified: true }))).toEqual([])
  })

  it("blocks owner with unverified discord session (no OTP and no MFA)", () => {
    expect(computeOnboardingBlockers(makeCtx({ role: "owner", authMethod: "discord", mfaVerified: false }))).toEqual([
      "mfa_verification",
    ])
  })

  it("still enforces email verification and Discord linking for customers", () => {
    expect(computeOnboardingBlockers(makeCtx({ role: "customer", emailVerified: false, hasDiscord: false }))).toEqual([
      "email_verification",
      "discord_link",
    ])
  })
})
