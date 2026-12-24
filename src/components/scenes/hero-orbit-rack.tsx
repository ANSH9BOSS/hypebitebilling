import { motion, useInView, useReducedMotion, useScroll, useTransform } from "motion/react"
import * as React from "react"
import { HB_EASE } from "../ui/motion-primitives"

const RACK_ROWS = [0, 1, 2, 3, 4, 5, 6]

/**
 * Original inline SVG hero artwork:
 * - Thin orbital path draws behind the HypeBite logo with a traveling silver highlight.
 * - Layered server rack powers up in sequential horizontal rows.
 * - Subtle scroll-linked parallax depth and offscreen animation pause.
 */
export function HeroOrbitRack({ playFullIntro }: { playFullIntro: boolean }) {
  const containerRef = React.useRef<HTMLDivElement>(null)
  const inView = useInView(containerRef, { amount: 0.1 })
  const reduced = useReducedMotion()

  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ["start start", "end start"],
  })
  const rackY = useTransform(scrollYProgress, [0, 1], [0, reduced ? 0 : 28])
  const orbitY = useTransform(scrollYProgress, [0, 1], [0, reduced ? 0 : -18])

  const shouldAnimateContinuous = inView && !reduced

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="pointer-events-none relative h-full w-full select-none overflow-hidden"
    >
      {/* Orbital paths behind hero & logo */}
      <motion.div
        style={{ y: orbitY }}
        className="absolute inset-0 flex items-center justify-center"
      >
        <svg
          viewBox="0 0 920 520"
          className="h-full w-full max-w-none"
          fill="none"
          preserveAspectRatio="xMidYMid slice"
        >
          <defs>
            <linearGradient id="hb-orbit-grad" x1="120" y1="360" x2="820" y2="120" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#d8d9e0" stopOpacity="0" />
              <stop offset="28%" stopColor="#d8d9e0" stopOpacity="0.28" />
              <stop offset="52%" stopColor="#ffffff" stopOpacity="0.72" />
              <stop offset="78%" stopColor="#a1a4b0" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#d8d9e0" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="hb-orbit-trail" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
              <stop offset="50%" stopColor="#f4f4f6" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
            </linearGradient>
          </defs>

          {/* Outer hairline orbit */}
          <motion.ellipse
            cx="560"
            cy="255"
            rx="390"
            ry="128"
            transform="rotate(-17 560 255)"
            stroke="url(#hb-orbit-grad)"
            strokeWidth="1.25"
            initial={playFullIntro && !reduced ? { pathLength: 0, opacity: 0 } : { pathLength: 1, opacity: 0.7 }}
            animate={{ pathLength: 1, opacity: 0.7 }}
            transition={{ duration: playFullIntro ? 0.9 : 0.3, ease: HB_EASE }}
          />

          {/* Secondary counter-orbit */}
          <motion.ellipse
            cx="560"
            cy="265"
            rx="310"
            ry="88"
            transform="rotate(-12 560 265)"
            stroke="#d8d9e0"
            strokeOpacity="0.16"
            strokeWidth="1"
            strokeDasharray="6 10"
            initial={{ opacity: playFullIntro && !reduced ? 0 : 0.5 }}
            animate={{ opacity: 0.5 }}
            transition={{ duration: 0.7, delay: 0.15, ease: HB_EASE }}
          />

          {/* Traveling silver highlight segment */}
          {shouldAnimateContinuous && (
            <motion.ellipse
              cx="560"
              cy="255"
              rx="390"
              ry="128"
              transform="rotate(-17 560 255)"
              stroke="#ffffff"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray="110 1750"
              initial={{ strokeDashoffset: 0, opacity: 0.85 }}
              animate={{ strokeDashoffset: -1860 }}
              transition={{ duration: 8.5, repeat: Infinity, ease: "linear" }}
            />
          )}
        </svg>
      </motion.div>

      {/* Illustrated brushed-graphite server rack powering up in rows */}
      <motion.div
        style={{ y: rackY }}
        className="absolute right-0 top-1/2 hidden w-[360px] -translate-y-1/2 sm:block lg:right-4 lg:w-[400px]"
      >
        <svg viewBox="0 0 380 420" className="h-auto w-full" fill="none">
          <defs>
            <linearGradient id="hb-rack-frame" x1="20" y1="10" x2="360" y2="410" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#23232a" />
              <stop offset="50%" stopColor="#131317" />
              <stop offset="100%" stopColor="#0c0c0f" />
            </linearGradient>
            <linearGradient id="hb-rack-edge" x1="0" y1="0" x2="380" y2="0" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#d8d9e0" stopOpacity="0.1" />
              <stop offset="50%" stopColor="#ffffff" stopOpacity="0.32" />
              <stop offset="100%" stopColor="#d8d9e0" stopOpacity="0.08" />
            </linearGradient>
          </defs>

          {/* Outer rack chassis */}
          <rect
            x="24"
            y="18"
            width="332"
            height="384"
            rx="16"
            fill="url(#hb-rack-frame)"
            stroke="url(#hb-rack-edge)"
            strokeWidth="1.25"
          />
          {/* Vertical mounting rails */}
          <line x1="46" y1="36" x2="46" y2="384" stroke="#ffffff" strokeOpacity="0.07" strokeWidth="1" />
          <line x1="334" y1="36" x2="334" y2="384" stroke="#ffffff" strokeOpacity="0.07" strokeWidth="1" />

          {/* Sequential server units powering on */}
          {RACK_ROWS.map((row) => {
            const y = 40 + row * 48
            const activeDelay = playFullIntro ? 0.18 + row * 0.085 : 0.03 * row
            return (
              <motion.g
                key={row}
                initial={
                  playFullIntro && !reduced
                    ? { opacity: 0.2, y: 4 }
                    : { opacity: 1, y: 0 }
                }
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, delay: activeDelay, ease: HB_EASE }}
              >
                <rect
                  x="56"
                  y={y}
                  width="268"
                  height="38"
                  rx="6"
                  fill="#0b0b0e"
                  stroke="#ffffff"
                  strokeOpacity={row === 2 || row === 3 ? "0.2" : "0.09"}
                  strokeWidth="1"
                />
                {/* Brushed vent slats */}
                {[0, 1, 2, 3, 4, 5, 6].map((slot) => (
                  <rect
                    key={slot}
                    x={70 + slot * 22}
                    y={y + 11}
                    width="14"
                    height="16"
                    rx="2"
                    fill="#18181d"
                    stroke="#ffffff"
                    strokeOpacity="0.05"
                  />
                ))}
                {/* Drive activity rail */}
                <motion.line
                  x1="234"
                  y1={y + 19}
                  x2="286"
                  y2={y + 19}
                  stroke="#d8d9e0"
                  strokeOpacity={row === 2 ? "0.65" : "0.25"}
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  initial={playFullIntro && !reduced ? { pathLength: 0 } : { pathLength: 1 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 0.4, delay: activeDelay + 0.12, ease: HB_EASE }}
                />
                {/* Bay indicator dot */}
                <motion.circle
                  cx="305"
                  cy={y + 19}
                  r="3"
                  fill={row === 2 ? "#f4f4f6" : "#8b8e99"}
                  animate={
                    shouldAnimateContinuous
                      ? { opacity: [0.35, 1, 0.35] }
                      : { opacity: row === 2 ? 0.95 : 0.45 }
                  }
                  transition={
                    shouldAnimateContinuous
                      ? {
                          duration: 2.6 + (row % 3) * 0.7,
                          repeat: Infinity,
                          delay: row * 0.3,
                          ease: "easeInOut",
                        }
                      : undefined
                  }
                />
              </motion.g>
            )
          })}
        </svg>
      </motion.div>
    </div>
  )
}
