import { getPool } from "../db/pool.ts"

type DbLike = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>
}

export interface PublicDeploymentLocation {
  id: string
  slug: string
  name: string
  flag: string
  status: string
  selectable: boolean
  publicMessage: string
  priceAdjustType: "none" | "fixed_paise" | "percent"
  priceAdjustValue: number
}

export interface PublicDeploymentEgg {
  eggId: number
  nestId: number
  name: string
  nestName: string
  isDefault: boolean
}

export interface PlanDeploymentOptions {
  mapped: boolean
  planId: string
  resolvedFromPlanId: string | null
  defaultEggId: number | null
  defaultEggName: string | null
  locations: PublicDeploymentLocation[]
  software: PublicDeploymentEgg[]
}

/**
 * Resolves strictly safe public deployment options (eligible locations + customer-selectable eggs)
 * for a given billing plan. For Hourly Lab custom RAM sizes (e.g. mc-lab-standard-custom-10gb),
 * falls back to any active mapping matching the same hourly tier (mc-lab-<tier>-%).
 *
 * NEVER exposes node IPs, FQDNs, Docker images, startup commands, env vars, or credentials.
 */
export async function getPlanDeploymentOptions(
  db: DbLike,
  opts: {
    planId: string
    productKind?: string
    tier?: string
    ramGb?: number
  }
): Promise<PlanDeploymentOptions> {
  const planId = opts.planId.trim()
  const productKind = (opts.productKind ?? "").trim()
  const tier = (opts.tier ?? "").trim().toLowerCase()
  const requiredRamMb = Math.max(0, Number(opts.ramGb ?? 0) * 1024)

  const selectCols = `"plan_id","eligible_location_slugs","eligible_node_ids","egg_id","egg_name","nest_id","egg_configs_json","enabled","is_available"`

  let mappingRes = await db.query(
    `SELECT ${selectCols}
     FROM "pterodactyl_plan_mappings"
     WHERE "plan_id" = $1 AND "enabled" = true AND "is_available" = true
     ORDER BY "updated_at" DESC LIMIT 1`,
    [planId]
  )

  if (!mappingRes.rows[0] && (productKind === "hourly-lab" || planId.startsWith("mc-lab-"))) {
    const inferredTier =
      tier === "budget" || tier === "standard" || tier === "premium"
        ? tier
        : planId.startsWith("mc-lab-budget-")
          ? "budget"
          : planId.startsWith("mc-lab-premium-")
            ? "premium"
            : planId.startsWith("mc-lab-standard-")
              ? "standard"
              : ""
    if (inferredTier) {
      mappingRes = await db.query(
        `SELECT ${selectCols}
         FROM "pterodactyl_plan_mappings"
         WHERE "plan_id" LIKE $1 AND "enabled" = true AND "is_available" = true
         ORDER BY "updated_at" DESC LIMIT 1`,
        [`mc-lab-${inferredTier}-%`]
      )
    }
  }

  const m = mappingRes.rows[0]
  if (!m) {
    return {
      mapped: false,
      planId,
      resolvedFromPlanId: null,
      defaultEggId: null,
      defaultEggName: null,
      locations: [],
      software: [],
    }
  }

  const slugs: string[] = Array.isArray(m.eligible_location_slugs)
    ? (m.eligible_location_slugs as string[]).map((s) => String(s))
    : []
  const mappingNodeIds: number[] = Array.isArray(m.eligible_node_ids)
    ? (m.eligible_node_ids as unknown[]).map((n) => Number(n)).filter((n) => Number.isFinite(n))
    : []

  const [locsRes, rulesRes, nodesRes, resvRes] = await Promise.all([
    slugs.length > 0
      ? db.query(
          `SELECT * FROM "billing_locations"
           WHERE "slug" = ANY($1::text[]) AND ("visible" = true OR "enabled" = true)
           ORDER BY "display_order" ASC, "name" ASC`,
          [slugs]
        )
      : db.query(
          `SELECT * FROM "billing_locations"
           WHERE "visible" = true
           ORDER BY "display_order" ASC, "name" ASC`
        ),
    db.query(`SELECT "location_id","scope_type","scope_key","enabled" FROM "location_product_rules"`),
    db.query(
      `SELECT "id","location_id","maintenance_mode","free_memory_mb","free_disk_mb","free_allocations" FROM "pterodactyl_nodes_cache"`
    ),
    db.query(
      `SELECT "location_id", COALESCE(SUM("memory_mb"),0)::int AS resv_mem, COALESCE(SUM("disk_mb"),0)::int AS resv_disk
       FROM "capacity_reservations"
       WHERE "status" = 'active' AND "expires_at" > now()
       GROUP BY "location_id"`
    ),
  ])

  const ruleMap = new Map<string, boolean>()
  for (const r of rulesRes.rows) {
    ruleMap.set(`${r.location_id}:${r.scope_type}:${r.scope_key}`, Boolean(r.enabled))
  }
  const resvMap = new Map<string, { mem: number; disk: number }>()
  for (const rv of resvRes.rows) {
    resvMap.set(String(rv.location_id), { mem: Number(rv.resv_mem), disk: Number(rv.resv_disk) })
  }

  const locations: PublicDeploymentLocation[] = locsRes.rows
    .filter((l) => Boolean(l.enabled) || Boolean(l.show_when_unavailable))
    .map((l) => {
      const locNodeIds: number[] = Array.isArray(l.eligible_node_ids)
        ? (l.eligible_node_ids as unknown[]).map((n) => Number(n))
        : []
      const eligibleNodes = nodesRes.rows.filter((n) => {
        const nid = Number(n.id)
        const inLoc =
          locNodeIds.length > 0
            ? locNodeIds.includes(nid)
            : l.ptero_location_id
              ? Number(n.location_id) === Number(l.ptero_location_id)
              : false
        if (!inLoc) return false
        return mappingNodeIds.length === 0 || mappingNodeIds.includes(nid)
      })
      const rv = resvMap.get(String(l.id)) ?? { mem: 0, disk: 0 }
      const totalFreeMem = Math.max(
        0,
        eligibleNodes.reduce((a, n) => a + (n.maintenance_mode ? 0 : Number(n.free_memory_mb)), 0) -
          rv.mem -
          Number(l.min_ram_reserve_mb ?? 0)
      )
      const totalFreeAllocs = eligibleNodes.reduce(
        (a, n) => a + (n.maintenance_mode ? 0 : Number(n.free_allocations)),
        0
      )

      const blockedByRule =
        (productKind && ruleMap.get(`${l.id}:product:${productKind}`) === false) ||
        (tier && ruleMap.get(`${l.id}:tier:${tier}`) === false) ||
        (planId && ruleMap.get(`${l.id}:plan:${planId}`) === false)

      let computedStatus = String(l.status ?? "AVAILABLE")
      let selectable = Boolean(l.enabled && l.accept_new_orders && !l.maintenance_mode && !blockedByRule)
      if (!l.enabled) {
        computedStatus = "TEMPORARILY_DISABLED"
        selectable = false
      } else if (l.maintenance_mode) {
        computedStatus = "MAINTENANCE"
        selectable = false
      } else if (blockedByRule) {
        computedStatus = "TEMPORARILY_DISABLED"
        selectable = false
      } else if (productKind === "hourly-lab" && l.allow_hourly_lab === false) {
        computedStatus = "TEMPORARILY_DISABLED"
        selectable = false
      } else if (
        mappingNodeIds.length > 0 &&
        eligibleNodes.length === 0
      ) {
        computedStatus = "OUT_OF_STOCK"
        selectable = false
      } else if (
        requiredRamMb > 0 &&
        eligibleNodes.length > 0 &&
        (totalFreeMem < requiredRamMb || totalFreeAllocs < 1)
      ) {
        computedStatus = "OUT_OF_STOCK"
        if (l.auto_disable_full !== false) selectable = false
      }

      return {
        id: String(l.id),
        slug: String(l.slug),
        name: String(l.name),
        flag: String(l.flag_emoji ?? ""),
        status: computedStatus,
        selectable,
        publicMessage: String(l.public_message ?? ""),
        priceAdjustType: (l.price_adjust_type as "none" | "fixed_paise" | "percent") ?? "none",
        priceAdjustValue: Number(l.price_adjust_value ?? 0),
      }
    })

  const rawConfigs = Array.isArray(m.egg_configs_json) ? (m.egg_configs_json as Record<string, unknown>[]) : []
  const filteredConfigs = rawConfigs.filter(
    (c) => c.enabled !== false && c.customerSelectable !== false && !c.ownerOnly
  )

  const eggIds = filteredConfigs.map((c) => Number(c.eggId)).filter((id) => Number.isFinite(id) && id > 0)
  const nestNameByEggId = new Map<number, { nestId: number; nestName: string; name: string }>()
  if (eggIds.length > 0) {
    const eggRows = await db.query(
      `SELECT "id","nest_id","nest_name","name" FROM "pterodactyl_eggs_cache" WHERE "id" = ANY($1::int[])`,
      [eggIds]
    )
    for (const r of eggRows.rows) {
      nestNameByEggId.set(Number(r.id), {
        nestId: Number(r.nest_id),
        nestName: String(r.nest_name ?? ""),
        name: String(r.name ?? ""),
      })
    }
  }

  const defaultEggId = Number(m.egg_id) || null
  const software: PublicDeploymentEgg[] = filteredConfigs
    .map((c) => {
      const eggId = Number(c.eggId)
      const meta = nestNameByEggId.get(eggId)
      return {
        eggId,
        nestId: Number(c.nestId || meta?.nestId || m.nest_id || 0),
        name: String(c.name || meta?.name || "").trim(),
        nestName: String(c.nestName || meta?.nestName || "").trim(),
        isDefault: defaultEggId !== null && eggId === defaultEggId,
      }
    })
    .filter((e) => e.eggId > 0 && e.name.length > 0)

  // Sort default egg first, then alphabetically
  software.sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1
    return a.name.localeCompare(b.name)
  })

  // If mapping has a default egg even without egg_configs_json rows, expose it safely
  if (software.length === 0 && defaultEggId && m.egg_name) {
    software.push({
      eggId: defaultEggId,
      nestId: Number(m.nest_id || 0),
      name: String(m.egg_name),
      nestName: "",
      isDefault: true,
    })
  }

  return {
    mapped: true,
    planId,
    resolvedFromPlanId: String(m.plan_id),
    defaultEggId,
    defaultEggName: m.egg_name ? String(m.egg_name) : null,
    locations,
    software,
  }
}

export async function validatePlanDeploymentChoice(
  db: DbLike,
  opts: {
    planId: string
    productKind?: string
    tier?: string
    ramGb?: number
    location: string
    eggId?: number | null
    requireEgg: boolean
  }
): Promise<
  | {
      ok: true
      options: PlanDeploymentOptions
      selectedEgg: PublicDeploymentEgg | null
    }
  | {
      ok: false
      status: number
      code: string
      error: string
      availableLocations: string[]
    }
> {
  const options = await getPlanDeploymentOptions(db, {
    planId: opts.planId,
    productKind: opts.productKind,
    tier: opts.tier,
    ramGb: opts.ramGb,
  })

  if (!options.mapped) {
    return { ok: true, options, selectedEgg: null }
  }

  const availableLocations = options.locations.filter((l) => l.selectable).map((l) => l.name)
  if (options.locations.length > 0) {
    const chosenLoc = options.locations.find(
      (l) =>
        l.name.toLowerCase() === opts.location.trim().toLowerCase() ||
        l.slug.toLowerCase() === opts.location.trim().toLowerCase()
    )
    if (!chosenLoc || !chosenLoc.selectable) {
      return {
        ok: false,
        status: 409,
        code: "LOCATION_UNAVAILABLE",
        error:
          availableLocations.length > 0
            ? `${opts.location} is not available for this plan. Select ${availableLocations.join(" or ")}.`
            : `${opts.location} is currently unavailable for this plan.`,
        availableLocations,
      }
    }
  }

  let selectedEgg: PublicDeploymentEgg | null = null
  if (options.software.length > 0) {
    const parsedEggId = opts.eggId !== undefined && opts.eggId !== null ? Number(opts.eggId) : null
    if (parsedEggId !== null && Number.isFinite(parsedEggId) && parsedEggId > 0) {
      selectedEgg = options.software.find((e) => e.eggId === parsedEggId) ?? null
      if (!selectedEgg) {
        return {
          ok: false,
          status: 400,
          code: "INVALID_EGG",
          error: "Selected server software is not available for this plan.",
          availableLocations,
        }
      }
    } else if (opts.requireEgg) {
      return {
        ok: false,
        status: 400,
        code: "EGG_REQUIRED",
        error: "Please select the server software (egg) you want to install before issuing an invoice.",
        availableLocations,
      }
    }
  }

  return { ok: true, options, selectedEgg }
}

export async function getPlanDeploymentOptionsFromPool(opts: {
  planId: string
  productKind?: string
  tier?: string
  ramGb?: number
}): Promise<PlanDeploymentOptions> {
  return getPlanDeploymentOptions(getPool(), opts)
}
