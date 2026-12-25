import { describe, expect, it } from "vitest"
import {
  canAutoReactivateOnPayment,
  computeProratedUpgradePaise,
} from "../server/lib/pterodactyl-client.ts"
import {
  SUPPORTED_DISCORD_EVENTS,
  SUPPORTED_EMAIL_EVENTS,
  renderDiscordDm,
  renderEmail,
} from "../server/notifications/templates.ts"

const HOSTING_EVENTS = [
  "hosting.install_started",
  "hosting.server_ready",
  "hosting.install_failed",
  "hosting.upgrade_completed",
  "hosting.renewal_reminder",
  "hosting.hourly_expired",
  "hosting.cancellation_scheduled",
  "hosting.migration_completed",
  "hosting.maintenance_announced",
] as const

describe("Server management lifecycle helpers", () => {
  it("computes integer-paise prorated upgrade charges safely", () => {
    // Half a monthly cycle remaining upgrading from ₹70 (7000p) to ₹210 (21000p) => ₹70 (7000p)
    const half = computeProratedUpgradePaise({
      currentPricePaise: 7000,
      newPricePaise: 21000,
      remainingMs: 15 * 86400e3,
      totalCycleMs: 30 * 86400e3,
    })
    expect(half).toBe(7000)
    expect(Number.isInteger(half)).toBe(true)

    // Never negative for downgrades or equal plans
    expect(
      computeProratedUpgradePaise({
        currentPricePaise: 21000,
        newPricePaise: 7000,
        remainingMs: 15 * 86400e3,
        totalCycleMs: 30 * 86400e3,
      })
    ).toBe(0)

    // Zero or expired remaining time charges full price difference
    expect(
      computeProratedUpgradePaise({
        currentPricePaise: 7000,
        newPricePaise: 21000,
        remainingMs: 0,
        totalCycleMs: 30 * 86400e3,
      })
    ).toBe(14000)

    // Caps remaining ratio at 100% of difference
    expect(
      computeProratedUpgradePaise({
        currentPricePaise: 7000,
        newPricePaise: 21000,
        remainingMs: 45 * 86400e3,
        totalCycleMs: 30 * 86400e3,
      })
    ).toBe(14000)
  })

  it("never auto-reactivates abuse or owner_restriction suspensions on payment", () => {
    expect(canAutoReactivateOnPayment("none")).toBe(true)
    expect(canAutoReactivateOnPayment("billing")).toBe(true)
    expect(canAutoReactivateOnPayment("hourly_expired")).toBe(true)
    expect(canAutoReactivateOnPayment("abuse")).toBe(false)
    expect(canAutoReactivateOnPayment("owner_restriction")).toBe(false)
  })
})

describe("Hosting lifecycle notification templates", () => {
  it("registers all 9 hosting lifecycle events in Discord and Email catalogs", () => {
    for (const evt of HOSTING_EVENTS) {
      expect(SUPPORTED_DISCORD_EVENTS).toContain(evt)
      expect(SUPPORTED_EMAIL_EVENTS).toContain(evt)
    }
  })

  it("escapes untrusted content and produces dashboard service links", () => {
    const xssName = `Minecraft <script>alert(1)</script> @everyone`
    const dm = renderDiscordDm("hosting.server_ready", {
      serviceId: "svc-99",
      serviceName: xssName,
      connectionAddress: "in1.hypebite.host:25565",
      location: "Mumbai",
      occurredAt: "2026-12-24T12:00:00.000Z",
    })
    expect(dm.allowed_mentions).toEqual({ parse: [] })
    expect(dm.embeds[0].description).not.toContain("@everyone")
    expect(dm.components?.[0].components[0].url).toBe(
      "https://billing.hypebite.host/dashboard/services/svc-99"
    )

    const email = renderEmail("hosting.server_ready", {
      serviceId: "svc-99",
      serviceName: xssName,
      connectionAddress: "in1.hypebite.host:25565",
      location: "Mumbai",
      occurredAt: "2026-12-24T12:00:00.000Z",
    })
    expect(email.html).not.toContain("<script>")
    expect(email.html).toContain("&lt;script&gt;")
    expect(email.html).toContain("https://billing.hypebite.host/dashboard/services/svc-99")
    expect(email.text).toContain("in1.hypebite.host:25565")
  })
})

describe("Panel access after server creation", () => {
  it.each(["hosting.install_started", "hosting.server_ready", "hosting.access_details_resent"])("links directly to the server and includes full delivery actions for %s", event => {
    const payload = {
      customerName: "Ansh Test",
      planName: "Pluto",
      ramText: "2 GB RAM",
      cpuText: "100% CPU (1 vCore)",
      storageText: "10 GB NVMe",
      connectionAddress: "in1.hypebite.host:25565",
      location: "Delhi",
      software: "Paper (1.21)",
      activatedAt: "2026-12-25T10:00:00.000Z",
      expiresAt: "2027-01-25T10:00:00.000Z",
      serviceUrl: "https://panel.hypebite.host/server/a1b2c3d4",
      resetPasswordUrl: "https://panel.hypebite.host/auth/password",
      manageUrl: "https://billing.hypebite.host/dashboard/services/svc-1",
      renewUrl: "https://billing.hypebite.host/dashboard/services/svc-1/billing",
      supportUrl: "https://billing.hypebite.host/dashboard/support",
      panelUsername: "test-owner",
      panelEmail: "owner@example.org",
      password: "never-send-this",
    }
    const dm = renderDiscordDm(event, payload)
    const email = renderEmail(event, payload)
    expect(dm.components?.[0].components[0].url).toBe(payload.serviceUrl)
    expect(dm.components?.[0].components.length).toBe(5)
    for (const body of [JSON.stringify(dm), email.text, email.html]) {
      expect(body).toContain(payload.serviceUrl)
      expect(body).toContain(payload.panelUsername)
      expect(body).toContain(payload.panelEmail)
      expect(body).toContain("Open Server Panel")
      expect(body).toContain("Set or Reset Password")
      expect(body).toContain("Manage Subscription")
      expect(body).toContain("Renew Server")
      expect(body).toContain("Contact Support")
      expect(body).toContain("Forgot Password")
      expect(body).not.toContain(payload.password)
    }
  })
})
