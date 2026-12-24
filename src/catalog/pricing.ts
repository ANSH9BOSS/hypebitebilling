/**
 * HypeBite Hosting — Integer-Paise Pricing & Formatting Helpers
 *
 * Rules from official billing.ts:
 * - INR (₹) with Indian number grouping (en-IN).
 * - Money stored strictly in integer paise (100 paise = ₹1).
 * - Recurring multipliers: Weekly = 0.25x monthly, Monthly = 1x, Yearly = 12x (no discount).
 * - Hourly Lab total: RAM (GB) × tier rate (paise/GB/hr) × hours (1–24).
 */

import type { BillingCycle } from "./types"

const inrWholeFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
})

const inrFractionFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

/** Convert whole rupees to integer paise. */
export function rupeesToPaise(rupees: number): number {
  return Math.round(rupees * 100)
}

/**
 * Format integer paise in INR using Indian number grouping.
 * Preserves fractional rupees like ₹17.50 and ₹7.50; omits .00 for whole amounts.
 */
export function formatINR(paise: number): string {
  const safe = Math.round(paise)
  if (safe % 100 === 0) {
    return inrWholeFormatter.format(safe / 100)
  }
  return inrFractionFormatter.format(safe / 100)
}

/** Derive exact weekly (0.25×), monthly (1×), and yearly (12×) paise from monthly paise. */
export function deriveRecurringPrices(monthlyPaise: number): {
  weeklyPaise: number
  monthlyPaise: number
  yearlyPaise: number
} {
  return {
    weeklyPaise: Math.round(monthlyPaise / 4),
    monthlyPaise,
    yearlyPaise: monthlyPaise * 12,
  }
}

export function getCyclePricePaise(
  prices: { weeklyPaise: number; monthlyPaise: number; yearlyPaise: number },
  cycle: BillingCycle
): number {
  if (cycle === "weekly") return prices.weeklyPaise
  if (cycle === "yearly") return prices.yearlyPaise
  return prices.monthlyPaise
}

export function getCycleSuffix(cycle: BillingCycle): string {
  if (cycle === "weekly") return "/wk"
  if (cycle === "yearly") return "/yr"
  return "/mo"
}

export function getCycleLabel(cycle: BillingCycle): string {
  if (cycle === "weekly") return "Weekly"
  if (cycle === "yearly") return "Yearly"
  return "Monthly"
}

/** Compute Hourly Lab total in integer paise. */
export function computeHourlyLabTotalPaise(
  ramGb: number,
  hourlyRatePerGbPaise: number,
  hours: number
): number {
  const clampedRam = Math.max(1, Math.min(128, Math.round(ramGb)))
  const clampedHours = Math.max(1, Math.min(24, Math.round(hours)))
  return clampedRam * hourlyRatePerGbPaise * clampedHours
}
