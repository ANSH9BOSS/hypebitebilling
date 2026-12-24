import { Check, Copy } from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import * as React from "react"

/**
 * Shared HypeBite motion constants.
 * Quick microinteractions, calm controlled transitions for major changes.
 */
export const HB_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1]

export const HB_SPRING = {
  type: "spring" as const,
  stiffness: 440,
  damping: 34,
  mass: 0.9,
}

export const HB_DURATIONS = {
  micro: 0.16,
  ui: 0.24,
  scene: 0.55,
  route: 0.22,
} as const

const INTRO_SESSION_KEY = "hb_hero_intro_played_v1"

/** Plays the full hero entrance sequence once per browser visit. */
export function usePlayHeroIntroOnce(): boolean {
  const [playFull] = React.useState(() => {
    if (typeof window === "undefined") return false
    try {
      const seen = window.sessionStorage.getItem(INTRO_SESSION_KEY)
      if (!seen) {
        window.sessionStorage.setItem(INTRO_SESSION_KEY, "1")
        return true
      }
      return false
    } catch {
      return false
    }
  })
  return playFull
}

/**
 * Aligned tabular price readout with subtle vertical swap when billing cycle
 * or quantity changes. Keeps container width and baseline stable.
 */
export function SlidingPrice({
  value,
  suffix = "",
  className = "",
  suffixClassName = "text-xs font-normal text-muted-foreground",
}: {
  value: string
  suffix?: string
  className?: string
  suffixClassName?: string
}) {
  return (
    <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
      <span className="relative inline-grid overflow-hidden align-bottom">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={value}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: HB_DURATIONS.micro, ease: HB_EASE }}
            className={`col-start-1 row-start-1 tabular-nums ${className}`}
          >
            {value}
          </motion.span>
        </AnimatePresence>
      </span>
      {suffix && <span className={suffixClassName}>{suffix}</span>}
    </span>
  )
}

/** Accessible copy button with crisp check confirmation state. */
export function CopyButton({
  text,
  label = "Copy",
  copiedLabel = "Copied",
  className = "",
}: {
  text: string
  label?: string
  copiedLabel?: string
  className?: string
}) {
  const [copied, setCopied] = React.useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // Fallback for restricted iframe clipboard permissions
      try {
        const el = document.createElement("textarea")
        el.value = text
        el.style.position = "fixed"
        el.style.opacity = "0"
        document.body.appendChild(el)
        el.select()
        document.execCommand("copy")
        document.body.removeChild(el)
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1800)
      } catch {
        setCopied(false)
      }
    }
  }

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label={copied ? `${copiedLabel}: ${text}` : `${label}: ${text}`}
      className={`inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
        copied
          ? "text-success"
          : "text-muted-foreground hover:bg-accent hover:text-foreground"
      } ${className}`}
    >
      <AnimatePresence mode="wait" initial={false}>
        {copied ? (
          <motion.span
            key="copied"
            initial={{ opacity: 0, scale: 0.85 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.85 }}
            transition={{ duration: 0.14 }}
            className="inline-flex items-center gap-1"
          >
            <Check className="size-3.5" aria-hidden="true" />
            <span>{copiedLabel}</span>
          </motion.span>
        ) : (
          <motion.span
            key="copy"
            initial={{ opacity: 0, scale: 0.85 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.85 }}
            transition={{ duration: 0.14 }}
            className="inline-flex items-center gap-1"
          >
            <Copy className="size-3.5" aria-hidden="true" />
            <span>{label}</span>
          </motion.span>
        )}
      </AnimatePresence>
    </button>
  )
}

/** Gentle scroll-reveal wrapper for artwork and section groups (never wraps forms/tables). */
export function SectionReveal({
  children,
  delay = 0,
  className = "",
}: {
  children: React.ReactNode
  delay?: number
  className?: string
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.18 }}
      transition={{ duration: 0.36, delay, ease: HB_EASE }}
      className={className}
    >
      {children}
    </motion.div>
  )
}
