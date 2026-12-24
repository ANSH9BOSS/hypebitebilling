import { motion } from "motion/react"
import * as React from "react"

export interface OrbitalTabOption<T extends string> {
  value: T
  label: string
  sublabel?: string
}

interface OrbitalTabsProps<T extends string> {
  options: Array<OrbitalTabOption<T>>
  value: T
  onChange: (next: T) => void
  layoutId: string
  ariaLabel: string
  size?: "sm" | "md"
  className?: string
}

/**
 * Orbital-ring segmented control used for tier switching, billing cycles,
 * and catalog filters across HypeBite Hosting.
 */
export function OrbitalTabs<T extends string>({
  options,
  value,
  onChange,
  layoutId,
  ariaLabel,
  size = "md",
  className = "",
}: OrbitalTabsProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex max-w-full flex-wrap items-center gap-1 rounded-xl border border-border bg-card/85 p-1 ${className}`}
    >
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={`relative inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
              size === "sm" ? "min-h-9 px-3 text-xs" : "min-h-10 px-4 text-sm"
            } ${active ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={{ type: "spring", stiffness: 460, damping: 36 }}
                className="absolute inset-0 rounded-lg bg-foreground shadow-[0_0_0_1px_rgba(255,255,255,0.22),0_4px_16px_rgba(255,255,255,0.08)]"
                aria-hidden="true"
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              {active && (
                <span
                  className="size-1.5 rounded-full bg-primary-foreground/80"
                  aria-hidden="true"
                />
              )}
              <span>{opt.label}</span>
              {opt.sublabel && (
                <span
                  className={`tabular-nums text-[11px] ${
                    active ? "text-primary-foreground/70" : "text-muted-foreground/80"
                  }`}
                >
                  {opt.sublabel}
                </span>
              )}
            </span>
          </button>
        )
      })}
    </div>
  )
}
