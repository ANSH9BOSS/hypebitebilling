import { ArrowLeft, ArrowRight, Check, Search } from "lucide-react"
import { motion } from "motion/react"
import * as React from "react"
import type { OrderSelection } from "../../api"
import { getGameArtwork } from "../../catalog/assets"
import {
  GAME_CATALOG,
  GAME_SHARED_PERKS,
  HOSTING_LOCATIONS,
} from "../../catalog/data"
import { formatINR } from "../../catalog/pricing"
import type { BillingCycle, GameCategory, GamePlan } from "../../catalog/types"
import { RouteLink } from "../../router"
import { GameGenreEmblem } from "../scenes/game-genre-emblem"
import { BrandedPlanMedia } from "../ui/branded-plan-media"
import { HB_SPRING } from "../ui/motion-primitives"
import { PrismPricingMonoliths, type PricingTier } from "../ui/prism-monolith-pricing"

type CategoryFilter = "All" | GameCategory

const CATEGORY_FILTERS: Array<{ value: CategoryFilter; label: string }> = [
  { value: "All", label: "All games" },
  { value: "Sandbox", label: "Sandbox" },
  { value: "Survival", label: "Survival" },
  { value: "Roleplay", label: "Roleplay" },
  { value: "Action", label: "Action" },
  { value: "Factory", label: "Factory" },
  { value: "Sci-Fi", label: "Sci-Fi" },
]

function cyclePaise(monthlyPaise: number, cycle: BillingCycle): number {
  if (cycle === "weekly") return Math.round(monthlyPaise / 4)
  if (cycle === "yearly") return monthlyPaise * 12
  return monthlyPaise
}

export function GamesDirectoryPage() {
  const [query, setQuery] = React.useState("")
  const [category, setCategory] = React.useState<CategoryFilter>("All")

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    return GAME_CATALOG.filter((game) => {
      const catOk = category === "All" || game.category === category
      const textOk =
        !q ||
        game.name.toLowerCase().includes(q) ||
        game.category.toLowerCase().includes(q) ||
        game.tagline.toLowerCase().includes(q)
      return catOk && textOk
    })
  }, [query, category])

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
      <section className="rounded-2xl border border-border bg-card p-6 sm:p-8 lg:p-10">
        <div className="text-xs font-semibold uppercase tracking-[0.14em] text-silver/75">
          Game Servers · {HOSTING_LOCATIONS.join(" · ")}
        </div>
        <h1 className="mt-2 text-3xl font-semibold tracking-[-0.025em] text-foreground sm:text-4xl">
          15 game titles, 91 plans from ₹99/month
        </h1>
        <p className="mt-2.5 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          Filter by genre or search by game name. Every plan includes 5x cloud backups, 5x
          additional ports, DDoS protection, automatic restarts, and compatible mod support.
        </p>
      </section>

      {/* Genre filter buttons with original animated SVG emblems */}
      <div className="mt-8 flex flex-col gap-4 border-b border-border pb-6 lg:flex-row lg:items-center lg:justify-between">
        <div
          role="tablist"
          aria-label="Filter games by genre"
          className="flex flex-wrap items-center gap-1.5"
        >
          {CATEGORY_FILTERS.map((item) => {
            const active = category === item.value
            return (
              <button
                key={item.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setCategory(item.value)}
                className={`relative inline-flex min-h-10 items-center gap-2 whitespace-nowrap shrink-0 rounded-xl border px-3.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                  active
                    ? "border-foreground text-primary-foreground"
                    : "border-border bg-card text-muted-foreground hover:border-silver/40 hover:text-foreground"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="games-genre-pill"
                    transition={HB_SPRING}
                    className="absolute inset-0 rounded-[11px] bg-foreground"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10 inline-flex items-center gap-1.5">
                  <GameGenreEmblem
                    key={`${item.value}-${active ? "on" : "off"}`}
                    category={item.value}
                    active={active}
                    className="size-3.5"
                  />
                  <span>{item.label}</span>
                </span>
              </button>
            )
          })}
        </div>

        <div className="relative w-full lg:w-72">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search games (e.g. Rust)"
            aria-label="Search games"
            className="h-10 w-full rounded-xl border border-input bg-card pl-10 pr-4 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="mt-10 rounded-2xl border border-border bg-card p-10 text-center">
          <p className="text-base font-medium text-foreground">No matching games found</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Clear your search or choose another genre.
          </p>
          <button
            type="button"
            onClick={() => {
              setQuery("")
              setCategory("All")
            }}
            className="mt-4 inline-flex min-h-10 items-center rounded-xl border border-border bg-background px-4 text-sm font-medium text-foreground hover:border-silver/45"
          >
            Show all games
          </button>
        </div>
      ) : (
        <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((game) => {
            const art = getGameArtwork(game.slug, game.category)
            return (
              <RouteLink
                key={game.slug}
                to={game.route}
                className="group flex flex-col overflow-hidden rounded-2xl border border-border bg-card transition-colors hover:border-steel focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <BrandedPlanMedia
                  src={art.src}
                  alt={art.alt}
                  width={640}
                  height={360}
                  loading="lazy"
                  hoverZoom
                  className="aspect-[16/9] w-full bg-surface-subtle"
                  logoSizeClassName="h-[62%] max-h-32 w-auto"
                />
                <div className="flex flex-1 flex-col p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-medium text-muted-foreground">
                        {game.category} · {game.plans.length} plans
                      </p>
                      <h2 className="mt-0.5 text-lg font-semibold tracking-[-0.02em] text-foreground">
                        {game.name}
                      </h2>
                    </div>
                    <div className="text-right">
                      <span className="text-[11px] text-muted-foreground">From</span>
                      <div className="font-[family-name:var(--font-display)] text-lg font-semibold text-foreground tabular-nums">
                        {formatINR(game.startingPaise)}
                        <span className="text-xs font-normal text-muted-foreground">/mo</span>
                      </div>
                    </div>
                  </div>

                  <p className="mt-3 flex-1 text-sm leading-relaxed text-muted-foreground">
                    {game.summary}
                  </p>

                  <div className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-foreground">
                    <span>View {game.name} plans</span>
                    <ArrowRight
                      className="size-4 transition-transform group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
                  </div>
                </div>
              </RouteLink>
            )
          })}
        </div>
      )}
    </div>
  )
}

interface GameDetailPageProps {
  slug: string
  onSelectOrder: (order: OrderSelection) => void
}

export function GameDetailPage({ slug, onSelectOrder }: GameDetailPageProps) {
  const [cycle, setCycle] = React.useState<BillingCycle>("monthly")
  const game = GAME_CATALOG.find((g) => g.slug === slug)
  const [selectedPlanId, setSelectedPlanId] = React.useState<string>("")

  React.useEffect(() => {
    if (!game) return
    const popular = game.plans.find((p) => p.popular) ?? game.plans[0]
    setSelectedPlanId(popular?.id ?? "")
  }, [game?.slug])

  const monolithTiers = React.useMemo<PricingTier[]>(() => {
    if (!game) return []
    return game.plans.map((plan) => {
      const features = [
        `${plan.ramGb} GB RAM`,
        `${plan.cpuPercent}% CPU`,
        `${plan.storageGb} GB NVMe Storage`,
        `${plan.backups} backups · ${plan.ports} ports`,
      ]
      if (plan.databases !== undefined) {
        features.push(`${plan.databases} databases`)
      }
      return {
        id: plan.id,
        eyebrow: game.name,
        name: plan.name,
        badge: plan.popular ? "Popular" : undefined,
        highlighted: Boolean(plan.popular),
        prices: {
          weekly: formatINR(cyclePaise(plan.monthlyPaise, "weekly")),
          monthly: formatINR(plan.monthlyPaise),
          yearly: formatINR(cyclePaise(plan.monthlyPaise, "yearly")),
        },
        priceSummary: `${formatINR(cyclePaise(plan.monthlyPaise, "weekly"))}/wk · ${formatINR(plan.monthlyPaise)}/mo · ${formatINR(cyclePaise(plan.monthlyPaise, "yearly"))}/yr`,
        ctaLabel: `Select ${plan.name}`,
        features,
      }
    })
  }, [game])

  if (!game) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-16 text-center sm:px-6 lg:px-8">
        <h1 className="text-2xl font-semibold text-foreground">Game not found</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          That game route is not in the HypeBite catalog.
        </p>
        <RouteLink
          to="/games"
          className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          <span>Back to all games</span>
        </RouteLink>
      </div>
    )
  }

  const handleCheckout = (plan: GamePlan) => {
    setSelectedPlanId(plan.id)
    onSelectOrder({
      kind: "game",
      planId: plan.id,
      gameSlug: game.slug,
      gameName: game.name,
      planName: plan.name,
      ramGb: plan.ramGb,
      cpuPercent: plan.cpuPercent,
      storageGb: plan.storageGb,
      cycle,
      sourceRoute: game.route,
      unitPricePaise: cyclePaise(plan.monthlyPaise, cycle),
    })
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
      <RouteLink
        to="/games"
        className="mb-6 inline-flex min-h-9 items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        <span>All games</span>
      </RouteLink>

      <section className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="grid items-center gap-6 p-6 sm:p-8 lg:grid-cols-12 lg:p-10">
          <div className="lg:col-span-7">
            <p className="text-xs font-medium text-muted-foreground">
              {game.category} · {HOSTING_LOCATIONS.join(", ")}
            </p>
            <h1 className="mt-1.5 text-3xl font-semibold tracking-[-0.025em] text-foreground sm:text-4xl">
              {game.name} hosting from {formatINR(game.startingPaise)}/month
            </h1>
            <p className="mt-2.5 max-w-xl text-sm leading-relaxed text-muted-foreground">
              {game.summary}
            </p>
          </div>
          <div className="overflow-hidden rounded-xl border border-border bg-surface-subtle lg:col-span-5">
            <BrandedPlanMedia
              src={getGameArtwork(game.slug, game.category).src}
              alt={getGameArtwork(game.slug, game.category).alt}
              width={960}
              height={540}
              className="aspect-[16/9] w-full"
              logoSizeClassName="h-[60%] max-h-36 w-auto"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border px-6 py-4 text-xs text-muted-foreground sm:px-8 lg:px-10">
          <span className="font-semibold text-foreground">Included:</span>
          {GAME_SHARED_PERKS.map((perk) => (
            <span key={perk} className="inline-flex items-center gap-1.5">
              <Check className="size-3.5 text-steel" aria-hidden="true" />
              <span>{perk}</span>
            </span>
          ))}
        </div>
      </section>

      <div className="mt-8">
        <PrismPricingMonoliths
          columns={3}
          tiers={monolithTiers}
          billing={cycle}
          onBillingChange={setCycle}
          selectedId={selectedPlanId}
          onHighlightTier={(t) => setSelectedPlanId(t.id)}
          onSelectTier={(t) => {
            const plan = game.plans.find((p) => p.id === t.id)
            if (plan) handleCheckout(plan)
          }}
        />
      </div>
    </div>
  )
}
