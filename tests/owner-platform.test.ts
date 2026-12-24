import { describe, expect, it } from "vitest"
import { addBillingCycle, buildBillingPeriodKey } from "../server/jobs/renewal-scheduler.ts"
import { computeCouponDiscountPaise } from "../server/lib/coupons.ts"
import { nodeHasCapacity } from "../server/lib/pterodactyl.ts"
import { isOwnerRole, isStaffRole, normalizeRole } from "../server/lib/roles.ts"

describe("two-role RBAC", () => {
  it("maps only 'owner' to owner and never promotes legacy roles", () => {
    expect(normalizeRole("owner")).toBe("owner")
    expect(normalizeRole("admin")).toBe("customer")
    expect(normalizeRole("support")).toBe("customer")
    expect(normalizeRole("staff")).toBe("customer")
    expect(normalizeRole("customer")).toBe("customer")
    expect(isOwnerRole("owner")).toBe(true)
    expect(isOwnerRole("admin")).toBe(false)
    expect(isStaffRole("support")).toBe(false)
  })
})

describe("coupon discount math (integer paise)", () => {
  it("computes percent, fixed INR, max cap, and never exceeds subtotal", () => {
    expect(computeCouponDiscountPaise({ discount_type: "percent", discount_value: 10, max_discount_paise: null }, 7000)).toBe(700)
    expect(computeCouponDiscountPaise({ discount_type: "percent", discount_value: 50, max_discount_paise: 2000 }, 7000)).toBe(2000)
    expect(computeCouponDiscountPaise({ discount_type: "fixed_inr", discount_value: 1500, max_discount_paise: null }, 7000)).toBe(1500)
    expect(computeCouponDiscountPaise({ discount_type: "fixed_inr", discount_value: 99999, max_discount_paise: null }, 7000)).toBe(7000)
  })
})

describe("pterodactyl node capacity checks", () => {
  const baseNode = {
    id: 1,
    name: "Delhi-1",
    locationId: 1,
    maintenanceMode: false,
    memoryMb: 16384,
    memoryOverallocatePct: 0,
    diskMb: 102400,
    diskOverallocatePct: 0,
    allocatedMemoryMb: 14336,
    allocatedDiskMb: 50000,
    freeAllocations: 5,
    totalAllocations: 20,
  }

  it("checks maintenance, allocations, memory, and disk strictly", () => {
    expect(nodeHasCapacity(baseNode, 2048, 10240, 1)).toBe(true)
    expect(nodeHasCapacity(baseNode, 4096, 10240, 1)).toBe(false)
    expect(nodeHasCapacity({ ...baseNode, maintenanceMode: true }, 1024, 1024, 1)).toBe(false)
    expect(nodeHasCapacity({ ...baseNode, freeAllocations: 0 }, 1024, 1024, 1)).toBe(false)
    expect(nodeHasCapacity({ ...baseNode, memoryOverallocatePct: 25 }, 4096, 10240, 1)).toBe(true)
  })
})

describe("renewal billing cycles", () => {
  it("advances weekly/monthly/yearly dates and builds stable period keys", () => {
    const start = new Date("2026-01-15T00:00:00.000Z")
    expect(addBillingCycle(start, "weekly").toISOString().slice(0, 10)).toBe("2026-01-22")
    expect(addBillingCycle(start, "monthly").toISOString().slice(0, 10)).toBe("2026-02-15")
    expect(addBillingCycle(start, "yearly").toISOString().slice(0, 10)).toBe("2027-01-15")
    expect(buildBillingPeriodKey(start, "monthly")).toBe("monthly:2026-01-15")
  })
})
