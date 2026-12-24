import * as React from "react"
import type { OrderSelection } from "../../api"
import { STUDIO_SCENES } from "../../catalog/assets"
import { DISCORD_BOT_PLANS, HOSTING_LOCATIONS } from "../../catalog/data"
import { formatINR, getCyclePricePaise } from "../../catalog/pricing"
import type { BillingCycle, DiscordBotPlan } from "../../catalog/types"
import { BrandedPlanMedia } from "../ui/branded-plan-media"
import { PrismPricingMonoliths, type PricingTier } from "../ui/prism-monolith-pricing"

interface DiscordBotsPageProps {
  onSelectOrder: (order: OrderSelection) => void
}

export function DiscordBotsPage({ onSelectOrder }: DiscordBotsPageProps) {
  const [cycle, setCycle] = React.useState<BillingCycle>("monthly")
  const [selectedId, setSelectedId] = React.useState<string>(DISCORD_BOT_PLANS[1].id)

  const handleCheckout = (plan: DiscordBotPlan) => {
    setSelectedId(plan.id)
    onSelectOrder({
      kind: "discord-bot",
      planId: plan.id,
      planName: plan.name,
      cycle,
      ramLabel: plan.ramLabel,
      cpuLabel: plan.cpuLabel,
      storageLabel: plan.storageLabel,
      sourceRoute: "/discord-bots",
      unitPricePaise: getCyclePricePaise(plan, cycle),
    })
  }

  const monolithTiers = React.useMemo<PricingTier[]>(
    () =>
      DISCORD_BOT_PLANS.map((plan) => ({
        id: plan.id,
        eyebrow: "Discord Bot",
        name: plan.name,
        prices: {
          weekly: formatINR(plan.weeklyPaise),
          monthly: formatINR(plan.monthlyPaise),
          yearly: formatINR(plan.yearlyPaise),
        },
        priceSummary: `${formatINR(plan.weeklyPaise)}/wk · ${formatINR(plan.monthlyPaise)}/mo · ${formatINR(plan.yearlyPaise)}/yr`,
        ctaLabel: `Select ${plan.name}`,
        features: [
          plan.ramLabel,
          plan.cpuLabel,
          plan.storageLabel,
          `${plan.extraPorts} extra port`,
          `${plan.databases} databases`,
          `${plan.backups} backups`,
        ],
      })),
    []
  )

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
      <section className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="grid items-center gap-6 p-6 sm:p-8 lg:grid-cols-12 lg:p-10">
          <div className="lg:col-span-7">
            <h1 className="text-3xl font-semibold tracking-[-0.025em] text-foreground sm:text-4xl">
              Discord bot hosting from ₹30/month
            </h1>
            <p className="mt-2.5 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">
              Pick Starter, Coder, Developer, or High. Every plan includes NVMe storage,
              high-frequency CPU allocation, 1 extra port, databases, and cloud backups across{" "}
              {HOSTING_LOCATIONS.join(", ")}.
            </p>
          </div>

          <div className="overflow-hidden rounded-xl border border-border bg-[#0b0b0e] lg:col-span-5">
            <BrandedPlanMedia
              src={STUDIO_SCENES.discordBots}
              alt="Compact compute board inside a dark aluminum mini enclosure with brushed heatsink, silver PCB traces, and subtle blue-violet edge light"
              width={960}
              height={540}
              className="aspect-[16/9] w-full"
              logoSizeClassName="h-[60%] max-h-36 w-auto"
            />
          </div>
        </div>
      </section>

      <div className="mt-8">
        <PrismPricingMonoliths
          columns={4}
          tiers={monolithTiers}
          billing={cycle}
          onBillingChange={setCycle}
          selectedId={selectedId}
          onHighlightTier={(t) => setSelectedId(t.id)}
          onSelectTier={(t) => {
            const plan = DISCORD_BOT_PLANS.find((p) => p.id === t.id)
            if (plan) handleCheckout(plan)
          }}
        />
      </div>
    </div>
  )
}
