import { describe, expect, it, vi, beforeEach } from "vitest"
import {
  formatInr,
  DISCORD_LIMITS,
  TONE_STYLES,
} from "../server/notifications/design.ts"
import { sendDiscordDm } from "../server/notifications/discord-sender.ts"
import {
  SUPPORTED_DISCORD_EVENTS,
  SUPPORTED_EMAIL_EVENTS,
  renderDiscordDm,
  renderEmail,
} from "../server/notifications/templates.ts"
import { processJob, type NotificationJobRow } from "../server/notifications/worker.ts"

const mockQuery = vi.fn()
vi.mock("../server/db/pool.ts", () => ({
  getPool: () => ({
    query: mockQuery,
  }),
}))

const BASE_TIME = "2026-12-24T12:00:00.000Z"

describe("INR formatting", () => {
  it("formats Indian rupee amounts with Indian number grouping", () => {
    expect(formatInr(420)).toBe("₹420")
    expect(formatInr(1499)).toBe("₹1,499")
    expect(formatInr(125000)).toBe("₹1,25,000")
    expect(formatInr(1250000.5)).toBe("₹12,50,000.50")
    expect(formatInr("₹420")).toBe("₹420")
    expect(formatInr(undefined)).toBe("—")
  })
})

describe("Discord embed templates", () => {
  it("renders every supported Discord event as a single branded embed with thumbnail and no mentions", () => {
    const samplePayloads: Record<string, Record<string, unknown>> = {
      "auth.signin": { method: "Discord OAuth", ipAddress: "203.0.113.10", occurredAt: BASE_TIME },
      "auth.discord_linked": { email: "alex@hypebite.host", occurredAt: BASE_TIME },
      "auth.password_reset_done": { occurredAt: BASE_TIME },
      "auth.email_changed": { oldEmail: "old@hypebite.host", newEmail: "new@hypebite.host", occurredAt: BASE_TIME },
      "auth.discord_replaced": { oldDiscordUsername: "olduser", newDiscordUsername: "newuser", occurredAt: BASE_TIME },
      "billing.invoice_created": { invoiceNumber: "HB-1042", amountInr: 420, serviceName: "Minecraft Budget — Earth", dueDate: "2026-12-31", occurredAt: BASE_TIME },
      "billing.invoice_paid": { invoiceNumber: "HB-1042", amountInr: 420, serviceName: "Minecraft Budget — Earth", paidAt: BASE_TIME, occurredAt: BASE_TIME },
      "billing.payment_failed": { invoiceNumber: "HB-1043", amountInr: 1499, serviceName: "AMD Ryzen VPS", dueDate: "2026-12-31", reason: "Card declined", occurredAt: BASE_TIME },
      "billing.invoice_refunded": { invoiceNumber: "HB-1040", amountInr: 125000, serviceName: "Dedicated Cluster", refundedAt: BASE_TIME, referenceId: "rfnd_9921", occurredAt: BASE_TIME },
      "hosting.service_activated": { serviceName: "Minecraft Budget — Earth", nodeLocation: "Mumbai", nextDueDate: "2027-01-24", serviceId: "srv-123", occurredAt: BASE_TIME },
      "hosting.service_suspended": { serviceName: "Minecraft Budget — Earth", reason: "Unpaid invoice HB-1042", occurredAt: BASE_TIME },
      "hosting.service_renewed": { serviceName: "Discord Bot — Developer", nextDueDate: "2027-01-24", serviceId: "srv-456", occurredAt: BASE_TIME },
      "hosting.service_terminated": { serviceName: "Minecraft Budget — Pluto", reason: "Cancelled by customer", occurredAt: BASE_TIME },
      "hosting.install_started": { serviceName: "Minecraft Budget — Pluto", nodeLocation: "Mumbai", serviceId: "srv-789", occurredAt: BASE_TIME },
      "hosting.server_ready": { serviceName: "Minecraft Budget — Pluto", connectionAddress: "in1.hypebite.host:25565", nodeLocation: "Mumbai", serviceId: "srv-789", occurredAt: BASE_TIME },
      "hosting.access_details_resent": { serviceName: "Minecraft Budget — Pluto", connectionAddress: "in1.hypebite.host:25565", nodeLocation: "Mumbai", serviceId: "srv-789", occurredAt: BASE_TIME },
      "hosting.install_failed": { serviceName: "Minecraft Budget — Pluto", reason: "Node capacity full", serviceId: "srv-789", occurredAt: BASE_TIME },
      "hosting.upgrade_completed": { serviceName: "Minecraft Budget — Pluto", fromPlanName: "Pluto", toPlanName: "Earth", serviceId: "srv-789", occurredAt: BASE_TIME },
      "hosting.renewal_reminder": { serviceName: "Minecraft Budget — Pluto", amountInr: 70, dueDate: "2027-01-24", serviceId: "srv-789", occurredAt: BASE_TIME },
      "hosting.hourly_expired": { serviceName: "Hourly Lab — Testing", expiredAt: BASE_TIME, serviceId: "srv-lab", occurredAt: BASE_TIME },
      "hosting.cancellation_scheduled": { serviceName: "Minecraft Budget — Pluto", cancelAt: "2027-01-24", serviceId: "srv-789", occurredAt: BASE_TIME },
      "hosting.migration_completed": { serviceName: "Minecraft Budget — Pluto", fromLocation: "Delhi", toLocation: "Mumbai", connectionAddress: "mum1.hypebite.host:25565", serviceId: "srv-789", occurredAt: BASE_TIME },
      "hosting.maintenance_announced": { title: "Scheduled Mumbai node update", location: "Mumbai", startsAt: BASE_TIME, endsAt: "2026-12-24T13:00:00.000Z", occurredAt: BASE_TIME },
    }

    for (const eventType of SUPPORTED_DISCORD_EVENTS) {
      const dm = renderDiscordDm(eventType, samplePayloads[eventType] ?? {})
      expect(dm.allowed_mentions).toEqual({ parse: [] })
      expect(dm.embeds).toHaveLength(1)

      const embed = dm.embeds[0]
      expect(embed.title.length).toBeGreaterThan(0)
      expect(embed.title.length).toBeLessThanOrEqual(DISCORD_LIMITS.title)
      expect(embed.description.length).toBeGreaterThan(0)
      expect(embed.description.length).toBeLessThanOrEqual(DISCORD_LIMITS.description)
      expect(embed.thumbnail?.url).toBe("https://billing.hypebite.host/hypebite-logo.png")
      expect(embed.timestamp).toBe(BASE_TIME)
      expect(embed.footer?.text).toContain("HypeBite")

      // Every actionable embed has a Discord link button + readable fallback link in description
      expect(dm.components).toHaveLength(1)
      const btn = dm.components![0].components[0]
      expect(btn.type).toBe(2)
      expect(btn.style).toBe(5)
      expect(btn.label.length).toBeLessThanOrEqual(DISCORD_LIMITS.buttonLabel)
      expect(btn.url.startsWith("https://billing.hypebite.host")).toBe(true)
      expect(embed.description).toContain(btn.url)
    }
  })

  it("uses visually distinct accent colors for unpaid, paid, failed, and refunded invoices", () => {
    const unpaid = renderDiscordDm("billing.invoice_created", { invoiceNumber: "HB-1042", amountInr: 420 })
    const paid = renderDiscordDm("billing.invoice_paid", { invoiceNumber: "HB-1042", amountInr: 420 })
    const failed = renderDiscordDm("billing.payment_failed", { invoiceNumber: "HB-1042", amountInr: 420 })
    const refunded = renderDiscordDm("billing.invoice_refunded", { invoiceNumber: "HB-1042", amountInr: 420 })

    expect(unpaid.embeds[0].color).toBe(TONE_STYLES.warning.discordColor)
    expect(paid.embeds[0].color).toBe(TONE_STYLES.success.discordColor)
    expect(failed.embeds[0].color).toBe(TONE_STYLES.danger.discordColor)
    expect(refunded.embeds[0].color).toBe(TONE_STYLES.info.discordColor)

    const colors = new Set([
      unpaid.embeds[0].color,
      paid.embeds[0].color,
      failed.embeds[0].color,
      refunded.embeds[0].color,
    ])
    expect(colors.size).toBe(4)
  })

  it("matches exact HypeBite tone for sign-in, welcome DM, and invoice ready", () => {
    const signin = renderDiscordDm("auth.signin", { method: "Discord", occurredAt: BASE_TIME })
    expect(signin.embeds[0].title).toBe("New sign-in to HypeBite")
    expect(signin.embeds[0].description).toContain("don't recognize")
    expect(signin.components![0].components[0].label).toBe("Review account security")

    const welcome = renderDiscordDm("auth.discord_linked", { email: "alex@hypebite.host", occurredAt: BASE_TIME })
    expect(welcome.embeds[0].description).toContain("linked")
    expect(welcome.components![0].components[0].url).toBe("https://billing.hypebite.host/dashboard")

    const invoice = renderDiscordDm("billing.invoice_created", {
      invoiceNumber: "HB-1042",
      amountInr: 420,
      serviceName: "Minecraft Budget — Earth",
    })
    expect(invoice.embeds[0].title).toBe("Invoice HB-1042 is ready")
    expect(invoice.embeds[0].description).toContain("₹420 is due for Minecraft Budget — Earth.")
    expect(invoice.components![0].components[0].label).toBe("View invoice")
  })

  it("keeps verification and password reset links out of Discord DMs", () => {
    const resetDone = renderDiscordDm("auth.password_reset_done", {
      url: "https://billing.hypebite.host/reset-password?token=SHOULD_NOT_APPEAR",
      occurredAt: BASE_TIME,
    })
    expect(JSON.stringify(resetDone)).not.toContain("SHOULD_NOT_APPEAR")
    expect(JSON.stringify(resetDone)).not.toContain("reset-password?token")
  })

  it("truncates oversized user values and neutralizes mentions", () => {
    const longName = "A".repeat(1500)
    const dm = renderDiscordDm("billing.payment_failed", {
      invoiceNumber: "HB-9999",
      amountInr: 125000,
      serviceName: `@everyone @here <@123456> <@&987654> ${longName}`,
      reason: "R".repeat(1400),
    })
    const embed = dm.embeds[0]
    for (const field of embed.fields ?? []) {
      expect(field.name.length).toBeLessThanOrEqual(DISCORD_LIMITS.fieldName)
      expect(field.value.length).toBeLessThanOrEqual(DISCORD_LIMITS.fieldValue)
      expect(field.value).not.toContain("@everyone")
      expect(field.value).not.toContain("@here")
      expect(field.value).not.toContain("<@123456>")
      expect(field.value).not.toContain("<@&987654>")
    }
    expect(embed.description.length).toBeLessThanOrEqual(DISCORD_LIMITS.description)
  })

  it("handles missing optional fields cleanly without empty field values", () => {
    const dm = renderDiscordDm("auth.signin", {})
    expect(dm.embeds[0].fields?.some((f) => f.name === "IP address")).toBe(false)
    expect(dm.embeds[0].fields?.every((f) => f.value.trim().length > 0)).toBe(true)

    const welcome = renderDiscordDm("auth.discord_linked", {})
    expect(welcome.embeds[0].fields?.some((f) => f.name === "Account email")).toBe(false)
  })
})

describe("Transactional email templates", () => {
  it("renders unique subjects, preheaders, light/dark CSS, plain text, and billing.hypebite.host footer links", () => {
    const subjects = new Set<string>()

    for (const eventType of SUPPORTED_EMAIL_EVENTS) {
      const email = renderEmail(eventType, {
        name: "Aarav Sharma",
        email: "aarav@hypebite.host",
        method: "Discord",
        invoiceNumber: "HB-1042",
        amountInr: 420,
        serviceName: "Minecraft Budget — Earth",
        dueDate: "2026-12-31",
        url: "https://billing.hypebite.host/verify-email?token=REDACTED",
        expiresMinutes: 30,
        occurredAt: BASE_TIME,
      })

      expect(email.subject.length).toBeGreaterThan(5)
      expect(email.subject).not.toMatch(/[\r\n]/)
      expect(email.preheader.length).toBeGreaterThan(10)
      expect(email.text.length).toBeGreaterThan(30)
      expect(email.html).toContain('name="color-scheme" content="light dark"')
      expect(email.html).toContain("prefers-color-scheme: dark")
      expect(email.html).toContain('alt="HB"')
      expect(email.html).toContain("https://billing.hypebite.host/hypebite-logo.png")
      expect(email.html).toContain("billing.hypebite.host")
      expect(email.html).toMatch(/(support|billing)@hypebite\.host/)
      // Zero animations required to read content
      expect(email.html).not.toContain("@keyframes")
      expect(email.html).not.toContain("animation:")
      subjects.add(email.subject)
    }

    expect(subjects.size).toBe(SUPPORTED_EMAIL_EVENTS.length)
  })

  it("includes copyable fallback URL and conditional expiry for verification and reset emails", () => {
    const verifyNoExpiry = renderEmail("auth.email_verification", {
      url: "https://billing.hypebite.host/verify-email?token=REDACTED_V",
    })
    expect(verifyNoExpiry.subject).toBe("Verify your HypeBite email")
    expect(verifyNoExpiry.html).toContain("REDACTED_V")
    expect(verifyNoExpiry.html).toContain("copy and paste this link")
    expect(verifyNoExpiry.html).not.toContain("Link expires in")

    const verifyWithExpiry = renderEmail("auth.email_verification", {
      url: "https://billing.hypebite.host/verify-email?token=REDACTED_V2",
      expiresHours: 24,
    })
    expect(verifyWithExpiry.html).toContain("24 hours")

    const reset = renderEmail("auth.password_reset_request", {
      url: "https://billing.hypebite.host/reset-password?token=REDACTED_R",
      expiresMinutes: 30,
    })
    expect(reset.subject).toBe("Reset your HypeBite password")
    expect(reset.html).toContain("REDACTED_R")
    expect(reset.html).toContain("30 minutes")
    expect(reset.text).toContain("REDACTED_R")
  })

  it("escapes HTML/XSS and rejects unsafe URL schemes", () => {
    const xss = `<script>alert("xss")</script>`
    const email = renderEmail("auth.email_welcome", { name: xss })
    expect(email.html).not.toContain("<script>")
    expect(email.html).toContain("&lt;script&gt;")

    const badLink = renderEmail("auth.password_reset_request", {
      url: "javascript:alert(1)",
    })
    expect(badLink.html).not.toContain("javascript:")
    expect(badLink.html).toContain("https://billing.hypebite.host/reset-password")
  })

  it("formats billing emails with INR Indian grouping and billing@hypebite.host support", () => {
    const email = renderEmail("billing.invoice_created", {
      invoiceNumber: "HB-2088",
      amountInr: 125000,
      serviceName: "Enterprise VPS Cluster — Mumbai",
      dueDate: "2027-01-05",
    })
    expect(email.html).toContain("₹1,25,000")
    expect(email.text).toContain("₹1,25,000")
    expect(email.html).toContain("billing@hypebite.host")
    expect(email.html).toContain("HB-2088")
  })

  it("renders blocked DM fallback notice clearly on sign-in and welcome emails", () => {
    const signin = renderEmail("auth.signin", { method: "Discord", dmFallback: true, occurredAt: BASE_TIME })
    expect(signin.subject.toLowerCase()).toContain("discord dm unavailable")
    expect(signin.html).toContain("DMs are closed or the bot is blocked")
    expect(signin.text).toContain("Discord first")

    const linked = renderEmail("auth.discord_linked", { dmFallback: true, occurredAt: BASE_TIME })
    expect(linked.subject.toLowerCase()).toContain("dm unavailable")
    expect(linked.html).toContain("couldn&#39;t deliver your welcome DM")
  })
})

describe("sender & worker integration", () => {
  beforeEach(() => {
    mockQuery.mockReset()
  })

  it("sendDiscordDm defensively enforces allowed_mentions: { parse: [] }", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "chan-1" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "msg-1" }), { status: 200 }))

    const payload = renderDiscordDm("auth.signin", { method: "Discord", occurredAt: BASE_TIME })
    const outcome = await sendDiscordDm("999", payload, {
      botToken: "test-token",
      fetchFn: fetchMock as typeof fetch,
    })

    expect(outcome.kind).toBe("sent")
    const sentBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))
    expect(sentBody.allowed_mentions).toEqual({ parse: [] })
    expect(sentBody.embeds).toHaveLength(1)
    expect(sentBody.components).toHaveLength(1)
  })

  it("processJob uses redesigned Discord template and sends exactly one DM per event", async () => {
    mockQuery.mockResolvedValue({ rows: [] })
    const sendDiscord = vi.fn().mockResolvedValue({
      kind: "sent",
      provider: "discord_rest",
      messageId: "dm-123",
      httpStatus: 200,
    })

    const job: NotificationJobRow = {
      id: "job-1",
      idempotency_key: "auth:signin:discord:sess-1",
      domain: "auth",
      event_type: "auth.signin",
      channel: "discord_dm",
      recipient_user_id: "user-1",
      recipient_address: "123456789012345678",
      fallback_email: "alex@hypebite.host",
      payload: { method: "Discord", occurredAt: BASE_TIME },
      status: "processing",
      attempts: 1,
      max_attempts: 5,
    }

    const outcome = await processJob(job, { sendDiscord })
    expect(outcome.kind).toBe("sent")
    expect(sendDiscord).toHaveBeenCalledTimes(1)
    const sentEmbed = sendDiscord.mock.calls[0][1]
    expect(sentEmbed.embeds[0].title).toBe("New sign-in to HypeBite")
    expect(sentEmbed.embeds[0].thumbnail.url).toBe("https://billing.hypebite.host/hypebite-logo.png")
    expect(sentEmbed.allowed_mentions).toEqual({ parse: [] })
    expect(sentEmbed.components[0].components[0].label).toBe("Review account security")
  })

  it("processJob dead-letters blocked DM (50007) and enqueues one deduplicated email fallback", async () => {
    mockQuery.mockResolvedValue({ rows: [{ id: "fallback-job-1" }] })
    const sendDiscord = vi.fn().mockResolvedValue({
      kind: "permanent_blocked",
      provider: "discord_rest",
      httpStatus: 403,
      errorCode: "50007",
      error: "Cannot send messages to this user",
    })

    const job: NotificationJobRow = {
      id: "job-2",
      idempotency_key: "auth:welcome_dm:user-2:discord-2",
      domain: "auth",
      event_type: "auth.discord_linked",
      channel: "discord_dm",
      recipient_user_id: "user-2",
      recipient_address: "987654321",
      fallback_email: "alex@hypebite.host",
      payload: { email: "alex@hypebite.host", occurredAt: BASE_TIME },
      status: "processing",
      attempts: 1,
      max_attempts: 5,
    }

    const outcome = await processJob(job, { sendDiscord })
    expect(outcome.kind).toBe("permanent_blocked")

    const insertCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO "notification_jobs"')
    )
    expect(insertCall).toBeTruthy()
    expect(insertCall![1][1]).toBe("fallback:auth:welcome_dm:user-2:discord-2")
    expect(insertCall![1][4]).toBe("email")
    expect(JSON.parse(insertCall![1][8]).dmFallback).toBe(true)

    const profileUpdateCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes('UPDATE "discord_profiles"')
    )
    expect(profileUpdateCall![1][1]).toBe("blocked_fallback_sent")
  })

  it("processJob retries rate-limited 429 DMs without enqueueing email fallback", async () => {
    mockQuery.mockResolvedValue({ rows: [] })
    const sendDiscord = vi.fn().mockResolvedValue({
      kind: "rate_limited",
      provider: "discord_rest",
      httpStatus: 429,
      retryAfterMs: 4000,
      error: "Rate limited",
    })

    const job: NotificationJobRow = {
      id: "job-3",
      idempotency_key: "auth:signin:discord:sess-3",
      domain: "auth",
      event_type: "auth.signin",
      channel: "discord_dm",
      recipient_user_id: "user-3",
      recipient_address: "555666777",
      fallback_email: "alex@hypebite.host",
      payload: { method: "Email & Password", occurredAt: BASE_TIME },
      status: "processing",
      attempts: 1,
      max_attempts: 5,
    }

    const outcome = await processJob(job, { sendDiscord })
    expect(outcome.kind).toBe("rate_limited")

    const fallbackCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO "notification_jobs"')
    )
    expect(fallbackCall).toBeUndefined()

    const retryUpdateCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("SET \"status\" = 'failed'")
    )
    expect(retryUpdateCall).toBeTruthy()
    expect(retryUpdateCall![1][2]).toBe("4000")
  })
})
