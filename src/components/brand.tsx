/**
 * HypeBite Hosting — Official Brand Marks
 * Uses the supplied monochrome brushed-silver HypeBite orbital-ring logo asset.
 * Always keeps a dark graphite backing tile so the silver emblem maintains crisp
 * contrast in both Obsidian and Porcelain themes.
 */
import * as React from "react"

export const HYPEBITE_LOGO_SRC =
  "/assets/aistudio/2907fb5a72750e5cf7efd5b98ce756ca_c28c8e64.webp"

export function HypeBiteMark({
  className = "size-8",
  sheen = false,
}: {
  className?: string
  sheen?: boolean
}) {
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[9px] border border-white/15 bg-[#09090b] p-0.5 shadow-sm ${className}`}
    >
      <img
        src={HYPEBITE_LOGO_SRC}
        alt="HypeBite Hosting logo"
        width={64}
        height={64}
        referrerPolicy="no-referrer"
        className="h-full w-full object-contain"
      />
      {sheen && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 -left-6 w-5 bg-white/30 blur-[2px] hb-logo-sheen"
        />
      )}
    </span>
  )
}

export function HypeBiteWordmark({
  compact = false,
  sheen = false,
  className = "",
}: {
  compact?: boolean
  sheen?: boolean
  className?: string
}) {
  return (
    <span className={`inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 ${className}`}>
      <HypeBiteMark className={compact ? "size-7" : "size-8"} sheen={sheen} />
      <span className="font-[family-name:var(--font-display)] text-[17px] font-semibold tracking-[-0.02em] text-foreground">
        HypeBite
        {!compact && <span className="ml-1.5 font-normal text-muted-foreground">Hosting</span>}
      </span>
    </span>
  )
}

/** Official Discord glyph mark. */
export function DiscordIcon({ className = "size-[18px]" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M20.317 4.369a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028ZM8.02 15.331c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418Zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418Z" />
    </svg>
  )
}
