/**
 * HypeBite HTTP Adapter — Production Backend Integration
 *
 * Connects the storefront directly to the Antigravity/HypeBite Billing backend API.
 * Contains zero secrets, zero hardcoded prices, and zero fake auth/invoice fallbacks.
 * Enable by setting VITE_API_MODE=api and optional VITE_API_BASE_URL in `.env`.
 */

import type {
  AuthStepResponse,
  AuthUser,
  CatalogBundle,
  CreateInvoiceRequest,
  CreateInvoiceResponse,
  InvoiceRecord,
  PreviewScenarios,
  QuoteRequest,
  QuoteResponse,
  StorefrontApiAdapter,
} from "./types"

const API_BASE = ((import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "").replace(/\/$/, "")

const NO_OP_SCENARIOS: PreviewScenarios = {
  quoteMode: "normal",
  invoiceMode: "normal",
  staffMfa: false,
  missingDiscordLink: false,
  blockedDiscordDm: false,
}

async function apiFetch<T>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json")
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: "include",
    headers,
  })

  if (!response.ok) {
    let message = `Request failed (${response.status})`
    try {
      const payload = (await response.json()) as { error?: string; message?: string }
      if (payload.message) message = payload.message
      else if (payload.error) message = payload.error
    } catch {
      // Keep status message fallback
    }
    throw new Error(message)
  }

  if (response.status === 204) {
    return undefined as T
  }

  return (await response.json()) as T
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
      if (error instanceof Error && error.message.includes("(404)")) {
        return null
      }
      throw error
    }
  },

  async getSession() {
    try {
      return await apiFetch<AuthUser | null>("/api/auth/session")
    } catch {
      return null
    }
  },

  signIn(input) {
    return apiFetch<AuthStepResponse>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(input),
    })
  },

  signUp(input) {
    return apiFetch<AuthStepResponse>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(input),
    })
  },

  verifyEmail(code) {
    return apiFetch<AuthStepResponse>("/api/auth/verify-email", {
      method: "POST",
      body: JSON.stringify({ code }),
    })
  },

  verifyMfa(code) {
    return apiFetch<AuthStepResponse>("/api/auth/mfa/verify", {
      method: "POST",
      body: JSON.stringify({ code }),
    })
  },

  linkDiscord(input) {
    return apiFetch<AuthStepResponse>("/api/auth/discord/link", {
      method: "POST",
      body: JSON.stringify(input ?? {}),
    })
  },

  async signOut() {
    await apiFetch<void>("/api/auth/logout", { method: "POST" })
  },

  getPreviewScenarios() {
    return NO_OP_SCENARIOS
  },

  updatePreviewScenarios() {
    return NO_OP_SCENARIOS
  },
}
