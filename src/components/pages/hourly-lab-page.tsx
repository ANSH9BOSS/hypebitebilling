import { ArrowLeft, ArrowRight } from "lucide-react"
import * as React from "react"
import type { OrderSelection } from "../../api"
import { STUDIO_SCENES } from "../../catalog/assets"
import {
  HOSTING_LOCATIONS,
  HOURLY_LAB_PRESETS,
  MINECRAFT_TIER_LIST,
  MINECRAFT_TIERS,
} from "../../catalog/data"
import { computeHourlyLabTotalPaise, formatINR } from "../../catalog/pricing"
import type { MinecraftTierId } from "../../catalog/types"
import { RouteLink } from "../../router"
import { HourlyDialScene } from "../scenes/hourly-dial-scene"
import { BrandedPlanMedia } from "../ui/branded-plan-media"
import { SlidingPrice } from "../ui/motion-primitives"
import { OrbitalTabs } from "../ui/orbital-tabs"

interface HourlyLabPageProps {
  onSelectOrder: (order: OrderSelection) => void
}

export function HourlyLabPage({ onSelectOrder }: HourlyLabPageProps) {
  const [tier, setTier] = React.useState<MinecraftTierId>("standard")
  const [ramGb, setRamGb] = React.useState<number>(12)
  const [hours, setHours] = React.useState<number>(6)

  const tierMeta = MINECRAFT_TIERS[tier]
  const presets = React.useMemo(
    () => HOURLY_LAB_PRESETS.filter((p) => p.tier === tier),
    [tier]
  )

  const matchedPreset = presets.find((p) => p.ramGb === ramGb)
  const hourlyRatePerGbPaise = tierMeta.hourlyRatePerGbPaise
  const totalPaise = computeHourlyLabTotalPaise(ramGb, hourlyRatePerGbPaise, hours)
  const perHourPaise = ramGb * hourlyRatePerGbPaise

  const clampRam = (val: number) => {
    if (!Number.isFinite(val)) return 1
    return Math.max(1, Math.min(128, Math.round(val)))
  }
  const clampHours = (val: number) => {
    if (!Number.isFinite(val)) return 1
    return Math.max(1, Math.min(24, Math.round(val)))
  }

  const handleCheckout = () => {
    onSelectOrder({
      kind: "hourly-lab",
      planId: matchedPreset ? matchedPreset.id : `mc-lab-${tier}-custom-${ramGb}gb`,
      planName: matchedPreset ? matchedPreset.name : `Custom ${ramGb} GB`,
      tier,
      ramGb,
      hours,
      hourlyRatePerGbPaise,
      sourceRoute: "/minecraft/testing",
      unitPricePaise: totalPaise,
    })
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
      <section className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="grid items-center gap-6 p-6 sm:p-8 lg:grid-cols-12 lg:p-10">
          <div className="lg:col-span-7">
            <h1 className="text-3xl font-semibold tracking-[-0.025em] text-foreground sm:text-4xl">
              Rent a test server for 1–24 hours
            </h1>
            <p className="mt-2.5 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">
              Budget at ₹1/GB/hr, Standard at ₹2/GB/hr, or Premium at ₹3/GB/hr. Choose a planetary
              preset or set custom RAM from 1 to 128 GB. Available in {HOSTING_LOCATIONS.join(", ")}.
            </p>
            <div className="mt-5">
              <RouteLink
                to="/minecraft/budget"
                className="inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-xl border border-border bg-background px-4 text-sm font-medium text-foreground transition-colors hover:bg-accent"
              >
                <ArrowLeft className="size-4" aria-hidden="true" />
                <span>Monthly Minecraft plans</span>
              </RouteLink>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-border bg-surface-subtle lg:col-span-5">
            <BrandedPlanMedia
              src={STUDIO_SCENES.hourlyLab}
              alt="Voxel test terrain model on a workbench beside a compact graphite server and interchangeable terrain samples"
              width={960}
              height={540}
              className="aspect-[16/9] w-full"
              logoSizeClassName="h-[60%] max-h-36 w-auto"
            />
          </div>
        </div>
      </section>

      <div className="mt-8 grid gap-8 lg:grid-cols-12">
        {/* Left: Tier, sliders, and 12 planetary presets */}
        <div className="space-y-8 lg:col-span-8">
          <div className="rounded-2xl border border-border bg-card p-6">
            <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-silver/80">
              1. Pick a tier
            </h2>
            <div className="mt-4">
              <OrbitalTabs
                ariaLabel="Hourly Lab tier"
                layoutId="lab-tier-ring"
                value={tier}
                onChange={setTier}
                options={MINECRAFT_TIER_LIST.map((t) => ({
                  value: t.id,
                  label: t.name,
                  sublabel: `${formatINR(t.hourlyRatePerGbPaise)}/GB/hr`,
                }))}
              />
            </div>

            <div className="mt-8 grid gap-6 sm:grid-cols-2">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="lab-ram-input" className="text-sm font-medium text-foreground">
                    RAM (GB)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="lab-ram-input"
                      type="number"
                      min={1}
                      max={128}
                      value={ramGb}
                      onChange={(e) => setRamGb(clampRam(Number(e.target.value)))}
                      className="h-9 w-20 rounded-lg border border-input bg-background px-2.5 text-right font-mono text-sm font-semibold text-foreground tabular-nums focus-visible:outline-2 focus-visible:outline-ring"
                    />
                    <span className="text-xs text-muted-foreground">GB</span>
                  </div>
                </div>
                <input
                  type="range"
                  aria-label="Custom RAM slider"
                  min={1}
                  max={128}
                  step={1}
                  value={ramGb}
                  onChange={(e) => setRamGb(clampRam(Number(e.target.value)))}
                  className="hb-slider mt-4 w-full"
                />
                <div className="mt-2 flex justify-between font-mono text-[11px] text-muted-foreground tabular-nums">
                  <span>1 GB</span>
                  <span>64 GB</span>
                  <span>128 GB</span>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="lab-hours-input" className="text-sm font-medium text-foreground">
                    Duration (hours)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="lab-hours-input"
                      type="number"
                      min={1}
                      max={24}
                      value={hours}
                      onChange={(e) => setHours(clampHours(Number(e.target.value)))}
                      className="h-9 w-20 rounded-lg border border-input bg-background px-2.5 text-right font-mono text-sm font-semibold text-foreground tabular-nums focus-visible:outline-2 focus-visible:outline-ring"
                    />
                    <span className="text-xs text-muted-foreground">hrs</span>
                  </div>
                </div>
                <input
                  type="range"
                  aria-label="Session duration slider"
                  min={1}
                  max={24}
                  step={1}
                  value={hours}
                  onChange={(e) => setHours(clampHours(Number(e.target.value)))}
                  className="hb-slider mt-4 w-full"
                />
                <div className="mt-2 flex justify-between font-mono text-[11px] text-muted-foreground tabular-nums">
                  <span>1 hr</span>
                  <span>12 hrs</span>
                  <span>24 hrs</span>
                </div>
              </div>
            </div>
          </div>

          {/* 12 Planetary presets */}
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-silver/80">
                2. Planetary presets
              </h2>
              <span className="text-xs text-muted-foreground tabular-nums">
                {tierMeta.name} rate: {formatINR(hourlyRatePerGbPaise)}/GB/hr
              </span>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2 md:grid-cols-3">
              {presets.map((preset) => {
                const selected = preset.ramGb === ramGb
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setRamGb(preset.ramGb)}
                    aria-pressed={selected}
                    className={`flex flex-col rounded-xl border p-4 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                      selected
                        ? "border-foreground bg-accent/75 shadow-[0_0_0_1px_rgba(255,255,255,0.16)]"
                        : "border-border bg-card hover:border-silver/40"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-foreground">{preset.name}</span>
                      <span className="font-mono text-xs text-silver tabular-nums">
                        {preset.ramGb} GB
                      </span>
                    </div>
                    <div className="mt-2.5 flex items-baseline justify-between gap-2 text-xs tabular-nums">
                      <span className="font-semibold text-foreground">
                        {formatINR(preset.hourlyPaise)}/hr
                      </span>
                      <span className="text-muted-foreground">
                        24h: {formatINR(preset.total24hPaise)}
                      </span>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        {/* Right: Sticky animated circular duration dial + summary */}
        <aside className="lg:col-span-4">
          <div className="sticky top-24 rounded-2xl border border-silver/25 bg-card p-6">
            <div className="text-xs font-semibold uppercase tracking-[0.14em] text-silver/80">
              {tierMeta.name} Lab Session
            </div>
            <p className="mt-1 font-mono text-xs text-muted-foreground tabular-nums">
              {ramGb} GB RAM · {hours} {hours === 1 ? "hour" : "hours"} · {formatINR(totalPaise)}{" "}
              total
            </p>

            {/* Interactive SVG duration dial linked to hours */}
            <div className="my-5">
              <HourlyDialScene
                hours={hours}
                ramGb={ramGb}
                totalPaise={totalPaise}
                onChangeHours={(next) => setHours(clampHours(next))}
              />
              <p className="text-center text-[11px] text-muted-foreground">
                Drag the dial or use the duration slider above.
              </p>
            </div>

            <dl className="space-y-2.5 border-t border-border pt-4 text-sm">
              <div className="flex items-center justify-between">
                <dt className="text-muted-foreground">Tier</dt>
                <dd className="font-medium text-foreground">{tierMeta.name}</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-muted-foreground">Preset</dt>
                <dd className="text-foreground">
                  {matchedPreset ? matchedPreset.name : "Custom RAM"}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-muted-foreground">Hourly rate</dt>
                <dd className="font-mono text-foreground tabular-nums">
                  {formatINR(hourlyRatePerGbPaise)}/GB ({formatINR(perHourPaise)}/hr)
                </dd>
              </div>
            </dl>

            <div className="mt-4 flex items-baseline justify-between gap-2 border-t border-border pt-4">
              <span className="text-sm text-muted-foreground">Total</span>
              <SlidingPrice
                value={formatINR(totalPaise)}
                className="font-[family-name:var(--font-display)] text-3xl font-semibold text-foreground"
              />
            </div>

            <button
              type="button"
              onClick={handleCheckout}
              className="mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 active:scale-[0.98]"
            >
              <span>Continue to checkout</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </button>
          </div>
        </aside>
      </div>
    </div>
  )
}
