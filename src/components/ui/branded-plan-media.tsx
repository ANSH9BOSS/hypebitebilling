/**
 * BrandedPlanMedia
 * Renders a softly blurred hosting background image with a centered floating
 * official silver HypeBite logo (transparent PNG, zero rectangular box).
 */
import * as React from "react"

export const HYPEBITE_TRANSPARENT_LOGO_SILVER = "/assets/hypebite-logo-silver.png"

interface BrandedPlanMediaProps {
  src: string
  alt: string
  width?: number
  height?: number
  loading?: "lazy" | "eager"
  className?: string
  logoSizeClassName?: string
  hoverZoom?: boolean
}

export function BrandedPlanMedia({
  src,
  alt,
  width = 960,
  height = 540,
  loading = "lazy",
  className = "aspect-[16/9] w-full",
  logoSizeClassName = "h-[60%] max-h-36 w-auto",
  hoverZoom = false,
}: BrandedPlanMediaProps) {
  const [failed, setFailed] = React.useState(false)
  return (
    <div className={`relative overflow-hidden bg-[#09090b] ${className}`}>
      {!failed && (
        <img
          src={src}
          alt={alt}
          width={width}
          height={height}
          loading={loading}
          decoding="async"
          onError={() => setFailed(true)}
          referrerPolicy="no-referrer"
          className={`h-full w-full scale-[1.09] object-cover object-center blur-[3.5px] brightness-[0.82] transition-transform duration-300 ${
            hoverZoom ? "group-hover:scale-[1.13]" : ""
          }`}
        />
      )}

      {/* Balanced radial scrim keeps subject colors rich while ensuring crisp logo contrast */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(0,0,0,0.48)_0%,rgba(0,0,0,0.22)_58%,rgba(0,0,0,0.44)_100%)]"
      />

      {/* Centered floating transparent silver HypeBite emblem */}
      <img
        src={HYPEBITE_TRANSPARENT_LOGO_SILVER}
        alt=""
        aria-hidden="true"
        width={220}
        height={220}
        loading={loading}
        decoding="async"
        referrerPolicy="no-referrer"
        className={`pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 select-none object-contain drop-shadow-[0_6px_18px_rgba(0,0,0,0.55)] ${logoSizeClassName}`}
      />
    </div>
  )
}
