import { mappingProblem } from "../lib/mapping-selection.ts"
import { Router } from "express"
import { z } from "zod"
import { getOfficialCatalogBundle } from "../catalog/authoritative.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import { callPteroBridge, isBridgeConfigured, type BridgeEggDetail } from "../lib/ptero-bridge.ts"
import { generateId, recordAuditLog } from "../lib/security.ts"
import { requireOnboardingComplete, requireOwner } from "../middleware/auth.ts"

export const adminMappingsRouter = Router()
export const publicMappingsRouter = Router()

adminMappingsRouter.use(requireOnboardingComplete, requireOwner)

export interface PlanCatalogItem {
  id: string
  name: string
  category: string
  groupLabel: string
  tier: string | null
  gameSlug: string | null
  ramGb: number
  cpuPercent: number
  storageGb: number
  backups: number
  databases: number
  extraPorts: number
  monthlyPaise: number
  hourlyPaise?: number
  status: string
}

async function buildAllPlans(): Promise<PlanCatalogItem[]> {
  const pool = getPool()
  const bundle = getOfficialCatalogBundle()
  const { rows: ovRows } = await pool.query(`SELECT * FROM "catalog_plans"`).catch(() => ({ rows: [] as Record<string, unknown>[] }))
  const ovMap = new Map(ovRows.map((r) => [String(r.plan_id), r]))

  const plans: PlanCatalogItem[] = []
  for (const p of bundle.minecraftPlans) {
    const ov = ovMap.get(p.id)
    const tierCap = p.tier.charAt(0).toUpperCase() + p.tier.slice(1)
    plans.push({
      id: p.id,
      name: String(ov?.name ?? p.name),
      category: "minecraft",
      groupLabel: `Minecraft ${tierCap}`,
      tier: p.tier,
      gameSlug: null,
      ramGb: Number(ov?.ram_gb ?? p.ramGb),
      cpuPercent: Number(ov?.cpu_percent ?? (p.tier === "premium" ? 200 : p.tier === "standard" ? 150 : 100)),
      storageGb: Number(ov?.storage_gb ?? p.ramGb * 4),
      backups: Number(ov?.backups ?? 2),
      databases: Number(ov?.databases ?? 1),
      extraPorts: Number(ov?.ports ?? 1),
      monthlyPaise: Number(ov?.monthly_paise ?? p.monthlyPaise),
      status: String(ov?.status ?? "published"),
    })
  }
  for (const p of bundle.hourlyLabPresets) {
    const tierCap = p.tier.charAt(0).toUpperCase() + p.tier.slice(1)
    plans.push({
      id: p.id,
      name: `${p.name} (${tierCap} Lab)`,
      category: "hourly-lab",
      groupLabel: "Minecraft Hourly Testing Lab",
      tier: p.tier,
      gameSlug: null,
      ramGb: p.ramGb,
      cpuPercent: p.tier === "premium" ? 200 : p.tier === "standard" ? 150 : 100,
      storageGb: p.ramGb * 4,
      backups: 1,
      databases: 0,
      extraPorts: 1,
      monthlyPaise: p.total24hPaise,
      hourlyPaise: p.hourlyPaise,
      status: "published",
    })
  }
  for (const p of bundle.discordBotPlans) {
    const ov = ovMap.get(p.id)
    const m = p.ramLabel.match(/[\d.]+/)
    plans.push({
      id: p.id,
      name: String(ov?.name ?? p.name),
      category: "discord-bot",
      groupLabel: "Discord Bot Hosting",
      tier: null,
      gameSlug: null,
      ramGb: Number(ov?.ram_gb ?? (m ? Number(m[0]) : 1)),
      cpuPercent: Number(ov?.cpu_percent ?? 50),
      storageGb: Number(ov?.storage_gb ?? 5),
      backups: Number(ov?.backups ?? p.backups),
      databases: Number(ov?.databases ?? p.databases),
      extraPorts: Number(ov?.ports ?? p.extraPorts),
      monthlyPaise: Number(ov?.monthly_paise ?? p.monthlyPaise),
      status: String(ov?.status ?? "published"),
    })
  }
  for (const g of bundle.games) {
    for (const p of g.plans) {
      const ov = ovMap.get(p.id)
      plans.push({
        id: p.id,
        name: String(ov?.name ?? p.name),
        category: "game",
        groupLabel: `Game · ${g.name}`,
        tier: null,
        gameSlug: g.slug,
        ramGb: Number(ov?.ram_gb ?? p.ramGb),
        cpuPercent: Number(ov?.cpu_percent ?? p.cpuPercent),
        storageGb: Number(ov?.storage_gb ?? p.storageGb),
        backups: Number(ov?.backups ?? p.backups),
        databases: Number(ov?.databases ?? p.databases ?? 0),
        extraPorts: Number(ov?.ports ?? p.ports),
        monthlyPaise: Number(ov?.monthly_paise ?? p.monthlyPaise),
        status: String(ov?.status ?? "published"),
      })
    }
  }
  const known = new Set(plans.map((p) => p.id))
  for (const ov of ovRows) {
    const id = String(ov.plan_id)
    if (known.has(id)) continue
    plans.push({
      id,
      name: String(ov.name),
      category: String(ov.product_kind ?? "custom"),
      groupLabel: "Custom Provisionable Plans",
      tier: ov.tier ? String(ov.tier) : null,
      gameSlug: null,
      ramGb: Number(ov.ram_gb ?? 2),
      cpuPercent: Number(ov.cpu_percent ?? 100),
      storageGb: Number(ov.storage_gb ?? 10),
      backups: Number(ov.backups ?? 1),
      databases: Number(ov.databases ?? 0),
      extraPorts: Number(ov.ports ?? 1),
      monthlyPaise: Number(ov.monthly_paise ?? 0),
      status: String(ov.status ?? "published"),
    })
  }
  return plans
}

// ---------- PUBLIC CHECKOUT INTEGRATION (STRICTLY SAFE FIELDS ONLY!) ----------

publicMappingsRouter.get("/plans/:planId/deployment", async (req, res) => {
  const planId = String(req.params.planId ?? "").trim()
  const pool = getPool()
  const { rows } = await pool.query(
    `SELECT "eligible_location_slugs","egg_id","egg_name","egg_configs_json","enabled"
     FROM "pterodactyl_plan_mappings"
     WHERE "plan_id" = $1 AND "enabled" = true
     ORDER BY "updated_at" DESC LIMIT 1`,
    [planId]
  )
  if (!rows[0]) {
    res.json({ mapped: false, locations: [], software: [] })
    return
  }
  const m = rows[0]
  const slugs: string[] = Array.isArray(m.eligible_location_slugs) ? m.eligible_location_slugs : []
  const { rows: locs } = slugs.length > 0
    ? await pool.query(`SELECT "slug","name","flag_emoji","status","enabled","maintenance_mode" FROM "billing_locations" WHERE "slug" = ANY($1::text[]) AND "enabled" = true AND "visible" AND "accept_new_orders" AND "maintenance_mode" = false ORDER BY "display_order"`, [slugs])
    : await pool.query(`SELECT "slug","name","flag_emoji","status","enabled","maintenance_mode" FROM "billing_locations" WHERE "enabled" = true AND "maintenance_mode" = false ORDER BY "display_order"`)

  const configs = Array.isArray(m.egg_configs_json) ? m.egg_configs_json : []
  const customerSoftware = configs
    .filter((c: Record<string, unknown>) => c.enabled !== false && c.customerSelectable !== false && !c.ownerOnly)
    .map((c: Record<string, unknown>) => ({
      eggId: Number(c.eggId),
      name: String(c.name ?? ""),
      isDefault: Number(c.eggId) === Number(m.egg_id),
    }))

  res.json({
    mapped: true,
    defaultEggId: Number(m.egg_id),
    defaultEggName: String(m.egg_name ?? ""),
    locations: locs.map((l) => ({ slug: l.slug, name: l.name, flag: l.flag_emoji, status: l.status })),
    software: customerSoftware,
  })
})

// ---------- ADMIN MAPPINGS BOOTSTRAP ----------

adminMappingsRouter.get("/bootstrap", async (_req, res) => {
  const pool = getPool()
  const [plans, locsRes, nodesRes, eggsRes, mapsRes] = await Promise.all([
    buildAllPlans(),
    pool.query(`SELECT * FROM "billing_locations" ORDER BY "display_order" ASC, "name" ASC`),
    pool.query(`SELECT * FROM "pterodactyl_nodes_cache" ORDER BY "id" ASC`),
    pool.query(`SELECT * FROM "pterodactyl_eggs_cache" ORDER BY "nest_id" ASC, "id" ASC`),
    pool.query(`SELECT * FROM "pterodactyl_plan_mappings" ORDER BY "updated_at" DESC`),
  ])

  const planMap = new Map(plans.map((p) => [p.id, p]))
  const nodeMap = new Map(nodesRes.rows.map((n) => [Number(n.id), n]))
  const eggMap = new Map(eggsRes.rows.map((e) => [Number(e.id), e]))
  const nestMap = new Map<number, { id: number; name: string; eggCount: number }>()
  for (const e of eggsRes.rows) {
    const nid = Number(e.nest_id)
    const cur = nestMap.get(nid)
    if (cur) cur.eggCount += 1
    else nestMap.set(nid, { id: nid, name: String(e.nest_name), eggCount: 1 })
  }

  const mappedPlanIds = new Set(mapsRes.rows.map((m) => String(m.plan_id)))

  const enrichedNodes = nodesRes.rows.map((n) => {
    const nid = Number(n.id)
    const linkedLocations = locsRes.rows
      .filter((l) => Array.isArray(l.eligible_node_ids) && l.eligible_node_ids.includes(nid))
      .map((l) => ({ id: l.id, slug: l.slug, name: l.name, flag: l.flag_emoji, enabled: l.enabled, maintenance: l.maintenance_mode }))
    const maxMem = Math.max(1, Number(n.effective_max_memory_mb || n.memory_mb || 1))
    const usedMem = Number(n.allocated_memory_mb || 0)
    const maxDisk = Math.max(1, Number(n.effective_max_disk_mb || n.disk_mb || 1))
    const usedDisk = Number(n.allocated_disk_mb || 0)
    return {
      ...n,
      ramUtilPct: Math.min(100, Math.round((usedMem / maxMem) * 100)),
      diskUtilPct: Math.min(100, Math.round((usedDisk / maxDisk) * 100)),
      linkedLocations,
    }
  })

  const enrichedMappings = mapsRes.rows.map((m) => {
    const pl = planMap.get(String(m.plan_id))
    const nodeIds: number[] = Array.isArray(m.eligible_node_ids) ? m.eligible_node_ids : []
    const nestIds: number[] = Array.isArray(m.allowed_nest_ids) && m.allowed_nest_ids.length > 0 ? m.allowed_nest_ids : [Number(m.nest_id)]
    const eggIds: number[] = Array.isArray(m.allowed_egg_ids) && m.allowed_egg_ids.length > 0 ? m.allowed_egg_ids : [Number(m.egg_id)]
    return {
      ...m,
      planName: pl?.name ?? String(m.plan_id),
      planGroup: pl?.groupLabel ?? "Custom",
      planRamGb: pl?.ramGb ?? Math.round(Number(m.memory_mb ?? 2048) / 1024),
      nodeNames: nodeIds.map((id) => nodeMap.get(Number(id))?.name ?? `Node ${id}`),
      nestNames: nestIds.map((id) => nestMap.get(Number(id))?.name ?? `Nest ${id}`),
      eggNames: eggIds.map((id) => eggMap.get(Number(id))?.name ?? `Egg ${id}`),
      defaultEggName: eggMap.get(Number(m.egg_id))?.name ?? String(m.egg_name || `Egg ${m.egg_id}`),
    }
  })

  res.json({
    bridgeConfigured: isBridgeConfigured(),
    plans: plans.map((p) => ({ ...p, isMapped: mappedPlanIds.has(p.id) })),
    locations: locsRes.rows,
    nodes: enrichedNodes,
    nests: [...nestMap.values()],
    eggs: eggsRes.rows,
    mappings: enrichedMappings,
  })
})

// ---------- LIVE EGG DETAIL FROM PTERODACTYL BRIDGE ----------

adminMappingsRouter.get("/egg-detail/:nestId/:eggId", async (req, res) => {
  const nestId = Number(req.params.nestId)
  const eggId = Number(req.params.eggId)
  if (!Number.isInteger(nestId) || !Number.isInteger(eggId) || nestId <= 0 || eggId <= 0) {
    res.status(400).json({ error: "Invalid nest or egg selection." })
    return
  }
  if (isBridgeConfigured()) {
    try {
      const { egg } = await callPteroBridge<{ egg: BridgeEggDetail }>("eggs.get", { nestId, eggId }, 8000)
      const safeVars = (egg.variables ?? []).filter((v) => !/token|secret|password|key/i.test(v.envVariable))
      res.json({
        source: "bridge",
        egg: {
          id: egg.id,
          name: egg.name,
          dockerImage: egg.dockerImage,
          dockerImages: egg.dockerImages ?? {},
          startup: egg.startup,
          variables: safeVars,
        },
      })
      return
    } catch {
      // Fallback safely to cached metadata
    }
  }
  const { rows } = await getPool().query(`SELECT * FROM "pterodactyl_eggs_cache" WHERE "id" = $1 AND "nest_id" = $2 LIMIT 1`, [eggId, nestId])
  if (!rows[0]) { res.status(404).json({ error: "Egg not found." }); return }
  res.json({
    source: "cache",
    egg: { id: rows[0].id, name: rows[0].name, dockerImage: rows[0].docker_image ?? "", dockerImages: {}, startup: "", variables: [] },
  })
})

// ---------- TRANSACTIONAL BULK SAVE MAPPINGS ----------

const eggConfigSchema = z.object({
  eggId: z.number().int().positive(),
  nestId: z.number().int().positive(),
  name: z.string().trim().max(120).default(""),
  enabled: z.boolean().default(true),
  customerSelectable: z.boolean().default(true),
  ownerOnly: z.boolean().default(false),
  dockerImage: z.string().trim().max(300).default(""),
  startup: z.string().trim().max(1000).default(""),
  env: z.record(z.string(), z.string()).default({}),
})

adminMappingsRouter.post("/bulk-save", async (req, res) => {
  const ctx = req.authCtx!
  const parsed = z.object({
    planIds: z.array(z.string().trim().min(1)).min(1, "Select at least one plan.").max(200),
    nodeIds: z.array(z.number().int().positive()).min(1, "Select at least one eligible node."),
    locationSlugs: z.array(z.string().trim().min(1)).default([]),
    nestIds: z.array(z.number().int().positive()).min(1, "Select at least one nest."),
    eggConfigs: z.array(eggConfigSchema).min(1, "Select at least one egg."),
    defaultEggId: z.number().int().positive(),
    deploymentStrategy: z.enum(["most_free_ram", "lowest_utilization", "round_robin", "preferred_order", "manual"]).default("most_free_ram"),
    autoFailover: z.boolean().default(true),
    minRamReserveMb: z.number().int().min(0).max(65536).default(512),
    minDiskReserveMb: z.number().int().min(0).max(524288).default(1024),
    maxServersPerNode: z.number().int().positive().max(10000).nullable().default(null),
    inheritPlanSpecs: z.boolean().default(true),
    overrides: z.object({
      memoryMb: z.number().int().min(128).max(524288).optional(),
      cpuPercent: z.number().int().min(10).max(6400).optional(),
      diskMb: z.number().int().min(512).max(20000000).optional(),
      swapMb: z.number().int().min(0).max(65536).optional(),
      ioWeight: z.number().int().min(10).max(1000).optional(),
      databases: z.number().int().min(0).max(100).optional(),
      backups: z.number().int().min(0).max(100).optional(),
      extraPorts: z.number().int().min(0).max(100).optional(),
    }).optional(),
    enabled: z.boolean().default(true),
  }).strict().safeParse(req.body)

  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid mapping configuration." })
    return
  }

  const d = parsed.data
  const defaultEggCfg = d.eggConfigs.find((e) => e.eggId === d.defaultEggId)
  if (!defaultEggCfg?.enabled || defaultEggCfg.ownerOnly) {
    res.status(400).json({ error: "Choose an enabled default egg that is not owner-only." })
    return
  }
  const pool = getPool()

  // Server-side validation of nodes & eggs against Pterodactyl cache!
  const [nodesChk, eggsChk, allPlans, locations] = await Promise.all([
    pool.query(`SELECT "id" FROM "pterodactyl_nodes_cache" WHERE NOT maintenance_mode AND "id" = ANY($1::int[])`, [d.nodeIds]),
    pool.query(`SELECT "id","nest_id","name","docker_image" FROM "pterodactyl_eggs_cache" WHERE "id" = ANY($1::int[])`, [d.eggConfigs.map((e) => e.eggId)]),
    buildAllPlans(),
    pool.query(`SELECT slug,eligible_node_ids FROM billing_locations WHERE enabled AND NOT maintenance_mode`),
  ])
  const problem = mappingProblem(d, locations.rows)
  if (problem || d.planIds.some(id => !allPlans.some(p => p.id === id))) {
    res.status(400).json({ error: problem ?? "A selected plan no longer exists. Refresh the catalog." })
    return
  }
  if (nodesChk.rows.length !== new Set(d.nodeIds).size) {
    res.status(400).json({ error: "One or more selected nodes do not exist in Pterodactyl cache." })
    return
  }
  const eggRowMap = new Map(eggsChk.rows.map((e) => [Number(e.id), e]))
  for (const cfg of d.eggConfigs) {
    const er = eggRowMap.get(cfg.eggId)
    if (!er || Number(er.nest_id) !== cfg.nestId) {
      res.status(400).json({ error: `Egg ${cfg.name || cfg.eggId} does not belong to the selected nest.` })
      return
    }
    if (!d.nestIds.includes(cfg.nestId)) {
      res.status(400).json({ error: `Egg ${cfg.name || cfg.eggId}'s nest is not selected.` })
      return
    }
  }

  const planMap = new Map(allPlans.map((p) => [p.id, p]))
  const softwareKey = (defaultEggCfg.name || `egg-${defaultEggCfg.eggId}`).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 32) || "default"
  const defEggRow = eggRowMap.get(defaultEggCfg.eggId)
  const savedIds: string[] = []

  await withTransaction(async (client) => {
    for (const planId of d.planIds) {
      const pl = planMap.get(planId)
      const memMb = !d.inheritPlanSpecs && d.overrides?.memoryMb ? d.overrides.memoryMb : Math.round((pl?.ramGb ?? 2) * 1024)
      const cpuPct = !d.inheritPlanSpecs && d.overrides?.cpuPercent ? d.overrides.cpuPercent : (pl?.cpuPercent ?? 100)
      const diskMb = !d.inheritPlanSpecs && d.overrides?.diskMb ? d.overrides.diskMb : Math.round((pl?.storageGb ?? 10) * 1024)
      const backups = !d.inheritPlanSpecs && d.overrides?.backups !== undefined ? d.overrides.backups : (pl?.backups ?? 2)
      const databases = !d.inheritPlanSpecs && d.overrides?.databases !== undefined ? d.overrides.databases : (pl?.databases ?? 1)
      const extraPorts = !d.inheritPlanSpecs && d.overrides?.extraPorts !== undefined ? d.overrides.extraPorts : (pl?.extraPorts ?? 1)

      const prevRes = await client.query(`SELECT * FROM "pterodactyl_plan_mappings" WHERE "plan_id" = $1 ORDER BY "updated_at" DESC LIMIT 1`, [planId])
      const prev = prevRes.rows[0] ?? null
      const mappingId = prev?.id ?? generateId()

      const upRes = await client.query(
        `INSERT INTO "pterodactyl_plan_mappings" (
           "id","plan_id","software_key","nest_id","egg_id","egg_name","docker_image","startup","environment_json",
           "eligible_node_ids","eligible_location_slugs","allowed_nest_ids","allowed_egg_ids","egg_configs_json",
           "memory_mb","cpu_percent","disk_mb","swap_mb","io_weight","backups","databases","extra_ports",
           "auto_failover","min_ram_reserve_mb","min_disk_reserve_mb","max_servers_per_node",
           "inherit_plan_specs","deployment_strategy","allocation_strategy","enabled","is_available","priority_order","updated_at"
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,
           $10::int[],$11::text[],$12::int[],$13::int[],$14::jsonb,
           $15,$16,$17,$18,$19,$20,$21,$22,
           $23,$24,$25,$26,
           $27,$28,$29,$30,$30,$10::int[],now()
         )
         ON CONFLICT ("plan_id","software_key") DO UPDATE SET
           "nest_id"=EXCLUDED."nest_id","egg_id"=EXCLUDED."egg_id","egg_name"=EXCLUDED."egg_name",
           "docker_image"=EXCLUDED."docker_image","startup"=EXCLUDED."startup","environment_json"=EXCLUDED."environment_json",
           "eligible_node_ids"=EXCLUDED."eligible_node_ids","eligible_location_slugs"=EXCLUDED."eligible_location_slugs",
           "allowed_nest_ids"=EXCLUDED."allowed_nest_ids","allowed_egg_ids"=EXCLUDED."allowed_egg_ids",
           "egg_configs_json"=EXCLUDED."egg_configs_json","memory_mb"=EXCLUDED."memory_mb",
           "cpu_percent"=EXCLUDED."cpu_percent","disk_mb"=EXCLUDED."disk_mb","swap_mb"=EXCLUDED."swap_mb",
           "io_weight"=EXCLUDED."io_weight","backups"=EXCLUDED."backups","databases"=EXCLUDED."databases",
           "extra_ports"=EXCLUDED."extra_ports","auto_failover"=EXCLUDED."auto_failover",
           "min_ram_reserve_mb"=EXCLUDED."min_ram_reserve_mb","min_disk_reserve_mb"=EXCLUDED."min_disk_reserve_mb",
           "max_servers_per_node"=EXCLUDED."max_servers_per_node","inherit_plan_specs"=EXCLUDED."inherit_plan_specs",
           "deployment_strategy"=EXCLUDED."deployment_strategy","enabled"=EXCLUDED."enabled",
           "is_available"=EXCLUDED."is_available","priority_order"=EXCLUDED."priority_order","updated_at"=now()
         RETURNING *`,
        [
          mappingId,
          planId,
          prev?.software_key ?? softwareKey,
          defaultEggCfg.nestId,
          defaultEggCfg.eggId,
          defEggRow?.name ?? defaultEggCfg.name,
          defaultEggCfg.dockerImage || defEggRow?.docker_image || "",
          defaultEggCfg.startup || "",
          JSON.stringify(defaultEggCfg.env ?? {}),
          d.nodeIds,
          d.locationSlugs,
          d.nestIds,
          d.eggConfigs.map((e) => e.eggId),
          JSON.stringify(d.eggConfigs),
          memMb,
          cpuPct,
          diskMb,
          d.overrides?.swapMb ?? 0,
          d.overrides?.ioWeight ?? 500,
          backups,
          databases,
          extraPorts,
          d.autoFailover,
          d.minRamReserveMb,
          d.minDiskReserveMb,
          d.maxServersPerNode,
          d.inheritPlanSpecs,
          d.deploymentStrategy,
          d.deploymentStrategy === "round_robin" ? "round_robin" : "most_free_ram",
          d.enabled,
        ]
      )
      savedIds.push(upRes.rows[0].id)
      await client.query(
        `INSERT INTO "plan_mapping_history" ("id","mapping_id","plan_id","action","previous_json","next_json","actor_user_id","actor_email")
         VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8)`,
        [generateId(), upRes.rows[0].id, planId, prev ? "updated" : "created", prev ? JSON.stringify(prev) : null, JSON.stringify(upRes.rows[0]), ctx.user.id, ctx.user.email]
      )
    }
  })

  await recordAuditLog({
    actorUserId: ctx.user.id,
    eventType: "owner.plan_mappings_saved",
    requestId: req.requestId,
    metadata: { count: d.planIds.length, nodeIds: d.nodeIds, nestIds: d.nestIds, defaultEggId: d.defaultEggId },
  })
  res.status(201).json({ ok: true, count: savedIds.length, ids: savedIds })
})

// ---------- TOGGLE, BULK TOGGLE, DUPLICATE, TEST, DELETE, HISTORY & ROLLBACK ----------

adminMappingsRouter.patch("/:id/toggle", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const enabled = Boolean((req.body as { enabled?: boolean })?.enabled)
  const { rows } = await getPool().query(
    `UPDATE "pterodactyl_plan_mappings" SET "enabled"=$2,"is_available"=$2,"updated_at"=now() WHERE "id"=$1 RETURNING *`,
    [id, enabled]
  )
  if (!rows[0]) { res.status(404).json({ error: "Mapping not found." }); return }
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, targetId: id, eventType: enabled ? "owner.mapping_enabled" : "owner.mapping_disabled" })
  res.json({ mapping: rows[0] })
})

adminMappingsRouter.post("/bulk-toggle", async (req, res) => {
  const parsed = z.object({ ids: z.array(z.string()).min(1), enabled: z.boolean() }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Select at least one mapping." }); return }
  const { rowCount } = await getPool().query(
    `UPDATE "pterodactyl_plan_mappings" SET "enabled"=$2,"is_available"=$2,"updated_at"=now() WHERE "id"=ANY($1::text[])`,
    [parsed.data.ids, parsed.data.enabled]
  )
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, eventType: "owner.mappings_bulk_toggled", metadata: { count: rowCount ?? 0, enabled: parsed.data.enabled } })
  res.json({ ok: true, updated: rowCount ?? 0 })
})

adminMappingsRouter.post("/:id/duplicate", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const targetPlanId = String((req.body as { targetPlanId?: string })?.targetPlanId ?? "").trim()
  if (!targetPlanId) { res.status(400).json({ error: "Choose a target plan to duplicate to." }); return }
  const { rows: src } = await getPool().query(`SELECT * FROM "pterodactyl_plan_mappings" WHERE "id" = $1 LIMIT 1`, [id])
  if (!src[0]) { res.status(404).json({ error: "Source mapping not found." }); return }
  const s = src[0]
  const newId = generateId()
  const { rows } = await getPool().query(
    `INSERT INTO "pterodactyl_plan_mappings" (
       "id","plan_id","software_key","nest_id","egg_id","egg_name","docker_image","startup","environment_json",
       "eligible_node_ids","eligible_location_slugs","allowed_nest_ids","allowed_egg_ids","egg_configs_json",
       "memory_mb","cpu_percent","disk_mb","swap_mb","io_weight","backups","databases","extra_ports",
       "auto_failover","min_ram_reserve_mb","min_disk_reserve_mb","max_servers_per_node",
       "inherit_plan_specs","deployment_strategy","allocation_strategy","enabled","is_available","priority_order","updated_at"
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,
       $10,$11,$12,$13,$14::jsonb,
       $15,$16,$17,$18,$19,$20,$21,$22,
       $23,$24,$25,$26,$27,$28,$29,$30,$30,$31,now()
     ) ON CONFLICT ("plan_id","software_key") DO UPDATE SET "updated_at"=now() RETURNING *`,
    [
      newId, targetPlanId, s.software_key, s.nest_id, s.egg_id, s.egg_name, s.docker_image, s.startup, JSON.stringify(s.environment_json ?? {}),
      s.eligible_node_ids, s.eligible_location_slugs, s.allowed_nest_ids, s.allowed_egg_ids, JSON.stringify(s.egg_configs_json ?? []),
      s.memory_mb, s.cpu_percent, s.disk_mb, s.swap_mb, s.io_weight, s.backups, s.databases, s.extra_ports,
      s.auto_failover, s.min_ram_reserve_mb, s.min_disk_reserve_mb, s.max_servers_per_node,
      s.inherit_plan_specs, s.deployment_strategy, s.allocation_strategy, s.enabled, s.priority_order,
    ]
  )
  res.status(201).json({ mapping: rows[0] })
})

adminMappingsRouter.post("/:id/test", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const pool = getPool()
  const { rows } = await pool.query(`SELECT * FROM "pterodactyl_plan_mappings" WHERE "id" = $1 LIMIT 1`, [id])
  if (!rows[0]) { res.status(404).json({ error: "Mapping not found." }); return }
  const m = rows[0]
  const nodeIds: number[] = Array.isArray(m.eligible_node_ids) ? m.eligible_node_ids : []
  const { rows: nodes } = await pool.query(`SELECT * FROM "pterodactyl_nodes_cache" WHERE "id" = ANY($1::int[])`, [nodeIds])
  const healthyNodes = nodes.filter((n) => !n.maintenance_mode)
  const requiredMem = Number(m.memory_mb ?? 2048) + Number(m.min_ram_reserve_mb ?? 0)
  const readyNodes = healthyNodes.filter((n) => Number(n.free_memory_mb ?? 0) >= requiredMem && Number(n.free_allocations ?? 0) > 0)
  const warnings: string[] = []
  if (nodes.length === 0) warnings.push("No eligible nodes found in cache.")
  if (healthyNodes.length === 0) warnings.push("All assigned nodes are in maintenance mode.")
  if (readyNodes.length === 0) warnings.push("No node currently has enough free RAM and allocations for this plan.")
  res.json({
    ok: warnings.length === 0,
    totalAssignedNodes: nodeIds.length,
    healthyNodes: healthyNodes.length,
    readyNodes: readyNodes.map((n) => ({ id: n.id, name: n.name, freeMemoryMb: n.free_memory_mb, freeAllocations: n.free_allocations })),
    warnings,
  })
})

adminMappingsRouter.delete("/:id", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const { rows } = await getPool().query(`DELETE FROM "pterodactyl_plan_mappings" WHERE "id" = $1 RETURNING *`, [id])
  if (!rows[0]) { res.status(404).json({ error: "Mapping not found." }); return }
  await getPool().query(
    `INSERT INTO "plan_mapping_history" ("id","mapping_id","plan_id","action","previous_json","actor_user_id","actor_email")
     VALUES ($1,$2,$3,'removed',$4::jsonb,$5,$6)`,
    [generateId(), id, rows[0].plan_id, JSON.stringify(rows[0]), req.authCtx!.user.id, req.authCtx!.user.email]
  )
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, targetId: id, eventType: "owner.mapping_removed", metadata: { planId: rows[0].plan_id } })
  res.json({ ok: true })
})

adminMappingsRouter.get("/:id/history", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const { rows } = await getPool().query(
    `SELECT "id","plan_id","action","actor_email","created_at","previous_json" IS NOT NULL AS can_rollback
     FROM "plan_mapping_history" WHERE "mapping_id" = $1 OR "plan_id" = $1 ORDER BY "created_at" DESC LIMIT 25`,
    [id]
  )
  res.json({ items: rows })
})

adminMappingsRouter.post("/history/:histId/rollback", async (req, res) => {
  const histId = String(req.params.histId ?? "").trim()
  const { rows } = await getPool().query(`SELECT * FROM "plan_mapping_history" WHERE "id" = $1 LIMIT 1`, [histId])
  const prev = rows[0]?.previous_json
  if (!prev) { res.status(404).json({ error: "No previous snapshot available to restore." }); return }
  await getPool().query(
    `INSERT INTO "pterodactyl_plan_mappings" (
       "id","plan_id","software_key","nest_id","egg_id","egg_name","docker_image","startup","environment_json",
       "eligible_node_ids","eligible_location_slugs","allowed_nest_ids","allowed_egg_ids","egg_configs_json",
       "memory_mb","cpu_percent","disk_mb","swap_mb","io_weight","backups","databases","extra_ports",
       "auto_failover","min_ram_reserve_mb","min_disk_reserve_mb","max_servers_per_node",
       "inherit_plan_specs","deployment_strategy","allocation_strategy","enabled","is_available","priority_order","updated_at"
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,
       $10,$11,$12,$13,$14::jsonb,
       $15,$16,$17,$18,$19,$20,$21,$22,
       $23,$24,$25,$26,$27,$28,$29,$30,$30,$31,now()
     )
     ON CONFLICT ("plan_id","software_key") DO UPDATE SET
       "eligible_node_ids"=EXCLUDED."eligible_node_ids","eligible_location_slugs"=EXCLUDED."eligible_location_slugs",
       "allowed_nest_ids"=EXCLUDED."allowed_nest_ids","allowed_egg_ids"=EXCLUDED."allowed_egg_ids",
       "egg_configs_json"=EXCLUDED."egg_configs_json","nest_id"=EXCLUDED."nest_id","egg_id"=EXCLUDED."egg_id",
       "enabled"=EXCLUDED."enabled","is_available"=EXCLUDED."is_available","updated_at"=now()`,
    [
      prev.id ?? generateId(), prev.plan_id, prev.software_key, prev.nest_id, prev.egg_id, prev.egg_name ?? "", prev.docker_image ?? "", prev.startup ?? "", JSON.stringify(prev.environment_json ?? {}),
      prev.eligible_node_ids ?? [], prev.eligible_location_slugs ?? [], prev.allowed_nest_ids ?? [], prev.allowed_egg_ids ?? [], JSON.stringify(prev.egg_configs_json ?? []),
      prev.memory_mb ?? 2048, prev.cpu_percent ?? 100, prev.disk_mb ?? 10240, prev.swap_mb ?? 0, prev.io_weight ?? 500, prev.backups ?? 2, prev.databases ?? 1, prev.extra_ports ?? 1,
      prev.auto_failover ?? true, prev.min_ram_reserve_mb ?? 512, prev.min_disk_reserve_mb ?? 1024, prev.max_servers_per_node ?? null,
      prev.inherit_plan_specs ?? true, prev.deployment_strategy ?? "most_free_ram", prev.allocation_strategy ?? "most_free_ram", prev.enabled ?? true, prev.priority_order ?? [],
    ]
  )
  res.json({ ok: true })
})
