import { ArrowLeft, ArrowRight, CheckCircle2, Cpu, Loader2, MapPin, Search } from "lucide-react"
import * as React from "react"
import { storefrontApi, type HostingLocation, type OrderSelection } from "../../api"
import { STUDIO_SCENES } from "../../catalog/assets"
import {
  HOSTING_LOCATIONS,
  HOURLY_LAB_PRESETS,
  MINECRAFT_TIER_LIST,
  MINECRAFT_TIERS,
} from "../../catalog/data"
import { computeHourlyLabTotalPaise, formatINR } from "../../catalog/pricing"
import type { MinecraftTierId } from "../../catalog/types"
import { apiJson } from "../../lib/auth-client"
import { usePublicLive } from "../../hooks/use-public-live"
import { RouteLink } from "../../router"
import { HourlyDialScene } from "../scenes/hourly-dial-scene"
import { BrandedPlanMedia } from "../ui/branded-plan-media"
import { SlidingPrice } from "../ui/motion-primitives"
import { OrbitalTabs } from "../ui/orbital-tabs"

interface DeploymentLocation {
  id: string
  slug: string
  name: string
  flag: string
  status: string
  selectable: boolean
  publicMessage: string
  priceAdjustType: "none" | "fixed_paise" | "percent"
  priceAdjustValue: number
}

interface DeploymentEgg {
  eggId: number
  nestId: number
  name: string
  nestName: string
  isDefault: boolean
}

interface DeploymentResponse {
  mapped: boolean
  defaultEggId: number | null
  defaultEggName: string | null
  locations: DeploymentLocation[]
  software: DeploymentEgg[]
}

interface HourlyLabPageProps {
  onSelectOrder: (order: OrderSelection) => void
}

export function HourlyLabPage({ onSelectOrder }: HourlyLabPageProps) {
  const [tier, setTier] = React.useState<MinecraftTierId | null>(null)
  const [ramGb, setRamGb] = React.useState<number>(12)
  const [hours, setHours] = React.useState<number>(6)

  const [selectedLocation, setSelectedLocation] = React.useState<HostingLocation | null>(null)
  const [selectedEgg, setSelectedEgg] = React.useState<DeploymentEgg | null>(null)
  const [eggSearch, setEggSearch] = React.useState("")

  const [deployLoading, setDeployLoading] = React.useState(false)
  const [deployOptions, setDeployOptions] = React.useState<DeploymentResponse | null>(null)

  const effectiveTier: MinecraftTierId = tier ?? "standard"
  const tierMeta = MINECRAFT_TIERS[effectiveTier]
  const presets = React.useMemo(
    () => HOURLY_LAB_PRESETS.filter((p) => p.tier === effectiveTier),
    [effectiveTier]
  )

  const matchedPreset = presets.find((p) => p.ramGb === ramGb)
  const currentPlanId = matchedPreset
    ? matchedPreset.id
    : `mc-lab-${effectiveTier}-custom-${ramGb}gb`
  const hourlyRatePerGbPaise = tierMeta.hourlyRatePerGbPaise
  const totalPaise = computeHourlyLabTotalPaise(ramGb, hourlyRatePerGbPaise, hours)
  const perHourPaise = ramGb * hourlyRatePerGbPaise

  const [liveTick, setLiveTick] = React.useState(0)
  usePublicLive(["locations", "mappings", "catalog"], () => setLiveTick((n) => n + 1))

  React.useEffect(() => {
    if (!tier || storefrontApi.isPreviewMode) {
      if (storefrontApi.isPreviewMode && tier) {
        setDeployOptions({
          mapped: false,
          defaultEggId: null,
          defaultEggName: null,
          locations: HOSTING_LOCATIONS.map((name) => ({
            id: name.toLowerCase(),
            slug: name.toLowerCase(),
            name,
            flag: "🇮🇳",
            status: "AVAILABLE",
            selectable: true,
            publicMessage: "",
            priceAdjustType: "none",
            priceAdjustValue: 0,
          })),
          software: [],
        })
      }
      return
    }
    let active = true
    setDeployLoading(true)
    const params = new URLSearchParams({
      productKind: "hourly-lab",
      tier,
      ramGb: String(ramGb),
    })
    void (async () => {
      const res = await apiJson<DeploymentResponse>(
        `/api/public/plans/${encodeURIComponent(currentPlanId)}/deployment?${params.toString()}`
      )
      if (!active) return
      setDeployLoading(false)
      if (res.ok) {
        setDeployOptions(res.data)
        // Clear stale selections if no longer valid for the newly picked tier/RAM
        setSelectedLocation((prev) => {
          if (!prev) return null
          const stillValid = res.data.locations.some(
            (l) => l.selectable && l.name.toLowerCase() === prev.toLowerCase()
          )
          return stillValid ? prev : null
        })
        setSelectedEgg((prev) => {
          if (!prev) return null
          return res.data.software.find((e) => e.eggId === prev.eggId) ?? null
        })
      } else {
        setDeployOptions(null)
      }
    })()
    return () => {
      active = false
    }
  }, [tier, currentPlanId, ramGb, liveTick])

  const clampRam = (val: number) => {
    if (!Number.isFinite(val)) return 1
    return Math.max(1, Math.min(128, Math.round(val)))
  }
  const clampHours = (val: number) => {
    if (!Number.isFinite(val)) return 1
    return Math.max(1, Math.min(24, Math.round(val)))
  }

  const locations = deployOptions?.locations ?? []
  const softwareList = deployOptions?.software ?? []
  const requiresEgg = softwareList.length > 0
  const filteredEggs = React.useMemo(() => {
    const q = eggSearch.trim().toLowerCase()
    if (!q) return softwareList
    return softwareList.filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        e.nestName.toLowerCase().includes(q)
    )
  }, [softwareList, eggSearch])

  const canCheckout =
    Boolean(tier) &&
    Boolean(selectedLocation) &&
    (!requiresEgg || Boolean(selectedEgg))

  const missingSteps: string[] = []
  if (!tier) missingSteps.push("tier")
  if (!selectedLocation) missingSteps.push("location")
  if ((!tier || requiresEgg) && !selectedEgg) missingSteps.push("server software")

  const handleCheckout = () => {
    if (!tier || !selectedLocation) return
    if (requiresEgg && !selectedEgg) return
    onSelectOrder({
      kind: "hourly-lab",
      planId: currentPlanId,
      planName: matchedPreset ? matchedPreset.name : `Custom ${ramGb} GB`,
      tier,
      ramGb,
      hours,
      hourlyRatePerGbPaise,
      location: selectedLocation,
      ...(selectedEgg
        ? {
            eggId: selectedEgg.eggId,
            eggName: selectedEgg.name,
            nestId: selectedEgg.nestId,
            nestName: selectedEgg.nestName,
          }
        : {}),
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
              Pick your tier (Budget, Standard, or Premium), RAM &amp; duration, available location,
              and server software before continuing to checkout.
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
        {/* Left: Required 4-step hourly setup */}
        <div className="space-y-6 lg:col-span-8">
          {/* Step 1: Tier (Budget / Standard / Premium) */}
          <div className="rounded-2xl border border-border bg-card p-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-silver/80">
                1. Choose tier <span className="text-warning">*</span>
              </h2>
              {tier && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-success">
                  <CheckCircle2 className="size-3.5" aria-hidden="true" />
                  {MINECRAFT_TIERS[tier].name} selected
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Select Budget, Standard, or Premium first to load eligible locations and software.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Hourly Lab tier">
              {MINECRAFT_TIER_LIST.map((t) => {
                const selected = tier === t.id
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setTier(t.id)}
                    className={`flex flex-col items-start rounded-xl border p-4 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                      selected
                        ? "border-silver bg-accent text-foreground shadow-[0_0_0_1px_rgba(255,255,255,0.12)]"
                        : "border-border bg-surface-subtle text-foreground hover:border-silver/45"
                    }`}
                  >
                    <span className="text-sm font-semibold">{t.name}</span>
                    <span className="mt-1 font-mono text-xs text-silver tabular-nums">
                      {formatINR(t.hourlyRatePerGbPaise)}/GB/hr
                    </span>
                    <span className="mt-1.5 text-[11px] leading-snug text-muted-foreground">
                      {t.hourlyDescription}
                    </span>
                  </button>
                )
              })}
            </div>

            {tier && (
              <div className="mt-7 border-t border-border pt-6">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-[0.14em] text-silver/80">
                    2. RAM &amp; duration
                  </span>
                  <OrbitalTabs
                    ariaLabel="Switch tier"
                    layoutId="lab-tier-ring"
                    size="sm"
                    value={tier}
                    onChange={setTier}
                    options={MINECRAFT_TIER_LIST.map((t) => ({
                      value: t.id,
                      label: t.name,
                    }))}
                  />
                </div>
                <div className="grid gap-6 sm:grid-cols-2">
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
            )}
          </div>

          {/* Step 2b: 12 Planetary presets (shown once tier picked) */}
          {tier && (
            <div>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-silver/80">
                  Planetary presets
                </h2>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {tierMeta.name} rate: {formatINR(hourlyRatePerGbPaise)}/GB/hr
                </span>
              </div>

              <div className="mt-3 grid gap-3 sm:grid-cols-2 md:grid-cols-3">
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
          )}

          {/* Step 3: Available Location */}
          <div className={`rounded-2xl border border-border bg-card p-6 ${!tier ? "opacity-60" : ""}`}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-silver/80">
                <MapPin className="size-3.5" aria-hidden="true" />
                {tier ? "3" : "2"}. Select location <span className="text-warning">*</span>
              </h2>
              {selectedLocation && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-success">
                  <CheckCircle2 className="size-3.5" aria-hidden="true" />
                  {selectedLocation}
                </span>
              )}
            </div>
            {!tier ? (
              <p className="mt-2 text-xs text-muted-foreground">
                Select a tier above to see available locations.
              </p>
            ) : deployLoading ? (
              <div className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                Loading eligible locations...
              </div>
            ) : locations.length === 0 ? (
              <p className="mt-2 text-xs text-warning">
                No locations are currently available for this hourly configuration.
              </p>
            ) : (
              <div className="mt-4 grid gap-2.5 sm:grid-cols-3" role="radiogroup" aria-label="Hourly Lab location">
                {locations.map((loc) => {
                  const selected = selectedLocation?.toLowerCase() === loc.name.toLowerCase()
                  return (
                    <button
                      key={loc.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={!loc.selectable}
                      onClick={() => setSelectedLocation(loc.name as HostingLocation)}
                      className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition-colors ${
                        selected
                          ? "border-silver bg-accent text-foreground"
                          : loc.selectable
                            ? "border-border bg-surface-subtle text-foreground hover:border-silver/45"
                            : "cursor-not-allowed border-border/60 bg-surface-subtle/50 text-muted-foreground opacity-70"
                      }`}
                    >
                      <span className="text-sm font-semibold">
                        <span className="mr-1.5" aria-hidden="true">{loc.flag}</span>
                        {loc.name}
                      </span>
                      <span
                        className={`mt-1 text-[10px] font-semibold uppercase tracking-wider ${
                          loc.selectable ? "text-success" : "text-warning"
                        }`}
                      >
                        {loc.selectable ? "Available" : loc.status.replaceAll("_", " ")}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {/* Step 4: Available Server Software (Egg) */}
          <div className={`rounded-2xl border border-border bg-card p-6 ${!tier ? "opacity-60" : ""}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-silver/80">
                <Cpu className="size-3.5" aria-hidden="true" />
                {tier ? "4" : "3"}. Select server software (Egg) <span className="text-warning">*</span>
              </h2>
              {selectedEgg && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-success">
                  <CheckCircle2 className="size-3.5" aria-hidden="true" />
                  {selectedEgg.name}
                </span>
              )}
            </div>
            {!tier ? (
              <p className="mt-2 text-xs text-muted-foreground">
                Select a tier above to see available server software.
              </p>
            ) : deployLoading ? (
              <div className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                Loading compatible eggs...
              </div>
            ) : softwareList.length === 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">
                Default Minecraft software will be configured by support during provisioning.
              </p>
            ) : (
              <>
                {softwareList.length > 6 && (
                  <div className="relative mt-3">
                    <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                    <input
                      type="text"
                      value={eggSearch}
                      onChange={(e) => setEggSearch(e.target.value)}
                      placeholder="Search software..."
                      className="h-9 w-full rounded-lg border border-input bg-background pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground/70 focus-visible:outline-2 focus-visible:outline-ring"
                    />
                  </div>
                )}
                <div className="mt-4 grid gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="Server software egg">
                  {filteredEggs.map((egg) => {
                    const selected = selectedEgg?.eggId === egg.eggId
                    return (
                      <button
                        key={egg.eggId}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setSelectedEgg(egg)}
                        className={`flex items-center justify-between gap-2 rounded-xl border p-3.5 text-left transition-colors ${
                          selected
                            ? "border-silver bg-accent text-foreground"
                            : "border-border bg-surface-subtle text-foreground hover:border-silver/45"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold">{egg.name}</div>
                          {egg.nestName && (
                            <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                              {egg.nestName}
                            </div>
                          )}
                        </div>
                        {egg.isDefault && (
                          <span className="shrink-0 rounded-full border border-silver/30 bg-background px-2 py-0.5 text-[10px] font-medium text-silver">
                            Recommended
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Right: Sticky animated circular duration dial + summary */}
        <aside className="lg:col-span-4">
          <div className="sticky top-24 rounded-2xl border border-silver/25 bg-card p-6">
            <div className="text-xs font-semibold uppercase tracking-[0.14em] text-silver/80">
              {tier ? `${tierMeta.name} Lab Session` : "Hourly Lab Setup"}
            </div>
            <p className="mt-1 font-mono text-xs text-muted-foreground tabular-nums">
              {ramGb} GB RAM · {hours} {hours === 1 ? "hour" : "hours"} ·{" "}
              {tier ? `${formatINR(totalPaise)} total` : "Select tier"}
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
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">Tier</dt>
                <dd className={tier ? "font-medium text-foreground" : "text-warning"}>
                  {tier ? tierMeta.name : "Required"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">Preset</dt>
                <dd className="text-foreground">
                  {matchedPreset ? matchedPreset.name : "Custom RAM"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">Location</dt>
                <dd className={selectedLocation ? "text-foreground" : "text-warning"}>
                  {selectedLocation ?? "Required"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">Software</dt>
                <dd className={`truncate max-w-[160px] ${selectedEgg ? "text-foreground" : !tier || requiresEgg ? "text-warning" : "text-muted-foreground"}`}>
                  {selectedEgg ? selectedEgg.name : !tier || requiresEgg ? "Required" : "Default"}
                </dd>
              </div>
              {tier && (
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted-foreground">Hourly rate</dt>
                  <dd className="font-mono text-foreground tabular-nums">
                    {formatINR(hourlyRatePerGbPaise)}/GB ({formatINR(perHourPaise)}/hr)
                  </dd>
                </div>
              )}
            </dl>

            <div className="mt-4 flex items-baseline justify-between gap-2 border-t border-border pt-4">
              <span className="text-sm text-muted-foreground">Total</span>
              <SlidingPrice
                value={tier ? formatINR(totalPaise) : "—"}
                className="font-[family-name:var(--font-display)] text-3xl font-semibold text-foreground"
              />
            </div>

            {!canCheckout && (
              <p className="mt-3 text-center text-xs text-warning">
                Select {missingSteps.join(", ")} to continue.
              </p>
            )}

            <button
              type="button"
              onClick={handleCheckout}
              disabled={!canCheckout}
              className="mt-4 inline-flex min-h-12 w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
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
