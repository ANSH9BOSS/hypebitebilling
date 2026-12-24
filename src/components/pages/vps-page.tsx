import { ShieldCheck } from "lucide-react"
import * as React from "react"
import { STUDIO_SCENES } from "../../catalog/assets"
import { HOSTING_LOCATIONS, OFFICIAL_LINKS, VPS_PLATFORMS } from "../../catalog/data"
import { formatINR } from "../../catalog/pricing"
import type { VpsCategoryId } from "../../catalog/types"
import { RouteLink } from "../../router"
import { DiscordIcon } from "../brand"
import { BrandedPlanMedia } from "../ui/branded-plan-media"
import { OrbitalTabs } from "../ui/orbital-tabs"
import { PrismPricingMonoliths, type PricingTier } from "../ui/prism-monolith-pricing"

interface VpsPageProps {
  categoryParam: string | null
  onCategoryChange: (cat: "all" | VpsCategoryId) => void
}

const VALID_CATEGORIES = new Set<string>(["intel", "amd", "amd-ryzen"])

export function VpsPage({ categoryParam, onCategoryChange }: VpsPageProps) {
  const active: "all" | VpsCategoryId =
    categoryParam && VALID_CATEGORIES.has(categoryParam)
      ? (categoryParam as VpsCategoryId)
      : "all"

  const visiblePlatforms = React.useMemo(
    () =>
      active === "all"
        ? VPS_PLATFORMS
        : VPS_PLATFORMS.filter((p) => p.category === active),
    [active]
  )

  const [highlightedId, setHighlightedId] = React.useState<string>("vps-amd-ryzen")

  React.useEffect(() => {
    if (visiblePlatforms.length > 0 && !visiblePlatforms.some((p) => p.id === highlightedId)) {
      setHighlightedId(visiblePlatforms[0].id)
    }
  }, [visiblePlatforms, highlightedId])

  const monolithTiers = React.useMemo<PricingTier[]>(
    () =>
      visiblePlatforms.map((platform) => ({
        id: platform.id,
        eyebrow: "Inquiry Only",
        name: platform.name,
        pricePrefix: "Starting from",
        suffix: "/mo",
        prices: {
          weekly: formatINR(platform.startingPaise),
          monthly: formatINR(platform.startingPaise),
          yearly: formatINR(platform.startingPaise),
        },
        description: platform.description,
        ctaLabel: "Ask us about VPS configurations",
        ctaIcon: <DiscordIcon className="size-4" />,
        ctaVariant: "discord",
        href: OFFICIAL_LINKS.vdsDiscordOrder,
        features: [
          "99.9% uptime SLA",
          "Confirmed stock via Discord",
          `Regions: ${HOSTING_LOCATIONS.join(", ")}`,
          "No automated checkout invoice",
        ],
      })),
    [visiblePlatforms]
  )

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
      <section className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="grid items-center gap-6 p-6 sm:p-8 lg:grid-cols-12 lg:p-10">
          <div className="lg:col-span-7">
            <h1 className="text-3xl font-semibold tracking-[-0.025em] text-foreground sm:text-4xl">
              VPS hosting from ₹500/month
            </h1>
            <p className="mt-2.5 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">
              Pick a CPU family below. We confirm current node stock and exact pricing directly with
              you on Discord—no automated invoices are created.
            </p>
            <div className="mt-4 inline-flex items-center gap-2 text-xs text-muted-foreground">
              <ShieldCheck className="size-4 text-steel" aria-hidden="true" />
              <span>99.9% uptime SLA · {HOSTING_LOCATIONS.join(", ")}</span>
            </div>
            <div className="mt-6">
              <OrbitalTabs
                ariaLabel="Filter VPS platform"
                layoutId="vps-cat-ring"
                size="sm"
                value={active}
                onChange={onCategoryChange}
                options={[
                  { value: "all", label: "All platforms" },
                  { value: "intel", label: "Intel" },
                  { value: "amd", label: "AMD" },
                  { value: "amd-ryzen", label: "AMD Ryzen" },
                ]}
              />
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-border bg-[#0b0b0e] lg:col-span-5">
            <BrandedPlanMedia
              src={STUDIO_SCENES.vpsModule}
              alt="Rack-mounted server partially pulled out on telescopic brushed-steel rails under cool neutral lighting"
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
          hideBillingToggle
          columns={3}
          tiers={monolithTiers}
          selectedId={highlightedId}
          onHighlightTier={(t) => setHighlightedId(t.id)}
        />
      </div>

      <div className="mt-10 overflow-hidden rounded-2xl border border-border bg-card">
        <div className="grid items-center lg:grid-cols-12">
          <BrandedPlanMedia
            src={STUDIO_SCENES.vdsHall}
            alt="Wide symmetrical corridor of dedicated server cabinets"
            width={960}
            height={540}
            loading="lazy"
            className="aspect-[16/9] h-full w-full lg:col-span-5"
            logoSizeClassName="h-[58%] max-h-36 w-auto"
          />
          <div className="p-6 sm:p-8 lg:col-span-7">
            <h3 className="text-xl font-semibold text-foreground">Need dedicated vCPU threads?</h3>
            <p className="mt-2 text-sm text-muted-foreground">
              Custom VDS builds are scoped individually with pure NVMe storage and DDoS protection
              in Delhi, Mumbai, and Noida.
            </p>
            <RouteLink
              to="/#vds-hosting"
              className="mt-5 inline-flex min-h-10 items-center whitespace-nowrap rounded-xl border border-border bg-background px-4 text-sm font-medium text-foreground transition-colors hover:bg-accent"
            >
              View Custom VDS
            </RouteLink>
          </div>
        </div>
      </div>
    </div>
  )
}
