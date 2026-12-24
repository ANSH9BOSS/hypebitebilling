import { motion } from "motion/react"
import type { GameCategory } from "../../catalog/types"
import { HB_EASE } from "../ui/motion-primitives"

/**
 * Compact original monochrome SVG emblems for game genres.
 * Plays a quick stroke/fill accent when selected inside the directory filter.
 */
export function GameGenreEmblem({
  category,
  active = false,
  className = "size-4",
}: {
  category: GameCategory | "All"
  active?: boolean
  className?: string
}) {
  const stroke = active ? "currentColor" : "currentColor"

  return (
    <motion.svg
      viewBox="0 0 20 20"
      className={className}
      fill="none"
      aria-hidden="true"
      animate={{ scale: active ? 1.06 : 1 }}
      transition={{ duration: 0.16, ease: HB_EASE }}
    >
      {category === "All" && (
        <motion.path
          d="M3 10a7 7 0 1 0 14 0 7 7 0 0 0-14 0Zm4 0a3 3 0 1 0 6 0 3 3 0 0 0-6 0Z"
          stroke={stroke}
          strokeWidth="1.4"
          initial={{ pathLength: 0.6 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.28, ease: HB_EASE }}
        />
      )}
      {category === "Sandbox" && (
        <motion.path
          d="M10 2.5 16.5 6.2v7.6L10 17.5 3.5 13.8V6.2L10 2.5Zm0 0v15m-6.5-11.3L10 10l6.5-3.8"
          stroke={stroke}
          strokeWidth="1.35"
          strokeLinejoin="round"
          initial={{ pathLength: 0.5 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.3, ease: HB_EASE }}
        />
      )}
      {category === "Survival" && (
        <motion.path
          d="M10 2.5c2.2 3 4.8 5.2 4.8 8.4a4.8 4.8 0 0 1-9.6 0c0-2.1 1-3.8 2.2-5.1.3 1.4 1 2.2 1.8 2.6-.1-2.2.3-4 .8-5.9Z"
          stroke={stroke}
          strokeWidth="1.35"
          strokeLinejoin="round"
          fill={active ? "currentColor" : "none"}
          fillOpacity={active ? 0.18 : 0}
          initial={{ pathLength: 0.5 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.3, ease: HB_EASE }}
        />
      )}
      {category === "Roleplay" && (
        <motion.path
          d="M10 2.8 15.8 6v4.6c0 3.2-2.5 5.6-5.8 6.8-3.3-1.2-5.8-3.6-5.8-6.8V6L10 2.8Zm-2.3 7.2h4.6"
          stroke={stroke}
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={{ pathLength: 0.5 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.3, ease: HB_EASE }}
        />
      )}
      {category === "Action" && (
        <motion.path
          d="M11.2 2.5 4.8 11h4.6l-.8 6.5 6.6-8.7h-4.7l.7-6.3Z"
          stroke={stroke}
          strokeWidth="1.35"
          strokeLinejoin="round"
          fill={active ? "currentColor" : "none"}
          fillOpacity={active ? 0.18 : 0}
          initial={{ pathLength: 0.5 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.3, ease: HB_EASE }}
        />
      )}
      {category === "Factory" && (
        <motion.path
          d="M3 16.5v-8l4.5 2.8V8.5L12 11.3V6l5-1.5v12H3Z"
          stroke={stroke}
          strokeWidth="1.35"
          strokeLinejoin="round"
          initial={{ pathLength: 0.5 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.3, ease: HB_EASE }}
        />
      )}
      {category === "Sci-Fi" && (
        <motion.g>
          <motion.ellipse
            cx="10"
            cy="10"
            rx="7.5"
            ry="3.1"
            transform="rotate(-24 10 10)"
            stroke={stroke}
            strokeWidth="1.3"
            initial={{ pathLength: 0.45 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.32, ease: HB_EASE }}
          />
          <circle cx="10" cy="10" r="2.2" fill="currentColor" />
        </motion.g>
      )}
    </motion.svg>
  )
}
