import { Router } from "express"
import { z } from "zod"
import { config } from "../config.ts"
import { getOfficialCatalogBundle } from "../catalog/authoritative.ts"
import { getPool } from "../db/pool.ts"
import { generateId, recordAuditLog } from "../lib/security.ts"
import { requireOnboardingComplete, requireOwner } from "../middleware/auth.ts"
import { createInAppNotification } from "./customer-mgmt.ts"

export const adminSelectorsRouter = Router()
adminSelectorsRouter.use(requireOnboardingComplete, requireOwner)

// ---------- 1. COMPLETE DYNAMIC CATALOG SELECTOR (ALL 171+ PLANS + DB OVERRIDES) ----------

adminSelectorsRouter.get("/selectors/catalog", async (_req, res) => {
  const pool = getPool()
  const bundle = getOfficialCatalogBundle()
  const [dbPlansRes, dbCatsRes, labCfgRes, mappingsRes] = await Promise.all([
    pool.query(`SELECT * FROM "catalog_plans"`),
    pool.query(`SELECT * FROM "product_categories" ORDER BY "sort_order" ASC, "name" ASC`).catch(() => ({ rows: [] as Record<string, unknown>[] })),
    pool.query(`SELECT * FROM "hourly_lab_settings" WHERE "id"='default' LIMIT 1`).catch(() => ({ rows: [] as Record<string, unknown>[] })),
    pool.query(`SELECT * FROM "pterodactyl_plan_mappings" WHERE is_available AND enabled ORDER BY updated_at,id`).catch(() => ({ rows: [] as Record<string, unknown>[] })),
  ])

  const overrideMap = new Map<string, Record<string, unknown>>()
  for (const row of dbPlansRes.rows) overrideMap.set(String(row.plan_id), row)
  const mappingMap = new Map<string, Record<string, unknown>>()
  for (const m of mappingsRes.rows) mappingMap.set(String(m.plan_id), m)

  const minecraftPlans = bundle.minecraftPlans.map((p) => {
    const ov = overrideMap.get(p.id)
    const map = mappingMap.get(p.id)
    return {
      id: p.id,
      productKind: "minecraft",
      tier: p.tier,
      name: String(ov?.name ?? p.name),
      ramGb: Number(ov?.ram_gb ?? p.ramGb),
      cpuPercent: Number(ov?.cpu_percent ?? map?.cpu_percent ?? (p.tier === "premium" ? 200 : p.tier === "standard" ? 150 : 100)),
      storageGb: Number(ov?.storage_gb ?? (map?.disk_mb ? Number(map.disk_mb) / 1024 : p.ramGb * 4)),
      backups: Number(ov?.backups ?? map?.backups ?? 2),
      databases: Number(ov?.databases ?? map?.databases ?? 1),
      extraPorts: Number(ov?.ports ?? map?.extra_ports ?? 1),
      weeklyPaise: Number(ov?.weekly_paise ?? p.weeklyPaise),
      monthlyPaise: Number(ov?.monthly_paise ?? p.monthlyPaise),
      yearlyPaise: Number(ov?.yearly_paise ?? p.yearlyPaise),
      status: String(ov?.status ?? "published"),
      mapping: map ?? null,
    }
  })

  const games = bundle.games.map((g) => ({
    slug: g.slug,
    name: g.name,
    category: g.category,
    startingPaise: g.startingPaise,
    plans: g.plans.map((p) => {
      const ov = overrideMap.get(p.id)
      const map = mappingMap.get(p.id)
      return {
        id: p.id,
        productKind: "game",
        gameSlug: g.slug,
        gameName: g.name,
        name: String(ov?.name ?? p.name),
        ramGb: Number(ov?.ram_gb ?? p.ramGb),
        cpuPercent: Number(ov?.cpu_percent ?? p.cpuPercent),
        storageGb: Number(ov?.storage_gb ?? p.storageGb),
        backups: Number(ov?.backups ?? p.backups),
        databases: Number(ov?.databases ?? p.databases ?? 0),
        extraPorts: Number(ov?.ports ?? p.ports),
        weeklyPaise: Number(ov?.weekly_paise ?? Math.round((p.monthlyPaise * 0.3) / 100) * 100),
        monthlyPaise: Number(ov?.monthly_paise ?? p.monthlyPaise),
        yearlyPaise: Number(ov?.yearly_paise ?? p.monthlyPaise * 10),
        status: String(ov?.status ?? "published"),
        mapping: map ?? null,
      }
    }),
  }))

  const discordBotPlans = bundle.discordBotPlans.map((p) => {
    const ov = overrideMap.get(p.id)
    const map = mappingMap.get(p.id)
    const ramMatch = p.ramLabel.match(/[\d.]+/)
    return {
      id: p.id,
      productKind: "discord-bot",
      name: String(ov?.name ?? p.name),
      ramLabel: p.ramLabel,
      cpuLabel: p.cpuLabel,
      storageLabel: p.storageLabel,
      ramGb: Number(ov?.ram_gb ?? (ramMatch ? Number(ramMatch[0]) : 1)),
      cpuPercent: Number(ov?.cpu_percent ?? 50),
      storageGb: Number(ov?.storage_gb ?? 5),
      backups: Number(ov?.backups ?? p.backups),
      databases: Number(ov?.databases ?? p.databases),
      extraPorts: Number(ov?.ports ?? p.extraPorts),
      weeklyPaise: Number(ov?.weekly_paise ?? p.weeklyPaise),
      monthlyPaise: Number(ov?.monthly_paise ?? p.monthlyPaise),
      yearlyPaise: Number(ov?.yearly_paise ?? p.yearlyPaise),
      status: String(ov?.status ?? "published"),
      mapping: map ?? null,
    }
  })

  const hourlyLabPresets = bundle.hourlyLabPresets.map((p) => ({
    id: p.id,
    productKind: "hourly-lab",
    tier: p.tier,
    name: p.name,
    ramGb: p.ramGb,
    hourlyPaise: p.hourlyPaise,
    total24hPaise: p.total24hPaise,
    status: "published",
  }))

  // Include any brand-new custom DB plans not in static official bundle
  const knownIds = new Set([
    ...minecraftPlans.map((p) => p.id),
    ...discordBotPlans.map((p) => p.id),
    ...hourlyLabPresets.map((p) => p.id),
    ...games.flatMap((g) => g.plans.map((p) => p.id)),
  ])
  const customPlans = dbPlansRes.rows
    .filter((r) => !knownIds.has(String(r.plan_id)))
    .map((ov) => ({
      id: String(ov.plan_id),
      productKind: String(ov.product_kind ?? "custom"),
      tier: ov.tier ? String(ov.tier) : null,
      name: String(ov.name),
      ramGb: Number(ov.ram_gb ?? 2),
      cpuPercent: Number(ov.cpu_percent ?? 100),
      storageGb: Number(ov.storage_gb ?? 10),
      backups: Number(ov.backups ?? 1),
      databases: Number(ov.databases ?? 0),
      extraPorts: Number(ov.ports ?? 1),
      weeklyPaise: Number(ov.weekly_paise ?? 0),
      monthlyPaise: Number(ov.monthly_paise ?? 0),
      yearlyPaise: Number(ov.yearly_paise ?? 0),
      status: String(ov.status ?? "published"),
      mapping: mappingMap.get(String(ov.plan_id)) ?? null,
    }))

  const categories = [
    { id: "minecraft", name: "Minecraft Hosting" },
    { id: "hourly-lab", name: "Minecraft Hourly Testing Lab" },
    { id: "discord-bot", name: "Discord Bot Hosting" },
    { id: "game", name: "Game Server Hosting" },
    { id: "vps", name: "VPS Hosting" },
    { id: "vds", name: "VDS Hosting" },
    ...dbCatsRes.rows
      .filter((c) => !["minecraft", "hourly-lab", "discord-bot", "game", "games", "vps", "vds"].includes(String(c.slug ?? c.id)))
      .map((c) => ({ id: String(c.slug ?? c.id), name: String(c.name) })),
  ]

  res.json({
    categories,
    minecraftTiers: [
      { id: "budget", name: "Budget" },
      { id: "standard", name: "Standard" },
      { id: "premium", name: "Premium" },
    ],
    minecraftPlans,
    games,
    discordBotPlans,
    hourlyLabPresets,
    hourlyLabSettings: labCfgRes.rows[0] ?? {
      budget_rate_paise: 100,
      standard_rate_paise: 200,
      premium_rate_paise: 300,
      min_ram_gb: 1,
      max_ram_gb: 128,
      min_hours: 1,
      max_hours: 24,
    },
    vpsPlans: bundle.vpsPlatforms,
    customPlans,
    counts: {
      minecraft: minecraftPlans.length,
      games: games.length,
      gamePlans: games.reduce((a, g) => a + g.plans.length, 0),
      discordBot: discordBotPlans.length,
      hourlyLab: hourlyLabPresets.length,
      custom: customPlans.length,
    },
  })
})

// ---------- 2. DEBOUNCED CUSTOMER SELECTOR ----------

adminSelectorsRouter.get("/selectors/customers", async (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim() : ""
  const limit = Math.min(50, Math.max(5, Number(req.query.limit ?? 25)))
  const params: unknown[] = []
  let where = ""
  if (q) {
    params.push(`%${q}%`)
    where = `WHERE (
      u."name" ILIKE $1 OR u."email" ILIKE $1 OR u."id" ILIKE $1 OR
      COALESCE(u."customer_code",'') ILIKE $1 OR COALESCE(u."username",'') ILIKE $1 OR
      COALESCE(dp."username",'') ILIKE $1 OR COALESCE(dp."discord_user_id",'') ILIKE $1 OR
      COALESCE(pa."pterodactyl_username",'') ILIKE $1
    )`
  }
  const { rows } = await getPool().query(
    `SELECT u."id", u."customer_code", u."name", u."email", u."image", u."role", u."suspended_at",
            dp."username" AS discord_username,
            (SELECT count(*)::int FROM "services" s WHERE s."user_id" = u."id" AND s."status" = 'active') AS active_services
     FROM "user" u
     LEFT JOIN "discord_profiles" dp ON dp."user_id" = u."id"
     LEFT JOIN "pterodactyl_accounts" pa ON pa."user_id" = u."id"
     ${where}
     ORDER BY u."createdAt" DESC
     LIMIT $${params.length + 1}`,
    [...params, limit]
  )
  res.json({ items: rows })
})

// ---------- 3. CASCADING PTERODACTYL INFRASTRUCTURE SELECTOR ----------

adminSelectorsRouter.get("/selectors/infrastructure", async (req, res) => {
  const locationId = typeof req.query.locationId === "string" ? req.query.locationId.trim() : ""
  const nestId = Number(req.query.nestId || 0)
  const pool = getPool()

  const [locsRes, nodesRes, eggsRes] = await Promise.all([
    pool.query(`SELECT "id","slug","name","flag_emoji","status","enabled","maintenance_mode","eligible_node_ids","ptero_location_id" FROM "billing_locations" ORDER BY "display_order" ASC, "name" ASC`),
    pool.query(`SELECT "id","name","location_id","maintenance_mode","memory_mb","effective_max_memory_mb","allocated_memory_mb","free_memory_mb","free_disk_mb","server_count","free_allocations","total_allocations" FROM "pterodactyl_nodes_cache" ORDER BY "id" ASC`),
    pool.query(`SELECT "id","nest_id","nest_name","name","docker_image" FROM "pterodactyl_eggs_cache" ORDER BY "nest_id" ASC, "id" ASC`),
  ])

  let nodes = nodesRes.rows
  if (locationId) {
    const loc = locsRes.rows.find((l) => l.id === locationId || l.slug === locationId || l.name.toLowerCase() === locationId.toLowerCase())
    if (loc && Array.isArray(loc.eligible_node_ids) && loc.eligible_node_ids.length > 0) {
      nodes = nodes.filter((n) => loc.eligible_node_ids.includes(n.id))
    }
  }

  const nestMap = new Map<number, { id: number; name: string; eggCount: number }>()
  for (const e of eggsRes.rows) {
    const cur = nestMap.get(Number(e.nest_id))
    if (cur) cur.eggCount += 1
    else nestMap.set(Number(e.nest_id), { id: Number(e.nest_id), name: String(e.nest_name), eggCount: 1 })
  }
  const eggs = nestId > 0 ? eggsRes.rows.filter((e) => Number(e.nest_id) === nestId) : eggsRes.rows

  res.json({
    locations: locsRes.rows,
    nodes,
    nests: [...nestMap.values()],
    eggs,
  })
})

// ---------- 4. SERVERS, INVOICES & COUPONS SELECTORS ----------

adminSelectorsRouter.get("/selectors/servers", async (req, res) => {
  const userId = typeof req.query.userId === "string" ? req.query.userId.trim() : ""
  const { rows } = userId
    ? await getPool().query(`SELECT "id","user_id","service_name","plan_id","location","status","billing_status" FROM "services" WHERE "user_id" = $1 ORDER BY "created_at" DESC LIMIT 50`, [userId])
    : await getPool().query(`SELECT "id","user_id","service_name","plan_id","location","status","billing_status" FROM "services" ORDER BY "created_at" DESC LIMIT 60`)
  res.json({ items: rows })
})

adminSelectorsRouter.get("/selectors/invoices", async (req, res) => {
  const userId = typeof req.query.userId === "string" ? req.query.userId.trim() : ""
  const { rows } = userId
    ? await getPool().query(`SELECT "id","invoice_number","user_id","plan_name","amount_due_paise","status","created_at" FROM "invoices" WHERE "user_id" = $1 ORDER BY "created_at" DESC LIMIT 50`, [userId])
    : await getPool().query(`SELECT "id","invoice_number","user_id","plan_name","amount_due_paise","status","created_at" FROM "invoices" ORDER BY "created_at" DESC LIMIT 60`)
  res.json({ items: rows })
})

adminSelectorsRouter.get("/selectors/coupons", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT "id","code","discount_type","discount_value","active","is_public","valid_until","used_count","global_limit" FROM "coupons" ORDER BY "created_at" DESC LIMIT 100`)
  res.json({ items: rows })
})

// ---------- 5. COMPLETE MANUAL SERVER CREATION WIZARD ENDPOINT ----------

adminSelectorsRouter.post("/servers/create", async (req, res) => {
  const ctx = req.authCtx!
  const parsed = z.object({
    userId: z.string().trim().min(2),
    productKind: z.string().trim().min(2).max(40),
    planId: z.string().trim().min(2).max(100),
    serviceName: z.string().trim().min(2).max(100),
    billingCycle: z.enum(["hourly", "weekly", "monthly", "yearly", "custom"]).default("monthly"),
    locationId: z.string().trim().min(1).max(80),
    nodeId: z.number().int().positive().nullable().default(null), // null = automatic selection
    nestId: z.number().int().positive().nullable().default(null),
    eggId: z.number().int().positive().nullable().default(null),
    serviceType: z.enum(["paid_invoice", "complimentary", "trial", "promotional", "custom", "manual_approved"]).default("complimentary"),
    durationDays: z.number().int().min(0).max(3650).default(30), // 0 = no expiration for authorized grants
    durationHours: z.number().int().min(0).max(720).default(0),
    customMode: z.boolean().default(false),
    overrides: z.object({
      ramGb: z.number().positive().max(256).optional(),
      cpuPercent: z.number().int().min(10).max(3200).optional(),
      storageGb: z.number().positive().max(4096).optional(),
      backups: z.number().int().min(0).max(100).optional(),
      databases: z.number().int().min(0).max(100).optional(),
      extraPorts: z.number().int().min(0).max(100).optional(),
    }).optional(),
    reason: z.string().trim().max(300).default("Created from Admin Wizard"),
  }).strict().safeParse(req.body)

  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid server creation payload." })
    return
  }

  const d = parsed.data
  const pool = getPool()

  // Server-side revalidation of customer, location, node compatibility, and nest/egg compatibility
  const [custRes, locRes] = await Promise.all([
    pool.query(`SELECT "id","email","name" FROM "user" WHERE "id" = $1 LIMIT 1`, [d.userId]),
    pool.query(`SELECT * FROM "billing_locations" WHERE "id" = $1 OR "slug" = $1 OR lower("name") = lower($1) LIMIT 1`, [d.locationId]),
  ])
  if (!custRes.rows[0]) { res.status(404).json({ error: "Selected customer not found." }); return }
  if (!locRes.rows[0]) { res.status(400).json({ error: "Selected location not found." }); return }
  const loc = locRes.rows[0]

  if (d.nodeId !== null) {
    const eligible = Array.isArray(loc.eligible_node_ids) ? loc.eligible_node_ids : []
    if (eligible.length > 0 && !eligible.includes(d.nodeId)) {
      res.status(400).json({ error: `Node ${d.nodeId} is not compatible with location ${loc.name}.` })
      return
    }
  }
  if (d.nestId !== null && d.eggId !== null) {
    const eggCheck = await pool.query(`SELECT "id" FROM "pterodactyl_eggs_cache" WHERE "id" = $1 AND "nest_id" = $2 LIMIT 1`, [d.eggId, d.nestId])
    if (!eggCheck.rows[0]) {
      res.status(400).json({ error: `Egg ${d.eggId} does not belong to Nest ${d.nestId}.` })
      return
    }
  }

  // Automatic healthiest node selection when nodeId === null
  let selectedNodeId = d.nodeId
  if (selectedNodeId === null && Array.isArray(loc.eligible_node_ids) && loc.eligible_node_ids.length > 0) {
    const { rows: bestNode } = await pool.query(
      `SELECT "id" FROM "pterodactyl_nodes_cache"
       WHERE "id" = ANY($1::int[]) AND "maintenance_mode" = false
       ORDER BY "free_memory_mb" DESC LIMIT 1`,
      [loc.eligible_node_ids]
    )
    if (bestNode[0]) selectedNodeId = Number(bestNode[0].id)
  }

  const nowMs = Date.now()
  const expiresAt =
    d.durationHours > 0
      ? new Date(nowMs + d.durationHours * 3_600_000)
      : d.durationDays > 0
        ? new Date(nowMs + d.durationDays * 86_400_000)
        : null

  const isComp = ["complimentary", "trial", "promotional"].includes(d.serviceType)
  const svcId = generateId()
  const specs = {
    serviceType: d.serviceType,
    billingCycle: d.billingCycle,
    customMode: d.customMode,
    overrides: d.customMode ? d.overrides ?? {} : {},
    nodeId: selectedNodeId,
    nestId: d.nestId,
    eggId: d.eggId,
    reason: d.reason,
    createdByOwner: ctx.user.email,
    complimentary: isComp,
  }

  const { rows } = await pool.query(
    `INSERT INTO "services" (
       "id","user_id","service_name","product_kind","plan_id","location","status",
       "billing_status","provisioning_status","runtime_status","renewal_at","specs_json"
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'queued','offline',$9,$10::jsonb)
     RETURNING *`,
    [
      svcId,
      d.userId,
      d.serviceName,
      d.productKind,
      d.planId,
      loc.name,
      d.serviceType === "paid_invoice" ? "pending_payment" : "provisioning",
      isComp ? "complimentary" : d.serviceType === "paid_invoice" ? "awaiting_payment" : "paid",
      expiresAt,
      JSON.stringify(specs),
    ]
  )

  // Queue real Pterodactyl auto-provisioning for non-invoice Owner grants when enabled
  let provisioningQueued = false
  if (d.serviceType !== "paid_invoice") {
    const extId = `hb-wiz-${svcId}`
    await pool.query(
      `INSERT INTO "provisioning_jobs" (
         "id","service_id","user_id","kind","environment","external_id","plan_id","location","grant_reason","grant_expires_at","created_by_user_id","status"
       ) VALUES ($1,$2,$3,'grant',$4,$5,$6,$7,$8,$9,$10,'pending')
       ON CONFLICT ("external_id") DO NOTHING`,
      [
        generateId(),
        svcId,
        d.userId,
        config.CASHFREE_ENV,
        extId,
        d.planId,
        loc.name,
        d.reason || "Created from Owner Server Wizard",
        expiresAt,
        ctx.user.id,
      ]
    )
    provisioningQueued = true
  }

  await createInAppNotification({
    userId: d.userId,
    category: "service",
    title: `Service created: ${d.serviceName}`,
    body: `Your ${d.productKind} service in ${loc.name} has been created (${d.serviceType.replaceAll("_", " ")}).`,
    href: "/dashboard/services",
  })

  await recordAuditLog({
    actorUserId: ctx.user.id,
    targetId: svcId,
    reason: d.reason,
    eventType: "owner.server_created_via_wizard",
    requestId: req.requestId,
    metadata: { userId: d.userId, planId: d.planId, location: loc.name, nodeId: selectedNodeId, nestId: d.nestId, eggId: d.eggId, serviceType: d.serviceType, customMode: d.customMode },
  })

  res.status(201).json({ ok: true, service: rows[0], selectedNodeId, provisioningQueued })
})
