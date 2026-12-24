import { motion, useReducedMotion } from "motion/react"
import * as React from "react"
import { formatINR } from "../../catalog/pricing"
import { HB_EASE } from "../ui/motion-primitives"

interface HourlyDialSceneProps {
  hours: number
  ramGb: number
  totalPaise: number
  onChangeHours: (hours: number) => void
}

const CX = 110
const CY = 110
const RADIUS = 82
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

/**
 * Interactive circular duration dial (1–24 hours) for the Minecraft Hourly Testing Lab.
 * Visualizes selected session length and RAM ring while staying paired with the
 * keyboard-accessible slider and number input.
 */
export function HourlyDialScene({
  hours,
  ramGb,
  totalPaise,
  onChangeHours,
}: HourlyDialSceneProps) {
  const reduced = useReducedMotion()
  const svgRef = React.useRef<SVGSVGElement>(null)
  const draggingRef = React.useRef(false)

  const progress = Math.max(1, Math.min(24, hours)) / 24
  const ramRatio = Math.max(1, Math.min(128, ramGb)) / 128

  const angleRad = progress * Math.PI * 2 - Math.PI / 2
  const knobX = CX + Math.cos(angleRad) * RADIUS
  const knobY = CY + Math.sin(angleRad) * RADIUS

  const updateFromClientPoint = React.useCallback(
    (clientX: number, clientY: number) => {
      const svg = svgRef.current
      if (!svg) return
      const rect = svg.getBoundingClientRect()
      const x = clientX - (rect.left + rect.width / 2)
      const y = clientY - (rect.top + rect.height / 2)
      let deg = (Math.atan2(y, x) * 180) / Math.PI + 90
      if (deg < 0) deg += 360
      const mapped = Math.round((deg / 360) * 24)
      const clamped = Math.max(1, Math.min(24, mapped === 0 ? 24 : mapped))
      onChangeHours(clamped)
    },
    [onChangeHours]
  )

  return (
    <div className="flex flex-col items-center justify-center">
      <svg
        ref={svgRef}
        viewBox="0 0 220 220"
        aria-hidden="true"
        onPointerDown={(e) => {
          draggingRef.current = true
          e.currentTarget.setPointerCapture(e.pointerId)
          updateFromClientPoint(e.clientX, e.clientY)
        }}
        onPointerMove={(e) => {
          if (draggingRef.current) {
            updateFromClientPoint(e.clientX, e.clientY)
          }
        }}
        onPointerUp={() => {
          draggingRef.current = false
        }}
        onPointerCancel={() => {
          draggingRef.current = false
        }}
        className="size-48 cursor-pointer touch-none select-none sm:size-52"
        fill="none"
      >
        {/* Outer guide ring */}
        <circle cx={CX} cy={CY} r={RADIUS} stroke="var(--border)" strokeWidth="6" />

        {/* Inner subtle RAM fill indicator */}
        <circle cx={CX} cy={CY} r="62" stroke="var(--muted)" strokeWidth="2.5" />
        <motion.circle
          cx={CX}
          cy={CY}
          r="62"
          stroke="var(--steel)"
          strokeOpacity="0.6"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={2 * Math.PI * 62}
          transform={`rotate(-90 ${CX} ${CY})`}
          animate={{ strokeDashoffset: (1 - ramRatio) * 2 * Math.PI * 62 }}
          transition={{ duration: reduced ? 0.05 : 0.28, ease: HB_EASE }}
        />

        {/* 24 hour tick markers */}
        {Array.from({ length: 24 }, (_, idx) => {
          const hour = idx + 1
          const a = (hour / 24) * Math.PI * 2 - Math.PI / 2
          const major = hour % 6 === 0
          const r1 = major ? RADIUS - 13 : RADIUS - 9
          const r2 = RADIUS - 4
          return (
            <line
              key={hour}
              x1={CX + Math.cos(a) * r1}
              y1={CY + Math.sin(a) * r1}
              x2={CX + Math.cos(a) * r2}
              y2={CY + Math.sin(a) * r2}
              stroke={hour <= hours ? "var(--foreground)" : "var(--input)"}
              strokeWidth={major ? "1.75" : "1"}
              strokeLinecap="round"
            />
          )
        })}

        {/* Active duration arc */}
        <motion.circle
          cx={CX}
          cy={CY}
          r={RADIUS}
          stroke="var(--foreground)"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={CIRCUMFERENCE}
          transform={`rotate(-90 ${CX} ${CY})`}
          animate={{ strokeDashoffset: (1 - progress) * CIRCUMFERENCE }}
          transition={{ duration: reduced ? 0.05 : 0.24, ease: HB_EASE }}
        />

        {/* Draggable handle */}
        <motion.g
          animate={{ x: knobX - CX, y: knobY - CY }}
          transition={{ duration: reduced ? 0.02 : 0.16, ease: HB_EASE }}
        >
          <circle cx={CX} cy={CY} r="9" fill="var(--foreground)" stroke="var(--background)" strokeWidth="2.5" />
        </motion.g>

        {/* Center stable readout */}
        <text
          x={CX}
          y={CY - 12}
          textAnchor="middle"
          fill="var(--muted-foreground)"
          fontSize="10"
          fontFamily="var(--font-mono)"
          letterSpacing="0.12em"
        >
          {hours} {hours === 1 ? "HOUR" : "HOURS"}
        </text>
        <text
          x={CX}
          y={CY + 14}
          textAnchor="middle"
          fill="var(--foreground)"
          fontSize="24"
          fontWeight="600"
          fontFamily="var(--font-display)"
          style={{ fontVariantNumeric: "tabular-nums" }}
        >
          {formatINR(totalPaise)}
        </text>
        <text
          x={CX}
          y={CY + 31}
          textAnchor="middle"
          fill="var(--muted-foreground)"
          fontSize="10"
          fontFamily="var(--font-mono)"
        >
          {ramGb} GB RAM
        </text>
      </svg>
    </div>
  )
}
