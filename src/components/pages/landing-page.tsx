import { ArrowRight, ArrowUpRight } from "lucide-react"
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
} from "motion/react"
import * as React from "react"
import { STUDIO_SCENES, getGameArtwork } from "../../catalog/assets"
import {
  DISCORD_BOT_PLANS,
  GAME_CATALOG,
  HOSTING_LOCATIONS,
  MINECRAFT_TIER_LIST,
  MINECRAFT_TIERS,
  OFFICIAL_LINKS,
  VPS_PLATFORMS,
} from "../../catalog/data"
import { computeHourlyLabTotalPaise, formatINR } from "../../catalog/pricing"
import type { MinecraftTierId } from "../../catalog/types"
import { RouteLink } from "../../router"
import { usePublicLive } from "../../hooks/use-public-live"
import { useTheme } from "../../theme"
import { DiscordIcon } from "../brand"
import { HeatmapLogo } from "../ui/heatmap-logo"
import { HB_EASE } from "../ui/motion-primitives"
import { HomepageAnnouncementsSection } from "./announcements-public-page"

interface LandingPageProps {
  isSignedIn: boolean
}

interface StoryChapter {
  id: string
  index: string
  label: string
  title: string
  detail: string
  priceHint: string
  image: string
  alt: string
  route: string
  cta: string
  secondaryHref?: string
  secondaryLabel?: string
}

const GAME_STORY_ART = getGameArtwork("hytale", "Sandbox")

const STORY_CHAPTERS: StoryChapter[] = [
  {
    id: "story-minecraft",
    index: "01",
    label: "Minecraft",
    title: "Minecraft Hosting",
    detail:
      "12 planetary RAM sizes from Pluto (2 GB) to Quasar (64 GB) across Budget, Standard, and Premium tiers with weekly, monthly, or yearly billing.",
    priceHint: `From ${formatINR(MINECRAFT_TIERS.budget.ratePerGbMonthlyPaise * 2)}/mo`,
    image: STUDIO_SCENES.minecraftWorld,
    alt: "Isometric voxel landscape with mossy stone cliffs, clear water, and an integrated graphite server unit",
    route: "/minecraft/budget",
    cta: "Explore Minecraft plans",
  },
  {
    id: "story-games",
    index: "02",
    label: "Game Servers",
    title: "Game Servers",
    detail: `${GAME_CATALOG.length} multiplayer titles and 91 plans—including Rust, Palworld, FiveM, Valheim, and Satisfactory—with 5x cloud backups, 5x ports, DDoS protection, and mod support.`,
    priceHint: `From ${formatINR(Math.min(...GAME_CATALOG.map((g) => g.startingPaise)))}/mo`,
    image: GAME_STORY_ART.src,
    alt: GAME_STORY_ART.alt,
    route: "/games",
    cta: "Browse all 15 games",
  },
  {
    id: "story-bots",
    index: "03",
    label: "Discord Bots",
    title: "Discord Bot Hosting",
    detail:
      "Four fixed plans (Starter, Coder, Developer, High) with NVMe storage, high-frequency CPU allocation, databases, backups, and 1 extra port.",
    priceHint: `From ${formatINR(Math.min(...DISCORD_BOT_PLANS.map((p) => p.monthlyPaise)))}/mo`,
    image: STUDIO_SCENES.discordBots,
    alt: "Compact compute board inside a dark aluminum mini enclosure with bare brushed heatsink and silver PCB traces",
    route: "/discord-bots",
    cta: "View bot plans",
  },
  {
    id: "story-vps",
    index: "04",
    label: "VPS & VDS",
    title: "VPS and Custom VDS",
    detail: `Intel, AMD, and AMD Ryzen VPS platforms with a 99.9% uptime SLA across ${HOSTING_LOCATIONS.join(", ")}, plus custom dedicated VDS scoped directly on Discord.`,
    priceHint: `From ${formatINR(Math.min(...VPS_PLATFORMS.map((p) => p.startingPaise)))}/mo`,
    image: STUDIO_SCENES.vpsModule,
    alt: "Rack-mounted server partially pulled out on telescopic brushed-steel rails under cool neutral light",
    route: "/vps",
    cta: "Compare VPS platforms",
    secondaryHref: OFFICIAL_LINKS.vdsDiscordOrder,
    secondaryLabel: "Ask about Custom VDS",
  },
]

const LAB_RAM_OPTIONS = [4, 8, 12, 16, 24]

/**
 * Single animated SVG duration arc tied directly to the selected hour count (1–24).
 */
function LabDurationArc({
  hours,
  ramGb,
  totalPaise,
  ratePerGbPaise,
}: {
  hours: number
  ramGb: number
  totalPaise: number
  ratePerGbPaise: number
}) {
  const reduced = useReducedMotion()
  const radius = 84
  const circumference = 2 * Math.PI * radius
  const progress = Math.max(0.04, Math.min(1, hours / 24))
  const dashOffset = circumference * (1 - progress)

  return (
    <div className="relative mx-auto flex size-52 items-center justify-center sm:size-56">
      <svg
        viewBox="0 0 200 200"
        className="size-full -rotate-90"
        aria-hidden="true"
      >
        <circle
          cx="100"
          cy="100"
          r={radius}
          fill="none"
          stroke="var(--border)"
          strokeWidth="6"
        />
        <motion.circle
          cx="100"
          cy="100"
          r={radius}
          fill="none"
          stroke="var(--foreground)"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={circumference}
          initial={false}
          animate={{ strokeDashoffset: dashOffset }}
          transition={
            reduced ? { duration: 0 } : { duration: 0.35, ease: HB_EASE }
          }
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground tabular-nums">
          {ramGb} GB · {formatINR(ratePerGbPaise)}/GB/hr
        </span>
        <span className="mt-1 font-[family-name:var(--font-display)] text-4xl font-semibold tracking-[-0.03em] text-foreground tabular-nums">
          {hours}
          <span className="ml-1 text-base font-medium text-muted-foreground">
            {hours === 1 ? "hr" : "hrs"}
          </span>
        </span>
        <span className="mt-1.5 font-mono text-sm font-semibold text-foreground tabular-nums">
          {formatINR(totalPaise)} total
        </span>
      </div>
    </div>
  )
}

export function LandingPage({ isSignedIn }: LandingPageProps) {
  const { resolved: theme } = useTheme()
  const reduced = useReducedMotion()

  // Section 1 -> Section 2 scroll choreography (native scroll, zero pinning)
  const heroRef = React.useRef<HTMLElement | null>(null)
  const { scrollYProgress: heroProgress } = useScroll({
    target: heroRef,
    offset: ["start start", "end start"],
  })
  const logoScrollOpacity = useTransform(heroProgress, [0, 0.72, 1], [1, 0.55, 0.12])
  const logoScrollY = useTransform(heroProgress, [0, 1], [0, 28])
  const orbitalPathProgress = useTransform(heroProgress, [0, 0.85], [0.22, 1])

  // Section 2 sticky visual tracker via IntersectionObserver
  const [activeChapterId, setActiveChapterId] = React.useState<string>(STORY_CHAPTERS[0].id)
  const chapterRefs = React.useRef<Record<string, HTMLElement | null>>({})

  React.useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)
        const topEntry = visible[0]
        if (topEntry) {
          setActiveChapterId(topEntry.target.id)
        }
      },
      {
        rootMargin: "-28% 0px -38% 0px",
        threshold: [0.15, 0.4, 0.65],
      }
    )

    for (const chapter of STORY_CHAPTERS) {
      const node = chapterRefs.current[chapter.id]
      if (node) observer.observe(node)
    }

    return () => observer.disconnect()
  }, [])

  const activeChapter =
    STORY_CHAPTERS.find((chapter) => chapter.id === activeChapterId) ?? STORY_CHAPTERS[0]

  // Section 3 interactive Hourly Testing Lab preview state
  const [labTier, setLabTier] = React.useState<MinecraftTierId>("standard")
  const [labRamGb, setLabRamGb] = React.useState<number>(12)
  const [labHours, setLabHours] = React.useState<number>(6)
  const [liveHero, setLiveHero] = React.useState<{
    hero_headline?: string
    hero_subcopy?: string
    primary_cta_label?: string
    primary_cta_href?: string
    homepage_banner_text?: string
  } | null>(null)

  const [liveMinPrices, setLiveMinPrices] = React.useState<{
    bot?: number
    game?: number
    vps?: number
    mcBudget?: number
    mcStandard?: number
    mcPremium?: number
  }>({})

  const loadLivePrices = React.useCallback(() => {
    void fetch("/api/catalog/plans")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { items?: Array<{ product_kind: string; tier?: string | null; monthly_paise?: number | null }> } | null) => {
        const items = d?.items ?? []
        const minFor = (fn: (i: { product_kind: string; tier?: string | null; monthly_paise?: number | null }) => boolean) => {
          const vals = items.filter(fn).map((i) => Number(i.monthly_paise)).filter((v) => Number.isFinite(v) && v > 0)
          return vals.length ? Math.min(...vals) : undefined
        }
        setLiveMinPrices({
          bot: minFor((i) => i.product_kind === "discord-bot"),
          game: minFor((i) => i.product_kind === "game"),
          vps: minFor((i) => i.product_kind === "vps"),
          mcBudget: minFor((i) => i.product_kind === "minecraft" && i.tier === "budget"),
          mcStandard: minFor((i) => i.product_kind === "minecraft" && i.tier === "standard"),
          mcPremium: minFor((i) => i.product_kind === "minecraft" && i.tier === "premium"),
        })
      })
      .catch(() => undefined)
  }, [])

  React.useEffect(() => {
    loadLivePrices()
  }, [loadLivePrices])
  usePublicLive(["catalog"], loadLivePrices)

  const loadLiveHero = React.useCallback(() => {
    void fetch("/api/public/hero")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { hero?: typeof liveHero } | null) => {
        if (d?.hero?.hero_headline) setLiveHero(d.hero)
      })
      .catch(() => {})
  }, [])
  React.useEffect(() => {
    loadLiveHero()
  }, [loadLiveHero])
  usePublicLive(["hero", "sections", "settings"], loadLiveHero)

  const labTierMeta = MINECRAFT_TIERS[labTier]
  const labTotalPaise = computeHourlyLabTotalPaise(
    labRamGb,
    labTierMeta.hourlyRatePerGbPaise,
    labHours
  )

  return (
    <div className="text-foreground">
      {/* Section 1 — The Mark (Heatmap Logo Hero) */}
      <section
        id="the-mark"
        ref={heroRef}
        className="relative overflow-x-clip border-b border-border"
      >
        <div className="mx-auto grid max-w-7xl items-center gap-8 px-4 pb-10 pt-10 sm:px-6 sm:pb-14 sm:pt-14 lg:min-h-[min(78vh,740px)] lg:grid-cols-12 lg:gap-10 lg:px-8 lg:py-16">
          {/* Copy column — heading & actions usable from the very first frame */}
          <div className="relative z-10 lg:col-span-6">
            <p className="font-mono text-xs uppercase tracking-[0.16em] text-muted-foreground">
              {liveHero?.homepage_banner_text || HOSTING_LOCATIONS.join(" · ")}
            </p>
            <h1 className="mt-4 font-[family-name:var(--font-display)] text-4xl font-semibold leading-[1.04] tracking-[-0.035em] text-foreground sm:text-5xl lg:text-[4rem]">
              {liveHero?.hero_headline || "HypeBite Hosting"}
            </h1>
            <p className="mt-4 max-w-md text-base leading-relaxed text-muted-foreground sm:text-lg">
              {liveHero?.hero_subcopy || "Minecraft, game servers, Discord bots, and VPS hosting."}
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <a
                href={liveHero?.primary_cta_href || "#choose-hosting"}
                className="inline-flex min-h-12 items-center gap-2 whitespace-nowrap rounded-xl bg-primary px-6 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <span>{liveHero?.primary_cta_label || "Browse hosting"}</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </a>
              <RouteLink
                to={isSignedIn ? "/dashboard" : "/auth"}
                className="inline-flex min-h-12 items-center whitespace-nowrap rounded-xl border border-border bg-card px-5 text-sm font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {isSignedIn ? "Open billing" : "Sign in"}
              </RouteLink>
            </div>

            <nav
              aria-label="Homepage sections"
              className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-muted-foreground"
            >
              <a
                href="#choose-hosting"
                className="transition-colors hover:text-foreground hover:underline hover:underline-offset-4"
              >
                Choose hosting
              </a>
              <a
                href="#hourly-lab"
                className="transition-colors hover:text-foreground hover:underline hover:underline-offset-4"
              >
                Hourly Lab
              </a>
              <a
                href="#browse-plans"
                className="transition-colors hover:text-foreground hover:underline hover:underline-offset-4"
              >
                Plan directory
              </a>
            </nav>
          </div>

          {/* Heatmap Logo column — centered beneath actions on mobile, dominant right centerpiece on desktop */}
          <motion.div
            style={
              reduced
                ? undefined
                : { opacity: logoScrollOpacity, y: logoScrollY }
            }
            className="relative flex items-center justify-center lg:col-span-6"
          >
            <HeatmapLogo
              image="/assets/hypebite-mask.png"
              theme={theme}
              alt="HypeBite Hosting metallic orbital logo"
              scale={0.74}
              className="w-[min(86vw,340px)] sm:w-[400px] lg:w-[480px] xl:w-[540px]"
            />
          </motion.div>
        </div>

        {/* Separate sweeping orbital SVG path leading naturally into Section 2 */}
        <div className="pointer-events-none relative -mt-4 h-16 w-full overflow-hidden sm:h-24">
          <svg
            viewBox="0 0 1440 120"
            preserveAspectRatio="none"
            className="h-full w-full"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M 1080 0 C 980 68, 690 92, 420 96 C 230 98, 110 106, 0 120"
              stroke="var(--border)"
              strokeWidth="1"
            />
            <motion.path
              d="M 1080 0 C 980 68, 690 92, 420 96 C 230 98, 110 106, 0 120"
              stroke="var(--steel)"
              strokeWidth="1.5"
              strokeLinecap="round"
              style={reduced ? { pathLength: 1 } : { pathLength: orbitalPathProgress }}
            />
          </svg>
        </div>
      </section>

      {/* Section 2 — Choose your hosting (desktop sticky visual + normal scrolling story) */}
      <section
        id="choose-hosting"
        className="scroll-mt-14 border-b border-border py-16 sm:py-24"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col justify-between gap-4 border-b border-border pb-8 sm:flex-row sm:items-end">
            <div>
              <p className="font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">
                02 · Choose your hosting
              </p>
              <h2 className="mt-2 font-[family-name:var(--font-display)] text-3xl font-semibold tracking-[-0.025em] text-foreground sm:text-4xl">
                Built for every workload you run
              </h2>
            </div>

            <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
              {STORY_CHAPTERS.map((chapter) => {
                const isActive = activeChapter.id === chapter.id
                return (
                  <a
                    key={chapter.id}
                    href={`#${chapter.id}`}
                    onClick={() => setActiveChapterId(chapter.id)}
                    className={`transition-colors hover:text-foreground ${
                      isActive ? "font-semibold text-foreground underline underline-offset-4" : ""
                    }`}
                  >
                    {chapter.label}
                  </a>
                )
              })}
            </div>
          </div>

          <div className="mt-10 grid gap-10 lg:mt-14 lg:grid-cols-12 lg:gap-14">
            {/* Desktop sticky visual panel */}
            <div className="hidden lg:col-span-6 lg:block">
              <div className="sticky top-24">
                <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl border border-border bg-[#0b0b0e]">
                  <AnimatePresence mode="wait">
                    <motion.img
                      key={activeChapter.id}
                      src={activeChapter.image}
                      alt={activeChapter.alt}
                      width={960}
                      height={720}
                      initial={reduced ? { opacity: 1 } : { opacity: 0.25, scale: 1.03 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={reduced ? { opacity: 0 } : { opacity: 0.2, scale: 0.99 }}
                      transition={{ duration: reduced ? 0 : 0.34, ease: HB_EASE }}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover object-center"
                    />
                  </AnimatePresence>
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black/75 via-black/30 to-transparent"
                  />
                  <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-4 p-6 text-white">
                    <div>
                      <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-white/75">
                        {activeChapter.index} · {activeChapter.label}
                      </p>
                      <p className="mt-1 font-[family-name:var(--font-display)] text-xl font-semibold tracking-[-0.02em]">
                        {activeChapter.title}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-sm font-semibold tabular-nums text-white/95">
                      {activeChapter.priceHint}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Scrolling narrative steps (inline image on phone/tablet, clean text flow on desktop) */}
            <div className="divide-y divide-border lg:col-span-6 lg:divide-y-0 lg:space-y-6">
              {STORY_CHAPTERS.map((chapter) => {
                const isActive = activeChapter.id === chapter.id
                return (
                  <article
                    key={chapter.id}
                    id={chapter.id}
                    ref={(el) => {
                      chapterRefs.current[chapter.id] = el
                    }}
                    className={`scroll-mt-24 py-10 first:pt-2 last:pb-2 lg:flex lg:min-h-[38vh] lg:flex-col lg:justify-center lg:rounded-2xl lg:border lg:px-8 lg:py-10 lg:backdrop-blur-md lg:transition-colors ${
                      isActive
                        ? "lg:border-steel/60 lg:bg-card/90"
                        : "lg:border-border/70 lg:bg-background/55 lg:hover:border-border"
                    }`}
                  >
                    {/* Inline artwork on phones and tablets — no pinned viewport */}
                    <div className="mb-6 overflow-hidden rounded-xl border border-border bg-[#0b0b0e] lg:hidden">
                      <img
                        src={chapter.image}
                        alt={chapter.alt}
                        width={960}
                        height={600}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="aspect-[16/10] w-full object-cover object-center"
                      />
                    </div>

                    <div className="flex items-baseline justify-between gap-4">
                      <span className="font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">
                        {chapter.index} · {chapter.label}
                      </span>
                      <span className="font-mono text-xs font-semibold text-foreground tabular-nums">
                        {chapter.priceHint}
                      </span>
                    </div>

                    <h3 className="mt-3 font-[family-name:var(--font-display)] text-2xl font-semibold tracking-[-0.02em] text-foreground sm:text-3xl">
                      {chapter.title}
                    </h3>

                    <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">
                      {chapter.detail}
                    </p>

                    <div className="mt-6 flex flex-wrap items-center gap-4">
                      <RouteLink
                        to={chapter.route}
                        className="inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-xl bg-primary px-5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >
                        <span>{chapter.cta}</span>
                        <ArrowRight className="size-4" aria-hidden="true" />
                      </RouteLink>
                      {chapter.secondaryHref && chapter.secondaryLabel && (
                        <a
                          href={chapter.secondaryHref}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap text-sm font-medium text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground"
                        >
                          <DiscordIcon className="size-4 text-discord" />
                          <span>{chapter.secondaryLabel}</span>
                          <ArrowUpRight className="size-3.5 opacity-70" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Section 3 — Try Minecraft by the hour */}
      <section
        id="hourly-lab"
        className="scroll-mt-14 border-b border-border py-16 sm:py-24"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid items-center gap-10 lg:grid-cols-12 lg:gap-12">
            {/* Left: Testing Lab artwork + concise intro */}
            <div className="lg:col-span-6">
              <p className="font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">
                03 · Hourly Testing Lab
              </p>
              <h2 className="mt-2 font-[family-name:var(--font-display)] text-3xl font-semibold tracking-[-0.025em] text-foreground sm:text-4xl">
                Try Minecraft by the hour
              </h2>
              <p className="mt-3 max-w-lg text-sm leading-relaxed text-muted-foreground sm:text-base">
                Spin up a test world for 1 to 24 hours across Budget (₹1/GB/hr), Standard
                (₹2/GB/hr), or Premium (₹3/GB/hr). Full configurator supports 1 to 128 GB RAM.
              </p>

              <div className="mt-7 overflow-hidden rounded-2xl border border-border bg-surface-subtle">
                <img
                  src={STUDIO_SCENES.hourlyLab}
                  alt="Voxel test terrain model on a workbench beside a compact brushed-graphite server and terrain samples"
                  width={960}
                  height={540}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="aspect-[16/9] w-full object-cover object-center"
                />
              </div>
            </div>

            {/* Right: Interactive duration arc & live catalog pricing */}
            <div className="rounded-2xl border border-border bg-card p-6 sm:p-8 lg:col-span-6">
              <LabDurationArc
                hours={labHours}
                ramGb={labRamGb}
                totalPaise={labTotalPaise}
                ratePerGbPaise={labTierMeta.hourlyRatePerGbPaise}
              />

              {/* Tier selector */}
              <div className="mt-6">
                <span className="block text-xs font-medium text-muted-foreground">Tier</span>
                <div
                  role="group"
                  aria-label="Hourly Lab tier"
                  className="mt-2 grid grid-cols-3 gap-2"
                >
                  {MINECRAFT_TIER_LIST.map((t) => {
                    const active = labTier === t.id
                    return (
                      <button
                        key={t.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setLabTier(t.id)}
                        className={`min-h-10 rounded-lg border px-2.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                          active
                            ? "border-foreground bg-primary text-primary-foreground"
                            : "border-border bg-background text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <span className="block">{t.name}</span>
                        <span className="font-mono text-[10px] opacity-80 tabular-nums">
                          {formatINR(t.hourlyRatePerGbPaise)}/GB/hr
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* RAM selector */}
              <div className="mt-5">
                <span className="block text-xs font-medium text-muted-foreground">RAM size</span>
                <div
                  role="group"
                  aria-label="Hourly Lab RAM"
                  className="mt-2 flex flex-wrap gap-2"
                >
                  {LAB_RAM_OPTIONS.map((size) => {
                    const active = labRamGb === size
                    return (
                      <button
                        key={size}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setLabRamGb(size)}
                        className={`min-h-9 rounded-lg border px-3.5 font-mono text-xs font-medium tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                          active
                            ? "border-foreground bg-foreground text-background"
                            : "border-border bg-background text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {size} GB
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Duration control linked directly to SVG arc */}
              <div className="mt-5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="home-lab-hours" className="text-xs font-medium text-muted-foreground">
                    Session duration
                  </label>
                  <span className="font-mono text-xs font-semibold text-foreground tabular-nums">
                    {labHours} {labHours === 1 ? "hour" : "hours"}
                  </span>
                </div>
                <input
                  id="home-lab-hours"
                  type="range"
                  min={1}
                  max={24}
                  step={1}
                  value={labHours}
                  onChange={(e) => setLabHours(Number(e.target.value))}
                  className="hb-slider mt-3 w-full"
                />
                <div className="mt-1.5 flex justify-between font-mono text-[11px] text-muted-foreground tabular-nums">
                  <span>1 hr</span>
                  <span>12 hrs</span>
                  <span>24 hrs</span>
                </div>
              </div>

              <div className="mt-7 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-5">
                <div>
                  <p className="text-xs text-muted-foreground">Estimated session total</p>
                  <p className="font-[family-name:var(--font-display)] text-2xl font-semibold text-foreground tabular-nums">
                    {formatINR(labTotalPaise)}
                  </p>
                </div>
                <RouteLink
                  to="/minecraft/testing"
                  className="inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-xl bg-primary px-5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <span>Open Testing Lab</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </RouteLink>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 4 — Browse plans (concise hosting directory with exact catalog entry prices) */}
      <section id="browse-plans" className="scroll-mt-14 py-16 sm:py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <p className="font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">
                04 · Browse plans
              </p>
              <h2 className="mt-2 font-[family-name:var(--font-display)] text-3xl font-semibold tracking-[-0.025em] text-foreground sm:text-4xl">
                Hosting directory
              </h2>
            </div>
            <p className="max-w-sm text-sm text-muted-foreground">
              All INR prices come straight from the HypeBite catalog across{" "}
              {HOSTING_LOCATIONS.join(", ")}.
            </p>
          </div>

          <div className="mt-10 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card/85 px-6 backdrop-blur-md sm:px-8">
            {/* Minecraft Hosting */}
            <div className="grid items-center gap-4 py-6 sm:grid-cols-12">
              <div className="sm:col-span-4">
                <h3 className="font-[family-name:var(--font-display)] text-lg font-semibold text-foreground">
                  Minecraft Hosting
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  12 planetary sizes (2–64 GB RAM)
                </p>
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm sm:col-span-5">
                {MINECRAFT_TIER_LIST.map((tier) => (
                  <RouteLink
                    key={tier.id}
                    to={tier.route}
                    className="inline-flex items-baseline gap-1.5 text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <span>{tier.name}</span>
                    <span className="font-mono text-xs font-semibold text-foreground tabular-nums">
                      {formatINR(
                        (tier.id === "budget"
                          ? liveMinPrices.mcBudget
                          : tier.id === "standard"
                            ? liveMinPrices.mcStandard
                            : liveMinPrices.mcPremium) ?? tier.ratePerGbMonthlyPaise * 2
                      )}/mo
                    </span>
                  </RouteLink>
                ))}
              </div>
              <div className="sm:col-span-3 sm:text-right">
                <RouteLink
                  to="/minecraft/budget"
                  className="inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap text-sm font-medium text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground"
                >
                  <span>Compare tiers</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </RouteLink>
              </div>
            </div>

            {/* Hourly Testing Lab */}
            <div className="grid items-center gap-4 py-6 sm:grid-cols-12">
              <div className="sm:col-span-4">
                <h3 className="font-[family-name:var(--font-display)] text-lg font-semibold text-foreground">
                  Hourly Testing Lab
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  1–128 GB RAM · 1–24 hour sessions
                </p>
              </div>
              <div className="font-mono text-sm font-semibold text-foreground tabular-nums sm:col-span-5">
                From {formatINR(MINECRAFT_TIERS.budget.hourlyRatePerGbPaise)}/GB/hr
              </div>
              <div className="sm:col-span-3 sm:text-right">
                <RouteLink
                  to="/minecraft/testing"
                  className="inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap text-sm font-medium text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground"
                >
                  <span>Open Testing Lab</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </RouteLink>
              </div>
            </div>

            {/* Discord Bot Hosting */}
            <div className="grid items-center gap-4 py-6 sm:grid-cols-12">
              <div className="sm:col-span-4">
                <h3 className="font-[family-name:var(--font-display)] text-lg font-semibold text-foreground">
                  Discord Bot Hosting
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  {DISCORD_BOT_PLANS.map((p) => p.name).join(" · ")}
                </p>
              </div>
              <div className="font-mono text-sm font-semibold text-foreground tabular-nums sm:col-span-5">
                From {formatINR(liveMinPrices.bot ?? Math.min(...DISCORD_BOT_PLANS.map((p) => p.monthlyPaise)))}/mo
              </div>
              <div className="sm:col-span-3 sm:text-right">
                <RouteLink
                  to="/discord-bots"
                  className="inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap text-sm font-medium text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground"
                >
                  <span>View bot plans</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </RouteLink>
              </div>
            </div>

            {/* Game Servers */}
            <div className="grid items-center gap-4 py-6 sm:grid-cols-12">
              <div className="sm:col-span-4">
                <h3 className="font-[family-name:var(--font-display)] text-lg font-semibold text-foreground">
                  Game Servers
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  {GAME_CATALOG.length} titles · 91 plans · 5x backups & ports
                </p>
              </div>
              <div className="font-mono text-sm font-semibold text-foreground tabular-nums sm:col-span-5">
                From {formatINR(liveMinPrices.game ?? Math.min(...GAME_CATALOG.map((g) => g.startingPaise)))}/mo
              </div>
              <div className="sm:col-span-3 sm:text-right">
                <RouteLink
                  to="/games"
                  className="inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap text-sm font-medium text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground"
                >
                  <span>Browse all {GAME_CATALOG.length} games</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </RouteLink>
              </div>
            </div>

            {/* VPS Hosting */}
            <div className="grid items-center gap-4 py-6 sm:grid-cols-12">
              <div className="sm:col-span-4">
                <h3 className="font-[family-name:var(--font-display)] text-lg font-semibold text-foreground">
                  VPS Hosting
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  {VPS_PLATFORMS.map((p) => p.name).join(" · ")} · 99.9% SLA
                </p>
              </div>
              <div className="font-mono text-sm font-semibold text-foreground tabular-nums sm:col-span-5">
                From {formatINR(liveMinPrices.vps ?? Math.min(...VPS_PLATFORMS.map((p) => p.startingPaise)))}/mo
              </div>
              <div className="flex flex-wrap items-center gap-4 sm:col-span-3 sm:justify-end">
                <RouteLink
                  to="/vps"
                  className="inline-flex min-h-10 items-center gap-1 whitespace-nowrap text-sm font-medium text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground"
                >
                  <span>View VPS</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </RouteLink>
                <a
                  href={OFFICIAL_LINKS.vdsDiscordOrder}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap text-sm font-medium text-discord hover:underline hover:underline-offset-4"
                >
                  <DiscordIcon className="size-3.5" />
                  <span>Inquire</span>
                  <ArrowUpRight className="size-3.5 opacity-80" aria-hidden="true" />
                </a>
              </div>
            </div>

            {/* Custom VDS */}
            <div id="vds-hosting" className="grid scroll-mt-20 items-center gap-4 py-6 sm:grid-cols-12">
              <div className="sm:col-span-4">
                <h3 className="font-[family-name:var(--font-display)] text-lg font-semibold text-foreground">
                  Custom VDS
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Dedicated resources scoped with our team
                </p>
              </div>
              <div className="text-sm text-muted-foreground sm:col-span-5">
                Custom quote · {HOSTING_LOCATIONS.join(", ")}
              </div>
              <div className="sm:col-span-3 sm:text-right">
                <a
                  href={OFFICIAL_LINKS.vdsDiscordOrder}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-xl bg-discord px-4 text-sm font-semibold text-discord-foreground transition-opacity hover:opacity-90"
                >
                  <DiscordIcon className="size-4" />
                  <span>Order on Discord</span>
                  <ArrowUpRight className="size-4 opacity-85" aria-hidden="true" />
                </a>
              </div>
            </div>
          </div>
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5 text-xs text-muted-foreground">
            <span>All published plans, specs, and billing durations fetched live from our catalog in INR (₹).</span>
            <RouteLink
              to="/pricing"
              className="inline-flex items-center gap-1 font-medium text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground"
            >
              <span>View full INR pricing catalog</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </RouteLink>
          </div>
        </div>
      </section>

      <HomepageAnnouncementsSection />
    </div>
  )
}
