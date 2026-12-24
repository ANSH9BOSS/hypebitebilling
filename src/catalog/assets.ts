/**
 * HypeBite Hosting — Editorial Visual Assets
 * Original product-specific artwork saved inside `src/assets/images/` with zero text or watermarks.
 */

import type { GameCategory, MinecraftTierId } from "./types"

export interface ArtworkAsset {
  src: string
  alt: string
}

export const STUDIO_SCENES = {
  /** Photorealistic graphite server rack positioned right for desktop homepage hero */
  heroRack: "/src/assets/images/hero_server_rack_1798123683986.jpg",
  /** Vertical centered server rack crop for mobile homepage hero */
  heroRackMobile: "/src/assets/images/hero_rack_mobile_1798125210815.jpg",
  /** Isometric voxel terrain with integrated graphite server cube */
  minecraftWorld: "/src/assets/images/editorial_minecraft_world_1798124888362.jpg",
  /** Distinct voxel scenes per Minecraft tier */
  minecraftTiers: {
    budget: {
      src: "/src/assets/images/mc_budget_shelter_1798125210167.jpg",
      alt: "Voxel starter shelter built from timber and stone beside a clear forest river",
    },
    standard: {
      src: "/src/assets/images/editorial_minecraft_world_1798124888362.jpg",
      alt: "Isometric voxel outpost diorama with mossy stone cliffs, water, and a graphite server cube",
    },
    premium: {
      src: "/src/assets/images/mc_premium_mountain_1798125210104.jpg",
      alt: "Sprawling voxel mountain citadel with a graphite server outpost built into a stone cliff arch",
    },
  } satisfies Record<MinecraftTierId, ArtworkAsset>,
  /** Voxel test world on workbench beside compact brushed-graphite server and terrain samples */
  hourlyLab: "/src/assets/images/hourly_lab_voxel_1798125210996.jpg",
  /** Unbranded compact compute board inside machined aluminum enclosure with blue-violet edge light */
  discordBots: "/src/assets/images/discord_bot_board_clean_1798125277642.jpg",
  /** Rack-mounted server partially pulled out on telescopic steel rails */
  vpsModule: "/src/assets/images/vps_rails_pullout_1798125211748.jpg",
  /** Wide symmetrical dedicated cabinet corridor with floor reflections */
  vdsHall: "/src/assets/images/editorial_vds_hall_1798124890631.jpg",
} as const

export const GAME_ARTWORK: Record<string, ArtworkAsset> = {
  hytale: {
    src: "/src/assets/images/game_hytale_valley_1798125277615.jpg",
    alt: "Sunlit fantasy voxel valley with mossy stone ruins, arched bridge, and forest stream",
  },
  rust: {
    src: "/src/assets/images/editorial_survival_terrain_1798124889452.jpg",
    alt: "Weathered coastal industrial settlement under overcast skies",
  },
  palworld: {
    src: "/src/assets/images/game_palworld_island_1798125278654.jpg",
    alt: "Bright coastal island hills with a hand-built timber co-op outpost by turquoise water",
  },
  terraria: {
    src: "/src/assets/images/game_terraria_cavern_1798125279824.jpg",
    alt: "Original 2D pixel-art underground cavern with glowing mineral veins, timber bridges, and lantern workshop",
  },
  fivem: {
    src: "/src/assets/images/editorial_roleplay_street_1798124889235.jpg",
    alt: "Modern city street at night after rain under warm amber streetlights",
  },
  ark: {
    src: "/src/assets/images/game_ark_valley_1798125280373.jpg",
    alt: "Misty prehistoric fern valley with towering cliffs and distant silhouettes across a dawn lake",
  },
  "project-zomboid": {
    src: "/src/assets/images/game_zomboid_street_1798125277595.jpg",
    alt: "Elevated isometric view of a quiet overgrown suburban street under overcast skies",
  },
  "left-4-dead-2": {
    src: "/src/assets/images/game_l4d2_checkpoint_1798125304119.jpg",
    alt: "Abandoned concrete evacuation checkpoint in heavy rain at dusk with steel barriers",
  },
  valheim: {
    src: "/src/assets/images/game_valheim_hall_1798125307842.jpg",
    alt: "Nordic carved timber longhall beside a foggy rocky fjord with warm hearth light inside",
  },
  "v-rising": {
    src: "/src/assets/images/game_vrising_fortress_1798125307437.jpg",
    alt: "Tall gothic stone fortress overlooking a misty moonlit pine forest",
  },
  enshrouded: {
    src: "/src/assets/images/game_enshrouded_village_1798125307040.jpg",
    alt: "Mist-covered mountain village with ruined stone arches and warm torchlight along terraced cliffs",
  },
  unturned: {
    src: "/src/assets/images/game_unturned_outpost_1798125311454.jpg",
    alt: "Stylized low-poly rural road through pine forest beside a wooden barricaded watchtower outpost",
  },
  satisfactory: {
    src: "/src/assets/images/game_satisfactory_valley_1798125311077.jpg",
    alt: "Modern automated factory complex with elevated steel conveyor lines spanning a green waterfall valley",
  },
  "space-engineers": {
    src: "/src/assets/images/game_space_engineers_1798125310640.jpg",
    alt: "Modular brushed-steel orbital space station beside a rocky asteroid above a lit planet horizon",
  },
  starbound: {
    src: "/src/assets/images/game_starbound_outpost_1798125309674.jpg",
    alt: "Original pixel-art sci-fi research outpost perched on an alien cliff beneath ringed moons",
  },
}

const GENRE_FALLBACK_SLUGS: Record<GameCategory, string> = {
  Survival: "rust",
  Roleplay: "fivem",
  Factory: "satisfactory",
  "Sci-Fi": "space-engineers",
  Sandbox: "hytale",
  Action: "v-rising",
}

export function getGameArtwork(slug: string, category: GameCategory = "Action"): ArtworkAsset {
  return GAME_ARTWORK[slug] ?? GAME_ARTWORK[GENRE_FALLBACK_SLUGS[category]]
}

export function getGameGenreArtwork(category: GameCategory): ArtworkAsset {
  return GAME_ARTWORK[GENRE_FALLBACK_SLUGS[category]]
}
