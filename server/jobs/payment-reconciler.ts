import { getPool } from "../db/pool.ts"
import { recordWorkerHeartbeat } from "../lib/automation.ts"
import { fetchCashfreeOrderPayments, isCashfreeActive } from "../lib/cashfree.ts"
import { generateId } from "../lib/security.ts"
import { applyVerifiedCashfreePayment } from "../routes/payments.ts"

export interface ReconciliationSummary {
  runId: string
  checkedOrders: number
  resolvedOrders: number
  discrepanciesFound: number
  walletMismatches: number
  durationMs: number
}

/**
 * Periodically reconciles unresolved Cashfree orders, invoice/payment consistency,
 * duplicate successful payments, and wallet balances vs. immutable transaction ledger.
 * Safe to run repeatedly — never creates duplicate credits or provisioning jobs.
 */
export async function runPaymentReconciliationSweep(
  triggerSource: "scheduled" | "manual" = "scheduled"
): Promise<ReconciliationSummary> {
  const startedAt = Date.now()
  const pool = getPool()
  const runId = generateId()

  await pool.query(
    `INSERT INTO "payment_reconciliation_runs" ("id","trigger_source","status","started_at")
     VALUES ($1,$2,'running',now())`,
    [runId, triggerSource]
  )

  let checkedOrders = 0
  let resolvedOrders = 0
  let discrepanciesFound = 0
  let walletMismatches = 0

  try {
    // 1. Check unresolved Cashfree payment_orders older than 2 minutes
    if (isCashfreeActive()) {
      const { rows: pendingOrders } = await pool.query<{
        id: string
        invoice_id: string
        order_id: string
        invoice_status: string
      }>(
        `SELECT po."id", po."invoice_id", po."order_id", i."status" AS invoice_status
         FROM "payment_orders" po
         JOIN "invoices" i ON i."id" = po."invoice_id"
         WHERE po."status" IN ('created','active')
           AND po."created_at" <= now() - interval '2 minutes'
           AND po."created_at" >= now() - interval '7 days'
         ORDER BY po."created_at" ASC
         LIMIT 25`
      )
      for (const ord of pendingOrders) {
        checkedOrders += 1
        try {
          const cfPayments = await fetchCashfreeOrderPayments(ord.order_id)
          for (const p of cfPayments) {
            if (!p.cf_payment_id || !p.payment_status) continue
            const res = await applyVerifiedCashfreePayment({
              orderId: ord.order_id,
              providerPaymentId: String(p.cf_payment_id),
              paymentStatus: p.payment_status,
              paymentAmount: p.payment_amount,
              paymentCurrency: p.payment_currency,
              paymentGroup: p.payment_group,
              paymentTime: p.payment_time,
              paymentMessage: p.payment_message,
            })
            if (res.outcome === "paid") {
              resolvedOrders += 1
              break
            }
            if (res.outcome === "amount_mismatch" || res.outcome === "currency_mismatch" || res.outcome === "flagged_duplicate_paid") {
              discrepanciesFound += 1
              await pool.query(
                `INSERT INTO "payment_discrepancies" ("id","run_id","kind","severity","invoice_id","details","dedup_key")
                 VALUES ($1,$2,$3,'critical',$4,$5,$6)
                 ON CONFLICT ("dedup_key") DO NOTHING`,
                [
                  generateId(),
                  runId,
                  res.outcome === "flagged_duplicate_paid" ? "duplicate_tx" : res.outcome,
                  ord.invoice_id,
                  `Gateway callback ${res.outcome} detected on order ${ord.order_id} (payment ${p.cf_payment_id}).`,
                  `reconcile:${res.outcome}:${p.cf_payment_id}`,
                ]
              )
            }
          }
        } catch {
          // Transient gateway error — retry cleanly next sweep without marking anything failed
        }
      }
    }

    // 2. Detect successful payment linked to non-paid invoice
    const { rows: mismatchRows } = await pool.query<{
      payment_id: string
      invoice_id: string
      invoice_number: string
      invoice_status: string
    }>(
      `SELECT p."id" AS payment_id, i."id" AS invoice_id, i."invoice_number", i."status" AS invoice_status
       FROM "payments" p
       JOIN "invoices" i ON i."id" = p."invoice_id"
       WHERE p."status" = 'success' AND i."status" NOT IN ('paid','refunded')
       LIMIT 50`
    )
    for (const m of mismatchRows) {
      discrepanciesFound += 1
      await pool.query(
        `INSERT INTO "payment_discrepancies" ("id","run_id","kind","severity","invoice_id","payment_id","details","dedup_key")
         VALUES ($1,$2,'status_mismatch','critical',$3,$4,$5,$6)
         ON CONFLICT ("dedup_key") DO NOTHING`,
        [
          generateId(),
          runId,
          m.invoice_id,
          m.payment_id,
          `Payment succeeded for ${m.invoice_number}, but invoice status is '${m.invoice_status}'.`,
          `status_mismatch:${m.payment_id}`,
        ]
      )
    }

    // 3. Detect duplicate successful payments on the same invoice
    const { rows: dupRows } = await pool.query<{ invoice_id: string; invoice_number: string; cnt: number }>(
      `SELECT p."invoice_id", i."invoice_number", count(*)::int AS cnt
       FROM "payments" p
       JOIN "invoices" i ON i."id" = p."invoice_id"
       WHERE p."status" = 'success' AND p."amount_paise" > 0
       GROUP BY p."invoice_id", i."invoice_number"
       HAVING count(*) > 1
       LIMIT 50`
    )
    for (const d of dupRows) {
      discrepanciesFound += 1
      await pool.query(
        `INSERT INTO "payment_discrepancies" ("id","run_id","kind","severity","invoice_id","details","dedup_key")
         VALUES ($1,$2,'duplicate_tx','critical',$3,$4,$5)
         ON CONFLICT ("dedup_key") DO NOTHING`,
        [
          generateId(),
          runId,
          d.invoice_id,
          `Invoice ${d.invoice_number} has ${d.cnt} successful positive payment records.`,
          `dup_paid_inv:${d.invoice_id}:${d.cnt}`,
        ]
      )
    }

    // 4. Verify wallet balance strictly equals immutable wallet_transactions ledger sum
    const { rows: walletRows } = await pool.query<{
      user_id: string
      balance_paise: string
      ledger_sum: string
    }>(
      `SELECT w."user_id",
              w."balance_paise"::text AS balance_paise,
              COALESCE((SELECT sum(t."amount_paise") FROM "wallet_transactions" t WHERE t."user_id" = w."user_id"), 0)::text AS ledger_sum
       FROM "user_wallets" w
       WHERE w."balance_paise" <> COALESCE((SELECT sum(t."amount_paise") FROM "wallet_transactions" t WHERE t."user_id" = w."user_id"), 0)
       LIMIT 50`
    )
    for (const w of walletRows) {
      walletMismatches += 1
      discrepanciesFound += 1
      await pool.query(
        `INSERT INTO "payment_discrepancies" ("id","run_id","kind","severity","user_id","details","dedup_key")
         VALUES ($1,$2,'wallet_ledger_mismatch','critical',$3,$4,$5)
         ON CONFLICT ("dedup_key") DO NOTHING`,
        [
          generateId(),
          runId,
          w.user_id,
          `Wallet balance (${w.balance_paise}p) differs from ledger sum (${w.ledger_sum}p).`,
          `wallet_mismatch:${w.user_id}:${w.balance_paise}:${w.ledger_sum}`,
        ]
      )
    }

    const durationMs = Date.now() - startedAt
    await pool.query(
      `UPDATE "payment_reconciliation_runs"
       SET "status" = 'completed', "checked_orders" = $2, "resolved_orders" = $3,
           "discrepancies_found" = $4, "wallet_mismatches" = $5, "duration_ms" = $6, "completed_at" = now()
       WHERE "id" = $1`,
      [runId, checkedOrders, resolvedOrders, discrepanciesFound, walletMismatches, durationMs]
    )
    await recordWorkerHeartbeat("payment_reconciler", {
      ok: true,
      durationMs,
      processed: checkedOrders + resolvedOrders,
      meta: { discrepanciesFound, walletMismatches },
    })
    return { runId, checkedOrders, resolvedOrders, discrepanciesFound, walletMismatches, durationMs }
  } catch (err) {
    const durationMs = Date.now() - startedAt
    await pool.query(
      `UPDATE "payment_reconciliation_runs"
       SET "status" = 'failed', "error_message" = $2, "duration_ms" = $3, "completed_at" = now()
       WHERE "id" = $1`,
      [runId, (err as Error).message.slice(0, 300), durationMs]
    ).catch(() => undefined)
    await recordWorkerHeartbeat("payment_reconciler", {
      ok: false,
      durationMs,
      error: (err as Error).message,
    })
    throw err
  }
}

export function startPaymentReconcilerLoop(): () => void {
  let stopped = false
  let running = false
  const tick = async () => {
    if (stopped || running) return
    running = true
    try {
      await runPaymentReconciliationSweep("scheduled")
    } catch (err) {
      console.error("[payment-reconciler] Sweep failed:", (err as Error).message)
    } finally {
      running = false
    }
  }
  const initial = setTimeout(() => void tick(), 45_000)
  const interval = setInterval(() => void tick(), 10 * 60_000)
  return () => {
    stopped = true
    clearTimeout(initial)
    clearInterval(interval)
  }
}
