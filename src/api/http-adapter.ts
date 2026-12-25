/**
 * Real HTTP Storefront & Auth Adapter
 *
 * Connects the AI Studio storefront to the live HypeBite Better Auth + PostgreSQL backend.
 * Zero mock fallbacks, zero hardcoded prices, credentials: "include" on all requests.
 */

import { authClient, type MeResponse } from "../lib/auth-client"
import type {
  AuthStepResponse,
  AuthUser,
  CatalogBundle,
  CreateInvoiceRequest,
  CreateInvoiceResponse,
  InvoiceRecord,
  NextAuthStep,
  PreviewScenarios,
  QuoteRequest,
  QuoteResponse,
  StorefrontApiAdapter,
} from "./types"

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "")

const NO_OP_SCENARIOS: PreviewScenarios = {
  quoteMode: "normal",
  invoiceMode: "normal",
  staffMfa: false,
  missingDiscordLink: false,
  blockedDiscordDm: false,
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  })

  if (!response.ok) {
    let message = `Request failed (${response.status})`
    try {
      const payload = (await response.json()) as { error?: string; message?: string; code?: string }
      if (payload.error) message = payload.error
      else if (payload.message) message = payload.message
    } catch {
      // Keep status message fallback
    }
    const err = new Error(message) as Error & { status?: number }
    err.status = response.status
    throw err
  }

  if (response.status === 204) {
    return undefined as T
  }

  return (await response.json()) as T
}

function mapMeToAuthUser(me: MeResponse): AuthUser | null {
  if (!me.authenticated || !me.user) return null
  const isStaff = Boolean(me.user.isStaff)
  const role = me.user.role === "owner" ? "owner" : isStaff ? "staff" : "customer"
  return {
    id: me.user.id,
    email: me.user.email,
    name: me.user.name,
    role,
    emailVerified: me.user.emailVerified,
    mfaEnabled: me.user.twoFactorEnabled,
    mfaVerified: Boolean(me.session?.mfaVerified),
    discord: me.discord
      ? {
          id: me.discord.discordUserId,
          username: me.discord.globalName || me.discord.username,
          avatarLabel: (me.discord.globalName || me.discord.username).slice(0, 2).toUpperCase(),
          linkedAt: me.discord.linkedAt,
        }
      : null,
  }
}

function computeNextStep(me: MeResponse): NextAuthStep {
  const blockers = me.onboardingBlockers ?? []
  if (blockers.includes("mfa_verification") || blockers.includes("mfa_enrollment")) {
    return "verify_mfa"
  }
  if (blockers.includes("email_verification")) {
    return "verify_email"
  }
  if (blockers.includes("discord_link")) {
    return "link_discord"
  }
  return "signed_in"
}

async function fetchAuthStep(): Promise<AuthStepResponse> {
  const me = await apiFetch<MeResponse>("/api/auth/me")
  const user = mapMeToAuthUser(me)
  if (!user) {
    throw new Error("Could not load your signed-in session.")
  }
  return {
    user,
    nextStep: computeNextStep(me),
  }
}

export const httpAdapter: StorefrontApiAdapter = {
  isPreviewMode: false,

  getCatalog() {
    return apiFetch<CatalogBundle>("/api/storefront/catalog")
  },

  getQuote(request: QuoteRequest) {
    return apiFetch<QuoteResponse>("/api/storefront/quotes", {
      method: "POST",
      body: JSON.stringify(request),
    })
  },

  createInvoice(request: CreateInvoiceRequest) {
    return apiFetch<CreateInvoiceResponse>("/api/storefront/invoices", {
      method: "POST",
      headers: {
        "Idempotency-Key": request.idempotencyKey,
      },
      body: JSON.stringify(request),
    })
  },

  listInvoices() {
    return apiFetch<InvoiceRecord[]>("/api/storefront/invoices")
  },

  async getInvoice(id: string) {
    try {
      return await apiFetch<InvoiceRecord>(`/api/storefront/invoices/${encodeURIComponent(id)}`)
    } catch (error) {
      if ((error as { status?: number })?.status === 404 || (error instanceof Error && error.message.includes("(404)"))) {
        return null
      }
      throw error
    }
  },

  async getSession() {
    try {
      const me = await apiFetch<MeResponse>("/api/auth/me")
      return mapMeToAuthUser(me)
    } catch {
      return null
    }
  },

  async signIn(input) {
    const email = input.email.trim().toLowerCase()
    const res = await fetch(`${API_BASE}/api/auth/otp/login`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: input.password }),
    })
    if (!res.ok) {
      let message = "Invalid email or password. Try again."
      try {
        const body = (await res.json()) as { error?: string }
        if (body.error) message = body.error
      } catch {
        if (res.status === 429) {
          message = "Too many sign-in attempts. Please wait a minute and try again."
        }
      }
      throw new Error(message)
    }

    const data = (await res.json()) as {
      status: "totp_mfa" | "email_otp" | "signed_in"
      maskedEmail?: string
      emailVerified?: boolean
      expiresInSeconds?: number
      resendCooldownSeconds?: number
    }

    if (data.status === "totp_mfa") {
      return {
        user: {
          id: "pending-mfa",
          email,
          name: email.split("@")[0] ?? "User",
          role: "staff",
          emailVerified: true,
          mfaEnabled: true,
          mfaVerified: false,
          discord: null,
        },
        nextStep: "verify_mfa",
        maskedEmail: data.maskedEmail,
      }
    }

    if (data.status === "email_otp") {
      return {
        user: {
          id: "pending-email-otp",
          email,
          name: email.split("@")[0] ?? "Customer",
          role: "customer",
          emailVerified: Boolean(data.emailVerified),
          mfaEnabled: false,
          mfaVerified: false,
          discord: null,
        },
        nextStep: "verify_email_otp",
        maskedEmail: data.maskedEmail,
        expiresInSeconds: data.expiresInSeconds,
        resendCooldownSeconds: data.resendCooldownSeconds,
      }
    }

    return fetchAuthStep()
  },

  async signUp(input) {
    const res = await authClient.signUp.email({
      name: input.name.trim(),
      email: input.email.trim().toLowerCase(),
      password: input.password,
      callbackURL: `${window.location.origin}/onboarding?next=/checkout`,
    })
    if (res.error) {
      throw new Error(res.error.message || "Could not create your account.")
    }
    return fetchAuthStep()
  },

  async verifyEmail(code) {
    const token = code.trim()
    const res = await authClient.verifyEmail({ query: { token } })
    if (res.error) {
      throw new Error(res.error.message || "Invalid or expired verification link/token.")
    }
    return fetchAuthStep()
  },

  async verifyMfa(code) {
    const res = await authClient.twoFactor.verifyTotp({ code: code.trim() })
    if (res.error) {
      throw new Error(res.error.message || "That code did not match. Try again.")
    }
    return fetchAuthStep()
  },

  async verifyPendingMfa(code) {
    await apiFetch<{ ok: true; next?: string }>("/api/account/mfa/verify-pending", {
      method: "POST",
      body: JSON.stringify({ code: code.trim() }),
    })
    return fetchAuthStep()
  },

  async verifyEmailOtp(code) {
    await apiFetch<{ ok: true }>("/api/auth/otp/verify", {
      method: "POST",
      body: JSON.stringify({ code: code.trim() }),
    })
    return fetchAuthStep()
  },

  async resendEmailOtp() {
    return apiFetch<{ maskedEmail?: string; resendCooldownSeconds?: number }>("/api/auth/otp/resend", {
      method: "POST",
    })
  },

  async cancelEmailOtp() {
    await apiFetch<{ ok: true }>("/api/auth/otp/cancel", {
      method: "DELETE",
    }).catch(() => undefined)
  },

  async linkDiscord() {
    window.location.href = `/api/auth/discord/start?mode=link&next=${encodeURIComponent("/checkout")}`
    return fetchAuthStep()
  },

  async signOut() {
    await authClient.signOut()
  },

  getPreviewScenarios() {
    return NO_OP_SCENARIOS
  },

  updatePreviewScenarios() {
    return NO_OP_SCENARIOS
  },
}
