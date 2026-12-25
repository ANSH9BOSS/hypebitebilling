import { describe, expect, it } from "vitest"
import { validatePlanDeploymentChoice } from "../server/lib/plan-deployment.ts"
import { renderEmail } from "../server/notifications/templates.ts"

function createMockDb(opts: {
  mapping?: Record<string, unknown> | null
  locations?: Record<string, unknown>[]
  eggs?: Record<string, unknown>[]
}) {
  return {
    async query(sql: string, params?: unknown[]) {
      if (sql.includes("FROM \"pterodactyl_plan_mappings\"")) {
        if (!opts.mapping) return { rows: [] }
        if (sql.includes("LIKE $1")) {
          const prefix = String(params?.[0] ?? "").replace("%", "")
          return String(opts.mapping.plan_id).startsWith(prefix) ? { rows: [opts.mapping] } : { rows: [] }
        }
        return opts.mapping.plan_id === params?.[0] ? { rows: [opts.mapping] } : { rows: [] }
      }
      if (sql.includes("FROM \"billing_locations\"")) {
        return { rows: opts.locations ?? [] }
      }
      if (sql.includes("FROM \"location_product_rules\"")) {
        return { rows: [] }
      }
      if (sql.includes("FROM \"pterodactyl_nodes_cache\"")) {
        return {
          rows: [
            { id: 2, location_id: 1, maintenance_mode: false, free_memory_mb: 32768, free_disk_mb: 100000, free_allocations: 10 },
          ],
        }
      }
      if (sql.includes("FROM \"capacity_reservations\"")) {
        return { rows: [] }
      }
      if (sql.includes("FROM \"pterodactyl_eggs_cache\"")) {
        return { rows: opts.eggs ?? [] }
      }
      return { rows: [] }
    },
  }
}

const sampleMapping = {
  plan_id: "mc-lab-standard-pluto",
  eligible_location_slugs: ["delhi"],
  eligible_node_ids: [2],
  nest_id: 1,
  egg_id: 2,
  egg_name: "Paper",
  enabled: true,
  is_available: true,
  egg_configs_json: [
    { eggId: 2, nestId: 1, name: "Paper", enabled: true, customerSelectable: true, ownerOnly: false },
    { eggId: 5, nestId: 1, name: "Vanilla Minecraft", enabled: true, customerSelectable: true, ownerOnly: false },
    { eggId: 9, nestId: 1, name: "Internal Test Egg", enabled: true, customerSelectable: false, ownerOnly: true },
  ],
}

const sampleLocations = [
  {
    id: "loc-delhi",
    slug: "delhi",
    name: "Delhi",
    flag_emoji: "🇮🇳",
    status: "AVAILABLE",
    enabled: true,
    visible: true,
    accept_new_orders: true,
    maintenance_mode: false,
    allow_hourly_lab: true,
    show_when_unavailable: true,
    auto_disable_full: true,
    eligible_node_ids: [2],
    ptero_location_id: 1,
    min_ram_reserve_mb: 512,
    public_message: "",
    price_adjust_type: "none",
    price_adjust_value: 0,
  },
]

describe("plan deployment choice validation", () => {
  it("falls back to tier mapping for custom hourly lab RAM and hides owner-only eggs", async () => {
    const db = createMockDb({
      mapping: sampleMapping,
      locations: sampleLocations,
      eggs: [
        { id: 2, nest_id: 1, nest_name: "Minecraft", name: "Paper" },
        { id: 5, nest_id: 1, nest_name: "Minecraft", name: "Vanilla Minecraft" },
      ],
    })

    const res = await validatePlanDeploymentChoice(db, {
      planId: "mc-lab-standard-custom-10gb",
      productKind: "hourly-lab",
      tier: "standard",
      ramGb: 10,
      location: "Delhi",
      eggId: 5,
      requireEgg: true,
    })

    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.options.resolvedFromPlanId).toBe("mc-lab-standard-pluto")
      expect(res.options.software.map((e) => e.eggId)).toEqual([2, 5])
      expect(res.selectedEgg?.name).toBe("Vanilla Minecraft")
      expect(res.selectedEgg?.nestName).toBe("Minecraft")
    }
  })

  it("rejects unavailable locations and missing/owner-only eggs when required", async () => {
    const db = createMockDb({ mapping: sampleMapping, locations: sampleLocations })

    const badLoc = await validatePlanDeploymentChoice(db, {
      planId: "mc-lab-standard-pluto",
      location: "Mumbai",
      eggId: 2,
      requireEgg: true,
    })
    expect(badLoc.ok).toBe(false)
    if (!badLoc.ok) {
      expect(badLoc.status).toBe(409)
      expect(badLoc.code).toBe("LOCATION_UNAVAILABLE")
    }

    const missingEgg = await validatePlanDeploymentChoice(db, {
      planId: "mc-lab-standard-pluto",
      location: "Delhi",
      eggId: null,
      requireEgg: true,
    })
    expect(missingEgg.ok).toBe(false)
    if (!missingEgg.ok) {
      expect(missingEgg.status).toBe(400)
      expect(missingEgg.code).toBe("EGG_REQUIRED")
    }

    const ownerOnlyEgg = await validatePlanDeploymentChoice(db, {
      planId: "mc-lab-standard-pluto",
      location: "Delhi",
      eggId: 9,
      requireEgg: true,
    })
    expect(ownerOnlyEgg.ok).toBe(false)
    if (!ownerOnlyEgg.ok) {
      expect(ownerOnlyEgg.status).toBe(400)
      expect(ownerOnlyEgg.code).toBe("INVALID_EGG")
    }
  })
})

describe("auth.login_otp email template", () => {
  it("renders 6-digit verification code, expiry, and security guidance", () => {
    const msg = renderEmail("auth.login_otp", {
      code: "482910",
      name: "Ansh",
      expiresMinutes: 10,
      ipAddress: "122.161.10.20",
    })
    expect(msg.subject).toContain("verification code")
    expect(msg.html).toContain("482910")
    expect(msg.text).toContain("482910")
    expect(msg.text).toContain("10 minutes")
    expect(msg.text.toLowerCase()).toContain("two-factor")
  })
})
