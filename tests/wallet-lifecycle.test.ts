import { describe, expect, it, vi } from "vitest"
import { creditWallet, debitWalletForInvoice, DEFAULT_AUTOMATION_SETTINGS } from "../server/lib/automation.ts"

describe("Wallet & lifecycle safety invariants", () => {
  it("keeps automatic permanent deletion OFF and hourly reminders at 30/15/5/1m by default", () => {
    expect(DEFAULT_AUTOMATION_SETTINGS.autoDeleteEnabled).toBe(false)
    expect(DEFAULT_AUTOMATION_SETTINGS.automationPaused).toBe(false)
    expect(DEFAULT_AUTOMATION_SETTINGS.hourlyReminderMinutes).toEqual([30, 15, 5, 1])
    expect(DEFAULT_AUTOMATION_SETTINGS.renewalReminderDays).toEqual([7, 3, 1])
    expect(DEFAULT_AUTOMATION_SETTINGS.renewalReminderHours).toEqual([24, 6, 1])
  })

  it("refuses debit on frozen wallet or insufficient balance", async () => {
    const frozenClient = {
      query: vi.fn().mockResolvedValueOnce({ rows: [{ balance_paise: "50000", frozen: true }] }),
    }
    const r1 = await debitWalletForInvoice(frozenClient as never, {
      userId: "u1",
      invoiceId: "inv1",
      amountPaise: 1000,
      kind: "renewal_debit",
      description: "Test renewal",
    })
    expect(r1).toEqual({ ok: false, reason: "Wallet is frozen." })

    const lowClient = {
      query: vi.fn().mockResolvedValueOnce({ rows: [{ balance_paise: "500", frozen: false }] }),
    }
    const r2 = await debitWalletForInvoice(lowClient as never, {
      userId: "u1",
      invoiceId: "inv2",
      amountPaise: 1000,
      kind: "renewal_debit",
      description: "Test renewal",
    })
    expect(r2).toEqual({ ok: false, reason: "Insufficient wallet balance." })
  })

  it("deduplicates duplicate wallet credits by (kind, referenceId)", async () => {
    const client = {
      query: vi.fn().mockResolvedValueOnce({ rows: [{ id: "tx-existing", balance_after_paise: "15000" }] }),
    }
    const res = await creditWallet(client as never, {
      userId: "u1",
      amountPaise: 5000,
      kind: "deposit",
      referenceId: "inv-dep-1",
      description: "Duplicate webhook test",
    })
    expect(res).toEqual({
      ok: true,
      balanceAfterPaise: 15000,
      transactionId: "tx-existing",
      duplicate: true,
    })
    expect(client.query).toHaveBeenCalledTimes(1)
  })
})
