import { motion, useInView, useReducedMotion } from "motion/react"
import * as React from "react"
import { HB_EASE } from "../ui/motion-primitives"

/**
 * Compact compute board illustration for Discord Bot Hosting.
 * Traces animate from CPU to memory and NVMe storage, framing the specs cleanly
 * with zero text embedded inside the SVG.
 */
export function ComputeBoardScene() {
  const ref = React.useRef<HTMLDivElement>(null)
  const inView = useInView(ref, { amount: 0.2 })
  const reduced = useReducedMotion()

  return (
    <div ref={ref} aria-hidden="true" className="hidden w-[300px] shrink-0 lg:block">
      <svg viewBox="0 0 320 176" className="h-auto w-full" fill="none">
        {/* PCB frame */}
        <rect
          x="10"
          y="10"
          width="300"
          height="156"
          rx="14"
          fill="#0c0c10"
          stroke="#ffffff"
          strokeOpacity="0.14"
          strokeWidth="1.2"
        />

        {/* Mounting corner holes */}
        {[
          [24, 24],
          [296, 24],
          [24, 152],
          [296, 152],
        ].map(([cx, cy], idx) => (
          <circle
            key={idx}
            cx={cx}
            cy={cy}
            r="3"
            stroke="#d8d9e0"
            strokeOpacity="0.3"
            strokeWidth="1"
          />
        ))}

        {/* PCB traces: CPU -> RAM & CPU -> NVMe */}
        <motion.path
          d="M96 76 H148 V52 H198"
          stroke="#d8d9e0"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={{ pathLength: reduced ? 1 : 0, opacity: 0.25 }}
          animate={inView ? { pathLength: 1, opacity: 0.78 } : { pathLength: 0.2, opacity: 0.2 }}
          transition={{ duration: 0.65, ease: HB_EASE }}
        />
        <motion.path
          d="M96 90 H164 V116 H198"
          stroke="#d8d9e0"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={{ pathLength: reduced ? 1 : 0, opacity: 0.25 }}
          animate={inView ? { pathLength: 1, opacity: 0.78 } : { pathLength: 0.2, opacity: 0.2 }}
          transition={{ duration: 0.72, delay: 0.14, ease: HB_EASE }}
        />
        <motion.path
          d="M96 104 H132 V136 H244"
          stroke="#9ea0a9"
          strokeWidth="1.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeOpacity="0.45"
          initial={{ pathLength: reduced ? 1 : 0 }}
          animate={inView ? { pathLength: 1 } : { pathLength: 0.2 }}
          transition={{ duration: 0.75, delay: 0.22, ease: HB_EASE }}
        />

        {/* Processor block */}
        <rect
          x="36"
          y="58"
          width="60"
          height="60"
          rx="8"
          fill="#15151a"
          stroke="#f4f4f6"
          strokeOpacity="0.55"
          strokeWidth="1.25"
        />
        <rect x="49" y="71" width="34" height="34" rx="4" fill="#202028" />
        <motion.circle
          cx="66"
          cy="88"
          r="5"
          fill="#f4f4f6"
          animate={inView && !reduced ? { opacity: [0.45, 1, 0.45] } : { opacity: 0.85 }}
          transition={{ duration: 2.8, repeat: Infinity, ease: "easeInOut" }}
        />

        {/* Memory module */}
        <rect
          x="198"
          y="34"
          width="84"
          height="36"
          rx="6"
          fill="#15151a"
          stroke="#d8d9e0"
          strokeOpacity="0.35"
          strokeWidth="1"
        />
        {[0, 1, 2, 3].map((i) => (
          <rect
            key={i}
            x={208 + i * 17}
            y="43"
            width="12"
            height="18"
            rx="2"
            fill="#24242c"
          />
        ))}

        {/* NVMe storage module */}
        <rect
          x="198"
          y="98"
          width="84"
          height="36"
          rx="6"
          fill="#15151a"
          stroke="#d8d9e0"
          strokeOpacity="0.35"
          strokeWidth="1"
        />
        <line x1="212" y1="112" x2="268" y2="112" stroke="#d8d9e0" strokeOpacity="0.35" strokeWidth="1.5" strokeLinecap="round" />
        <line x1="212" y1="122" x2="246" y2="122" stroke="#9ea0a9" strokeOpacity="0.35" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    </div>
  )
}
