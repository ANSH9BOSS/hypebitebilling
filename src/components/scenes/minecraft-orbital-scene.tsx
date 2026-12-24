import { motion, useReducedMotion } from "motion/react"
import { PLANETARY_SIZES } from "../../catalog/data"
import type { MinecraftTierId } from "../../catalog/types"
import { HB_EASE } from "../ui/motion-primitives"

interface MinecraftOrbitalSceneProps {
  tier: MinecraftTierId
  selectedSlug: string
}

const TIER_GEOMETRY: Record<
  MinecraftTierId,
  { rx: number; ry: number; rotate: number; rings: number; strokeOpacity: number }
> = {
  budget: { rx: 132, ry: 38, rotate: -14, rings: 1, strokeOpacity: 0.32 },
  standard: { rx: 146, ry: 50, rotate: -18, rings: 2, strokeOpacity: 0.48 },
  premium: { rx: 158, ry: 58, rotate: -22, rings: 3, strokeOpacity: 0.65 },
}

/**
 * Distinct orbital composition for Budget, Standard, and Premium Minecraft tiers.
 * Moves a brushed-silver marker to the selected planetary RAM size without moving
 * the adjacent plan name or price text.
 */
export function MinecraftOrbitalScene({
  tier,
  selectedSlug,
}: MinecraftOrbitalSceneProps) {
  const reduced = useReducedMotion()
  const geo = TIER_GEOMETRY[tier]
  const index = Math.max(
    0,
    PLANETARY_SIZES.findIndex((s) => s.slug === selectedSlug)
  )
  const size = PLANETARY_SIZES[index] ?? PLANETARY_SIZES[0]

  // Position marker cleanly along the primary ellipse
  const angle = -Math.PI * 0.8 + (index / Math.max(1, PLANETARY_SIZES.length - 1)) * (Math.PI * 1.45)
  const rad = (geo.rotate * Math.PI) / 180
  const ex = Math.cos(angle) * geo.rx
  const ey = Math.sin(angle) * geo.ry
  const mx = 190 + ex * Math.cos(rad) - ey * Math.sin(rad)
  const my = 92 + ex * Math.sin(rad) + ey * Math.cos(rad)

  return (
    <div
      aria-hidden="true"
      className="relative hidden w-[360px] shrink-0 items-center justify-center lg:flex"
    >
      <svg viewBox="0 0 380 184" className="h-auto w-full" fill="none">
        {/* Core node */}
        <circle cx="190" cy="92" r={tier === "premium" ? 18 : tier === "standard" ? 15 : 12} fill="#141418" stroke="#d8d9e0" strokeOpacity="0.45" strokeWidth="1.25" />
        <motion.circle
          cx="190"
          cy="92"
          r={tier === "premium" ? 7 : tier === "standard" ? 5.5 : 4}
          fill="#f4f4f6"
          animate={{ opacity: 0.9, scale: tier === "premium" ? 1.1 : 1 }}
          transition={{ duration: 0.25, ease: HB_EASE }}
        />

        {/* Tier-specific orbital rings */}
        <motion.ellipse
          cx="190"
          cy="92"
          rx={geo.rx}
          ry={geo.ry}
          transform={`rotate(${geo.rotate} 190 92)`}
          stroke="#d8d9e0"
          strokeOpacity={geo.strokeOpacity}
          strokeWidth="1.2"
          animate={{ rx: geo.rx, ry: geo.ry }}
          transition={{ duration: reduced ? 0.05 : 0.4, ease: HB_EASE }}
        />
        {geo.rings >= 2 && (
          <motion.ellipse
            cx="190"
            cy="92"
            rx={geo.rx - 32}
            ry={geo.ry - 14}
            transform={`rotate(${geo.rotate + 24} 190 92)`}
            stroke="#d8d9e0"
            strokeOpacity="0.22"
            strokeWidth="1"
            strokeDasharray="4 7"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.35, ease: HB_EASE }}
          />
        )}
        {geo.rings >= 3 && (
          <motion.ellipse
            cx="190"
            cy="92"
            rx={geo.rx - 62}
            ry={geo.ry - 24}
            transform={`rotate(${geo.rotate - 20} 190 92)`}
            stroke="#ffffff"
            strokeOpacity="0.28"
            strokeWidth="1"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.35, ease: HB_EASE }}
          />
        )}

        {/* Quiet ticks representing all 12 planetary sizes */}
        {PLANETARY_SIZES.map((planet, i) => {
          const a = -Math.PI * 0.8 + (i / Math.max(1, PLANETARY_SIZES.length - 1)) * (Math.PI * 1.45)
          const px0 = Math.cos(a) * geo.rx
          const py0 = Math.sin(a) * geo.ry
          const px = 190 + px0 * Math.cos(rad) - py0 * Math.sin(rad)
          const py = 92 + px0 * Math.sin(rad) + py0 * Math.cos(rad)
          return (
            <circle
              key={planet.slug}
              cx={px}
              cy={py}
              r={i === index ? 2.5 : 1.5}
              fill={i === index ? "#ffffff" : "#717480"}
            />
          )
        })}

        {/* Active planet marker */}
        <motion.g
          animate={{ x: mx - 190, y: my - 92 }}
          transition={
            reduced
              ? { duration: 0.05 }
              : { type: "spring", stiffness: 300, damping: 28 }
          }
        >
          <circle cx="190" cy="92" r="11" fill="#08080a" stroke="#f4f4f6" strokeWidth="1.25" />
          <circle cx="190" cy="92" r="4" fill="#f4f4f6" />
        </motion.g>
      </svg>

      {/* Crisp RAM label anchored stably beneath the orbit */}
      <div className="pointer-events-none absolute bottom-1 right-2 font-mono text-[11px] text-silver/80 tabular-nums">
        {size.name} · {size.ramGb} GB
      </div>
    </div>
  )
}
