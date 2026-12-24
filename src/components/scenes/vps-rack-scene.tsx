import { motion, useInView, useReducedMotion } from "motion/react"
import * as React from "react"
import type { VpsCategoryId } from "../../catalog/types"
import { HB_EASE } from "../ui/motion-primitives"

interface VpsRackSceneProps {
  activeCategory: "all" | VpsCategoryId
}

const SEGMENTS: Array<{ id: VpsCategoryId; y: number; height: number }> = [
  { id: "intel", y: 24, height: 42 },
  { id: "amd", y: 78, height: 42 },
  { id: "amd-ryzen", y: 132, height: 42 },
]

/**
 * Layered rack illustration for VPS and VDS pages.
 * Highlights the active CPU platform segment (Intel, AMD, or AMD Ryzen)
 * with clear visual separation between units.
 */
export function VpsRackScene({ activeCategory }: VpsRackSceneProps) {
  const ref = React.useRef<HTMLDivElement>(null)
  const inView = useInView(ref, { amount: 0.2 })
  const reduced = useReducedMotion()

  return (
    <div ref={ref} aria-hidden="true" className="hidden w-[300px] shrink-0 lg:block">
      <svg viewBox="0 0 320 198" className="h-auto w-full" fill="none">
        <rect
          x="10"
          y="10"
          width="300"
          height="178"
          rx="14"
          fill="#0c0c10"
          stroke="#ffffff"
          strokeOpacity="0.14"
          strokeWidth="1.2"
        />

        {SEGMENTS.map((seg, i) => {
          const highlighted = activeCategory === "all" || activeCategory === seg.id
          return (
            <motion.g
              key={seg.id}
              animate={{ opacity: highlighted ? 1 : 0.34 }}
              transition={{ duration: reduced ? 0.05 : 0.24, ease: HB_EASE }}
            >
              <rect
                x="28"
                y={seg.y}
                width="264"
                height={seg.height}
                rx="7"
                fill={highlighted && activeCategory !== "all" ? "#18181f" : "#111115"}
                stroke={highlighted && activeCategory !== "all" ? "#f4f4f6" : "#d8d9e0"}
                strokeOpacity={highlighted && activeCategory !== "all" ? 0.7 : 0.18}
                strokeWidth="1.1"
              />
              {/* Drive bays */}
              {[0, 1, 2, 3, 4].map((bay) => (
                <rect
                  key={bay}
                  x={42 + bay * 28}
                  y={seg.y + 11}
                  width="20"
                  height="20"
                  rx="3"
                  fill="#1a1a22"
                  stroke="#ffffff"
                  strokeOpacity="0.06"
                />
              ))}
              {/* Activity rail */}
              <motion.line
                x1="196"
                y1={seg.y + 21}
                x2="254"
                y2={seg.y + 21}
                stroke="#f4f4f6"
                strokeOpacity={highlighted ? 0.75 : 0.2}
                strokeWidth="1.5"
                strokeLinecap="round"
                initial={{ pathLength: reduced ? 1 : 0.2 }}
                animate={{ pathLength: highlighted ? 1 : 0.3 }}
                transition={{ duration: 0.4, delay: i * 0.06, ease: HB_EASE }}
              />
              <motion.circle
                cx="274"
                cy={seg.y + 21}
                r="3.2"
                fill={highlighted ? "#f4f4f6" : "#5c5f6b"}
                animate={
                  inView && highlighted && !reduced
                    ? { opacity: [0.45, 1, 0.45] }
                    : { opacity: highlighted ? 0.9 : 0.35 }
                }
                transition={{
                  duration: 2.4 + i * 0.45,
                  repeat: Infinity,
                  ease: "easeInOut",
                }}
              />
            </motion.g>
          )
        })}
      </svg>
    </div>
  )
}
