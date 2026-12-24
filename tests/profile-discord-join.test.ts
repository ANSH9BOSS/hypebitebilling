import { describe, expect, it, vi } from "vitest"
import { hasGuildsJoinScope, joinDiscordGuild } from "../server/lib/discord-guild.ts"
import {
  computeProfileCompletion,
  defaultUserProfile,
  profileUpdateSchema,
  toBillingSnapshot,
} from "../server/routes/profile.ts"

describe("Profile Settings validation & completion", () => {
  it("supports legacy accounts with missing profile fields and defaults marketing to false", () => {
    const profile = defaultUserProfile("Alex Rivera")
    expect(profile.firstName).toBe("Alex")
    expect(profile.lastName).toBe("Rivera")
    expect(profile.notifyMarketing).toBe(false)
    expect(profile.phoneCountryCode).toBe("+91")
    expect(profile.country).toBe("India")

    const completion = computeProfileCompletion(profile)
    expect(completion.billingReady).toBe(false)
    expect(completion.missingFields).toContain("Address line 1")
    expect(completion.missingFields).toContain("Phone number")
    expect(completion.percent).toBeGreaterThan(0)
    expect(completion.percent).toBeLessThan(100)
  })

  it("validates phone, postal code, and theme preference", () => {
    const valid = profileUpdateSchema.safeParse({
      firstName: "Ansh",
      lastName: "Kumar",
      phoneCountryCode: "+91",
      phoneNumber: "9876543210",
      addressLine1: "42 Park Street",
      city: "Mumbai",
      stateRegion: "Maharashtra",
      postalCode: "400001",
      country: "India",
      themePreference: "porcelain",
      language: "en",
      billingContactPreference: "discord_and_email",
      notifyProductUpdates: true,
      notifySupportUpdates: true,
      notifyMarketing: false,
    })
    expect(valid.success).toBe(true)
    if (valid.success) {
      const comp = computeProfileCompletion({ ...valid.data, updatedAt: null })
      expect(comp.complete).toBe(true)
      expect(comp.percent).toBe(100)
      const snap = toBillingSnapshot({ ...valid.data, updatedAt: null })
      expect(snap.phone).toBe("+91 9876543210")
      expect(snap.city).toBe("Mumbai")
    }

    const badPhone = profileUpdateSchema.safeParse({ phoneNumber: "abc!!" })
    expect(badPhone.success).toBe(false)
    const badCode = profileUpdateSchema.safeParse({ phoneCountryCode: "91" })
    expect(badCode.success).toBe(false)
    const badTheme = profileUpdateSchema.safeParse({ themePreference: "lime" })
    expect(badTheme.success).toBe(false)
  })
})

describe("Discord community auto-join (guilds.join)", () => {
  it("checks for guilds.join scope accurately", () => {
    expect(hasGuildsJoinScope("identify email guilds.join")).toBe(true)
    expect(hasGuildsJoinScope("identify email")).toBe(false)
    expect(hasGuildsJoinScope(undefined)).toBe(false)
  })

  it("returns joined on 201 and pending_screening when pending=true", async () => {
    const fetchJoined = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ user: { id: "1" } }), { status: 201 }))
    const res1 = await joinDiscordGuild("123", "tok", {
      guildId: "1553018771956826122",
      botToken: "bot-tok",
      grantedScope: "identify email guilds.join",
      fetchFn: fetchJoined as typeof fetch,
    })
    expect(res1.status).toBe("joined")

    const fetchPending = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ pending: true }), { status: 201 }))
    const res2 = await joinDiscordGuild("123", "tok", {
      guildId: "1553018771956826122",
      botToken: "bot-tok",
      grantedScope: "identify email guilds.join",
      fetchFn: fetchPending as typeof fetch,
    })
    expect(res2.status).toBe("pending_screening")
  })

  it("treats existing member (204) as already_member and detects pending screening", async () => {
    const fetchExisting = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ pending: false }), { status: 200 }))
    const res = await joinDiscordGuild("123", "tok", {
      guildId: "1553018771956826122",
      botToken: "bot-tok",
      grantedScope: "identify email guilds.join",
      fetchFn: fetchExisting as typeof fetch,
    })
    expect(res.status).toBe("already_member")
  })

  it("respects bans (40007), missing bot permissions (50013), missing scope, and network failures without throwing", async () => {
    const fetchBanned = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 40007 }), { status: 403 }))
    expect(
      (
        await joinDiscordGuild("123", "tok", {
          guildId: "1553018771956826122",
          botToken: "bot-tok",
          grantedScope: "identify email guilds.join",
          fetchFn: fetchBanned as typeof fetch,
        })
      ).status
    ).toBe("banned")

    const fetchNoPerm = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 50013 }), { status: 403 }))
    expect(
      (
        await joinDiscordGuild("123", "tok", {
          guildId: "1553018771956826122",
          botToken: "bot-tok",
          grantedScope: "identify email guilds.join",
          fetchFn: fetchNoPerm as typeof fetch,
        })
      ).status
    ).toBe("failed")

    expect(
      (
        await joinDiscordGuild("123", "tok", {
          guildId: "1553018771956826122",
          botToken: "bot-tok",
          grantedScope: "identify email",
        })
      ).status
    ).toBe("missing_scope")

    const fetchDown = vi.fn().mockRejectedValueOnce(new Error("ECONNRESET"))
    expect(
      (
        await joinDiscordGuild("123", "tok", {
          guildId: "1553018771956826122",
          botToken: "bot-tok",
          grantedScope: "identify email guilds.join",
          fetchFn: fetchDown as typeof fetch,
        })
      ).status
    ).toBe("failed")
  })
})
