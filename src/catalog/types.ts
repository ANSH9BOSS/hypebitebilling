/**
 * HypeBite Hosting — Official Catalog Domain Types
 * All monetary values are stored in integer paise (1 INR = 100 paise).
 */

export type BillingCycle = "weekly" | "monthly" | "yearly"

export type MinecraftTierId = "budget" | "standard" | "premium"

export type VpsCategoryId = "intel" | "amd" | "amd-ryzen"

export type GameCategory =
  | "Sandbox"
  | "Survival"
  | "Roleplay"
  | "Action"
  | "Factory"
  | "Sci-Fi"

export interface MinecraftTierMeta {
  id: MinecraftTierId
  name: string
  route: `/minecraft/${MinecraftTierId}`
  ratePerGbMonthlyPaise: number
  hourlyRatePerGbPaise: number
  description: string
  hourlyDescription: string
}

export interface PlanetarySize {
  slug: string
  name: string
  ramGb: number
}

export interface MinecraftRecurringPlan {
  /** Stable ID including product and tier, e.g. "mc-budget-pluto" */
  id: string
  product: "minecraft"
  tier: MinecraftTierId
  slug: string
  name: string
  ramGb: number
  monthlyPaise: number
  weeklyPaise: number
  yearlyPaise: number
  route: string
}

export interface HourlyLabPreset {
  /** Stable ID including tier, e.g. "mc-lab-premium-quasar" */
  id: string
  tier: MinecraftTierId
  slug: string
  name: string
  ramGb: number
  hourlyPaise: number
  total24hPaise: number
}

export interface DiscordBotPlan {
  /** Stable ID, e.g. "bot-starter" */
  id: string
  product: "discord-bot"
  name: string
  ramLabel: string
  cpuLabel: string
  storageLabel: string
  extraPorts: number
  databases: number
  backups: number
  monthlyPaise: number
  weeklyPaise: number
  yearlyPaise: number
}

export interface VpsPlatform {
  id: string
  category: VpsCategoryId
  name: string
  startingPaise: number
  queryRoute: string
  description: string
}

export interface GamePlan {
  /** Stable ID including product and game slug, e.g. "game-terraria-slime" */
  id: string
  gameSlug: string
  gameName: string
  name: string
  monthlyPaise: number
  ramGb: number
  cpuPercent: number
  storageGb: number
  backups: number
  ports: number
  /** Absent when the source table lists "—" */
  databases?: number
  popular?: boolean
}

export interface GameCatalogEntry {
  slug: string
  name: string
  category: GameCategory
  route: string
  startingPaise: number
  tagline: string
  summary: string
  plans: GamePlan[]
}

export interface ContactMailbox {
  department: string
  email: string
}

export interface OfficialLinks {
  website: string
  controlPanel: string
  billingPortal: string
  statusPage: string
  vdsDiscordOrder: string
}
