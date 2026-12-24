import { describe, expect, it } from "vitest"
import { computeAuthoritativeQuote, getOfficialCatalogBundle, QuoteValidationError } from "../server/catalog/authoritative.ts"
import { renderDiscordDm, renderEmail } from "../server/notifications/templates.ts"

describe("authoritative catalog & quote pricing", () => {
  it("loads the official HypeBite catalog bundle", () => {
    const bundle = getOfficialCatalogBundle()
    expect(bundle.minecraftPlans.length).toBe(36)
    expect(bundle.hourlyLabPresets.length).toBe(36)
    expect(bundle.discordBotPlans.length).toBe(4)
    expect(bundle.vpsPlatforms.length).toBe(3)
    expect(bundle.games.length).toBe(15)
  })

  it("calculates Minecraft Budget Pluto accurately in integer paise (₹70/mo, ₹17.50/wk, ₹840/yr)", () => {
    const monthly = computeAuthoritativeQuote(
      { kind: "minecraft", planId: "mc-budget-pluto", cycle: "monthly" },
      "Mumbai"
    )
    expect(monthly.quote.totalPaise).toBe(7000)
    expect(monthly.quote.currency).toBe("INR")
    expect(monthly.serviceSummary).toContain("Pluto")

    const weekly = computeAuthoritativeQuote(
      { kind: "minecraft", planId: "mc-budget-pluto", cycle: "weekly" },
      "Delhi"
    )
    expect(weekly.quote.totalPaise).toBe(1750)

    const yearly = computeAuthoritativeQuote(
      { kind: "minecraft", planId: "mc-budget-pluto", cycle: "yearly" },
      "Noida"
    )
    expect(yearly.quote.totalPaise).toBe(84000)
  })

  it("ignores tampered client unitPricePaise and flags priceChanged", () => {
    const res = computeAuthoritativeQuote(
      { kind: "minecraft", planId: "mc-budget-pluto", cycle: "monthly", unitPricePaise: 100 },
      "Mumbai",
      100
    )
    expect(res.quote.totalPaise).toBe(7000)
    expect(res.quote.priceChanged).toBe(true)
    expect(res.quote.previousTotalPaise).toBe(100)
  })

  it("computes Hourly Lab strictly from server tier rate and enforces bounds", () => {
    const lab = computeAuthoritativeQuote(
      { kind: "hourly-lab", tier: "standard", ramGb: 4, hours: 3, hourlyRatePerGbPaise: 1 },
      "Delhi"
    )
    // Standard tier = ₹2/GB/hr = 200 paise/GB/hr => 4 * 200 * 3 = 2400 paise (₹24)
    expect(lab.quote.totalPaise).toBe(2400)

    expect(() =>
      computeAuthoritativeQuote({ kind: "hourly-lab", tier: "budget", ramGb: 2, hours: 48 }, "Delhi")
    ).toThrow(QuoteValidationError)
  })

  it("rejects VPS and VDS from online invoicing", () => {
    expect(() => computeAuthoritativeQuote({ kind: "vps", planId: "vps-intel" }, "Mumbai")).toThrow(
      QuoteValidationError
    )
    expect(() => computeAuthoritativeQuote({ kind: "vds", planId: "vds-custom" }, "Mumbai")).toThrow(
      QuoteValidationError
    )
  })

  it("rejects unknown locations and unknown plan IDs", () => {
    expect(() =>
      computeAuthoritativeQuote({ kind: "minecraft", planId: "mc-budget-pluto", cycle: "monthly" }, "Mars")
    ).toThrow(QuoteValidationError)
    expect(() =>
      computeAuthoritativeQuote({ kind: "minecraft", planId: "does-not-exist", cycle: "monthly" }, "Mumbai")
    ).toThrow(QuoteValidationError)
  })
})

describe("invoice notification formatting with integer paise", () => {
  it("renders billing.invoice_created and billing.invoice_issued in INR with Indian grouping", () => {
    const dm = renderDiscordDm("billing.invoice_issued", {
      invoiceNumber: "HB-1042",
      amountPaise: 7000,
      serviceName: "Minecraft Budget — Pluto",
      dueDate: "2026-12-31T00:00:00.000Z",
    })
    expect(dm.embeds[0].title).toBe("Invoice HB-1042 is ready")
    expect(dm.embeds[0].description).toContain("₹70")
    expect(dm.embeds[0].description).toContain("Minecraft Budget — Pluto")
    expect(dm.allowed_mentions).toEqual({ parse: [] })

    const email = renderEmail("billing.invoice_created", {
      invoiceNumber: "HB-1043",
      amountPaise: 1750,
      serviceName: "Minecraft Budget — Pluto",
    })
    expect(email.html).toContain("₹17.50")
    expect(email.text).toContain("₹17.50")
  })
})
