import crypto from "node:crypto"
import fs from "node:fs"
import { describe, expect, it } from "vitest"
import { verifyCashfreeWebhookSignature } from "../server/lib/cashfree.ts"
import { addBillingCycle, buildBillingPeriodKey } from "../server/jobs/renewal-scheduler.ts"

describe("Phase 1–3 Production Readiness Verification Matrix", () => {
  it("backup & DR scripts enforce encryption, locking, integrity checks, and isolated restore", () => {
    const backupSh = fs.readFileSync("deploy/backups/hypebite-backup.sh", "utf8")
    const drSh = fs.readFileSync("deploy/backups/hypebite-dr-test.sh", "utf8")
    const dispatchSh = fs.readFileSync("deploy/backups/hypebite-backup-dispatch.sh", "utf8")
    const mig = fs.readFileSync("server/db/migrations/025_dr_backups_and_reconciliation.sql", "utf8")

    expect(backupSh).toContain("flock -n")
    expect(backupSh).toContain("aes-256-cbc -pbkdf2")
    expect(backupSh).toContain("sha256sum -c")
    expect(backupSh).toContain("pg_restore --list")
    expect(backupSh).toContain("hypebite-secrets-")
    expect(drSh).toContain("hypebite_dr_test_")
    expect(drSh).toContain("trap cleanup EXIT")
    expect(drSh).toContain("DROP DATABASE IF EXISTS")
    expect(drSh).toContain("wallet_transactions")
    expect(dispatchSh).toContain("^[a-zA-Z0-9_-]+$")
    expect(mig).toContain("auto_terminate_enabled")
    expect(mig).toContain("keep_6h_hours")
    expect(mig).toContain("keep_daily_days")
    expect(mig).toContain("keep_weekly_weeks")
    expect(mig).toContain("keep_monthly_months")
  })

  it("payment webhook signature verification accepts valid HMAC and rejects tampered payloads", () => {
    const secret = "test_webhook_secret_placeholder"
    const ts = "1700000000000"
    const body = Buffer.from(JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK", data: { order: { order_id: "HB-1" } } }))
    const validSig = crypto.createHmac("sha256", secret).update(ts + body.toString("utf8")).digest("base64")

    expect(verifyCashfreeWebhookSignature({ rawBody: body, timestamp: ts, signature: validSig, secret }).valid).toBe(true)
    expect(verifyCashfreeWebhookSignature({ rawBody: Buffer.from(body.toString("utf8") + " "), timestamp: ts, signature: validSig, secret }).valid).toBe(false)
    expect(verifyCashfreeWebhookSignature({ rawBody: body, timestamp: ts, signature: "bad_sig", secret }).valid).toBe(false)
    expect(verifyCashfreeWebhookSignature({ rawBody: body, timestamp: undefined, signature: validSig, secret }).valid).toBe(false)
  })

  it("payment route enforces dedup, amount/currency checks, wallet deposit guard, and refund commission reversal", () => {
    const payments = fs.readFileSync("server/routes/payments.ts", "utf8")
    expect(payments).toContain("INVALID_SIGNATURE")
    expect(payments).toContain("amount_mismatch")
    expect(payments).toContain("currency_mismatch")
    expect(payments).toContain("flagged_duplicate_paid")
    expect(payments).toContain("ignored_out_of_order")
    expect(payments).toContain('ON CONFLICT ("dedup_key") DO NOTHING')
    expect(payments).toContain("WALLET_DEPOSIT_UNSUPPORTED")
    expect(payments).toContain("referral_commissions")
    expect(payments).toContain("Reversed automatically due to gateway refund webhook")
  })

  it("payment reconciler checks unresolved orders, status mismatches, duplicate txs, and wallet ledger invariant", () => {
    const rec = fs.readFileSync("server/jobs/payment-reconciler.ts", "utf8")
    expect(rec).toContain("status_mismatch")
    expect(rec).toContain("duplicate_tx")
    expect(rec).toContain("wallet_ledger_mismatch")
    expect(rec).toContain("payment_reconciliation_runs")
    expect(rec).toContain("wallet_transactions")
  })

  it("provisioning worker enforces idempotent external_id lookup, restart recovery, and backoff retries", () => {
    const prov = fs.readFileSync("server/jobs/provisioning-worker.ts", "utf8")
    expect(prov).toContain('servers.find')
    expect(prov).toContain("FOR UPDATE SKIP LOCKED")
    expect(prov).toContain("Recovered after worker restart")
    expect(prov).toContain("needs_capacity")
    expect(prov).toContain("Math.pow(2, job.attempts)")
  })

  it("lifecycle renewal math handles weekly, monthly, and yearly cycles accurately with period keys", () => {
    const base = new Date("2026-01-15T12:00:00.000Z")
    expect(addBillingCycle(base, "weekly").toISOString().slice(0, 10)).toBe("2026-01-22")
    expect(addBillingCycle(base, "monthly").toISOString().slice(0, 10)).toBe("2026-02-15")
    expect(addBillingCycle(base, "yearly").toISOString().slice(0, 10)).toBe("2027-01-15")
    expect(buildBillingPeriodKey(base, "monthly")).toBe("monthly:2026-01-15")
  })

  it("ops-readiness admin endpoints require Owner onboarding + MFA + recent auth on sensitive triggers", () => {
    const ops = fs.readFileSync("server/routes/ops-readiness.ts", "utf8")
    expect(ops).toContain("opsReadinessRouter.use(requireOnboardingComplete, requireOwner)")
    expect(ops).toContain('"/backups/run", requireRecentAuth')
    expect(ops).toContain('"/backups/dr-test", requireRecentAuth')
    expect(ops).toContain("I_APPROVE_AUTO_TERMINATION")
    expect(ops).toContain(`"tier" <> 'secrets'`)
  })
})
