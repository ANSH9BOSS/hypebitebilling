import { describe, expect, it } from "vitest"
import { checkDowngradeCompatibility, computeProrationBreakdown } from "../server/lib/server-modifications.ts"

describe("Prorated billing math", () => {
  it("matches exact ₹280 -> ₹560 at 50% remaining = ₹140 credit / ₹140 payable", () => {
    const res = computeProrationBreakdown({
      currentPricePaise: 28000,
      newPricePaise: 56000,
      remainingMs: 15 * 86_400_000,
      totalCycleMs: 30 * 86_400_000,
    })
    expect(res.unusedCreditPaise).toBe(14000)
    expect(res.newPeriodCostPaise).toBe(28000)
    expect(res.payablePaise).toBe(14000)
    expect(res.nextRenewalPaise).toBe(56000)
  })

  it("clamps discount so payable never drops below zero", () => {
    const res = computeProrationBreakdown({
      currentPricePaise: 28000,
      newPricePaise: 56000,
      remainingMs: 15 * 86_400_000,
      totalCycleMs: 30 * 86_400_000,
      discountPaise: 99999,
    })
    expect(res.payablePaise).toBe(0)
    expect(res.discountPaise).toBe(14000)
  })
})

describe("Downgrade compatibility checks", () => {
  it("blocks downgrades when disk, databases, allocations, or backups exceed target limits", () => {
    const res = checkDowngradeCompatibility({
      usedDiskMb: 12288,
      existingDatabases: 3,
      existingAllocations: 4,
      existingBackups: 5,
      targetDiskMb: 10240,
      targetDatabases: 1,
      targetAllocations: 2,
      targetBackups: 2,
    })
    expect(res.compatible).toBe(false)
    expect(res.blockers.length).toBe(4)
  })

  it("allows safe downgrades when usage fits within proposed limits", () => {
    const res = checkDowngradeCompatibility({
      usedDiskMb: 4096,
      existingDatabases: 1,
      existingAllocations: 1,
      existingBackups: 1,
      targetDiskMb: 10240,
      targetDatabases: 2,
      targetAllocations: 2,
      targetBackups: 2,
    })
    expect(res.compatible).toBe(true)
    expect(res.blockers.length).toBe(0)
  })
})
