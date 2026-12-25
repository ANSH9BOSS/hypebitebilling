/**
 * HypeBite Storefront & Auth Adapter Contracts
 *
 * Typed interfaces shared between the isolated preview adapter
 * (`src/api/preview-adapter.ts`) and the real backend HTTP adapter
 * (`src/api/http-adapter.ts`).
 */

import type {
  BillingCycle,
  DiscordBotPlan,
  GameCatalogEntry,
  HourlyLabPreset,
  MinecraftRecurringPlan,
  MinecraftTierId,
  VpsPlatform,
} from "../catalog/types"

export type UserRole = "customer" | "staff" | "owner"

export type NextAuthStep = "verify_email" | "verify_mfa" | "verify_email_otp" | "link_discord" | "signed_in"

export interface DiscordLinkInfo {
  id: string
  username: string
  avatarLabel: string
  linkedAt: string
}

export interface AuthUser {
  id: string
  email: string
  name: string
  role: UserRole
  emailVerified: boolean
  mfaEnabled: boolean
  mfaVerified: boolean
  discord: DiscordLinkInfo | null
  simulated?: boolean
}

export interface AuthStepResponse {
  user: AuthUser
  nextStep: NextAuthStep
  message?: string
  maskedEmail?: string
  expiresInSeconds?: number
  resendCooldownSeconds?: number
  simulated?: boolean
}

export type HostingLocation = "Delhi" | "Mumbai" | "Noida"

export interface DeploymentChoiceFields {
  location?: HostingLocation
  eggId?: number
  eggName?: string
  nestId?: number
  nestName?: string
}

export type OrderSelection = (
  | {
      kind: "minecraft"
      planId: string
      planName: string
      tier: MinecraftTierId
      ramGb: number
      cycle: BillingCycle
      sourceRoute: string
      unitPricePaise: number
    }
  | {
      kind: "hourly-lab"
      planId: string
      planName: string
      tier: MinecraftTierId
      ramGb: number
      hours: number
      hourlyRatePerGbPaise: number
      sourceRoute: string
      unitPricePaise: number
    }
  | {
      kind: "discord-bot"
      planId: string
      planName: string
      cycle: BillingCycle
      ramLabel: string
      cpuLabel: string
      storageLabel: string
      sourceRoute: string
      unitPricePaise: number
    }
  | {
      kind: "game"
      planId: string
      gameSlug: string
      gameName: string
      planName: string
      ramGb: number
      cpuPercent: number
      storageGb: number
      cycle: BillingCycle
      sourceRoute: string
      unitPricePaise: number
    }
) &
  DeploymentChoiceFields

export interface CatalogBundle {
  minecraftPlans: MinecraftRecurringPlan[]
  hourlyLabPresets: HourlyLabPreset[]
  discordBotPlans: DiscordBotPlan[]
  vpsPlatforms: VpsPlatform[]
  games: GameCatalogEntry[]
  simulated?: boolean
}

export interface QuoteRequest {
  selection: OrderSelection
  location: HostingLocation
  eggId?: number
  couponCode?: string
  /** Client-observed total used to detect server price changes before invoice creation. */
  expectedTotalPaise?: number
}

export interface QuoteResponse {
  quoteId: string
  quoteVersion: string
  selection: OrderSelection
  location: HostingLocation
  unitPaise: number
  quantity: number
  quantityLabel: string
  subtotalPaise: number
  taxesPaise?: number
  feesPaise?: number
  discountPaise?: number
  couponCode?: string | null
  couponApplyMode?: string | null
  couponError?: string | null
  totalPaise: number
  currency: "INR"
  priceChanged?: boolean
  previousTotalPaise?: number
  unavailable?: boolean
  unavailableReason?: string
  availableLocations: HostingLocation[]
  expiresAt: string
  simulated?: boolean
}

export type InvoiceStatus = "awaiting_payment" | "paid" | "paid_preview" | "cancelled" | "refunded"

export interface InvoiceLineItem {
  description: string
  detail: string
  quantity: number
  unitPaise: number
  amountPaise: number
}

export interface NotificationDelivery {
  channel: "email" | "discord_dm"
  status: "queued" | "preview_blocked" | "sent_preview"
  target: string
  note: string
}

export interface InvoiceRecord {
  id: string
  invoiceNumber: string
  idempotencyKey: string
  invoiceKind?: string
  status: InvoiceStatus
  statusLabel: string
  currency: "INR"
  location: HostingLocation
  lineItems: InvoiceLineItem[]
  subtotalPaise: number
  taxesPaise?: number
  feesPaise?: number
  discountPaise?: number
  amountDuePaise: number
  selection: OrderSelection
  customerEmail: string
  customerName: string
  billingDetails?: {
    firstName?: string
    lastName?: string
    phone?: string
    companyName?: string
    taxId?: string
    addressLine1?: string
    addressLine2?: string
    city?: string
    stateRegion?: string
    postalCode?: string
    country?: string
  } | null
  createdAt: string
  notifications: NotificationDelivery[]
  simulated?: boolean
}

export interface CreateInvoiceRequest {
  quoteId: string
  quoteVersion: string
  idempotencyKey: string
  selection: OrderSelection
  location: HostingLocation
  eggId?: number
  couponCode?: string
  confirmedTotalPaise: number
}

export interface CreateInvoiceResponse {
  invoice: InvoiceRecord
  reusedFromIdempotency?: boolean
  simulated?: boolean
}

export interface PreviewScenarios {
  quoteMode: "normal" | "price_change" | "unavailable" | "error"
  invoiceMode: "normal" | "error"
  staffMfa: boolean
  missingDiscordLink: boolean
  blockedDiscordDm: boolean
}

export interface StorefrontApiAdapter {
  readonly isPreviewMode: boolean

  getCatalog(): Promise<CatalogBundle>
  getQuote(request: QuoteRequest): Promise<QuoteResponse>
  createInvoice(request: CreateInvoiceRequest): Promise<CreateInvoiceResponse>
  listInvoices(): Promise<InvoiceRecord[]>
  getInvoice(id: string): Promise<InvoiceRecord | null>

  getSession(): Promise<AuthUser | null>
  signIn(input: { email: string; password: string }): Promise<AuthStepResponse>
  signUp(input: { name: string; email: string; password: string }): Promise<AuthStepResponse>
  verifyEmail(code: string): Promise<AuthStepResponse>
  verifyMfa(code: string): Promise<AuthStepResponse>
  verifyPendingMfa(code: string): Promise<AuthStepResponse>
  verifyEmailOtp(code: string): Promise<AuthStepResponse>
  resendEmailOtp(): Promise<{ maskedEmail?: string; resendCooldownSeconds?: number }>
  cancelEmailOtp(): Promise<void>
  linkDiscord(input?: { username?: string }): Promise<AuthStepResponse>
  signOut(): Promise<void>

  getPreviewScenarios(): PreviewScenarios
  updatePreviewScenarios(patch: Partial<PreviewScenarios>): PreviewScenarios
}
