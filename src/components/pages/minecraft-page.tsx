import { ArrowRight, Clock, LayoutGrid, Table2 } from "lucide-react"
import * as React from "react"
import type { OrderSelection } from "../../api"
import { STUDIO_SCENES } from "../../catalog/assets"
import {
  HOSTING_LOCATIONS,
  MINECRAFT_RECURRING_PLANS,
  MINECRAFT_TIER_LIST,
  MINECRAFT_TIERS,
} from "../../catalog/data"
import {
  formatINR,
  getCyclePricePaise,
  getCycleSuffix,
} from "../../catalog/pricing"
import type { BillingCycle, MinecraftRecurringPlan, MinecraftTierId } from "../../catalog/types"
import { RouteLink } from "../../router"
import { BrandedPlanMedia } from "../ui/branded-plan-media"
import { SlidingPrice } from "../ui/motion-primitives"
import { OrbitalTabs } from "../ui/orbital-tabs"
import { PrismPricingMonoliths, type PricingTier } from "../ui/prism-monolith-pricing"

type RamFilter = "all" | "starter" | "mid" | "heavy"
type ViewMode = "cards" | "compare"

interface MinecraftPageProps {
  tier: MinecraftTierId
  selectedSlug: string
  onSelectedSlugChange: (slug: string) => void
  onTierChange: (tier: MinecraftTierId) => void
  onSelectOrder: (order: OrderSelection) => void
}

const RAM_FILTERS: Array<{ value: RamFilter; label: string }> = [
  { value: "all", label: "All sizes" },
  { value: "starter", label: "2–8 GB" },
  { value: "mid", label: "10–20 GB" },
  { value: "heavy", label: "24–64 GB" },
]

const BILLING_CYCLES: Array<{ value: BillingCycle; label: string }> = [
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
]

function matchesRam(ramGb: number, filter: RamFilter): boolean {
  if (filter === "starter") return ramGb <= 8
  if (filter === "mid") return ramGb >= 10 && ramGb <= 20
  if (filter === "heavy") return ramGb >= 24
  return true
}

export function MinecraftPage({
  tier,
  selectedSlug,
  onSelectedSlugChange,
  onTierChange,
  onSelectOrder,
}: MinecraftPageProps) {
  const [cycle, setCycle] = React.useState<BillingCycle>("monthly")
  const [ramFilter, setRamFilter] = React.useState<RamFilter>("all")
  const [view, setView] = React.useState<ViewMode>("cards")

  const tierMeta = MINECRAFT_TIERS[tier]
  const tierPlans = React.useMemo(
    () => MINECRAFT_RECURRING_PLANS.filter((plan) => plan.tier === tier),
    [tier]
  )
  const visiblePlans = React.useMemo(
    () => tierPlans.filter((plan) => matchesRam(plan.ramGb, ramFilter)),
    [tierPlans, ramFilter]
  )

  const activePlan =
    tierPlans.find((p) => p.slug === selectedSlug) ?? tierPlans[0]

  const handleCheckout = (plan: MinecraftRecurringPlan) => {
    onSelectedSlugChange(plan.slug)
    const unitPricePaise = getCyclePricePaise(plan, cycle)
    onSelectOrder({
      kind: "minecraft",
      planId: plan.id,
      planName: plan.name,
      tier: plan.tier,
      ramGb: plan.ramGb,
      cycle,
      sourceRoute: tierMeta.route,
      unitPricePaise,
    })
  }

  const monolithTiers = React.useMemo<PricingTier[]>(
    () =>
      visiblePlans.map((plan) => ({
        id: plan.id,
        eyebrow: `${tierMeta.name} Tier`,
        name: plan.name,
        prices: {
          weekly: formatINR(plan.weeklyPaise),
          monthly: formatINR(plan.monthlyPaise),
          yearly: formatINR(plan.yearlyPaise),
        },
        priceSummary: `${formatINR(plan.weeklyPaise)}/wk · ${formatINR(plan.monthlyPaise)}/mo · ${formatINR(plan.yearlyPaise)}/yr`,
        ctaLabel: `Select ${plan.name}`,
        features: [
          `${plan.ramGb} GB RAM`,
          `${formatINR(tierMeta.ratePerGbMonthlyPaise)}/GB monthly rate`,
          `Locations: ${HOSTING_LOCATIONS.join(", ")}`,
        ],
      })),
    [visiblePlans, tierMeta]
  )

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 pb-28 sm:px-6 lg:px-8 lg:pb-24">
      {/* Editorial header with isometric Minecraft voxel world artwork */}
      <section className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="grid items-center gap-6 p-6 sm:p-8 lg:grid-cols-12 lg:p-10">
          <div className="lg:col-span-7">
            <h1 className="text-3xl font-semibold tracking-[-0.025em] text-foreground sm:text-4xl">
              Minecraft hosting from ₹70/month
            </h1>
            <p className="mt-2.5 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">
              Choose your RAM across 12 planetary sizes from Pluto (2 GB) to Quasar (64 GB).{" "}
              {tierMeta.name} runs at{" "}
              <span className="font-medium text-foreground tabular-nums">
                {formatINR(tierMeta.ratePerGbMonthlyPaise)}/GB/mo
              </span>{" "}
              in {HOSTING_LOCATIONS.join(", ")}.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <RouteLink
                to="/minecraft/testing"
                className="inline-flex min-h-10 items-center gap-2 whitespace-nowrap rounded-xl border border-border bg-background px-4 text-sm font-medium text-foreground transition-colors hover:bg-accent"
              >
                <Clock className="size-4 text-steel" aria-hidden="true" />
                <span>Rent a test server for 1–24 hours</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </RouteLink>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-border bg-surface-subtle lg:col-span-5">
            <BrandedPlanMedia
              key={tier}
              src={STUDIO_SCENES.minecraftTiers[tier].src}
              alt={STUDIO_SCENES.minecraftTiers[tier].alt}
              width={960}
              height={540}
              className="aspect-[16/9] w-full"
              logoSizeClassName="h-[60%] max-h-36 w-auto"
            />
          </div>
        </div>
      </section>

      {/* Orbital tier nav + Billing cycle + RAM filter + View toggle */}
      <div className="mt-8 flex flex-col gap-4 border-b border-border pb-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <OrbitalTabs
            ariaLabel="Minecraft tier"
            layoutId="mc-tier-ring"
            value={tier}
            onChange={onTierChange}
            options={MINECRAFT_TIER_LIST.map((t) => ({
              value: t.id,
              label: t.name,
              sublabel: `${formatINR(t.ratePerGbMonthlyPaise)}/GB`,
            }))}
          />
          <OrbitalTabs
            ariaLabel="Billing cycle"
            layoutId="mc-cycle-ring"
            value={cycle}
            onChange={setCycle}
            options={BILLING_CYCLES}
          />
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <OrbitalTabs
            ariaLabel="Filter by RAM"
            layoutId="mc-ram-filter"
            size="sm"
            value={ramFilter}
            onChange={setRamFilter}
            options={RAM_FILTERS}
          />

          <div className="inline-flex items-center gap-1 self-start rounded-xl border border-border bg-card p-1 sm:self-auto">
            <button
              type="button"
              onClick={() => setView("cards")}
              aria-pressed={view === "cards"}
              className={`inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-3 text-xs font-medium transition-colors ${
                view === "cards"
                  ? "bg-accent text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <LayoutGrid className="size-3.5" aria-hidden="true" />
              <span>Monoliths</span>
            </button>
            <button
              type="button"
              onClick={() => setView("compare")}
              aria-pressed={view === "compare"}
              className={`inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-3 text-xs font-medium transition-colors ${
                view === "compare"
                  ? "bg-accent text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Table2 className="size-3.5" aria-hidden="true" />
              <span>Compare</span>
            </button>
          </div>
        </div>
      </div>

      {/* Prism Monolith Pricing grid or Comparison table */}
      {view === "cards" ? (
        <div className="mt-8">
          <PrismPricingMonoliths
            embedded
            hideBillingToggle
            columns={4}
            tiers={monolithTiers}
            billing={cycle}
            selectedId={activePlan.id}
            onHighlightTier={(t) => {
              const found = tierPlans.find((p) => p.id === t.id)
              if (found) onSelectedSlugChange(found.slug)
            }}
            onSelectTier={(t) => {
              const found = tierPlans.find((p) => p.id === t.id)
              if (found) handleCheckout(found)
            }}
          />
        </div>
      ) : (
        <div className="mt-8 overflow-x-auto rounded-2xl border border-border bg-card">
          <table className="w-full min-w-[680px] text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-surface-subtle text-xs font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                <th className="px-5 py-3.5">Plan</th>
                <th className="px-5 py-3.5">RAM</th>
                <th className="px-5 py-3.5">Budget ({getCycleSuffix(cycle)})</th>
                <th className="px-5 py-3.5">Standard ({getCycleSuffix(cycle)})</th>
                <th className="px-5 py-3.5">Premium ({getCycleSuffix(cycle)})</th>
                <th className="px-5 py-3.5 text-right">{tierMeta.name} Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {visiblePlans.map((plan) => {
                const budget = MINECRAFT_RECURRING_PLANS.find(
                  (p) => p.tier === "budget" && p.slug === plan.slug
                )!
                const standard = MINECRAFT_RECURRING_PLANS.find(
                  (p) => p.tier === "standard" && p.slug === plan.slug
                )!
                const premium = MINECRAFT_RECURRING_PLANS.find(
                  (p) => p.tier === "premium" && p.slug === plan.slug
                )!
                const isSelected = plan.slug === activePlan.slug
                return (
                  <tr
                    key={plan.slug}
                    onClick={() => onSelectedSlugChange(plan.slug)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? "bg-accent/55" : "hover:bg-accent/30"
                    }`}
                  >
                    <td className="px-5 py-3.5 font-medium text-foreground">{plan.name}</td>
                    <td className="px-5 py-3.5 font-mono text-silver tabular-nums">
                      {plan.ramGb} GB
                    </td>
                    <td
                      className={`px-5 py-3.5 tabular-nums ${
                        tier === "budget" ? "font-semibold text-foreground" : "text-muted-foreground"
                      }`}
                    >
                      {formatINR(getCyclePricePaise(budget, cycle))}
                    </td>
                    <td
                      className={`px-5 py-3.5 tabular-nums ${
                        tier === "standard" ? "font-semibold text-foreground" : "text-muted-foreground"
                      }`}
                    >
                      {formatINR(getCyclePricePaise(standard, cycle))}
                    </td>
                    <td
                      className={`px-5 py-3.5 tabular-nums ${
                        tier === "premium" ? "font-semibold text-foreground" : "text-muted-foreground"
                      }`}
                    >
                      {formatINR(getCyclePricePaise(premium, cycle))}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleCheckout(plan)
                        }}
                        className={`inline-flex min-h-9 items-center gap-1 whitespace-nowrap rounded-lg px-3.5 text-xs font-medium transition-colors ${
                          isSelected
                            ? "bg-primary text-primary-foreground"
                            : "border border-border bg-background text-foreground hover:border-silver/60"
                        }`}
                      >
                        <span>Choose {plan.name}</span>
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Persistent bottom summary bar preserving active planet across tier & cycle switches */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/92 px-4 py-3 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 sm:px-2 lg:px-4">
          <div className="min-w-0">
            <p className="truncate text-xs text-muted-foreground">
              {tierMeta.name} · {activePlan.ramGb} GB RAM ·{" "}
              {cycle === "weekly" ? "Weekly" : cycle === "yearly" ? "Yearly" : "Monthly"}
            </p>
            <div className="flex items-baseline gap-2.5">
              <span className="font-semibold text-foreground">{activePlan.name}</span>
              <SlidingPrice
                value={formatINR(getCyclePricePaise(activePlan, cycle))}
                suffix={getCycleSuffix(cycle)}
                className="font-mono text-sm font-semibold text-silver"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => handleCheckout(activePlan)}
            className="inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90"
          >
            <span>Continue to checkout</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  )
}
