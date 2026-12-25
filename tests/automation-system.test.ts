import { describe, expect, it } from "vitest"
import type pg from "pg"
import {
  computeCanonicalLifecycleState,
  debitWalletForInvoice,
  explainJobError,
} from "../server/lib/automation.ts"

describe("canonical service lifecycle states", () => {
  it("maps every lifecycle stage accurately", () => {
    expect(computeCanonicalLifecycleState({ status: "terminated" })).toBe("terminated")
    expect(computeCanonicalLifecycleState({ billing_status: "cancelled" })).toBe("cancelled")
    expect(computeCanonicalLifecycleState({ provisioning_status: "failed" })).toBe("provisioning_failed")
    expect(computeCanonicalLifecycleState({ status: "suspended" })).toBe("suspended")
    expect(computeCanonicalLifecycleState({ provisioning_status: "installing" })).toBe("installing")
    expect(computeCanonicalLifecycleState({ provisioning_status: "provisioning" })).toBe("provisioning")
    expect(computeCanonicalLifecycleState({ provisioning_status: "queued" })).toBe("queued")
    expect(computeCanonicalLifecycleState({ billing_status: "awaiting_payment" })).toBe("pending_payment")
    expect(computeCanonicalLifecycleState({ billing_status: "payment_confirmed" })).toBe("payment_confirmed")
    expect(
      computeCanonicalLifecycleState({
        status: "active",
        billing_status: "paid",
        renewal_at: new Date(Date.now() - 3600_000),
        grace_until: new Date(Date.now() + 3600_000),
      })
    ).toBe("grace_period")
    expect(
      computeCanonicalLifecycleState({
        status: "active",
        billing_status: "paid",
        expires_at: new Date(Date.now() + 20 * 60_000),
      })
    ).toBe("expiring_soon")
    expect(computeCanonicalLifecycleState({ status: "active", billing_status: "paid" })).toBe("active")
  })
})

describe("error explanation helper", () => {
  it("explains common provisioning failures cleanly", () => {
    expect(explainJobError("No active Pterodactyl plan mapping found.")).toContain("Admin → Mappings")
    expect(explainJobError("No eligible node has free RAM, disk, and allocations.")).toContain("nodes")
    expect(explainJobError("Recovered after worker restart.")).toContain("re-queued")
    expect(explainJobError("ECONNREFUSED socket bridge")).toContain("hypebite-ptero-bridge")
  })
})

describe("wallet auto-renewal debit", () => {
  it("refuses debit when balance is insufficient and deducts atomically when funded", async () => {
    let balance = 5000
    const mockClient = {
      async query(sql: string, params?: unknown[]) {
        if (sql.includes("SELECT \"balance_paise\"")) {
          return { rows: [{ balance_paise: String(balance) }] }
        }
        if (sql.includes("UPDATE \"user_wallets\"")) {
          balance = Number(params?.[1] ?? 0)
          return { rows: [] }
        }
        return { rows: [] }
      },
    } as unknown as pg.PoolClient

    const fail = await debitWalletForInvoice(mockClient, {
      userId: "u1",
      invoiceId: "inv1",
      amountPaise: 7000,
      kind: "renewal_debit",
      description: "Test renewal",
    })
    expect(fail.ok).toBe(false)
    expect(balance).toBe(5000)

    const ok = await debitWalletForInvoice(mockClient, {
      userId: "u1",
      invoiceId: "inv2",
      amountPaise: 3000,
      kind: "renewal_debit",
      description: "Test renewal",
    })
    expect(ok.ok).toBe(true)
    expect(balance).toBe(2000)
  })
})
