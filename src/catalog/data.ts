/**
 * HypeBite Hosting — Complete Official Hosting Plans Catalog
 *
 * Typed catalog derived verbatim from the supplied official HypeBite tables
 * (`billing.ts`, `minecraftHosting.ts`, `discordBotHosting.ts`, `vpsHosting.ts`, `games.ts`).
 *
 * Totals:
 * - 36 recurring Minecraft plans (3 tiers × 12 planetary sizes)
 * - 36 Hourly Testing Lab tier/preset combinations (+ custom 1–128 GB, 1–24 hrs)
 * - 4 Discord Bot Hosting plans
 * - 3 VPS inquiry platforms
 * - Custom VDS Hosting inquiry section
 * - 91 Game Server plans across 15 games
 * Total catalog entries: 170 (+ custom VDS)
 */

import { deriveRecurringPrices, rupeesToPaise } from "./pricing"
import type {
  ContactMailbox,
  DiscordBotPlan,
  GameCatalogEntry,
  GamePlan,
  HourlyLabPreset,
  MinecraftRecurringPlan,
  MinecraftTierId,
  MinecraftTierMeta,
  OfficialLinks,
  PlanetarySize,
  VpsPlatform,
} from "./types"

export const OFFICIAL_LINKS: OfficialLinks = {
  website: "https://hypebite.host/",
  controlPanel: "https://panel.hypebite.host/",
  billingPortal: "https://billing.hypebite.host/",
  statusPage: "https://status.hypebite.host/",
  vdsDiscordOrder:
    "https://discord.com/channels/1553018771956826122/1581520982424821891",
}

export const HOSTING_LOCATIONS = ["Delhi", "Mumbai", "Noida"] as const

export const GAME_SHARED_PERKS = [
  "5x Cloud Backups",
  "5x Additional Ports",
  "DDoS Protection",
  "Full File Manager & Console",
  "Automatic Restarts",
  "Mod Support (compatible mods)",
] as const

export const VDS_HIGHLIGHTS = [
  "Dedicated vCPU Threads",
  "Pure NVMe SSD Storage",
  "Always-On DDoS Protection",
  "Custom Indian Locations (Delhi, Mumbai, Noida)",
] as const

export const MINECRAFT_TIERS: Record<MinecraftTierId, MinecraftTierMeta> = {
  budget: {
    id: "budget",
    name: "Budget",
    route: "/minecraft/budget",
    ratePerGbMonthlyPaise: rupeesToPaise(35),
    hourlyRatePerGbPaise: rupeesToPaise(1),
    description:
      "Start your Minecraft adventure with affordable hosting built around your budget.",
    hourlyDescription:
      "Affordable hourly testing for vanilla, Paper, and light plugins.",
  },
  standard: {
    id: "standard",
    name: "Standard",
    route: "/minecraft/standard",
    ratePerGbMonthlyPaise: rupeesToPaise(60),
    hourlyRatePerGbPaise: rupeesToPaise(2),
    description:
      "Take your Minecraft adventure further with hosting designed for growing worlds and communities.",
    hourlyDescription:
      "Balanced hourly performance for modpacks and multiplayer tests.",
  },
  premium: {
    id: "premium",
    name: "Premium",
    route: "/minecraft/premium",
    ratePerGbMonthlyPaise: rupeesToPaise(70),
    hourlyRatePerGbPaise: rupeesToPaise(3),
    description:
      "Elevate your Minecraft experience with Hypebite's premium hosting tier.",
    hourlyDescription:
      "High-performance hourly sandbox for heavy modpack testing sessions.",
  },
}

export const MINECRAFT_TIER_LIST: MinecraftTierMeta[] = [
  MINECRAFT_TIERS.budget,
  MINECRAFT_TIERS.standard,
  MINECRAFT_TIERS.premium,
]

export const PLANETARY_SIZES: PlanetarySize[] = [
  { slug: "pluto", name: "Pluto", ramGb: 2 },
  { slug: "triton", name: "Triton", ramGb: 4 },
  { slug: "mercury", name: "Mercury", ramGb: 6 },
  { slug: "mars", name: "Mars", ramGb: 8 },
  { slug: "venus", name: "Venus", ramGb: 10 },
  { slug: "earth", name: "Earth", ramGb: 12 },
  { slug: "neptune", name: "Neptune", ramGb: 16 },
  { slug: "jupiter", name: "Jupiter", ramGb: 20 },
  { slug: "sun", name: "Sun", ramGb: 24 },
  { slug: "black-hole", name: "Black Hole", ramGb: 32 },
  { slug: "pulsar", name: "Pulsar", ramGb: 48 },
  { slug: "quasar", name: "Quasar", ramGb: 64 },
]

export const MINECRAFT_RECURRING_PLANS: MinecraftRecurringPlan[] = MINECRAFT_TIER_LIST.flatMap(
  (tier) =>
    PLANETARY_SIZES.map((size) => {
      const monthlyPaise = size.ramGb * tier.ratePerGbMonthlyPaise
      const prices = deriveRecurringPrices(monthlyPaise)
      return {
        id: `mc-${tier.id}-${size.slug}`,
        product: "minecraft" as const,
        tier: tier.id,
        slug: size.slug,
        name: size.name,
        ramGb: size.ramGb,
        ...prices,
        route: tier.route,
      }
    })
)

export const HOURLY_LAB_PRESETS: HourlyLabPreset[] = MINECRAFT_TIER_LIST.flatMap((tier) =>
  PLANETARY_SIZES.map((size) => {
    const hourlyPaise = size.ramGb * tier.hourlyRatePerGbPaise
    return {
      id: `mc-lab-${tier.id}-${size.slug}`,
      tier: tier.id,
      slug: size.slug,
      name: size.name,
      ramGb: size.ramGb,
      hourlyPaise,
      total24hPaise: hourlyPaise * 24,
    }
  })
)

export const DISCORD_BOT_PLANS: DiscordBotPlan[] = [
  {
    id: "bot-starter",
    product: "discord-bot",
    name: "Starter",
    ramLabel: "0.5 GB DDR4",
    cpuLabel: "25% High Frequency",
    storageLabel: "2.5 GB NVMe",
    extraPorts: 1,
    databases: 2,
    backups: 2,
    ...deriveRecurringPrices(rupeesToPaise(30)),
  },
  {
    id: "bot-coder",
    product: "discord-bot",
    name: "Coder",
    ramLabel: "1 GB DDR4",
    cpuLabel: "50% High Frequency",
    storageLabel: "5 GB NVMe",
    extraPorts: 1,
    databases: 3,
    backups: 3,
    ...deriveRecurringPrices(rupeesToPaise(60)),
  },
  {
    id: "bot-developer",
    product: "discord-bot",
    name: "Developer",
    ramLabel: "2 GB DDR4",
    cpuLabel: "100% High Frequency",
    storageLabel: "10 GB NVMe",
    extraPorts: 1,
    databases: 4,
    backups: 4,
    ...deriveRecurringPrices(rupeesToPaise(120)),
  },
  {
    id: "bot-high",
    product: "discord-bot",
    name: "High",
    ramLabel: "4 GB DDR4",
    cpuLabel: "150% High Frequency",
    storageLabel: "25 GB NVMe",
    extraPorts: 1,
    databases: 5,
    backups: 5,
    ...deriveRecurringPrices(rupeesToPaise(240)),
  },
]

export const VPS_PLATFORMS: VpsPlatform[] = [
  {
    id: "vps-intel",
    category: "intel",
    name: "Intel VPS",
    startingPaise: rupeesToPaise(500),
    queryRoute: "/vps?category=intel",
    description:
      "Explore Intel-based virtual private server options with Hypebite. Connect with our team on Discord to review available configurations and pricing.",
  },
  {
    id: "vps-amd",
    category: "amd",
    name: "AMD VPS",
    startingPaise: rupeesToPaise(550),
    queryRoute: "/vps?category=amd",
    description:
      "Explore AMD-based virtual private server options with Hypebite. Connect with our team on Discord to discuss available configurations for your workload.",
  },
  {
    id: "vps-amd-ryzen",
    category: "amd-ryzen",
    name: "AMD Ryzen VPS",
    startingPaise: rupeesToPaise(1100),
    queryRoute: "/vps?category=amd-ryzen",
    description:
      "Explore AMD Ryzen-based virtual private server options with Hypebite. Connect with our team on Discord for current availability, configurations and pricing.",
  },
]

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
}

function makeGamePlans(
  gameSlug: string,
  gameName: string,
  rows: Array<{
    name: string
    price: number
    ram: number
    cpu: number
    storage: number
    databases?: number
    popular?: boolean
  }>
): GamePlan[] {
  return rows.map((row) => ({
    id: `game-${gameSlug}-${slugify(row.name)}`,
    gameSlug,
    gameName,
    name: row.name,
    monthlyPaise: rupeesToPaise(row.price),
    ramGb: row.ram,
    cpuPercent: row.cpu,
    storageGb: row.storage,
    backups: 5,
    ports: 5,
    ...(row.databases !== undefined ? { databases: row.databases } : {}),
    ...(row.popular ? { popular: true } : {}),
  }))
}

export const GAME_CATALOG: GameCatalogEntry[] = [
  {
    slug: "hytale",
    name: "Hytale",
    category: "Sandbox",
    route: "/games/hytale",
    startingPaise: rupeesToPaise(199),
    tagline: "Power Meets Performance",
    summary:
      "High-clock NVMe hosting ready for adventure worlds, modding, and active multiplayer communities across India.",
    plans: makeGamePlans("hytale", "Hytale", [
      { name: "Pebble", price: 199, ram: 4, cpu: 200, storage: 15 },
      { name: "Scout", price: 299, ram: 6, cpu: 300, storage: 25 },
      { name: "Explorer", price: 449, ram: 8, cpu: 400, storage: 40, popular: true },
      { name: "Warrior", price: 699, ram: 12, cpu: 500, storage: 60 },
      { name: "Champion", price: 1099, ram: 16, cpu: 600, storage: 100, databases: 5 },
      { name: "Titan", price: 1599, ram: 24, cpu: 800, storage: 120, databases: 5 },
      { name: "Legend", price: 1999, ram: 32, cpu: 1000, storage: 160, databases: 5 },
    ]),
  },
  {
    slug: "rust",
    name: "Rust",
    category: "Survival",
    route: "/games/rust",
    startingPaise: rupeesToPaise(249),
    tagline: "Low-Latency PvP & Wipe Performance",
    summary:
      "Built to handle high-population Rust wipes, Oxide/uMod plugins, and fast map saves without lag spikes.",
    plans: makeGamePlans("rust", "Rust", [
      { name: "Survivor", price: 249, ram: 4, cpu: 200, storage: 30 },
      { name: "Wasteland", price: 449, ram: 8, cpu: 400, storage: 50 },
      { name: "Raider", price: 649, ram: 12, cpu: 600, storage: 70, popular: true },
      { name: "Outlaw", price: 899, ram: 16, cpu: 800, storage: 100 },
      { name: "Warlord", price: 1399, ram: 24, cpu: 1000, storage: 150 },
      { name: "Annihilator", price: 1899, ram: 32, cpu: 1200, storage: 200 },
    ]),
  },
  {
    slug: "palworld",
    name: "Palworld",
    category: "Survival",
    route: "/games/palworld",
    startingPaise: rupeesToPaise(399),
    tagline: "Smooth Co-Op Bases & Raids",
    summary:
      "Generous RAM headroom and fast NVMe storage tuned for dedicated Palworld worlds, bases, and guild play.",
    plans: makeGamePlans("palworld", "Palworld", [
      { name: "Tamer", price: 399, ram: 8, cpu: 300, storage: 40 },
      { name: "Explorer", price: 599, ram: 12, cpu: 400, storage: 60, popular: true },
      { name: "Hunter", price: 899, ram: 16, cpu: 600, storage: 80, databases: 5 },
      { name: "Warrior", price: 1399, ram: 24, cpu: 800, storage: 120, databases: 5 },
      { name: "Legend", price: 1899, ram: 32, cpu: 1000, storage: 160, databases: 5 },
    ]),
  },
  {
    slug: "terraria",
    name: "Terraria",
    category: "Sandbox",
    route: "/games/terraria",
    startingPaise: rupeesToPaise(99),
    tagline: "Vanilla & tModLoader Ready",
    summary:
      "Affordable always-on Terraria servers for classic worlds, Calamity runs, and modded multiplayer adventures.",
    plans: makeGamePlans("terraria", "Terraria", [
      { name: "Slime", price: 99, ram: 2, cpu: 100, storage: 10 },
      { name: "Miner", price: 149, ram: 4, cpu: 200, storage: 15 },
      { name: "Warrior", price: 249, ram: 6, cpu: 300, storage: 25, popular: true },
      { name: "Champion", price: 399, ram: 8, cpu: 400, storage: 40 },
      { name: "Titan", price: 599, ram: 12, cpu: 500, storage: 60, databases: 5 },
      { name: "Legend", price: 899, ram: 16, cpu: 600, storage: 80, databases: 5 },
    ]),
  },
  {
    slug: "fivem",
    name: "GTA V / FiveM",
    category: "Roleplay",
    route: "/games/fivem",
    startingPaise: rupeesToPaise(299),
    tagline: "Custom RP Frameworks & Scripts",
    summary:
      "High-frequency hosting built for ESX, QBCore, custom vehicles, MLOs, and busy Indian roleplay servers.",
    plans: makeGamePlans("fivem", "GTA V / FiveM", [
      { name: "Rookie", price: 299, ram: 4, cpu: 200, storage: 30 },
      { name: "Street", price: 499, ram: 6, cpu: 300, storage: 40 },
      { name: "Turbo", price: 699, ram: 8, cpu: 400, storage: 50, popular: true },
      { name: "Elite", price: 999, ram: 12, cpu: 500, storage: 70, databases: 5 },
      { name: "Dominator", price: 1399, ram: 16, cpu: 600, storage: 100, databases: 5 },
      { name: "Predator", price: 1899, ram: 24, cpu: 800, storage: 150, databases: 5 },
      { name: "Legend", price: 2499, ram: 32, cpu: 1000, storage: 200, databases: 5 },
    ]),
  },
  {
    slug: "ark",
    name: "ARK: Survival Evolved",
    category: "Survival",
    route: "/games/ark",
    startingPaise: rupeesToPaise(299),
    tagline: "Clusters, Mods & Fast Map Loads",
    summary:
      "High-memory ARK servers with NVMe storage, automatic restarts, and full support for compatible mods.",
    plans: makeGamePlans("ark", "ARK: Survival Evolved", [
      { name: "Dodo", price: 299, ram: 6, cpu: 200, storage: 30 },
      { name: "Raptor", price: 499, ram: 8, cpu: 300, storage: 50 },
      { name: "Trike", price: 699, ram: 12, cpu: 400, storage: 70, popular: true },
      { name: "Rex", price: 999, ram: 16, cpu: 500, storage: 100 },
      { name: "Spino", price: 1499, ram: 24, cpu: 700, storage: 150 },
      { name: "Giganotosaurus", price: 2199, ram: 32, cpu: 1000, storage: 200 },
    ]),
  },
  {
    slug: "project-zomboid",
    name: "Project Zomboid",
    category: "Survival",
    route: "/games/project-zomboid",
    startingPaise: rupeesToPaise(149),
    tagline: "Persistent Apocalyptic Co-Op",
    summary:
      "Stable memory allocation and rapid backups for long-running Project Zomboid builds with Workshop mods.",
    plans: makeGamePlans("project-zomboid", "Project Zomboid", [
      { name: "Survivor", price: 149, ram: 4, cpu: 200, storage: 20 },
      { name: "Scavenger", price: 299, ram: 6, cpu: 300, storage: 30 },
      { name: "Builder", price: 449, ram: 8, cpu: 400, storage: 40, popular: true },
      { name: "Veteran", price: 699, ram: 12, cpu: 500, storage: 60, databases: 5 },
      { name: "Apocalypse", price: 999, ram: 16, cpu: 700, storage: 80, databases: 5 },
      { name: "Immortal", price: 1499, ram: 24, cpu: 900, storage: 120, databases: 5 },
    ]),
  },
  {
    slug: "left-4-dead-2",
    name: "Left 4 Dead 2",
    category: "Action",
    route: "/games/left-4-dead-2",
    startingPaise: rupeesToPaise(99),
    tagline: "Snappy Tickrate Co-Op & Versus",
    summary:
      "Responsive Indian servers tailored for custom campaigns, SourceMod plugins, and competitive Versus matches.",
    plans: makeGamePlans("left-4-dead-2", "Left 4 Dead 2", [
      { name: "Survivor", price: 99, ram: 2, cpu: 100, storage: 15 },
      { name: "Hunter", price: 199, ram: 4, cpu: 200, storage: 25 },
      { name: "Smoker", price: 299, ram: 6, cpu: 300, storage: 35, popular: true },
      { name: "Tank", price: 449, ram: 8, cpu: 400, storage: 50, databases: 5 },
      { name: "Witch", price: 699, ram: 12, cpu: 500, storage: 70, databases: 5 },
      { name: "Apocalypse", price: 999, ram: 16, cpu: 600, storage: 100, databases: 5 },
    ]),
  },
  {
    slug: "valheim",
    name: "Valheim",
    category: "Survival",
    route: "/games/valheim",
    startingPaise: rupeesToPaise(149),
    tagline: "Dedicated Viking Realms 24/7",
    summary:
      "Keep your longhouse and Mistlands progress online around the clock with Valheim Plus & BepInEx compatibility.",
    plans: makeGamePlans("valheim", "Valheim", [
      { name: "Viking", price: 149, ram: 4, cpu: 200, storage: 20 },
      { name: "Warrior", price: 299, ram: 6, cpu: 300, storage: 30 },
      { name: "Berserker", price: 449, ram: 8, cpu: 400, storage: 40, popular: true },
      { name: "Jarl", price: 699, ram: 12, cpu: 500, storage: 60, databases: 5 },
      { name: "Einherjar", price: 999, ram: 16, cpu: 700, storage: 80, databases: 5 },
      { name: "Odin", price: 1499, ram: 24, cpu: 900, storage: 120, databases: 5 },
    ]),
  },
  {
    slug: "v-rising",
    name: "V Rising",
    category: "Action",
    route: "/games/v-rising",
    startingPaise: rupeesToPaise(199),
    tagline: "Build Castles Without Downtime",
    summary:
      "Reliable PvE and PvP V Rising hosting engineered for smooth combat, clan castles, and low latency across India.",
    plans: makeGamePlans("v-rising", "V Rising", [
      { name: "Neophyte", price: 199, ram: 4, cpu: 200, storage: 25 },
      { name: "Bloodhunter", price: 349, ram: 6, cpu: 300, storage: 35 },
      { name: "Slayer", price: 499, ram: 8, cpu: 400, storage: 50, popular: true },
      { name: "Nightstalker", price: 749, ram: 12, cpu: 500, storage: 70, databases: 5 },
      { name: "Vampire Lord", price: 1099, ram: 16, cpu: 700, storage: 100, databases: 5 },
      { name: "Dracula", price: 1599, ram: 24, cpu: 900, storage: 150, databases: 5 },
    ]),
  },
  {
    slug: "enshrouded",
    name: "Enshrouded",
    category: "Survival",
    route: "/games/enshrouded",
    startingPaise: rupeesToPaise(299),
    tagline: "Co-Op Voxel World Hosting",
    summary:
      "High-memory Enshrouded instances with automated backups so your squad can build and explore anytime.",
    plans: makeGamePlans("enshrouded", "Enshrouded", [
      { name: "Rookie", price: 299, ram: 6, cpu: 200, storage: 30 },
      { name: "Ranger", price: 499, ram: 8, cpu: 300, storage: 40 },
      { name: "Warrior", price: 699, ram: 12, cpu: 400, storage: 60, popular: true },
      { name: "Champion", price: 999, ram: 16, cpu: 600, storage: 80, databases: 5 },
      { name: "Legend", price: 1499, ram: 24, cpu: 800, storage: 120, databases: 5 },
      { name: "Immortal", price: 1999, ram: 32, cpu: 1000, storage: 160, databases: 5 },
    ]),
  },
  {
    slug: "unturned",
    name: "Unturned",
    category: "Action",
    route: "/games/unturned",
    startingPaise: rupeesToPaise(99),
    tagline: "RocketMod & Workshop Ready",
    summary:
      "Lightweight, DDoS-protected Unturned hosting for PvP communities, RP maps, and custom Workshop plugins.",
    plans: makeGamePlans("unturned", "Unturned", [
      { name: "Scavenger", price: 99, ram: 2, cpu: 100, storage: 15 },
      { name: "Survivor", price: 199, ram: 4, cpu: 200, storage: 25 },
      { name: "Ranger", price: 299, ram: 6, cpu: 300, storage: 35, popular: true },
      { name: "Commander", price: 449, ram: 8, cpu: 400, storage: 50, databases: 5 },
      { name: "Warrior", price: 699, ram: 12, cpu: 500, storage: 70, databases: 5 },
      { name: "Apocalypse", price: 999, ram: 16, cpu: 600, storage: 100, databases: 5 },
    ]),
  },
  {
    slug: "satisfactory",
    name: "Satisfactory",
    category: "Factory",
    route: "/games/satisfactory",
    startingPaise: rupeesToPaise(299),
    tagline: "Power Massive Automated Factories",
    summary:
      "Dedicated CPU headroom and speedy NVMe saves engineered for megabases, train networks, and 1.0 co-op.",
    plans: makeGamePlans("satisfactory", "Satisfactory", [
      { name: "Engineer", price: 299, ram: 6, cpu: 200, storage: 30 },
      { name: "Builder", price: 499, ram: 8, cpu: 300, storage: 40 },
      { name: "Industrial", price: 699, ram: 12, cpu: 400, storage: 60, popular: true },
      { name: "Automation", price: 999, ram: 16, cpu: 600, storage: 80, databases: 5 },
      { name: "Mega Factory", price: 1499, ram: 24, cpu: 800, storage: 120, databases: 5 },
      { name: "FICSIT Elite", price: 1999, ram: 32, cpu: 1000, storage: 160, databases: 5 },
    ]),
  },
  {
    slug: "space-engineers",
    name: "Space Engineers",
    category: "Sci-Fi",
    route: "/games/space-engineers",
    startingPaise: rupeesToPaise(299),
    tagline: "Keep Sim Speed High in Orbit",
    summary:
      "High-frequency computing designed for complex grids, voxel asteroids, and modded multiplayer fleets.",
    plans: makeGamePlans("space-engineers", "Space Engineers", [
      { name: "Explorer", price: 299, ram: 6, cpu: 200, storage: 30 },
      { name: "Engineer", price: 499, ram: 8, cpu: 300, storage: 40 },
      { name: "Builder", price: 699, ram: 12, cpu: 400, storage: 60, popular: true },
      { name: "Commander", price: 999, ram: 16, cpu: 600, storage: 80, databases: 5 },
      { name: "Galactic", price: 1499, ram: 24, cpu: 800, storage: 120, databases: 5 },
      { name: "Overlord", price: 1999, ram: 32, cpu: 1000, storage: 160, databases: 5 },
    ]),
  },
  {
    slug: "starbound",
    name: "Starbound",
    category: "Sci-Fi",
    route: "/games/starbound",
    startingPaise: rupeesToPaise(99),
    tagline: "Explore Infinite Galaxies Together",
    summary:
      "Consistent uptime for Starbound universes, Frackin’ Universe modpacks, and dedicated friend groups.",
    plans: makeGamePlans("starbound", "Starbound", [
      { name: "Novice", price: 99, ram: 2, cpu: 100, storage: 15 },
      { name: "Explorer", price: 199, ram: 4, cpu: 200, storage: 25 },
      { name: "Adventurer", price: 299, ram: 6, cpu: 300, storage: 35, popular: true },
      { name: "Galactic", price: 449, ram: 8, cpu: 400, storage: 50 },
      { name: "Legendary", price: 699, ram: 12, cpu: 500, storage: 70 },
      { name: "Cosmic", price: 999, ram: 16, cpu: 600, storage: 100 },
    ]),
  },
]

export const ALL_GAME_PLANS: GamePlan[] = GAME_CATALOG.flatMap((g) => g.plans)

export const CONTACT_MAILBOXES: ContactMailbox[] = [
  { department: "General Enquiries", email: "mail@hypebite.host" },
  { department: "Technical Support", email: "support@hypebite.host" },
  { department: "Billing", email: "billing@hypebite.host" },
  { department: "Abuse Reports", email: "abuse@hypebite.host" },
  { department: "Partnerships", email: "partnerships@hypebite.host" },
  { department: "Founder (Pratham Singla)", email: "pratham@hypebite.host" },
  { department: "Founder (Sagar Mandal)", email: "sagar@hypebite.host" },
]
