/**
 * Prism Monolith Pricing component
 * Original component by @MomentumLab — https://21st.dev/@MomentumLab/components/prism-monolith-pricing
 * Adapted for HypeBite Hosting:
 * - Uses existing `motion/react` package and respects `prefers-reduced-motion`.
 * - Displays exact integer-paise INR prices for Weekly / Monthly / Yearly cycles (no invented discounts).
 * - Supports controlled active selection and billing cycle, plus keyboard focus and checkout actions.
 */

"use client"

import { Check } from "lucide-react"
import { motion, useReducedMotion } from "motion/react"
import * as React from "react"
import { HB_EASE, SlidingPrice } from "./motion-primitives"

export type PrismBillingCycle = "weekly" | "monthly" | "yearly"

export interface PricingTier {
  id: string
  name: string
  eyebrow?: string
  description?: string
  /** Formatted INR strings supplied by HypeBite pricing engine */
  prices: {
    weekly: string
    monthly: string
    yearly: string
  }
  /** Optional quiet sub-line beneath the main price (e.g. "₹17.50/wk · ₹70/mo · ₹840/yr") */
  priceSummary?: string
  /** Override suffix (e.g. "/mo" for inquiry starting prices) */
  suffix?: string
  /** Prefix label shown above the price (e.g. "Starting from") */
  pricePrefix?: string
  ctaLabel: string
  /** Source-provided badge only (e.g. "Popular" where catalog specifies it) */
  badge?: string
  highlighted?: boolean
  features: string[]
  /** Optional external link (used strictly for Discord VPS inquiry CTA) */
  href?: string
  /** Extra icon rendered beside CTA label (e.g. Discord glyph) */
  ctaIcon?: React.ReactNode
  /** Visual variant for CTA button */
  ctaVariant?: "default" | "discord"
}

export interface PrismPricingMonolithsProps {
  /** Pricing tiers rendered as optical monolith slabs. */
  tiers: PricingTier[]
  /** Active billing cycle (controlled). */
  billing?: PrismBillingCycle
  /** Initial billing cycle when uncontrolled. */
  defaultBilling?: PrismBillingCycle
  /** Called when the internal billing cycle toggle changes. */
  onBillingChange?: (next: PrismBillingCycle) => void
  /** Hide internal toggle when the parent page already displays billing controls. */
  hideBillingToggle?: boolean
  /** Controlled active/prism-framed tier id. */
  selectedId?: string
  /** Initially focused / prism-framed tier id when uncontrolled. */
  defaultSelectedId?: string
  /** Called when user focuses or highlights a monolith slab. */
  onHighlightTier?: (tier: PricingTier) => void
  /** Callback fired when a tier CTA button is clicked. */
  onSelectTier?: (tier: PricingTier, billing: PrismBillingCycle) => void
  /** Grid columns on large viewports (default 3). */
  columns?: 2 | 3 | 4
  /** Optional container classes. */
  className?: string
  /** Use clean transparent studio wrapper when embedded beneath a page header. */
  embedded?: boolean
}

const CYCLE_META: Record<PrismBillingCycle, { label: string; suffix: string }> = {
  weekly: { label: "Weekly", suffix: "/wk" },
  monthly: { label: "Monthly", suffix: "/mo" },
  yearly: { label: "Yearly", suffix: "/yr" },
}

export function PrismPricingMonoliths({
  tiers,
  billing: controlledBilling,
  defaultBilling = "monthly",
  onBillingChange,
  hideBillingToggle = false,
  selectedId: controlledSelectedId,
  defaultSelectedId,
  onHighlightTier,
  onSelectTier,
  columns = 3,
  className = "",
  embedded = false,
}: PrismPricingMonolithsProps): React.ReactElement {
  const reduced = useReducedMotion()

  const initialFocus =
    defaultSelectedId ??
    tiers.find((t) => t.highlighted)?.id ??
    tiers[Math.min(1, Math.max(0, tiers.length - 1))]?.id ??
    ""

  const [uncontrolledBilling, setUncontrolledBilling] =
    React.useState<PrismBillingCycle>(defaultBilling)
  const [uncontrolledId, setUncontrolledId] = React.useState<string>(initialFocus)
  const [tilt, setTilt] = React.useState<{ x: number; y: number }>({ x: 0.35, y: -0.25 })

  const billing = controlledBilling ?? uncontrolledBilling
  const activePlanId =
    controlledSelectedId !== undefined ? controlledSelectedId : uncontrolledId

  const setBilling = (next: PrismBillingCycle) => {
    if (controlledBilling === undefined) setUncontrolledBilling(next)
    onBillingChange?.(next)
  }

  const highlightTier = (tier: PricingTier) => {
    if (controlledSelectedId === undefined) setUncontrolledId(tier.id)
    onHighlightTier?.(tier)
  }

  const gridCols =
    columns === 4
      ? "grid-cols-1 sm:grid-cols-2 xl:grid-cols-4"
      : columns === 2
        ? "grid-cols-1 md:grid-cols-2"
        : "grid-cols-1 md:grid-cols-2 lg:grid-cols-3"

  return (
    <div
      onPointerMove={(e) => {
        if (reduced) return
        const rect = e.currentTarget.getBoundingClientRect()
        if (rect.width <= 0 || rect.height <= 0) return
        const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2
        const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2
        setTilt({ x: nx, y: ny })
      }}
      className={`relative flex w-full flex-col items-center ${
        embedded
          ? "py-2"
          : "overflow-hidden rounded-2xl border border-border bg-background/65 px-4 py-8 backdrop-blur-sm sm:px-6 md:py-10"
      } ${className}`}
    >
      {/* Subtle architectural obsidian-silver & prism ambient glow */}
      {!embedded && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(circle at 50% 22%, rgba(216,217,224,0.1) 0%, rgba(125,211,252,0.06) 36%, rgba(8,8,10,0) 72%)",
          }}
        />
      )}

      {/* Optional frosted-glass billing cycle toggle */}
      {!hideBillingToggle && (
        <div
          role="group"
          aria-label="Billing cycle"
          className="relative z-20 mb-8 inline-flex items-center rounded-full border border-border bg-card/80 p-1 shadow-sm backdrop-blur-xl"
        >
          {(["weekly", "monthly", "yearly"] as PrismBillingCycle[]).map((cycle) => {
            const isCurrent = billing === cycle
            return (
              <button
                key={cycle}
                type="button"
                aria-pressed={isCurrent}
                onClick={() => setBilling(cycle)}
                className="relative flex min-h-9 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-[11px] font-semibold uppercase tracking-[0.12em] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {isCurrent && (
                  <motion.span
                    layoutId="prism-billing-pill"
                    transition={{ type: "spring", stiffness: 380, damping: 30 }}
                    className="absolute inset-0 rounded-full bg-primary shadow-sm"
                  />
                )}
                <span
                  className={`relative z-10 ${
                    isCurrent
                      ? "text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {CYCLE_META[cycle].label}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {/* Optical-prism pricing monolith slabs */}
      <div className={`relative z-20 grid w-full items-stretch gap-5 lg:gap-6 ${gridCols}`}>
        {tiers.map((tier) => {
          const isHero = activePlanId === tier.id
          const formattedPrice = tier.prices[billing]
          const displaySuffix = tier.suffix ?? CYCLE_META[billing].suffix
          const prismAngle = Math.round(125 + tilt.x * 38 + tilt.y * 24)

          return (
            <motion.div
              key={tier.id}
              tabIndex={0}
              role="group"
              aria-label={`${tier.name} plan`}
              onClick={() => highlightTier(tier)}
              onFocus={() => highlightTier(tier)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  if ((e.target as HTMLElement).tagName === "BUTTON" || (e.target as HTMLElement).tagName === "A") {
                    return
                  }
                  e.preventDefault()
                  highlightTier(tier)
                }
              }}
              animate={
                reduced
                  ? undefined
                  : {
                      y: isHero ? -6 : 0,
                      scale: isHero ? 1.015 : 1,
                    }
              }
              transition={{ type: "spring", stiffness: 280, damping: 26 }}
              style={
                reduced
                  ? undefined
                  : {
                      transformPerspective: 1000,
                      rotateY: isHero ? tilt.x * 3.2 : tilt.x * 0.9,
                      rotateX: isHero ? -tilt.y * 2.4 : -tilt.y * 0.7,
                    }
              }
              className="relative cursor-pointer rounded-[22px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {/* Soft optical prism caustic glow beneath elevated monolith */}
              {isHero && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-4 left-1/2 h-10 w-[86%] -translate-x-1/2 rounded-full opacity-35 blur-xl dark:opacity-45"
                  style={{
                    background:
                      "linear-gradient(90deg, rgba(186,230,253,0.6), rgba(212,214,222,0.55), rgba(244,114,182,0.32), rgba(103,232,249,0.5))",
                  }}
                />
              )}

              {/* Thick crystal chamfered optical-prism frame for active tier */}
              <div
                className={`relative h-full rounded-[22px] transition-all duration-300 ${
                  isHero ? "p-[5px]" : "p-0"
                }`}
                style={
                  isHero
                    ? {
                        background: `linear-gradient(${prismAngle}deg, rgba(255,255,255,0.92) 0%, rgba(186,230,253,0.72) 22%, rgba(253,224,71,0.45) 44%, rgba(244,114,182,0.45) 68%, rgba(103,232,249,0.72) 88%, rgba(255,255,255,0.9) 100%)`,
                        boxShadow:
                          "0 18px 40px rgba(0, 0, 0, 0.14), inset 0 1px 1px rgba(255,255,255,0.85)",
                      }
                    : {
                        boxShadow: "0 8px 24px rgba(0, 0, 0, 0.06)",
                      }
                }
              >
                <div
                  className={`relative flex h-full flex-col justify-between overflow-hidden rounded-[17px] border px-5 py-6 text-card-foreground backdrop-blur-2xl sm:px-6 ${
                    isHero
                      ? "border-border bg-card/95"
                      : "border-border bg-card/85 hover:border-steel/60 hover:bg-card"
                  }`}
                >
                  {/* Diagonal brushed-glass sheen */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -right-10 -top-12 h-28 w-28 rounded-full bg-white/[0.06] blur-2xl"
                  />

                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        {tier.eyebrow && (
                          <span className="block text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
                            {tier.eyebrow}
                          </span>
                        )}
                        <h2 className="mt-0.5 font-[family-name:var(--font-display)] text-xl font-semibold tracking-[-0.02em] text-foreground">
                          {tier.name}
                        </h2>
                      </div>
                      {tier.badge && (
                        <span className="shrink-0 rounded-full border border-silver/35 bg-secondary px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-foreground">
                          {tier.badge}
                        </span>
                      )}
                    </div>

                    <div className="mt-4">
                      {tier.pricePrefix && (
                        <span className="mb-0.5 block text-[11px] text-muted-foreground">
                          {tier.pricePrefix}
                        </span>
                      )}
                      <SlidingPrice
                        value={formattedPrice}
                        suffix={displaySuffix}
                        className="font-[family-name:var(--font-display)] text-[34px] font-semibold leading-none tracking-[-0.035em] text-foreground lg:text-[38px]"
                      />
                      {tier.priceSummary && (
                        <p className="mt-2 text-[11px] text-muted-foreground tabular-nums">
                          {tier.priceSummary}
                        </p>
                      )}
                    </div>

                    {tier.description && (
                      <p className="mt-2.5 text-xs leading-relaxed text-muted-foreground">
                        {tier.description}
                      </p>
                    )}

                    <div className="my-4 h-px w-full bg-border/80" />

                    <ul className="space-y-2.5">
                      {tier.features.map((feat) => (
                        <li
                          key={feat}
                          className="flex items-start gap-2 text-[13px] leading-snug text-foreground/90"
                        >
                          <Check
                            className={`mt-0.5 size-3.5 shrink-0 ${
                              isHero ? "text-foreground" : "text-silver/75"
                            }`}
                            strokeWidth={2.2}
                            aria-hidden="true"
                          />
                          <span className="tabular-nums">{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-6">
                    {tier.href ? (
                      <a
                        href={tier.href}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => {
                          e.stopPropagation()
                          highlightTier(tier)
                        }}
                        className={`inline-flex min-h-11 w-full items-center justify-center gap-2 whitespace-nowrap rounded-full px-4 text-xs font-semibold tracking-wide transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                          tier.ctaVariant === "discord"
                            ? "bg-discord text-discord-foreground hover:opacity-90"
                            : isHero
                              ? "bg-primary text-primary-foreground shadow-md hover:opacity-90"
                              : "border border-border bg-secondary text-secondary-foreground hover:bg-primary hover:text-primary-foreground"
                        }`}
                      >
                        {tier.ctaIcon}
                        <span>{tier.ctaLabel}</span>
                      </a>
                    ) : (
                      <motion.button
                        type="button"
                        whileTap={reduced ? undefined : { scale: 0.98 }}
                        transition={{ duration: 0.12, ease: HB_EASE }}
                        aria-label={`${tier.ctaLabel} (${tier.name}, ${formattedPrice}${displaySuffix})`}
                        onClick={(e) => {
                          e.stopPropagation()
                          highlightTier(tier)
                          onSelectTier?.(tier, billing)
                        }}
                        className={`inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full px-4 text-xs font-semibold tracking-wide transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                          isHero
                            ? "bg-primary text-primary-foreground shadow-md hover:opacity-90"
                            : "border border-border bg-secondary text-secondary-foreground hover:bg-primary hover:text-primary-foreground"
                        }`}
                      >
                        {tier.ctaIcon}
                        <span>{tier.ctaLabel}</span>
                      </motion.button>
                    )}
                  </div>
                </div>
              </div>
            </motion.div>
          )
        })}
      </div>
    </div>
  )
}

export default PrismPricingMonoliths
