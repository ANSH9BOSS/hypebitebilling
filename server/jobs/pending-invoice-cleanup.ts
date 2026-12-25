import { config } from "../config.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import { fetchCashfreeOrderPayments, isCashfreeActive } from "../lib/cashfree.ts"
import { recordAuditLog } from "../lib/security.ts"

export interface PendingInvoiceCleanupResult {
  expiredCount: number
  expiredInvoiceNumbers: string[]
  ttlMinutes: number
  // Backward-compatible alias for older logs/callers
  deletedCount: number
}

/**
 * Reads the Owner-configurable checkout invoice expiration TTL (minutes) from PostgreSQL,
 * falling back to PENDING_INVOICE_TTL_MINUTES env var (default 10).
 */
export async function getInvoiceExpirationTtlMinutes(): Promise<number> {
  try {
    const { rows } = await getPool().query<{ value_json: { minutes?: unknown } }>(
      `SELECT "value_json" FROM "owner_settings" WHERE "key" = 'pending_invoice_ttl_minutes' LIMIT 1`
    )
    const raw = Number(rows[0]?.value_json?.minutes)
    if (Number.isFinite(raw) && raw >= 0 && raw <= 10080) {
      return Math.floor(raw)
    }
  } catch {
    // Fall back to configured env default if owner_settings isn't migrated yet
  }
  return config.PENDING_INVOICE_TTL_MINUTES
}

/**
 * NON-DESTRUCTIVE invoice expiration (replaces hard deletion).
 * - Marks stale unpaid (`awaiting_payment`) checkout invoices as `expired`.
 * - Excludes renewal invoices, paid invoices, and invoices with active/paid payment attempts.
 * - Releases reserved coupon redemptions atomically.
 * - Preserves ALL `payment_orders` and `payments` rows for reconciliation & audit history.
 */
export async function expirePendingCheckoutInvoices(
  ttlMinutesOverride?: number
): Promise<PendingInvoiceCleanupResult> {
  const ttlMinutes =
    ttlMinutesOverride !== undefined ? Math.floor(ttlMinutesOverride) : await getInvoiceExpirationTtlMinutes()

  if (!Number.isFinite(ttlMinutes) || ttlMinutes <= 0) {
    return { expiredCount: 0, expiredInvoiceNumbers: [], ttlMinutes: 0, deletedCount: 0 }
  }

  // Reconcile any active Cashfree orders on candidates BEFORE expiring them
  if (isCashfreeActive()) {
    try {
      const { rows: activeOrders } = await getPool().query<{ order_id: string }>(
        `SELECT po."order_id"
         FROM "payment_orders" po
         JOIN "invoices" i ON i."id" = po."invoice_id"
         WHERE i."status" = 'awaiting_payment'
           AND COALESCE(i."invoice_kind", 'checkout') = 'checkout'
           AND COALESCE(i."invoice_kind", 'checkout') NOT IN ('renewal', 'wallet_deposit', 'hourly_extension', 'upgrade', 'addon', 'migration', 'cycle_change')
           AND i."created_at" < now() - ($1::int * interval '1 minute')
           AND po."status" IN ('created', 'active')
           AND po."environment" = $2
         ORDER BY i."created_at" ASC
         LIMIT 20`,
        [ttlMinutes, config.CASHFREE_ENV]
      )
      if (activeOrders.length > 0) {
        const { applyVerifiedCashfreePayment } = await import("../routes/payments.ts")
        for (const row of activeOrders) {
          try {
            const payments = await fetchCashfreeOrderPayments(row.order_id)
            for (const p of payments) {
              if (!p.cf_payment_id || !p.payment_status) continue
              await applyVerifiedCashfreePayment({
                orderId: row.order_id,
                providerPaymentId: String(p.cf_payment_id),
                paymentStatus: p.payment_status,
                paymentAmount: p.payment_amount,
                paymentCurrency: p.payment_currency,
                paymentGroup: p.payment_group,
                paymentTime: p.payment_time,
                paymentMessage: p.payment_message,
              })
            }
          } catch {
            // Keep processing other candidates; order stays preserved for later reconciliation
          }
        }
      }
    } catch {
      // Non-fatal: continue expiry sweep without deleting any records
    }
  }

  const result = await withTransaction(async (client) => {
    const { rows: candidates } = await client.query<{ id: string; invoice_number: string }>(
      `SELECT i."id", i."invoice_number"
       FROM "invoices" i
       WHERE i."status" = 'awaiting_payment'
         AND COALESCE(i."invoice_kind", 'checkout') = 'checkout'
         AND i."created_at" < now() - ($1::int * interval '1 minute')
         AND NOT EXISTS (
           SELECT 1 FROM "payments" p
           WHERE p."invoice_id" = i."id" AND p."status" IN ('success', 'flagged_duplicate_paid')
         )
         AND NOT EXISTS (
           SELECT 1 FROM "payment_orders" po
           WHERE po."invoice_id" = i."id" AND po."status" = 'paid'
         )
         AND NOT EXISTS (
           SELECT 1 FROM "services" s
           WHERE s."invoice_id" = i."id" AND s."status" IN ('provisioning', 'active', 'suspended')
         )
       ORDER BY i."created_at" ASC
       LIMIT 100
       FOR UPDATE OF i SKIP LOCKED`,
      [ttlMinutes]
    )

    if (candidates.length === 0) {
      return { expiredCount: 0, expiredInvoiceNumbers: [] as string[], ttlMinutes, deletedCount: 0 }
    }

    const ids = candidates.map((r) => r.id)
    const numbers = candidates.map((r) => r.invoice_number)

    // Non-destructive state transition: keep invoice, payment_orders, and payments intact!
    await client.query(
      `UPDATE "invoices"
       SET "status" = 'expired',
           "status_label" = 'Expired',
           "expired_at" = now(),
           "updated_at" = now()
       WHERE "id" = ANY($1::text[]) AND "status" = 'awaiting_payment'`,
      [ids]
    )

    // Mark still-active checkout payment orders expired without deleting them
    await client.query(
      `UPDATE "payment_orders"
       SET "status" = 'expired', "updated_at" = now()
       WHERE "invoice_id" = ANY($1::text[]) AND "status" IN ('created', 'active')`,
      [ids]
    )

    // Release any reserved coupon redemptions tied to expired invoices
    await client.query(
      `UPDATE "coupon_redemptions"
       SET "status" = 'released'
       WHERE "invoice_id" = ANY($1::text[]) AND "status" = 'reserved'`,
      [ids]
    )

    return { expiredCount: ids.length, expiredInvoiceNumbers: numbers, ttlMinutes, deletedCount: 0 }
  })

  if (result.expiredCount > 0) {
    await recordAuditLog({
      userId: null,
      eventType: "billing.pending_invoices_expired",
      metadata: {
        ttlMinutes: result.ttlMinutes,
        expiredCount: result.expiredCount,
        invoiceNumbers: result.expiredInvoiceNumbers.slice(0, 25),
      },
    })
    console.log(
      `[invoice-expiration] Expired ${result.expiredCount} unpaid checkout invoice(s) older than ${result.ttlMinutes}m (history preserved).`
    )
  }

  return result
}

// Keep previous export name working for existing imports
export const cleanupExpiredPendingInvoices = expirePendingCheckoutInvoices

export function startPendingInvoiceCleanupLoop(): () => void {
  let stopped = false
  let running = false

  const tick = async () => {
    if (stopped || running) return
    running = true
    try {
      await expirePendingCheckoutInvoices()
    } catch (err) {
      console.error("[invoice-expiration] Sweep failed:", (err as Error).message)
    } finally {
      running = false
    }
  }

  console.log("[invoice-expiration] Enabled (non-destructive expiry using Owner-configured TTL, checking every 60s).")
  const initialTimer = setTimeout(() => void tick(), 5_000)
  const intervalTimer = setInterval(() => void tick(), 60_000)

  return () => {
    stopped = true
    clearTimeout(initialTimer)
    clearInterval(intervalTimer)
  }
}
