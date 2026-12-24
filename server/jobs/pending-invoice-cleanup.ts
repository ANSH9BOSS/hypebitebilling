import { config } from "../config.ts"
import { withTransaction } from "../db/pool.ts"
import { recordAuditLog } from "../lib/security.ts"

export interface PendingInvoiceCleanupResult {
  deletedCount: number
  deletedInvoiceNumbers: string[]
}

/**
 * Deletes stale unpaid (`awaiting_payment`) invoices older than `ttlMinutes`.
 * Safety guards:
 *  - Never deletes invoices that are paid, cancelled, or refunded.
 *  - Never deletes invoices that have any payment attempt/record in `payments`.
 *  - Never deletes invoices with a paid `payment_orders` row or active/provisioning/suspended service.
 *  - Deletes unpaid `payment_orders` for those invoices first so ON DELETE RESTRICT succeeds.
 */
export async function cleanupExpiredPendingInvoices(
  ttlMinutes: number = config.PENDING_INVOICE_TTL_MINUTES
): Promise<PendingInvoiceCleanupResult> {
  if (!Number.isFinite(ttlMinutes) || ttlMinutes <= 0) {
    return { deletedCount: 0, deletedInvoiceNumbers: [] }
  }

  const result = await withTransaction(async (client) => {
    const { rows: candidates } = await client.query<{ id: string; invoice_number: string }>(
      `SELECT i."id", i."invoice_number"
       FROM "invoices" i
       WHERE i."status" = 'awaiting_payment'
         AND COALESCE(i."invoice_kind", 'checkout') = 'checkout'
         AND i."created_at" < now() - ($1::int * interval '1 minute')
         AND NOT EXISTS (SELECT 1 FROM "payments" p WHERE p."invoice_id" = i."id")
         AND NOT EXISTS (
           SELECT 1 FROM "payment_orders" po
           WHERE po."invoice_id" = i."id" AND po."status" IN ('created', 'active', 'paid')
         )
         AND NOT EXISTS (
           SELECT 1 FROM "services" s
           WHERE s."invoice_id" = i."id" AND s."status" IN ('provisioning', 'active', 'suspended')
         )
       ORDER BY i."created_at" ASC
       LIMIT 100
       FOR UPDATE OF i SKIP LOCKED`,
      [Math.floor(ttlMinutes)]
    )

    if (candidates.length === 0) {
      return { deletedCount: 0, deletedInvoiceNumbers: [] as string[] }
    }

    const ids = candidates.map((r) => r.id)
    const numbers = candidates.map((r) => r.invoice_number)

    await client.query(`DELETE FROM "payment_orders" WHERE "invoice_id" = ANY($1::text[]) AND "status" <> 'paid'`, [
      ids,
    ])
    await client.query(`DELETE FROM "invoices" WHERE "id" = ANY($1::text[]) AND "status" = 'awaiting_payment'`, [ids])

    return { deletedCount: ids.length, deletedInvoiceNumbers: numbers }
  })

  if (result.deletedCount > 0) {
    await recordAuditLog({
      userId: null,
      eventType: "billing.pending_invoices_auto_deleted",
      metadata: {
        ttlMinutes: Math.floor(ttlMinutes),
        deletedCount: result.deletedCount,
        invoiceNumbers: result.deletedInvoiceNumbers.slice(0, 25),
      },
    })
    console.log(
      `[invoice-cleanup] Deleted ${result.deletedCount} expired pending invoice(s) older than ${Math.floor(ttlMinutes)}m.`
    )
  }

  return result
}

export function startPendingInvoiceCleanupLoop(): () => void {
  const ttlMinutes = config.PENDING_INVOICE_TTL_MINUTES
  if (ttlMinutes <= 0) {
    console.log("[invoice-cleanup] Disabled (PENDING_INVOICE_TTL_MINUTES <= 0).")
    return () => {}
  }

  let stopped = false
  let running = false

  const tick = async () => {
    if (stopped || running) return
    running = true
    try {
      await cleanupExpiredPendingInvoices(ttlMinutes)
    } catch (err) {
      console.error("[invoice-cleanup] Sweep failed:", (err as Error).message)
    } finally {
      running = false
    }
  }

  console.log(`[invoice-cleanup] Enabled: deleting unpaid invoices older than ${ttlMinutes} minute(s) every 60s.`)
  const initialTimer = setTimeout(() => void tick(), 5_000)
  const intervalTimer = setInterval(() => void tick(), 60_000)

  return () => {
    stopped = true
    clearTimeout(initialTimer)
    clearInterval(intervalTimer)
  }
}
