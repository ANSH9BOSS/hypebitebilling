/**
 * HypeBite Isolated Preview Adapter
 *
 * Uses the exact official catalog and integer-paise pricing rules for
 * browser-side review when no backend API is attached (`VITE_API_MODE !== "api"`).
 * Every invoice and auth record is marked `simulated: true` and persisted
 * locally in `localStorage` so preview invoices reopen across reloads.
 */

import {
  DISCORD_BOT_PLANS,
  GAME_CATALOG,
  HOSTING_LOCATIONS,
  HOURLY_LAB_PRESETS,
  MINECRAFT_RECURRING_PLANS,
  MINECRAFT_TIERS,
  VPS_PLATFORMS,
} from "../catalog/data"
import {
  computeHourlyLabTotalPaise,
  formatINR,
  getCycleLabel,
  getCyclePricePaise,
  getCycleSuffix,
} from "../catalog/pricing"
import type {
  AuthStepResponse,
  AuthUser,
  CatalogBundle,
  CreateInvoiceRequest,
  CreateInvoiceResponse,
  HostingLocation,
  InvoiceLineItem,
  InvoiceRecord,
  NextAuthStep,
  NotificationDelivery,
  OrderSelection,
  PreviewScenarios,
  QuoteRequest,
  QuoteResponse,
  StorefrontApiAdapter,
} from "./types"

const INVOICES_KEY = "hb_preview_invoices_v1"
const USER_KEY = "hb_preview_user_v1"
const SCENARIOS_KEY = "hb_preview_scenarios_v1"

const DEFAULT_SCENARIOS: PreviewScenarios = {
  quoteMode: "normal",
  invoiceMode: "normal",
  staffMfa: false,
  missingDiscordLink: false,
  blockedDiscordDm: false,
}

function delay(ms = 320): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function writeJson<T>(key: string, value: T): void {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Ignore storage quota errors in restricted frames
  }
}

function computeNextAuthStep(user: AuthUser): NextAuthStep {
  if (!user.emailVerified) return "verify_email"
  if (user.role === "staff" && user.mfaEnabled && !user.mfaVerified) return "verify_mfa"
  if (!user.discord) return "link_discord"
  return "signed_in"
}

function resolveAuthoritativePrice(selection: OrderSelection): {
  unitPaise: number
  quantity: number
  quantityLabel: string
  subtotalPaise: number
  lineItem: InvoiceLineItem
} {
  if (selection.kind === "minecraft") {
    const plan = MINECRAFT_RECURRING_PLANS.find((p) => p.id === selection.planId)
    if (!plan) throw new Error("Selected Minecraft plan was not found in the catalog.")
    const tier = MINECRAFT_TIERS[plan.tier]
    const price = getCyclePricePaise(plan, selection.cycle)
    const cycleLabel = getCycleLabel(selection.cycle)
    return {
      unitPaise: price,
      quantity: 1,
      quantityLabel: `1 × ${cycleLabel}`,
      subtotalPaise: price,
      lineItem: {
        description: `Minecraft ${tier.name} — ${plan.name} (${plan.ramGb} GB RAM)`,
        detail: `${cycleLabel} billing · ${formatINR(price)}${getCycleSuffix(selection.cycle)}`,
        quantity: 1,
        unitPaise: price,
        amountPaise: price,
      },
    }
  }

  if (selection.kind === "hourly-lab") {
    const tier = MINECRAFT_TIERS[selection.tier]
    const total = computeHourlyLabTotalPaise(
      selection.ramGb,
      tier.hourlyRatePerGbPaise,
      selection.hours
    )
    const unitPerHour = selection.ramGb * tier.hourlyRatePerGbPaise
    return {
      unitPaise: unitPerHour,
      quantity: selection.hours,
      quantityLabel: `${selection.hours} ${selection.hours === 1 ? "hour" : "hours"}`,
      subtotalPaise: total,
      lineItem: {
        description: `Minecraft Hourly Lab — ${tier.name} (${selection.planName})`,
        detail: `${selection.ramGb} GB × ${formatINR(tier.hourlyRatePerGbPaise)}/GB/hr × ${selection.hours} ${selection.hours === 1 ? "hr" : "hrs"}`,
        quantity: selection.hours,
        unitPaise: unitPerHour,
        amountPaise: total,
      },
    }
  }

  if (selection.kind === "discord-bot") {
    const plan = DISCORD_BOT_PLANS.find((p) => p.id === selection.planId)
    if (!plan) throw new Error("Selected Discord Bot plan was not found in the catalog.")
    const price = getCyclePricePaise(plan, selection.cycle)
    const cycleLabel = getCycleLabel(selection.cycle)
    return {
      unitPaise: price,
      quantity: 1,
      quantityLabel: `1 × ${cycleLabel}`,
      subtotalPaise: price,
      lineItem: {
        description: `Discord Bot Hosting — ${plan.name}`,
        detail: `${plan.ramLabel} · ${plan.cpuLabel} · ${plan.storageLabel} · ${cycleLabel}`,
        quantity: 1,
        unitPaise: price,
        amountPaise: price,
      },
    }
  }

  const game = GAME_CATALOG.find((g) => g.slug === selection.gameSlug)
  const plan = game?.plans.find((p) => p.id === selection.planId)
  if (!game || !plan) {
    throw new Error("Selected game server plan was not found in the catalog.")
  }
  const monthlyPaise = plan.monthlyPaise
  const unitPaise =
    selection.cycle === "weekly"
      ? Math.round(monthlyPaise / 4)
      : selection.cycle === "yearly"
        ? monthlyPaise * 12
        : monthlyPaise
  const cycleLabel = getCycleLabel(selection.cycle)
  return {
    unitPaise,
    quantity: 1,
    quantityLabel: `1 × ${cycleLabel}`,
    subtotalPaise: unitPaise,
    lineItem: {
      description: `${game.name} — ${plan.name}`,
      detail: `${plan.ramGb} GB RAM · ${plan.cpuPercent}% CPU · ${plan.storageGb} GB NVMe · ${cycleLabel}`,
      quantity: 1,
      unitPaise,
      amountPaise: unitPaise,
    },
  }
}

export const previewAdapter: StorefrontApiAdapter = {
  isPreviewMode: true,

  async getCatalog(): Promise<CatalogBundle> {
    await delay(120)
    return {
      minecraftPlans: MINECRAFT_RECURRING_PLANS,
      hourlyLabPresets: HOURLY_LAB_PRESETS,
      discordBotPlans: DISCORD_BOT_PLANS,
      vpsPlatforms: VPS_PLATFORMS,
      games: GAME_CATALOG,
      simulated: true,
    }
  },

  async getQuote(request: QuoteRequest): Promise<QuoteResponse> {
    await delay(380)
    const scenarios = readJson<PreviewScenarios>(SCENARIOS_KEY, DEFAULT_SCENARIOS)

    if (scenarios.quoteMode === "error") {
      throw new Error("Preview quote service temporarily unavailable. Please retry.")
    }

    const base = resolveAuthoritativePrice(request.selection)
    const locations: HostingLocation[] = [...HOSTING_LOCATIONS]

    if (scenarios.quoteMode === "unavailable") {
      return {
        quoteId: `prev_q_${Date.now()}`,
        quoteVersion: "v1-unavailable",
        selection: request.selection,
        location: request.location,
        unitPaise: base.unitPaise,
        quantity: base.quantity,
        quantityLabel: base.quantityLabel,
        subtotalPaise: base.subtotalPaise,
        totalPaise: base.subtotalPaise,
        currency: "INR",
        unavailable: true,
        unavailableReason: `Simulated stock hold: ${request.location} node is currently at capacity for this configuration.`,
        availableLocations: locations.filter((loc) => loc !== request.location),
        expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
        simulated: true,
      }
    }

    const isPriceChanged = scenarios.quoteMode === "price_change"
    const deltaPaise = isPriceChanged ? 2500 : 0 // +₹25 simulated server repricing
    const totalPaise = base.subtotalPaise + deltaPaise

    return {
      quoteId: `prev_q_${Date.now()}`,
      quoteVersion: isPriceChanged ? "v2-repriced" : "v1",
      selection: request.selection,
      location: request.location,
      unitPaise: base.unitPaise,
      quantity: base.quantity,
      quantityLabel: base.quantityLabel,
      subtotalPaise: base.subtotalPaise,
      ...(isPriceChanged ? { feesPaise: deltaPaise } : {}),
      totalPaise,
      currency: "INR",
      priceChanged: isPriceChanged,
      previousTotalPaise: isPriceChanged ? base.subtotalPaise : undefined,
      availableLocations: locations,
      expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
      simulated: true,
    }
  },

  async createInvoice(request: CreateInvoiceRequest): Promise<CreateInvoiceResponse> {
    await delay(520)
    const scenarios = readJson<PreviewScenarios>(SCENARIOS_KEY, DEFAULT_SCENARIOS)
    const user = readJson<AuthUser | null>(USER_KEY, null)

    if (!user) {
      throw new Error("Please sign in before creating an invoice.")
    }
    if (computeNextAuthStep(user) !== "signed_in") {
      throw new Error("Complete email verification and Discord linking before checkout.")
    }

    const existing = readJson<InvoiceRecord[]>(INVOICES_KEY, [])
    const matched = existing.find((inv) => inv.idempotencyKey === request.idempotencyKey)
    if (matched) {
      return {
        invoice: matched,
        reusedFromIdempotency: true,
        simulated: true,
      }
    }

    if (scenarios.invoiceMode === "error") {
      throw new Error("Preview invoice submission failed before committing. Safe to retry.")
    }

    const base = resolveAuthoritativePrice(request.selection)
    const repricedFee =
      request.quoteVersion === "v2-repriced" ? 2500 : undefined
    const amountDuePaise = base.subtotalPaise + (repricedFee ?? 0)

    if (amountDuePaise !== request.confirmedTotalPaise) {
      throw new Error("Quote total changed before confirmation. Refresh the quote to continue.")
    }

    const seq = 1001 + existing.length
    const id = `inv_prev_${Date.now()}_${seq}`
    const invoiceNumber = `HB-PRV-${seq}`

    const lineItems: InvoiceLineItem[] = [base.lineItem]
    if (repricedFee) {
      lineItems.push({
        description: "Simulated quote adjustment",
        detail: "Preview price-change test fee",
        quantity: 1,
        unitPaise: repricedFee,
        amountPaise: repricedFee,
      })
    }

    const notifications: NotificationDelivery[] = [
      {
        channel: "email",
        status: "queued",
        target: user.email,
        note: "Invoice Issued email queued by backend (simulated in preview).",
      },
      scenarios.blockedDiscordDm
        ? {
            channel: "discord_dm",
            status: "preview_blocked",
            target: user.discord ? `@${user.discord.username}` : "Unlinked Discord",
            note: "Simulated DM blocked: customer disabled server DMs; email receipt still queued.",
          }
        : {
            channel: "discord_dm",
            status: "queued",
            target: user.discord ? `@${user.discord.username}` : "Unlinked Discord",
            note: "Invoice Issued Discord DM queued by backend (simulated in preview).",
          },
    ]

    const record: InvoiceRecord = {
      id,
      invoiceNumber,
      idempotencyKey: request.idempotencyKey,
      status: "awaiting_payment",
      statusLabel: "Awaiting payment",
      currency: "INR",
      location: request.location,
      lineItems,
      subtotalPaise: base.subtotalPaise,
      ...(repricedFee ? { feesPaise: repricedFee } : {}),
      amountDuePaise,
      selection: request.selection,
      customerEmail: user.email,
      customerName: user.name,
      createdAt: new Date().toISOString(),
      notifications,
      simulated: true,
    }

    writeJson(INVOICES_KEY, [record, ...existing])

    return {
      invoice: record,
      reusedFromIdempotency: false,
      simulated: true,
    }
  },

  async listInvoices(): Promise<InvoiceRecord[]> {
    await delay(180)
    const user = readJson<AuthUser | null>(USER_KEY, null)
    if (!user) return []
    const all = readJson<InvoiceRecord[]>(INVOICES_KEY, [])
    return all.filter((inv) => inv.customerEmail.toLowerCase() === user.email.toLowerCase())
  },

  async getInvoice(id: string): Promise<InvoiceRecord | null> {
    await delay(160)
    const all = readJson<InvoiceRecord[]>(INVOICES_KEY, [])
    return all.find((inv) => inv.id === id) ?? null
  },

  async getSession(): Promise<AuthUser | null> {
    return readJson<AuthUser | null>(USER_KEY, null)
  },

  async signIn(input): Promise<AuthStepResponse> {
    await delay(420)
    const scenarios = readJson<PreviewScenarios>(SCENARIOS_KEY, DEFAULT_SCENARIOS)
    const email = input.email.trim().toLowerCase()
    if (!email || !email.includes("@")) {
      throw new Error("Enter a valid email address.")
    }
    if (!input.password.trim()) {
      throw new Error("Enter your password.")
    }

    const user: AuthUser = {
      id: `usr_prev_${email.replace(/[^a-z0-9]/g, "")}`,
      email,
      name: email.split("@")[0].replace(/[._-]+/g, " "),
      role: scenarios.staffMfa ? "staff" : "customer",
      emailVerified: true,
      mfaEnabled: scenarios.staffMfa,
      mfaVerified: !scenarios.staffMfa,
      discord: scenarios.missingDiscordLink
        ? null
        : {
            id: "dc_prev_984210",
            username: email.split("@")[0].slice(0, 18),
            avatarLabel: email.slice(0, 2).toUpperCase(),
            linkedAt: new Date().toISOString(),
          },
      simulated: true,
    }
    writeJson(USER_KEY, user)
    return {
      user,
      nextStep: computeNextAuthStep(user),
      simulated: true,
    }
  },

  async signUp(input): Promise<AuthStepResponse> {
    await delay(460)
    const email = input.email.trim().toLowerCase()
    if (!input.name.trim()) throw new Error("Enter your name.")
    if (!email || !email.includes("@")) throw new Error("Enter a valid email address.")
    if (input.password.length < 6) throw new Error("Password must be at least 6 characters.")

    const user: AuthUser = {
      id: `usr_prev_${Date.now()}`,
      email,
      name: input.name.trim(),
      role: "customer",
      emailVerified: false,
      mfaEnabled: false,
      mfaVerified: true,
      discord: null,
      simulated: true,
    }
    writeJson(USER_KEY, user)
    return {
      user,
      nextStep: computeNextAuthStep(user),
      message: "Preview verification code accepted when you enter any 6 digits.",
      simulated: true,
    }
  },

  async verifyEmail(code): Promise<AuthStepResponse> {
    await delay(360)
    const user = readJson<AuthUser | null>(USER_KEY, null)
    if (!user) throw new Error("No active signup session found.")
    if (code.replace(/\D/g, "").length !== 6) {
      throw new Error("Enter a 6-digit verification code.")
    }
    const next: AuthUser = { ...user, emailVerified: true }
    writeJson(USER_KEY, next)
    return {
      user: next,
      nextStep: computeNextAuthStep(next),
      simulated: true,
    }
  },

  async verifyMfa(code): Promise<AuthStepResponse> {
    await delay(380)
    const user = readJson<AuthUser | null>(USER_KEY, null)
    if (!user) throw new Error("No active sign-in session found.")
    if (code.replace(/\D/g, "").length !== 6) {
      throw new Error("Enter the 6-digit authenticator code.")
    }
    const next: AuthUser = { ...user, mfaVerified: true }
    writeJson(USER_KEY, next)
    return {
      user: next,
      nextStep: computeNextAuthStep(next),
      simulated: true,
    }
  },

  async verifyEmailOtp(code): Promise<AuthStepResponse> {
    await delay(320)
    const user = readJson<AuthUser | null>(USER_KEY, null)
    if (!user) throw new Error("No active sign-in session found.")
    if (code.replace(/\D/g, "").length !== 6) {
      throw new Error("Enter the 6-digit verification code.")
    }
    return {
      user,
      nextStep: computeNextAuthStep(user),
      simulated: true,
    }
  },

  async verifyPendingMfa(code): Promise<AuthStepResponse> {
    return this.verifyEmailOtp(code)
  },

  async resendEmailOtp() {
    await delay(250)
    return { resendCooldownSeconds: 45 }
  },

  async cancelEmailOtp() {
    return
  },

  async linkDiscord(input): Promise<AuthStepResponse> {
    await delay(420)
    const user = readJson<AuthUser | null>(USER_KEY, null)
    if (!user) throw new Error("Sign in before linking Discord.")
    const username = (input?.username?.trim() || user.email.split("@")[0]).replace(/^@/, "")
    const next: AuthUser = {
      ...user,
      discord: {
        id: `dc_prev_${Math.floor(100000 + Math.random() * 899999)}`,
        username,
        avatarLabel: username.slice(0, 2).toUpperCase(),
        linkedAt: new Date().toISOString(),
      },
    }
    writeJson(USER_KEY, next)
    return {
      user: next,
      nextStep: computeNextAuthStep(next),
      simulated: true,
    }
  },

  async signOut(): Promise<void> {
    await delay(140)
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(USER_KEY)
    }
  },

  getPreviewScenarios(): PreviewScenarios {
    return readJson<PreviewScenarios>(SCENARIOS_KEY, DEFAULT_SCENARIOS)
  },

  updatePreviewScenarios(patch: Partial<PreviewScenarios>): PreviewScenarios {
    const current = readJson<PreviewScenarios>(SCENARIOS_KEY, DEFAULT_SCENARIOS)
    const next = { ...current, ...patch }
    writeJson(SCENARIOS_KEY, next)
    return next
  },
}
