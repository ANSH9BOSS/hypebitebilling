import { Router } from "express"
import { z } from "zod"
import { getPool, withTransaction } from "../db/pool.ts"
import { broadcastPublicEvent } from "../lib/live-bus.ts"
import { CACHE_TTLS, cacheAside } from "../lib/redis-cache.ts"
import { syncPterodactylInfrastructure } from "../jobs/provisioning-worker.ts"
import { generateId, recordAuditLog } from "../lib/security.ts"
import { requireOnboardingComplete, requireOwner } from "../middleware/auth.ts"
import { parsePagination, redactSensitive } from "../middleware/security.ts"

export const publicLocationsRouter = Router()
export const adminLocationsLoggingRouter = Router()

adminLocationsLoggingRouter.use(requireOnboardingComplete, requireOwner)

function csvEsc(val: unknown): string {
  const s = String(val ?? "")
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s
  return `"${safe.replace(/"/g, '""')}"`
}

function maskIp(ip: string | null | undefined): string {
  if (!ip) return "—"
  if (ip.includes(":")) return ip.split(":").slice(0, 3).join(":") + "::*"
  const parts = ip.split(".")
  return parts.length === 4 ? `${parts[0]}.${parts[1]}.${parts[2]}.*` : ip
}

// ---------- PUBLIC SAFE LOCATIONS & CHECKOUT AVAILABILITY ----------

async function buildPublicLocations(query: Record<string, unknown>) {
  const pool = getPool()
  const productKind = typeof query.productKind === "string" ? query.productKind.trim() : ""
  const tier = typeof query.tier === "string" ? query.tier.trim() : ""
  const planId = typeof query.planId === "string" ? query.planId.trim() : ""
  const requiredRamMb = Math.max(0, Number(query.ramGb ?? 0) * 1024)

  const [locsRes, rulesRes, nodesRes, resvRes] = await Promise.all([
    pool.query(`SELECT * FROM "billing_locations" WHERE "visible" = true ORDER BY "display_order" ASC, "name" ASC`),
    pool.query(`SELECT "location_id","scope_type","scope_key","enabled" FROM "location_product_rules"`),
    pool.query(`SELECT "id","location_id","maintenance_mode","free_memory_mb","free_disk_mb","free_allocations" FROM "pterodactyl_nodes_cache"`),
    pool.query(`SELECT "location_id", COALESCE(SUM("memory_mb"),0)::int AS resv_mem, COALESCE(SUM("disk_mb"),0)::int AS resv_disk FROM "capacity_reservations" WHERE "status" = 'active' AND "expires_at" > now() GROUP BY "location_id"`),
  ])

  const ruleMap = new Map<string, boolean>()
  for (const r of rulesRes.rows) ruleMap.set(`${r.location_id}:${r.scope_type}:${r.scope_key}`, r.enabled)
  const resvMap = new Map<string, { mem: number; disk: number }>()
  for (const rv of resvRes.rows) resvMap.set(rv.location_id, { mem: rv.resv_mem, disk: rv.resv_disk })

  return locsRes.rows
    .filter((l) => l.enabled || l.show_when_unavailable)
    .map((l) => {
      const eligibleNodes = nodesRes.rows.filter((n) =>
        Array.isArray(l.eligible_node_ids) && l.eligible_node_ids.length > 0
          ? l.eligible_node_ids.includes(n.id)
          : l.ptero_location_id ? n.location_id === l.ptero_location_id : false
      )
      const rv = resvMap.get(l.id) ?? { mem: 0, disk: 0 }
      const totalFreeMem = Math.max(0, eligibleNodes.reduce((a, n) => a + (n.maintenance_mode ? 0 : n.free_memory_mb), 0) - rv.mem - l.min_ram_reserve_mb)
      const totalFreeAllocs = eligibleNodes.reduce((a, n) => a + (n.maintenance_mode ? 0 : n.free_allocations), 0)

      // Check product-level matrix overrides
      const blockedByRule =
        (productKind && ruleMap.get(`${l.id}:product:${productKind}`) === false) ||
        (tier && ruleMap.get(`${l.id}:tier:${tier}`) === false) ||
        (planId && ruleMap.get(`${l.id}:plan:${planId}`) === false)

      let computedStatus: string = l.status
      let selectable = Boolean(l.enabled && l.accept_new_orders && !l.maintenance_mode && !blockedByRule)
      if (!l.enabled) { computedStatus = "TEMPORARILY_DISABLED"; selectable = false }
      else if (l.maintenance_mode) { computedStatus = "MAINTENANCE"; selectable = false }
      else if (blockedByRule) { computedStatus = "TEMPORARILY_DISABLED"; selectable = false }
      else if (requiredRamMb > 0 && eligibleNodes.length > 0 && (totalFreeMem < requiredRamMb || totalFreeAllocs < 1)) {
        computedStatus = "OUT_OF_STOCK"
        if (l.auto_disable_full) selectable = false
      }

      // Strictly public fields — NO node IPs, FQDNs, or credentials!
      return {
        id: l.id,
        slug: l.slug,
        name: l.name,
        country: l.country,
        countryCode: l.country_code,
        flag: l.flag_emoji,
        state: l.state,
        city: l.city,
        badge: l.badge,
        status: computedStatus,
        selectable,
        publicMessage: l.public_message,
        priceAdjustType: l.price_adjust_type,
        priceAdjustValue: l.price_adjust_value,
        setupFeePaise: l.setup_fee_paise,
        allowHourlyLab: l.allow_hourly_lab,
      }
    })
}

publicLocationsRouter.get("/public/locations", async (req, res) => {
  const q = req.query as Record<string, unknown>
  const key = `node:locations:${String(q.productKind ?? "").slice(0, 32)}:${String(q.tier ?? "").slice(0, 24)}:${String(q.planId ?? "").slice(0, 48)}:${Math.max(0, Math.round(Number(q.ramGb ?? 0)))}`
  const { data, cacheStatus } = await cacheAside(key, CACHE_TTLS.nodeSummary, () => buildPublicLocations(q))
  res.setHeader("X-Cache", cacheStatus)
  res.json({ items: data })
})

publicLocationsRouter.get("/checkout/locations", async (req, res) => {
  const q = req.query as Record<string, unknown>
  const key = `node:locations:${String(q.productKind ?? "").slice(0, 32)}:${String(q.tier ?? "").slice(0, 24)}:${String(q.planId ?? "").slice(0, 48)}:${Math.max(0, Math.round(Number(q.ramGb ?? 0)))}`
  const { data, cacheStatus } = await cacheAside(key, CACHE_TTLS.nodeSummary, () => buildPublicLocations(q))
  res.setHeader("X-Cache", cacheStatus)
  res.json({ items: data })
})

export async function checkLocationAvailabilityForOrder(
  db: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> },
  opts: { location: string; productKind: string; planId?: string; tier?: string; requiredRamMb?: number }
): Promise<{
  locationId: string | null
  allowed: boolean
  status: string
  reason: string
  availableLocations: string[]
}> {
  const { rows: locs } = await db.query(
    `SELECT * FROM "billing_locations" WHERE "visible" = true OR lower("name") = lower($1) OR lower("slug") = lower($1) ORDER BY "display_order" ASC`,
    [opts.location]
  )
  const target = locs.find(
    (l) => String(l.name).toLowerCase() === opts.location.toLowerCase() || String(l.slug).toLowerCase() === opts.location.toLowerCase()
  )
  if (!target) {
    return {
      locationId: null,
      allowed: true,
      status: "AVAILABLE",
      reason: "",
      availableLocations: locs.filter((l) => l.enabled && l.accept_new_orders && !l.maintenance_mode).map((l) => String(l.name)),
    }
  }
  const { rows: rules } = await db.query(
    `SELECT "location_id","scope_type","scope_key","enabled" FROM "location_product_rules"`
  )
  const blocked = (locId: string) =>
    rules.some(
      (r) =>
        r.location_id === locId &&
        r.enabled === false &&
        ((r.scope_type === "product" && r.scope_key === opts.productKind) ||
          (opts.tier && r.scope_type === "tier" && r.scope_key === opts.tier) ||
          (opts.planId && r.scope_type === "plan" && r.scope_key === opts.planId))
    )
  const availableLocations = locs
    .filter((l) => l.enabled && l.accept_new_orders && !l.maintenance_mode && !blocked(String(l.id)))
    .map((l) => String(l.name))

  if (!target.enabled || !target.accept_new_orders) {
    return {
      locationId: String(target.id),
      allowed: false,
      status: "TEMPORARILY_DISABLED",
      reason: String(target.public_message || `${String(target.name)} is temporarily unavailable for new orders.`),
      availableLocations,
    }
  }
  if (target.maintenance_mode) {
    return {
      locationId: String(target.id),
      allowed: false,
      status: "MAINTENANCE",
      reason: String(target.public_message || `${String(target.name)} is currently under maintenance.`),
      availableLocations,
    }
  }
  if (blocked(String(target.id))) {
    return {
      locationId: String(target.id),
      allowed: false,
      status: "TEMPORARILY_DISABLED",
      reason: `This plan is currently unavailable in ${String(target.name)}.`,
      availableLocations,
    }
  }
  return {
    locationId: String(target.id),
    allowed: true,
    status: String(target.status),
    reason: "",
    availableLocations,
  }
}

// ---------- ADMIN LOCATION MANAGEMENT ----------

adminLocationsLoggingRouter.get("/locations", async (_req, res) => {
  const pool = getPool()
  const [locs, nodes, resv] = await Promise.all([
    pool.query(`SELECT * FROM "billing_locations" ORDER BY "display_order" ASC, "name" ASC`),
    pool.query(`SELECT * FROM "pterodactyl_nodes_cache"`),
    pool.query(`SELECT "location_id", COALESCE(SUM("memory_mb"),0)::int AS resv_mem, COALESCE(SUM("disk_mb"),0)::int AS resv_disk FROM "capacity_reservations" WHERE "status" = 'active' AND "expires_at" > now() GROUP BY "location_id"`),
  ])
  const resvMap = new Map(resv.rows.map((r) => [r.location_id, r]))
  const enriched = locs.rows.map((l) => {
    const matched = nodes.rows.filter((n) => Array.isArray(l.eligible_node_ids) && l.eligible_node_ids.includes(n.id))
    const rv = resvMap.get(l.id) ?? { resv_mem: 0, resv_disk: 0 }
    return {
      ...l,
      stats: {
        totalNodes: matched.length,
        healthyNodes: matched.filter((n) => !n.maintenance_mode).length,
        maintenanceNodes: matched.filter((n) => n.maintenance_mode).length,
        activeServers: matched.reduce((a, n) => a + Number(n.server_count ?? 0), 0),
        freeMemoryMb: Math.max(0, matched.reduce((a, n) => a + Number(n.free_memory_mb ?? 0), 0) - Number(rv.resv_mem)),
        freeDiskMb: Math.max(0, matched.reduce((a, n) => a + Number(n.free_disk_mb ?? 0), 0) - Number(rv.resv_disk)),
        freeAllocations: matched.reduce((a, n) => a + Number(n.free_allocations ?? 0), 0),
        totalAllocations: matched.reduce((a, n) => a + Number(n.total_allocations ?? 0), 0),
        reservedMemoryMb: Number(rv.resv_mem),
      },
    }
  })
  res.json({ items: enriched, allNodes: nodes.rows })
})

adminLocationsLoggingRouter.post("/locations", async (req, res) => {
  const parsed = z.object({
    slug: z.string().trim().min(2).max(50).regex(/^[a-z0-9-]+$/),
    name: z.string().trim().min(2).max(60),
    internalName: z.string().trim().min(2).max(60).optional(),
    country: z.string().trim().default("India"),
    countryCode: z.string().trim().max(4).default("IN"),
    flagEmoji: z.string().trim().max(8).default("🇮🇳"),
    state: z.string().trim().max(60).default(""),
    city: z.string().trim().max(60).default(""),
    datacenter: z.string().trim().max(80).default(""),
    pteroLocationId: z.number().int().positive().optional().nullable(),
    eligibleNodeIds: z.array(z.number().int().positive()).default([]),
    priceAdjustType: z.enum(["none", "fixed_paise", "percent"]).default("none"),
    priceAdjustValue: z.number().int().min(-50000).max(500000).default(0),
    publicMessage: z.string().trim().max(240).default(""),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid location." }); return }
  const d = parsed.data
  const id = `loc-${d.slug}`
  const { rows } = await getPool().query(
    `INSERT INTO "billing_locations" (
       "id","slug","name","internal_name","country","country_code","flag_emoji","state","city",
       "datacenter","ptero_location_id","eligible_node_ids","price_adjust_type","price_adjust_value","public_message"
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::int[],$13,$14,$15) RETURNING *`,
    [id, d.slug, d.name, d.internalName ?? d.slug, d.country, d.countryCode, d.flagEmoji, d.state, d.city, d.datacenter, d.pteroLocationId ?? null, d.eligibleNodeIds, d.priceAdjustType, d.priceAdjustValue, d.publicMessage]
  )
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, targetId: id, eventType: "location.created", metadata: { slug: d.slug, name: d.name } })
  res.status(201).json({ location: rows[0] })
  broadcastPublicEvent("locations")
})

adminLocationsLoggingRouter.get("/locations/:id", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const pool = getPool()
  const { rows } = await pool.query(`SELECT * FROM "billing_locations" WHERE "id" = $1 OR "slug" = $1 LIMIT 1`, [id])
  if (!rows[0]) { res.status(404).json({ error: "Location not found." }); return }
  const [rules, history] = await Promise.all([
    pool.query(`SELECT * FROM "location_product_rules" WHERE "location_id" = $1 ORDER BY "scope_type","scope_key"`, [rows[0].id]),
    pool.query(`SELECT "id","event_type","reason","metadata","created_at" FROM "security_audit_logs" WHERE "target_id" = $1 ORDER BY "created_at" DESC LIMIT 25`, [rows[0].id]),
  ])
  res.json({ location: rows[0], productRules: rules.rows, history: history.rows })
})

adminLocationsLoggingRouter.put("/locations/:id/availability", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const parsed = z.object({
    enabled: z.boolean().optional(),
    visible: z.boolean().optional(),
    acceptNewOrders: z.boolean().optional(),
    allowRenewals: z.boolean().optional(),
    allowUpgrades: z.boolean().optional(),
    allowMigrations: z.boolean().optional(),
    allowHourlyLab: z.boolean().optional(),
    allowGrants: z.boolean().optional(),
    autoProvision: z.boolean().optional(),
    maintenanceMode: z.boolean().optional(),
    showWhenUnavailable: z.boolean().optional(),
    autoDisableFull: z.boolean().optional(),
    autoRestoreCapacity: z.boolean().optional(),
    status: z.enum(["AVAILABLE","LIMITED_CAPACITY","OUT_OF_STOCK","MAINTENANCE","TEMPORARILY_DISABLED","OFFLINE","HIDDEN","COMING_SOON","STATUS_UNKNOWN"]).optional(),
    publicMessage: z.string().trim().max(300).optional(),
    priceAdjustType: z.enum(["none","fixed_paise","percent"]).optional(),
    priceAdjustValue: z.number().int().min(-50000).max(500000).optional(),
    eligibleNodeIds: z.array(z.number().int().positive()).optional(),
    reason: z.string().trim().max(240).default("Owner update"),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid availability update." }); return }
  const d = parsed.data
  const { rows: prev } = await getPool().query(`SELECT * FROM "billing_locations" WHERE "id" = $1 OR "slug" = $1 LIMIT 1`, [id])
  if (!prev[0]) { res.status(404).json({ error: "Location not found." }); return }

  const { rows } = await getPool().query(
    `UPDATE "billing_locations" SET
       "enabled"=COALESCE($2,"enabled"), "visible"=COALESCE($3,"visible"),
       "accept_new_orders"=COALESCE($4,"accept_new_orders"), "allow_renewals"=COALESCE($5,"allow_renewals"),
       "allow_upgrades"=COALESCE($6,"allow_upgrades"), "allow_migrations"=COALESCE($7,"allow_migrations"),
       "allow_hourly_lab"=COALESCE($8,"allow_hourly_lab"), "allow_grants"=COALESCE($9,"allow_grants"),
       "auto_provision"=COALESCE($10,"auto_provision"), "maintenance_mode"=COALESCE($11,"maintenance_mode"),
       "show_when_unavailable"=COALESCE($12,"show_when_unavailable"),
       "auto_disable_full"=COALESCE($13,"auto_disable_full"), "auto_restore_capacity"=COALESCE($14,"auto_restore_capacity"),
       "status"=COALESCE($15,"status"), "public_message"=COALESCE($16,"public_message"),
       "price_adjust_type"=COALESCE($17,"price_adjust_type"), "price_adjust_value"=COALESCE($18,"price_adjust_value"),
       "eligible_node_ids"=COALESCE($19::int[],"eligible_node_ids"), "updated_at"=now()
     WHERE "id"=$1 RETURNING *`,
    [
      prev[0].id, d.enabled ?? null, d.visible ?? null, d.acceptNewOrders ?? null, d.allowRenewals ?? null,
      d.allowUpgrades ?? null, d.allowMigrations ?? null, d.allowHourlyLab ?? null, d.allowGrants ?? null,
      d.autoProvision ?? null, d.maintenanceMode ?? null, d.showWhenUnavailable ?? null,
      d.autoDisableFull ?? null, d.autoRestoreCapacity ?? null, d.status ?? null, d.publicMessage ?? null,
      d.priceAdjustType ?? null, d.priceAdjustValue ?? null, d.eligibleNodeIds ?? null,
    ]
  )
  await recordAuditLog({
    actorUserId: req.authCtx!.user.id,
    targetId: prev[0].id,
    reason: d.reason,
    eventType: "location.availability_updated",
    metadata: { enabled: rows[0].enabled, maintenanceMode: rows[0].maintenance_mode, status: rows[0].status },
  })
  broadcastPublicEvent("locations")
  res.json({ location: rows[0] })
})

adminLocationsLoggingRouter.put("/locations/:id/products", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const parsed = z.object({
    rules: z.array(z.object({
      scopeType: z.enum(["category","product","tier","plan","cycle","software","nest","egg","addon"]),
      scopeKey: z.string().trim().min(1).max(120),
      enabled: z.boolean(),
    })).min(1),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Invalid product rule matrix." }); return }
  const { rows: locExists } = await getPool().query(`SELECT "id" FROM "billing_locations" WHERE "id" = $1 OR "slug" = $1 LIMIT 1`, [id])
  if (!locExists[0]) { res.status(404).json({ error: "Location not found." }); return }
  const targetId = String(locExists[0].id)
  await withTransaction(async (client) => {
    for (const r of parsed.data.rules) {
      await client.query(
        `INSERT INTO "location_product_rules" ("id","location_id","scope_type","scope_key","enabled","updated_by_user_id","updated_at")
         VALUES ($1,$2,$3,$4,$5,$6,now())
         ON CONFLICT ("location_id","scope_type","scope_key") DO UPDATE SET
           "enabled"=EXCLUDED."enabled","updated_by_user_id"=EXCLUDED."updated_by_user_id","updated_at"=now()`,
        [generateId(), targetId, r.scopeType, r.scopeKey, r.enabled, req.authCtx!.user.id]
      )
    }
  })
  broadcastPublicEvent("locations")
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, targetId, eventType: "location.product_matrix_updated", metadata: { count: parsed.data.rules.length } })
  res.json({ ok: true })
})

adminLocationsLoggingRouter.post("/locations/sync", async (req, res) => {
  try {
    const summary = await syncPterodactylInfrastructure()
    await getPool().query(`UPDATE "billing_locations" SET "last_synced_at" = now()`)
    await recordAuditLog({ actorUserId: req.authCtx!.user.id, eventType: "location.synced", metadata: { ...summary } })
    res.json({ ok: true, summary })
  } catch (err) {
    res.status(503).json({ error: (err as Error).message })
  }
})

// ---------- CENTRALIZED LOGGING, LIVE SSE & SECURITY ALERT CENTER ----------

adminLocationsLoggingRouter.get("/logs", async (req, res) => {
  const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 40, 100)
  const q = typeof req.query.q === "string" ? req.query.q.trim() : ""
  const severity = typeof req.query.severity === "string" ? req.query.severity.trim().toUpperCase() : ""
  const category = typeof req.query.category === "string" ? req.query.category.trim().toLowerCase() : ""
  const conds: string[] = []
  const params: unknown[] = []
  if (q) { params.push(`%${q}%`); conds.push(`(l."event_type" ILIKE $${params.length} OR COALESCE(l."request_id",'') ILIKE $${params.length} OR COALESCE(l."target_id",'') ILIKE $${params.length} OR COALESCE(u."email",'') ILIKE $${params.length})`) }
  if (severity) { params.push(severity); conds.push(`l."severity" = $${params.length}`) }
  if (category) { params.push(category); conds.push(`(l."category" = $${params.length} OR l."event_type" ILIKE $${params.length} || '.%')`) }
  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : ""

  const [{ rows }, { rows: cnt }, { rows: kpis }] = await Promise.all([
    getPool().query(
      `SELECT l."id", l."category", l."event_type", l."severity", l."result", l."actor_user_id", l."target_id",
              l."reason", l."request_id", l."ip_address", l."metadata", l."created_at", u."email"
       FROM "security_audit_logs" l LEFT JOIN "user" u ON u."id" = l."user_id"
       ${where} ORDER BY l."created_at" DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
    getPool().query<{ total: string }>(`SELECT count(*)::text AS total FROM "security_audit_logs" l LEFT JOIN "user" u ON u."id" = l."user_id" ${where}`, params),
    getPool().query(`
      SELECT
        count(*)::int AS total_events,
        count(*) FILTER (WHERE "event_type" LIKE 'auth.%')::int AS auth_events,
        count(*) FILTER (WHERE "event_type" LIKE 'owner.%' OR "event_type" LIKE 'admin.%' OR "event_type" LIKE 'location.%')::int AS owner_events,
        count(*) FILTER (WHERE "event_type" LIKE 'billing.%')::int AS billing_events,
        count(*) FILTER (WHERE "severity" IN ('ERROR','CRITICAL'))::int AS error_events,
        (SELECT count(*)::int FROM "notification_jobs" WHERE "channel"='discord_dm' AND "status"='dead_letter') AS discord_failures,
        (SELECT count(*)::int FROM "notification_jobs" WHERE "channel"='email' AND "status"='dead_letter') AS email_failures,
        (SELECT count(*)::int FROM "security_alerts" WHERE "status"='open') AS open_alerts
      FROM "security_audit_logs"
    `),
  ])

  const { rows: settingsRows } = await getPool().query<{ mask_ip: boolean }>(`SELECT "mask_ip" FROM "log_settings" WHERE "id"='default' LIMIT 1`)
  const shouldMaskIp = settingsRows[0]?.mask_ip ?? true

  res.json({
    items: rows.map((r) => ({ ...r, ip_address: shouldMaskIp ? maskIp(r.ip_address) : (r.ip_address ?? "—"), metadata: redactSensitive(r.metadata) })),
    kpis: kpis[0] ?? {},
    page,
    limit,
    total: Number(cnt[0]?.total ?? 0),
  })
})

// Real-time authenticated Server-Sent Events (SSE) log stream!
adminLocationsLoggingRouter.get("/logs/live", async (req, res) => {
  res.setHeader("Content-Type", "text/event-stream")
  res.setHeader("Cache-Control", "no-cache, no-transform")
  res.setHeader("Connection", "keep-alive")
  res.setHeader("X-Accel-Buffering", "no")
  res.flushHeaders?.()

  let lastTs = new Date(Date.now() - 60_000).toISOString()
  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, startedAt: lastTs })}\n\n`)

  const poll = async () => {
    try {
      const { rows } = await getPool().query(
        `SELECT l."id", l."category", l."event_type", l."severity", l."result", l."target_id", l."reason", l."request_id", l."metadata", l."created_at"
         FROM "security_audit_logs" l
         WHERE l."created_at" > $1
         ORDER BY l."created_at" ASC LIMIT 25`,
        [lastTs]
      )
      for (const r of rows) {
        lastTs = new Date(r.created_at).toISOString()
        res.write(`event: log\ndata: ${JSON.stringify({ ...r, metadata: redactSensitive(r.metadata) })}\n\n`)
      }
    } catch {
      // Keep stream alive across transient poll errors
    }
  }

  const timer = setInterval(() => void poll(), 2000)
  const hb = setInterval(() => res.write(": heartbeat\n\n"), 15000)
  req.on("close", () => {
    clearInterval(timer)
    clearInterval(hb)
  })
})

adminLocationsLoggingRouter.get("/logs/export", async (req, res) => {
  const format = req.query.format === "json" ? "json" : "csv"
  const { rows } = await getPool().query(
    `SELECT "id","created_at","severity","category","event_type","result","target_id","request_id","reason","metadata"
     FROM "security_audit_logs" ORDER BY "created_at" DESC LIMIT 500`
  )
  const safeRows = rows.map((r) => ({ ...r, metadata: redactSensitive(r.metadata) }))
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, eventType: "admin.logs_exported", metadata: { format, rows: safeRows.length } })

  if (format === "json") {
    res.setHeader("Content-Type", "application/json")
    res.setHeader("Content-Disposition", `attachment; filename="hypebite-logs-${new Date().toISOString().slice(0, 10)}.json"`)
    res.send(JSON.stringify(safeRows, null, 2))
    return
  }
  const header = "ID,Timestamp,Severity,Category,EventType,Result,TargetID,RequestID,Reason"
  const lines = safeRows.map((r) =>
    [r.id, new Date(r.created_at).toISOString(), r.severity, r.category, r.event_type, r.result, r.target_id, r.request_id, r.reason].map(csvEsc).join(",")
  )
  res.setHeader("Content-Type", "text/csv; charset=utf-8")
  res.setHeader("Content-Disposition", `attachment; filename="hypebite-logs-${new Date().toISOString().slice(0, 10)}.csv"`)
  res.send([header, ...lines].join("\n"))
})

adminLocationsLoggingRouter.get("/logs/settings", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "log_settings" WHERE "id"='default' LIMIT 1`)
  res.json({ settings: rows[0] ?? null })
})

adminLocationsLoggingRouter.put("/logs/settings", async (req, res) => {
  const parsed = z.object({
    verbosity: z.enum(["DEBUG","INFO","WARNING","ERROR"]).default("INFO"),
    retentionDays: z.number().int().min(7).max(3650).default(90),
    maskIp: z.boolean().default(true),
    alertCooldownMinutes: z.number().int().min(1).max(1440).default(15),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Invalid log settings." }); return }
  const d = parsed.data
  const { rows } = await getPool().query(
    `UPDATE "log_settings" SET "verbosity"=$1,"retention_days"=$2,"mask_ip"=$3,"alert_cooldown_minutes"=$4,"updated_by_user_id"=$5,"updated_at"=now() WHERE "id"='default' RETURNING *`,
    [d.verbosity, d.retentionDays, d.maskIp, d.alertCooldownMinutes, req.authCtx!.user.id]
  )
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, eventType: "admin.log_settings_updated", metadata: d })
  res.json({ settings: rows[0] })
})

// ---------- SECURITY ALERT CENTER (WITH COOLDOWN DEDUPLICATION) ----------

adminLocationsLoggingRouter.get("/alerts", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "security_alerts" ORDER BY CASE WHEN "status"='open' THEN 0 ELSE 1 END, "updated_at" DESC LIMIT 50`)
  res.json({ items: rows })
})

adminLocationsLoggingRouter.post("/alerts", async (req, res) => {
  const parsed = z.object({
    dedupKey: z.string().trim().min(3).max(120),
    alertType: z.string().trim().min(2).max(60),
    severity: z.enum(["INFO","WARNING","ERROR","CRITICAL"]).default("WARNING"),
    title: z.string().trim().min(3).max(140),
    summary: z.string().trim().min(3).max(400),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Invalid alert payload." }); return }
  const d = parsed.data
  const pool = getPool()
  const { rows: settings } = await pool.query<{ alert_cooldown_minutes: number }>(`SELECT "alert_cooldown_minutes" FROM "log_settings" WHERE "id"='default' LIMIT 1`)
  const cooldownMin = settings[0]?.alert_cooldown_minutes ?? 15

  const { rows: existing } = await pool.query(
    `SELECT * FROM "security_alerts" WHERE "dedup_key" = $1 AND "status" = 'open' AND "cooldown_until" > now() LIMIT 1`,
    [d.dedupKey]
  )
  if (existing[0]) {
    const { rows: bumped } = await pool.query(
      `UPDATE "security_alerts" SET "occurrence_count" = "occurrence_count" + 1, "updated_at" = now() WHERE "id" = $1 RETURNING *`,
      [existing[0].id]
    )
    res.json({ alert: bumped[0], deduplicated: true })
    return
  }

  const { rows } = await pool.query(
    `INSERT INTO "security_alerts" ("id","dedup_key","alert_type","severity","title","summary","cooldown_until")
     VALUES ($1,$2,$3,$4,$5,$6, now() + ($7::int * interval '1 minute')) RETURNING *`,
    [generateId(), d.dedupKey, d.alertType, d.severity, d.title, d.summary, cooldownMin]
  )
  res.status(201).json({ alert: rows[0], deduplicated: false })
})

adminLocationsLoggingRouter.post("/alerts/:id/acknowledge", async (req, res) => {
  const { rows } = await getPool().query(
    `UPDATE "security_alerts" SET "status"='acknowledged',"acknowledged_by"=$2,"updated_at"=now() WHERE "id"=$1 RETURNING *`,
    [String(req.params.id ?? ""), req.authCtx!.user.id]
  )
  if (!rows[0]) { res.status(404).json({ error: "Alert not found." }); return }
  res.json({ alert: rows[0] })
})

adminLocationsLoggingRouter.post("/alerts/:id/resolve", async (req, res) => {
  const notes = typeof (req.body as { notes?: string })?.notes === "string" ? (req.body as { notes: string }).notes.slice(0, 400) : ""
  const { rows } = await getPool().query(
    `UPDATE "security_alerts" SET "status"='resolved',"resolved_by"=$2,"notes"=CASE WHEN $3<>'' THEN $3 ELSE "notes" END,"updated_at"=now() WHERE "id"=$1 RETURNING *`,
    [String(req.params.id ?? ""), req.authCtx!.user.id, notes]
  )
  if (!rows[0]) { res.status(404).json({ error: "Alert not found." }); return }
  res.json({ alert: rows[0] })
})
