import crypto from "node:crypto"
import { config } from "../config.ts"

export type CashfreeEnv = "sandbox" | "production"

export function paiseToInrNumber(paise: number): number {
  return Number((Math.round(paise) / 100).toFixed(2))
}

export function inrToPaise(amount: unknown): number | null {
  const num = typeof amount === "string" ? Number(amount) : typeof amount === "number" ? amount : NaN
  if (!Number.isFinite(num) || num < 0) return null
  return Math.round(num * 100)
}

export function getCashfreeBaseUrl(env: CashfreeEnv = config.CASHFREE_ENV): string {
  return env === "production" ? "https://api.cashfree.com/pg" : "https://sandbox.cashfree.com/pg"
}

export function isCashfreeActive(): boolean {
  if (!config.CASHFREE_CLIENT_ID?.trim() || !config.CASHFREE_CLIENT_SECRET?.trim()) {
    return false
  }
  // Extra safety latch: never accept real production payments unless explicitly authorized.
  if (config.CASHFREE_ENV === "production" && !config.CASHFREE_LIVE_ENABLED) {
    return false
  }
  return true
}

/**
 * Verifies Cashfree PG Webhook HMAC-SHA256 signature using the raw UTF-8 request body.
 * Formula: base64(HMAC-SHA256(timestamp + rawBody, clientSecret))
 */
export function verifyCashfreeWebhookSignature(params: {
  rawBody: Buffer | string
  timestamp: string | undefined
  signature: string | undefined
  secret: string | undefined
  maxSkewSeconds?: number
  nowMs?: number
}): { valid: boolean; reason?: string } {
  if (!params.secret) return { valid: false, reason: "webhook_secret_missing" }
  if (!params.timestamp || !params.signature) return { valid: false, reason: "missing_signature_headers" }

  const bodyStr = Buffer.isBuffer(params.rawBody) ? params.rawBody.toString("utf8") : params.rawBody
  if (!bodyStr) return { valid: false, reason: "empty_body" }

  // Optional replay protection when timestamp is numeric epoch (ms or s)
  const tsNum = Number(params.timestamp)
  if (params.maxSkewSeconds && Number.isFinite(tsNum) && tsNum > 0) {
    const tsMs = tsNum < 1e12 ? tsNum * 1000 : tsNum
    const nowMs = params.nowMs ?? Date.now()
    if (Math.abs(nowMs - tsMs) > params.maxSkewSeconds * 1000) {
      return { valid: false, reason: "timestamp_out_of_range" }
    }
  }

  const expected = crypto
    .createHmac("sha256", params.secret)
    .update(params.timestamp + bodyStr)
    .digest("base64")

  const a = Buffer.from(expected, "utf8")
  const b = Buffer.from(params.signature.trim(), "utf8")
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: "signature_mismatch" }
  }
  return { valid: true }
}

export interface CashfreeCreateOrderInput {
  orderId: string
  amountPaise: number
  currency: "INR"
  idempotencyKey: string
  customerId: string
  customerName: string
  customerEmail: string
  customerPhone?: string
  returnUrl: string
  notifyUrl: string
  orderNote: string
  orderExpiryIso: string
}

export interface CashfreeOrderResponse {
  cf_order_id?: string | number
  order_id: string
  payment_session_id?: string
  order_status: string
  order_amount: number
  order_currency: string
  order_expiry_time?: string
}

export interface CashfreePaymentEntity {
  cf_payment_id?: string | number
  order_id?: string
  payment_status?: string
  payment_amount?: number
  payment_currency?: string
  payment_time?: string
  payment_group?: string
  payment_message?: string
}

function sanitizePhone(raw?: string): string {
  const digits = (raw ?? "").replace(/\D/g, "")
  if (digits.length >= 10) return digits.slice(-10)
  return "9999999999" // Cashfree PG requires a 10-digit customer_phone field
}

function authHeaders(idempotencyKey?: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "x-api-version": config.CASHFREE_API_VERSION,
    "x-client-id": config.CASHFREE_CLIENT_ID ?? "",
    "x-client-secret": config.CASHFREE_CLIENT_SECRET ?? "",
    ...(idempotencyKey ? { "x-idempotency-key": idempotencyKey } : {}),
  }
}

export async function createCashfreeOrder(input: CashfreeCreateOrderInput): Promise<CashfreeOrderResponse> {
  const url = `${getCashfreeBaseUrl()}/orders`
  const res = await fetch(url, {
    method: "POST",
    headers: authHeaders(input.idempotencyKey),
    body: JSON.stringify({
      order_id: input.orderId,
      order_amount: paiseToInrNumber(input.amountPaise),
      order_currency: input.currency,
      customer_details: {
        customer_id: input.customerId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 48) || "hb_customer",
        customer_name: input.customerName.slice(0, 96) || "HypeBite Customer",
        customer_email: input.customerEmail,
        customer_phone: sanitizePhone(input.customerPhone),
      },
      order_meta: {
        return_url: input.returnUrl,
        notify_url: input.notifyUrl,
      },
      order_expiry_time: input.orderExpiryIso,
      order_note: input.orderNote.slice(0, 200),
    }),
  })

  if (!res.ok) {
    const errText = await res.text().catch(() => "")
    throw new Error(`Cashfree create order failed (${res.status}): ${errText.slice(0, 240)}`)
  }
  return (await res.json()) as CashfreeOrderResponse
}

export async function fetchCashfreeOrder(orderId: string): Promise<CashfreeOrderResponse> {
  const res = await fetch(`${getCashfreeBaseUrl()}/orders/${encodeURIComponent(orderId)}`, {
    method: "GET",
    headers: authHeaders(),
  })
  if (!res.ok) {
    throw new Error(`Cashfree fetch order failed (${res.status})`)
  }
  return (await res.json()) as CashfreeOrderResponse
}

export async function fetchCashfreeOrderPayments(orderId: string): Promise<CashfreePaymentEntity[]> {
  const res = await fetch(`${getCashfreeBaseUrl()}/orders/${encodeURIComponent(orderId)}/payments`, {
    method: "GET",
    headers: authHeaders(),
  })
  if (!res.ok) {
    throw new Error(`Cashfree fetch payments failed (${res.status})`)
  }
  const data = (await res.json()) as CashfreePaymentEntity[]
  return Array.isArray(data) ? data : []
}
