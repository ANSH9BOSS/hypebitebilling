import crypto from "node:crypto"
import {
  DISCORD_BOT_PLANS,
  GAME_CATALOG,
  HOSTING_LOCATIONS,
  HOURLY_LAB_PRESETS,
  MINECRAFT_RECURRING_PLANS,
  MINECRAFT_TIERS,
  VPS_PLATFORMS,
} from "../../src/catalog/data.ts"
import {
  computeHourlyLabTotalPaise,
  getCycleLabel,
  getCyclePricePaise,
} from "../../src/catalog/pricing.ts"
import type { BillingCycle, MinecraftTierId } from "../../src/catalog/types.ts"
import type {
  CatalogBundle,
  HostingLocation,
  InvoiceLineItem,
  OrderSelection,
  QuoteResponse,
} from "../../src/api/types.ts"

const VALID_LOCATIONS: readonly HostingLocation[] = ["Delhi", "Mumbai", "Noida"]
const VALID_CYCLES: readonly BillingCycle[] = ["weekly", "monthly", "yearly"]

export function getOfficialCatalogBundle(): CatalogBundle {
  return {
    minecraftPlans: MINECRAFT_RECURRING_PLANS,
    hourlyLabPresets: HOURLY_LAB_PRESETS,
    discordBotPlans: DISCORD_BOT_PLANS,
    vpsPlatforms: VPS_PLATFORMS,
    games: GAME_CATALOG,
  }
}

export interface ComputedQuote {
  quote: QuoteResponse
  canonicalSelection: OrderSelection
  lineItems: InvoiceLineItem[]
  productKind: OrderSelection["kind"]
  planId: string
  planName: string
  serviceSummary: string
}

export class QuoteValidationError extends Error {
  status: number
  code: string
  constructor(message: string, code = "INVALID_SELECTION", status = 400) {
    super(message)
    this.code = code
    this.status = status
  }
}

function validateLocation(raw: unknown): HostingLocation {
  if (typeof raw !== "string" || !VALID_LOCATIONS.includes(raw as HostingLocation)) {
    throw new QuoteValidationError("Select a valid hosting location (Delhi, Mumbai, or Noida).", "INVALID_LOCATION")
  }
  return raw as HostingLocation
}

function validateCycle(raw: unknown): BillingCycle {
  if (typeof raw !== "string" || !VALID_CYCLES.includes(raw as BillingCycle)) {
    throw new QuoteValidationError("Select a valid billing cycle (weekly, monthly, or yearly).", "INVALID_CYCLE")
  }
  return raw as BillingCycle
}

function computeQuoteVersion(payload: Record<string, unknown>): string {
  const hash = crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex")
  return `qv_${hash.slice(0, 12)}`
}

/**
 * Authoritative integer-paise quote calculator.
 * Always ignores client-supplied unit prices and rates; derives totals strictly from the official catalog.
 */
export function computeAuthoritativeQuote(
  rawSelection: unknown,
  rawLocation: unknown,
  expectedTotalPaise?: number
): ComputedQuote {
  if (!rawSelection || typeof rawSelection !== "object") {
    throw new QuoteValidationError("Missing plan selection.")
  }
  const location = validateLocation(rawLocation)
  const sel = rawSelection as Record<string, unknown>
  const kind = sel.kind

  if (kind === "vps" || kind === "vds") {
    throw new QuoteValidationError(
      "VPS and VDS orders are handled via Discord inquiry and cannot be invoiced online yet.",
      "INQUIRY_ONLY",
      400
    )
  }

  let canonicalSelection: OrderSelection
  let unitPaise: number
  let quantity = 1
  let quantityLabel: string
  let subtotalPaise: number
  let lineItems: InvoiceLineItem[]
  let serviceSummary: string

  if (kind === "minecraft") {
    const planId = typeof sel.planId === "string" ? sel.planId : ""
    const cycle = validateCycle(sel.cycle)
    const plan = MINECRAFT_RECURRING_PLANS.find((p) => p.id === planId)
    if (!plan) {
      throw new QuoteValidationError("Unknown Minecraft plan selected.", "PLAN_NOT_FOUND", 404)
    }
    const tierMeta = MINECRAFT_TIERS[plan.tier]
    unitPaise = getCyclePricePaise(plan, cycle)
    subtotalPaise = unitPaise
    quantityLabel = `1 × ${getCycleLabel(cycle)}`
    const tierName = tierMeta?.name ?? plan.tier
    serviceSummary = `Minecraft ${tierName} — ${plan.name}`
    canonicalSelection = {
      kind: "minecraft",
      planId: plan.id,
      planName: plan.name,
      tier: plan.tier,
      ramGb: plan.ramGb,
      cycle,
      sourceRoute: plan.route,
      unitPricePaise: unitPaise,
    }
    lineItems = [
      {
        description: `${serviceSummary} (${plan.ramGb} GB RAM)`,
        detail: `${getCycleLabel(cycle)} billing · ${location} region`,
        quantity: 1,
        unitPaise,
        amountPaise: subtotalPaise,
      },
    ]
  } else if (kind === "hourly-lab") {
    const tierRaw = sel.tier
    if (tierRaw !== "budget" && tierRaw !== "standard" && tierRaw !== "premium") {
      throw new QuoteValidationError("Select a valid Hourly Lab tier.", "INVALID_TIER")
    }
    const tier = tierRaw as MinecraftTierId
    const tierMeta = MINECRAFT_TIERS[tier]
    if (!tierMeta) {
      throw new QuoteValidationError("Hourly Lab tier not found.", "PLAN_NOT_FOUND", 404)
    }

    const preset =
      typeof sel.planId === "string"
        ? HOURLY_LAB_PRESETS.find((p) => p.id === sel.planId && p.tier === tier)
        : undefined
    const rawRam = preset ? preset.ramGb : Number(sel.ramGb)
    const rawHours = Number(sel.hours)

    if (!Number.isInteger(rawRam) || rawRam < 1 || rawRam > 128) {
      throw new QuoteValidationError("Hourly Lab RAM must be an integer between 1 GB and 128 GB.", "INVALID_RAM")
    }
    if (!Number.isInteger(rawHours) || rawHours < 1 || rawHours > 24) {
      throw new QuoteValidationError("Hourly Lab duration must be between 1 and 24 hours.", "INVALID_HOURS")
    }

    unitPaise = tierMeta.hourlyRatePerGbPaise
    quantity = rawRam * rawHours
    quantityLabel = `${rawRam} GB × ${rawHours} ${rawHours === 1 ? "hr" : "hrs"}`
    subtotalPaise = computeHourlyLabTotalPaise(rawRam, unitPaise, rawHours)
    const planName = preset ? preset.name : `Custom ${rawRam} GB`
    const planId = preset ? preset.id : `mc-lab-${tier}-custom-${rawRam}gb`
    serviceSummary = `Hourly Lab ${tierMeta.name} — ${planName}`
    canonicalSelection = {
      kind: "hourly-lab",
      planId,
      planName,
      tier,
      ramGb: rawRam,
      hours: rawHours,
      hourlyRatePerGbPaise: unitPaise,
      sourceRoute: "/minecraft/testing",
      unitPricePaise: subtotalPaise,
    }
    lineItems = [
      {
        description: `${serviceSummary} (${rawRam} GB × ${rawHours}h)`,
        detail: `One-time hourly session · ${location} region`,
        quantity,
        unitPaise,
        amountPaise: subtotalPaise,
      },
    ]
  } else if (kind === "discord-bot") {
    const planId = typeof sel.planId === "string" ? sel.planId : ""
    const cycle = validateCycle(sel.cycle)
    const plan = DISCORD_BOT_PLANS.find((p) => p.id === planId)
    if (!plan) {
      throw new QuoteValidationError("Unknown Discord Bot plan selected.", "PLAN_NOT_FOUND", 404)
    }
    unitPaise = getCyclePricePaise(plan, cycle)
    subtotalPaise = unitPaise
    quantityLabel = `1 × ${getCycleLabel(cycle)}`
    serviceSummary = `Discord Bot — ${plan.name}`
    canonicalSelection = {
      kind: "discord-bot",
      planId: plan.id,
      planName: plan.name,
      cycle,
      ramLabel: plan.ramLabel,
      cpuLabel: plan.cpuLabel,
      storageLabel: plan.storageLabel,
      sourceRoute: "/discord-bots",
      unitPricePaise: unitPaise,
    }
    lineItems = [
      {
        description: `${serviceSummary} (${plan.ramLabel})`,
        detail: `${getCycleLabel(cycle)} billing · ${plan.cpuLabel} · ${plan.storageLabel} · ${location} region`,
        quantity: 1,
        unitPaise,
        amountPaise: subtotalPaise,
      },
    ]
  } else if (kind === "game") {
    const planId = typeof sel.planId === "string" ? sel.planId : ""
    const cycle = validateCycle(sel.cycle)
    let matchedGame = null
    let matchedPlan = null
    for (const game of GAME_CATALOG) {
      const found = game.plans.find((p) => p.id === planId)
      if (found) {
        matchedGame = game
        matchedPlan = found
        break
      }
    }
    if (!matchedGame || !matchedPlan) {
      throw new QuoteValidationError("Unknown game server plan selected.", "PLAN_NOT_FOUND", 404)
    }
    const monthlyPaise = matchedPlan.monthlyPaise
    const weeklyPaise = Math.round(monthlyPaise / 4)
    const yearlyPaise = monthlyPaise * 12
    unitPaise = getCyclePricePaise({ weeklyPaise, monthlyPaise, yearlyPaise }, cycle)
    subtotalPaise = unitPaise
    quantityLabel = `1 × ${getCycleLabel(cycle)}`
    serviceSummary = `${matchedGame.name} — ${matchedPlan.name}`
    canonicalSelection = {
      kind: "game",
      planId: matchedPlan.id,
      gameSlug: matchedGame.slug,
      gameName: matchedGame.name,
      planName: matchedPlan.name,
      ramGb: matchedPlan.ramGb,
      cpuPercent: matchedPlan.cpuPercent,
      storageGb: matchedPlan.storageGb,
      cycle,
      sourceRoute: matchedGame.route,
      unitPricePaise: unitPaise,
    }
    lineItems = [
      {
        description: `${serviceSummary} (${matchedPlan.ramGb} GB RAM)`,
        detail: `${getCycleLabel(cycle)} billing · ${matchedPlan.cpuPercent}% CPU · ${matchedPlan.storageGb} GB NVMe · ${location} region`,
        quantity: 1,
        unitPaise,
        amountPaise: subtotalPaise,
      },
    ]
  } else {
    throw new QuoteValidationError("Unsupported product type for online checkout.", "UNSUPPORTED_PRODUCT")
  }

  const totalPaise = subtotalPaise
  const priceChanged =
    typeof expectedTotalPaise === "number" &&
    Number.isFinite(expectedTotalPaise) &&
    Math.round(expectedTotalPaise) !== totalPaise

  const quoteVersion = computeQuoteVersion({
    canonicalSelection,
    location,
    subtotalPaise,
    totalPaise,
  })
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString()

  const quote: QuoteResponse = {
    quoteId: `q_${crypto.randomUUID().slice(0, 12)}`,
    quoteVersion,
    selection: canonicalSelection,
    location,
    unitPaise,
    quantity,
    quantityLabel,
    subtotalPaise,
    taxesPaise: 0,
    feesPaise: 0,
    discountPaise: 0,
    totalPaise,
    currency: "INR",
    priceChanged,
    ...(priceChanged ? { previousTotalPaise: Math.round(expectedTotalPaise!) } : {}),
    availableLocations: [...HOSTING_LOCATIONS] as HostingLocation[],
    expiresAt,
  }

  return {
    quote,
    canonicalSelection,
    lineItems,
    productKind: canonicalSelection.kind,
    planId: canonicalSelection.planId,
    planName: canonicalSelection.planName,
    serviceSummary,
  }
}
