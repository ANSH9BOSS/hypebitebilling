/**
 * Heatmap Logo — adapted from Componentry
 * Credit: https://componentry.dev/docs/components/heatmap-logo
 * Dependency: @paper-design/shaders-react
 *
 * Enhancements for HypeBite Hosting:
 * - Uses a pure transparent silhouette mask so only the mark and orbital ring glow.
 * - Theme-calibrated steel/silver/ice ramps for Obsidian and Porcelain.
 * - Shows the static transparent logo immediately with zero layout shift, then enhances
 *   with WebGL once ready.
 * - Respects prefers-reduced-motion, handles WebGL unavailability / runtime errors,
 *   and unmounts the shader canvas when scrolled well offscreen.
 */
"use client"

import { Heatmap } from "@paper-design/shaders-react"
import * as React from "react"
import { cn } from "../../lib/utils"
import type { ResolvedTheme } from "../../theme"

/** Obsidian: charcoal -> cold steel -> frosted silver -> hint of icy blue -> white-hot core */
export const HYPEBITE_HEAT_OBSIDIAN = [
  "#0f1218",
  "#262d3a",
  "#4f5d74",
  "#8496b2",
  "#bed2e8",
  "#e9f1fa",
  "#ffffff",
]

/** Porcelain: deeper cold steel tones and restrained highlight so the ring reads sharply on warm white */
export const HYPEBITE_HEAT_PORCELAIN = [
  "#0d1016",
  "#1e2531",
  "#344054",
  "#4d5e7a",
  "#6f85a6",
  "#9fb4cf",
  "#dbe7f4",
]

/**
 * Feather the canvas edges so the halo and grain never end in a hard square,
 * which shows on light surfaces. The logo sits inside the 15% fade band.
 */
const FADE = "linear-gradient(to right, transparent, black 15%, black 85%, transparent)"
const EDGE_FADE = {
  maskImage: `${FADE}, ${FADE.replace("to right", "to bottom")}`,
  maskComposite: "intersect",
  WebkitMaskImage: `${FADE}, ${FADE.replace("to right", "to bottom")}`,
  WebkitMaskComposite: "source-in",
} as const

class ShaderErrorBoundary extends React.Component<
  { fallback: React.ReactNode; onError?: () => void; children: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidCatch() {
    this.props.onError?.()
  }

  render() {
    if (this.state.hasError) return this.props.fallback
    return this.props.children
  }
}

function usePrefersReducedMotion() {
  const [reduceMotion, setReduceMotion] = React.useState(() => {
    if (typeof window === "undefined" || !window.matchMedia) return false
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches
  })

  React.useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return
    const query = window.matchMedia("(prefers-reduced-motion: reduce)")
    const update = () => setReduceMotion(query.matches)
    update()
    query.addEventListener("change", update)
    return () => query.removeEventListener("change", update)
  }, [])

  return reduceMotion
}

function detectWebGLSupport(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return false
  try {
    const canvas = document.createElement("canvas")
    return Boolean(
      canvas.getContext("webgl2", { failIfMajorPerformanceCaveat: false }) ||
        canvas.getContext("webgl", { failIfMajorPerformanceCaveat: false })
    )
  } catch {
    return false
  }
}

export interface HeatmapLogoProps {
  /** Transparent black-silhouette logo mask URL (used by the Heatmap shader). */
  image: string
  /** Optional static transparent logo URL rendered immediately and as a fallback. */
  staticImage?: string
  /** Accessible alt text (when decorative, omit and leave aria-hidden). */
  alt?: string
  /** Active visual theme to tune halo strength and steel ramp automatically. */
  theme?: ResolvedTheme
  /** Heat ramp from coolest to hottest, as hex colors. */
  colors?: string[]
  /** Fill behind the logo. Transparent by default, so the glow blends into any surface. */
  background?: string
  /** Strength of the halo around the logo, 0 to 1. */
  glow?: number
  /** Scale of the mark inside the shader canvas. */
  scale?: number
  className?: string
}

/** A logo that glows like hot metal, with heat drifting slowly through it. */
export function HeatmapLogo({
  image,
  staticImage,
  alt = "HypeBite Hosting logo",
  theme = "obsidian",
  colors,
  background = "#00000000",
  glow,
  scale = 0.72,
  className,
}: HeatmapLogoProps) {
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  const reduceMotion = usePrefersReducedMotion()
  const [webglOk, setWebglOk] = React.useState(false)
  const [shaderFailed, setShaderFailed] = React.useState(false)
  const [inView, setInView] = React.useState(true)
  const [shaderReady, setShaderReady] = React.useState(false)

  // Check WebGL capability once mounted on client
  React.useEffect(() => {
    setWebglOk(detectWebGLSupport())
  }, [])

  // Pause/unmount shader when hero is scrolled well offscreen
  React.useEffect(() => {
    const el = containerRef.current
    if (!el || typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (entry) setInView(entry.isIntersecting)
      },
      { rootMargin: "220px 0px 220px 0px" }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const shouldMountShader = webglOk && !shaderFailed && !reduceMotion && inView

  // Mark shader ready shortly after mounting canvas so static fallback crossfades smoothly
  React.useEffect(() => {
    if (!shouldMountShader) {
      setShaderReady(false)
      return
    }
    const id = window.setTimeout(() => {
      const canvas = containerRef.current?.querySelector("canvas")
      if (canvas) setShaderReady(true)
    }, 180)
    const fallbackTimer = window.setTimeout(() => setShaderReady(true), 650)
    return () => {
      window.clearTimeout(id)
      window.clearTimeout(fallbackTimer)
    }
  }, [shouldMountShader, image, theme])

  const resolvedColors =
    colors ?? (theme === "porcelain" ? HYPEBITE_HEAT_PORCELAIN : HYPEBITE_HEAT_OBSIDIAN)
  const resolvedGlow = glow ?? (theme === "porcelain" ? 0.08 : 0.34)
  const resolvedStaticSrc =
    staticImage ??
    (theme === "porcelain" ? "/assets/hypebite-logo-slate.png" : "/assets/hypebite-logo-silver.png")

  const staticFallback = (
    <img
      src={resolvedStaticSrc}
      alt={alt}
      width={512}
      height={512}
      referrerPolicy="no-referrer"
      className={cn(
        "pointer-events-none h-[72%] w-[72%] select-none object-contain transition-opacity duration-500",
        shouldMountShader && shaderReady ? "opacity-0" : "opacity-100"
      )}
    />
  )

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label={alt}
      className={cn(
        "relative flex aspect-square w-80 items-center justify-center overflow-visible",
        className
      )}
    >
      {/* Subtle atmospheric radial depth behind logo on Obsidian only */}
      {theme === "obsidian" && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-[10%] rounded-full bg-[radial-gradient(circle,rgba(148,176,216,0.16)_0%,rgba(148,176,216,0.04)_42%,transparent_72%)] blur-xl"
        />
      )}

      {/* Immediate static silhouette — guarantees first-frame display and reduced-motion/no-WebGL fallback */}
      {staticFallback}

      {/* Enhanced WebGL Heatmap canvas with feathered edges */}
      {shouldMountShader && (
        <ShaderErrorBoundary
          fallback={null}
          onError={() => setShaderFailed(true)}
        >
          <div
            aria-hidden="true"
            style={EDGE_FADE}
            className={cn(
              "pointer-events-none absolute inset-0 transition-opacity duration-500",
              shaderReady ? "opacity-100" : "opacity-0"
            )}
          >
            <Heatmap
              key={image}
              image={image}
              colors={resolvedColors}
              colorBack={background}
              contour={theme === "porcelain" ? 0.55 : 0.45}
              innerGlow={theme === "porcelain" ? 0.45 : 0.55}
              outerGlow={resolvedGlow}
              noise={theme === "porcelain" ? 0.08 : 0.14}
              angle={0}
              scale={scale}
              speed={0.44}
              className="absolute inset-0 h-full w-full"
            />
          </div>
        </ShaderErrorBoundary>
      )}
    </div>
  )
}
