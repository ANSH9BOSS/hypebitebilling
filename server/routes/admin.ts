import fs from "node:fs"
import path from "node:path"
import { Router } from "express"
import { z } from "zod"
import { getOfficialCatalogBundle } from "../catalog/authoritative.ts"
import { config } from "../config.ts"
import { getPool } from "../db/pool.ts"
import { getInvoiceExpirationTtlMinutes } from "../jobs/pending-invoice-cleanup.ts"
import { isCashfreeActive } from "../lib/cashfree.ts"
import { callPteroBridge, isBridgeConfigured } from "../lib/ptero-bridge.ts"
import { generateId, recordAuditLog } from "../lib/security.ts"
import { requireOnboardingComplete, requireOwner, requireRecentAuth } from "../middleware/auth.ts"
import { parsePagination, redactSensitive } from "../middleware/security.ts"

export const adminRouter = Router()

// Strict server-side authorization on EVERY /api/admin/* route:
// Authenticated + Email verified + Discord linked + MFA verified + role === 'owner'
adminRouter.use(requireOnboardingComplete, requireOwner)

function rangeToInterval(raw: unknown): { key: string; interval: string; bucket: string } {
  const r = typeof raw === "string" ? raw : "30d"
  switch (r) {
    case "24h":
      return { key: "24h", interval: "24 hours", bucket: "hour" }
    case "7d":
      return { key: "7d", interval: "7 days", bucket: "day" }
    case "90d":
      return { key: "90d", interval: "90 days", bucket: "day" }
    case "year":
      return { key: "year", interval: "365 days", bucket: "month" }
    default:
      return { key: "30d", interval: "30 days", bucket: "day" }
  }
}

// ---------- OVERVIEW & ANALYTICS ----------

adminRouter.get("/dashboard", async (req, res) => {
  const pool = getPool()
  const rng = rangeToInterval(req.query.range)

  let bridgeOnline = false
  if (isBridgeConfigured()) {
    try {
      const p = await callPteroBridge<{ ok: boolean }>("ping", {}, 3000)
      bridgeOnline = Boolean(p.ok)
    } catch {
      bridgeOnline = false
    }
  }

  const [kpis, infra, revenueSeries, signupSeries, recentAlerts] = await Promise.all([
    pool.query(`
      SELECT
        (SELECT count(*)::int FROM "user") AS total_customers,
        (SELECT count(*)::int FROM "user" WHERE "createdAt" >= now() - ($1::interval)) AS new_registrations,
        (SELECT count(*)::int FROM "session" WHERE "expiresAt" > now()) AS active_sessions,
        (SELECT count(*)::int FROM "services" WHERE "status" = 'active') AS active_services,
        (SELECT count(*)::int FROM "services" WHERE "status" = 'suspended') AS suspended_services,
        (SELECT count(*)::int FROM "services" WHERE "renewal_at" BETWEEN now() AND now() + interval '7 days') AS expiring_services,
        (SELECT count(*)::int FROM "services" WHERE "product_kind" = 'hourly-lab' AND "billing_status" <> 'expired') AS active_hourly_lab,
        (SELECT COALESCE(SUM("amount_paise"),0)::text FROM "payments" WHERE "status"='success' AND "environment"='production' AND "paid_at" >= date_trunc('day', now())) AS today_revenue_paise,
        (SELECT COALESCE(SUM("amount_paise"),0)::text FROM "payments" WHERE "status"='success' AND "environment"='production' AND "paid_at" >= date_trunc('month', now())) AS monthly_revenue_paise,
        (SELECT COALESCE(SUM("amount_paise"),0)::text FROM "payments" WHERE "status"='success' AND "environment"='production') AS lifetime_revenue_paise,
        (SELECT count(*)::int FROM "invoices" WHERE "status" = 'awaiting_payment') AS pending_invoices,
        (SELECT count(*)::int FROM "payments" WHERE "status" = 'success') AS successful_payments,
        (SELECT count(*)::int FROM "payments" WHERE "status" IN ('failed','user_dropped')) AS failed_payments,
        (SELECT COALESCE(SUM("amount_paise"),0)::text FROM "refunds") AS refunded_paise,
        (SELECT COALESCE(SUM("discount_paise"),0)::text FROM "coupon_redemptions" WHERE "status" = 'consumed') AS coupon_discounts_paise,
        (SELECT count(*)::int FROM "support_tickets" WHERE "status" IN ('open','awaiting_reply')) AS open_tickets,
        (SELECT count(*)::int FROM "provisioning_jobs" WHERE "status" IN ('failed','needs_capacity')) AS provisioning_failures,
        (SELECT count(*)::int FROM "notification_jobs" WHERE "status" = 'dead_letter') AS failed_notifications,
        (SELECT count(*)::int FROM "service_reconciliation_issues" WHERE "status" = 'open') AS open_reconciliation_issues
    `, [rng.interval]),
    pool.query(`
      SELECT
        count(*)::int AS nodes_count,
        COALESCE(SUM("free_allocations"),0)::int AS free_allocations,
        COALESCE(SUM("total_allocations"),0)::int AS total_allocations,
        COALESCE(SUM("allocated_memory_mb"),0)::int AS allocated_memory_mb,
        COALESCE(SUM("effective_max_memory_mb"),0)::int AS max_memory_mb,
        COALESCE(SUM("server_count"),0)::int AS panel_servers
      FROM "pterodactyl_nodes_cache"
    `),
    pool.query(
      `SELECT to_char(date_trunc($2, "paid_at"), 'YYYY-MM-DD"T"HH24:00') AS label,
              COALESCE(SUM("amount_paise"),0)::bigint::text AS value_paise,
              count(*)::int AS tx_count
       FROM "payments"
       WHERE "status" = 'success' AND "environment" = 'production' AND "paid_at" >= now() - ($1::interval)
       GROUP BY 1 ORDER BY 1 ASC`,
      [rng.interval, rng.bucket]
    ),
    pool.query(
      `SELECT to_char(date_trunc($2, "createdAt"), 'YYYY-MM-DD"T"HH24:00') AS label,
              count(*)::int AS count
       FROM "user"
       WHERE "createdAt" >= now() - ($1::interval)
       GROUP BY 1 ORDER BY 1 ASC`,
      [rng.interval, rng.bucket]
    ),
    pool.query(
      `SELECT "id","event_type","reason","created_at" FROM "security_audit_logs"
       ORDER BY "created_at" DESC LIMIT 12`
    ),
  ])

  const k = kpis.rows[0]
  const inf = infra.rows[0]
  res.json({
    range: rng.key,
    metrics: {
      totalCustomers: k.total_customers,
      newRegistrations: k.new_registrations,
      activeSessions: k.active_sessions,
      activeServices: k.active_services,
      suspendedServices: k.suspended_services,
      expiringServices: k.expiring_services,
      activeHourlyLab: k.active_hourly_lab,
      todayRevenuePaise: Number(k.today_revenue_paise),
      monthlyRevenuePaise: Number(k.monthly_revenue_paise),
      lifetimeRevenuePaise: Number(k.lifetime_revenue_paise),
      pendingInvoices: k.pending_invoices,
      successfulPayments: k.successful_payments,
      failedPayments: k.failed_payments,
      refundedPaise: Number(k.refunded_paise),
      couponDiscountsPaise: Number(k.coupon_discounts_paise),
      openTickets: k.open_tickets,
      provisioningFailures: k.provisioning_failures,
      failedNotifications: k.failed_notifications,
      openReconciliationIssues: k.open_reconciliation_issues,
    },
    infrastructure: inf,
    health: {
      database: true,
      pterodactylBridge: bridgeOnline,
      discordBot: config.discordBotConfigured,
      email: config.emailConfigured,
      cashfreeMode: config.CASHFREE_ENV,
      cashfreeActive: isCashfreeActive(),
      cashfreeLiveLatch: config.CASHFREE_LIVE_ENABLED,
      provisioningEnabled: config.PROVISIONING_ENABLED,
    },
    charts: {
      revenue: revenueSeries.rows.map((r) => ({ label: r.label, valuePaise: Number(r.value_paise), txCount: r.tx_count })),
      signups: signupSeries.rows,
    },
    recentAlerts: recentAlerts.rows,
  })
})

adminRouter.get("/analytics", async (req, res) => {
  const rng = rangeToInterval(req.query.range)
  const pool = getPool()
  const [rev, orders, signups] = await Promise.all([
    pool.query(
      `SELECT to_char(date_trunc($2, "paid_at"), 'YYYY-MM-DD') AS period,
              COALESCE(SUM("amount_paise"),0)::text AS prod_paise, count(*)::int AS count
       FROM "payments" WHERE "status"='success' AND "environment"='production' AND "paid_at" >= now() - ($1::interval)
       GROUP BY 1 ORDER BY 1 ASC`,
      [rng.interval, rng.bucket]
    ),
    pool.query(
      `SELECT "status", count(*)::int AS count, COALESCE(SUM("amount_due_paise"),0)::text AS total_paise
       FROM "invoices" WHERE "created_at" >= now() - ($1::interval) GROUP BY "status"`,
      [rng.interval]
    ),
    pool.query(
      `SELECT to_char(date_trunc($2, "createdAt"), 'YYYY-MM-DD') AS period, count(*)::int AS count
       FROM "user" WHERE "createdAt" >= now() - ($1::interval) GROUP BY 1 ORDER BY 1 ASC`,
      [rng.interval, rng.bucket]
    ),
  ])
  res.json({ range: rng.key, revenue: rev.rows, ordersByStatus: orders.rows, signups: signups.rows })
})

adminRouter.get("/activity", async (req, res) => {
  const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 40, 100)
  const q = typeof req.query.q === "string" ? req.query.q.trim() : ""
  const params: unknown[] = []
  let where = ""
  if (q) {
    params.push(`%${q}%`)
    where = `WHERE l."event_type" ILIKE $1 OR COALESCE(u."email",'') ILIKE $1`
  }
  const [{ rows }, { rows: cnt }] = await Promise.all([
    getPool().query(
      `SELECT l."id", l."event_type", l."target_id", l."reason", l."request_id", l."metadata", l."created_at", u."email"
       FROM "security_audit_logs" l LEFT JOIN "user" u ON u."id" = l."user_id"
       ${where} ORDER BY l."created_at" DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
    getPool().query<{ total: string }>(`SELECT count(*)::text AS total FROM "security_audit_logs" l LEFT JOIN "user" u ON u."id" = l."user_id" ${where}`, params),
  ])
  res.json({ items: rows.map((r) => ({ ...r, metadata: redactSensitive(r.metadata) })), page, limit, total: Number(cnt[0]?.total ?? 0) })
})

// ---------- CUSTOMERS & OWNERS ----------

adminRouter.get("/customers", async (req, res) => {
  const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 25, 100)
  const q = typeof req.query.q === "string" ? req.query.q.trim() : ""
  const status = typeof req.query.status === "string" ? req.query.status.trim() : ""
  const conds: string[] = []
  const params: unknown[] = []
  if (q) {
    params.push(`%${q}%`)
    conds.push(`(u."email" ILIKE $${params.length} OR u."name" ILIKE $${params.length})`)
  }
  if (status === "suspended") conds.push(`u."suspended_at" IS NOT NULL`)
  if (status === "owner") conds.push(`u."role" = 'owner'`)
  if (status === "customer") conds.push(`u."role" = 'customer'`)
  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : ""

  const [{ rows }, { rows: cnt }] = await Promise.all([
    getPool().query(
      `SELECT u."id", u."name", u."email", u."role", u."emailVerified", u."twoFactorEnabled",
              u."suspended_at", u."suspended_reason", u."createdAt",
              dp."username" AS discord_username, dp."discord_user_id",
              (SELECT count(*)::int FROM "services" s WHERE s."user_id" = u."id") AS service_count,
              (SELECT count(*)::int FROM "invoices" i WHERE i."user_id" = u."id") AS invoice_count
       FROM "user" u LEFT JOIN "discord_profiles" dp ON dp."user_id" = u."id"
       ${where} ORDER BY u."createdAt" DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
    getPool().query<{ total: string }>(`SELECT count(*)::text AS total FROM "user" u ${where}`, params),
  ])
  res.json({ items: rows, page, limit, total: Number(cnt[0]?.total ?? 0) })
})

adminRouter.get("/customers/:id", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const pool = getPool()
  const { rows: uRows } = await pool.query(
    `SELECT u."id", u."name", u."email", u."role", u."emailVerified", u."twoFactorEnabled",
            u."suspended_at", u."suspended_reason", u."createdAt",
            dp."discord_user_id", dp."username" AS discord_username, dp."guild_membership_status"
     FROM "user" u LEFT JOIN "discord_profiles" dp ON dp."user_id" = u."id"
     WHERE u."id" = $1 LIMIT 1`,
    [id]
  )
  if (!uRows[0]) { res.status(404).json({ error: "Customer not found." }); return }
  const [services, invoices, payments, tickets, sessions, activity, notes, pteroAcc] = await Promise.all([
    pool.query(`SELECT * FROM "services" WHERE "user_id" = $1 ORDER BY "created_at" DESC LIMIT 30`, [id]),
    pool.query(`SELECT * FROM "invoices" WHERE "user_id" = $1 ORDER BY "created_at" DESC LIMIT 30`, [id]),
    pool.query(`SELECT "id","provider_payment_id","environment","amount_paise","status","payment_method","paid_at","created_at" FROM "payments" WHERE "user_id" = $1 ORDER BY "created_at" DESC LIMIT 30`, [id]),
    pool.query(`SELECT "id","ticket_number","subject","status","priority","created_at" FROM "support_tickets" WHERE "user_id" = $1 ORDER BY "created_at" DESC LIMIT 20`, [id]),
    pool.query(`SELECT "id","ipAddress","userAgent","expiresAt","createdAt" FROM "session" WHERE "userId" = $1 ORDER BY "createdAt" DESC LIMIT 20`, [id]),
    pool.query(`SELECT "id","event_type","reason","metadata","created_at" FROM "security_audit_logs" WHERE "user_id" = $1 ORDER BY "created_at" DESC LIMIT 30`, [id]),
    pool.query(`SELECT n."id", n."note", n."created_at", u."email" AS author_email FROM "customer_internal_notes" n LEFT JOIN "user" u ON u."id" = n."author_user_id" WHERE n."user_id" = $1 ORDER BY n."created_at" DESC`, [id]),
    pool.query(`SELECT "pterodactyl_user_id","pterodactyl_username","pterodactyl_email","linked_via","created_at" FROM "pterodactyl_accounts" WHERE "user_id" = $1 LIMIT 1`, [id]),
  ])
  res.json({
    customer: uRows[0],
    pterodactylAccount: pteroAcc.rows[0] ?? null,
    services: services.rows,
    invoices: invoices.rows,
    payments: payments.rows,
    tickets: tickets.rows,
    sessions: sessions.rows,
    activity: activity.rows.map((r) => ({ ...r, metadata: redactSensitive(r.metadata) })),
    notes: notes.rows,
  })
})

adminRouter.post("/customers/:id/notes", async (req, res) => {
  const userId = String(req.params.id ?? "").trim()
  const parsed = z.object({ note: z.string().trim().min(2).max(1000) }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Enter a note (2-1000 chars)." }); return }
  const { rows } = await getPool().query(
    `INSERT INTO "customer_internal_notes" ("id","user_id","author_user_id","note") VALUES ($1,$2,$3,$4) RETURNING *`,
    [generateId(), userId, req.authCtx!.user.id, parsed.data.note]
  )
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, targetId: userId, eventType: "admin.customer_note_added" })
  res.status(201).json({ note: rows[0] })
})

adminRouter.get("/owners", async (_req, res) => {
  const [owners, invites] = await Promise.all([
    getPool().query(`SELECT "id","name","email","role","emailVerified","twoFactorEnabled","suspended_at","createdAt" FROM "user" WHERE "role" = 'owner' ORDER BY "createdAt" ASC`),
    getPool().query(`SELECT "id","email","name","status","expires_at","created_at" FROM "account_invitations" ORDER BY "created_at" DESC LIMIT 30`),
  ])
  res.json({ owners: owners.rows, invitations: invites.rows })
})

// ---------- COMMERCE ----------

adminRouter.get("/orders", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "invoices" ORDER BY "created_at" DESC LIMIT 50`)
  res.json({ items: rows })
})
adminRouter.get("/invoices", async (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status.trim() : ""
  const params: unknown[] = []
  let where = ""
  if (status && ["awaiting_payment", "paid", "expired", "cancelled", "refunded"].includes(status)) {
    params.push(status)
    where = `WHERE "status" = $1`
  }
  const { rows } = await getPool().query(`SELECT * FROM "invoices" ${where} ORDER BY "created_at" DESC LIMIT 60`, params)
  res.json({ items: rows })
})
adminRouter.get("/payments", async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT p.*, i."invoice_number", u."email" AS customer_email, po."order_id"
     FROM "payments" p JOIN "invoices" i ON i."id" = p."invoice_id" JOIN "user" u ON u."id" = p."user_id"
     LEFT JOIN "payment_orders" po ON po."id" = p."payment_order_id"
     ORDER BY p."created_at" DESC LIMIT 60`
  )
  res.json({ items: rows })
})
adminRouter.get("/refunds", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "refunds" ORDER BY "created_at" DESC LIMIT 50`)
  res.json({ items: rows })
})
adminRouter.get("/coupons", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "coupons" ORDER BY "created_at" DESC LIMIT 50`)
  res.json({ items: rows })
})
adminRouter.get("/subscriptions", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "subscriptions" ORDER BY "created_at" DESC LIMIT 50`)
  res.json({ items: rows })
})
adminRouter.get("/renewals", async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT s."id", s."service_name", s."plan_id", s."location", s."billing_cycle", s."renewal_at", s."renewal_price_paise", s."auto_renew_enabled", s."grace_until", u."email"
     FROM "services" s JOIN "user" u ON u."id" = s."user_id"
     WHERE s."product_kind" <> 'hourly-lab' ORDER BY s."renewal_at" ASC NULLS LAST LIMIT 50`
  )
  res.json({ items: rows })
})

// ---------- HOURLY LAB ----------

adminRouter.get("/hourly-lab", async (_req, res) => {
  const [settings, sessions] = await Promise.all([
    getPool().query(`SELECT * FROM "hourly_lab_settings" WHERE "id" = 'default' LIMIT 1`),
    getPool().query(
      `SELECT s.*, u."email" FROM "services" s JOIN "user" u ON u."id" = s."user_id"
       WHERE s."product_kind" = 'hourly-lab' ORDER BY s."created_at" DESC LIMIT 50`
    ),
  ])
  res.json({ settings: settings.rows[0] ?? null, sessions: sessions.rows })
})

adminRouter.put("/hourly-lab", async (req, res) => {
  const parsed = z
    .object({
      budgetRatePaise: z.number().int().min(10).max(100000),
      standardRatePaise: z.number().int().min(10).max(100000),
      premiumRatePaise: z.number().int().min(10).max(100000),
      minRamGb: z.number().int().min(1).max(64),
      maxRamGb: z.number().int().min(1).max(256),
      minHours: z.number().int().min(1).max(24),
      maxHours: z.number().int().min(1).max(168),
      retentionHours: z.number().int().min(0).max(720),
    })
    .strict()
    .safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid Hourly Lab settings." }); return }
  const d = parsed.data
  const { rows } = await getPool().query(
    `UPDATE "hourly_lab_settings"
     SET "budget_rate_paise"=$1,"standard_rate_paise"=$2,"premium_rate_paise"=$3,
         "min_ram_gb"=$4,"max_ram_gb"=$5,"min_hours"=$6,"max_hours"=$7,"retention_hours"=$8,
         "updated_by_user_id"=$9,"updated_at"=now()
     WHERE "id"='default' RETURNING *`,
    [d.budgetRatePaise, d.standardRatePaise, d.premiumRatePaise, d.minRamGb, d.maxRamGb, d.minHours, d.maxHours, d.retentionHours, req.authCtx!.user.id]
  )
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, eventType: "admin.hourly_lab_settings_updated" })
  res.json({ settings: rows[0] })
})

// ---------- PRODUCTS, CATEGORIES & PRICING ----------

adminRouter.get("/products", async (_req, res) => {
  const bundle = getOfficialCatalogBundle()
  const { rows: overrides } = await getPool().query(`SELECT * FROM "catalog_plans" ORDER BY "plan_id"`)
  res.json({
    minecraftPlans: bundle.minecraftPlans,
    discordBotPlans: bundle.discordBotPlans,
    games: bundle.games,
    vpsPlatforms: bundle.vpsPlatforms,
    overrides,
  })
})

adminRouter.get("/plans", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "catalog_plans" ORDER BY "updated_at" DESC`)
  res.json({ items: rows })
})

adminRouter.get("/categories", (_req, res) => {
  res.json({
    items: [
      { id: "minecraft", label: "Minecraft Hosting" },
      { id: "hourly-lab", label: "Hourly Testing Lab" },
      { id: "discord-bot", label: "Discord Bot Hosting" },
      { id: "games", label: "Game Servers (15 games)" },
      { id: "vps", label: "VPS & VDS (Discord Inquiry)" },
    ],
  })
})

// ---------- INFRASTRUCTURE ----------

adminRouter.get("/locations", async (_req, res) => {
  const [cache, rules] = await Promise.all([
    getPool().query(`SELECT * FROM "pterodactyl_locations_cache" ORDER BY "id"`),
    getPool().query(`SELECT * FROM "sales_availability" WHERE "scope_type"='location' ORDER BY "scope_key"`),
  ])
  res.json({ locations: cache.rows, salesRules: rules.rows })
})
adminRouter.get("/nodes", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "pterodactyl_nodes_cache" ORDER BY "id"`)
  res.json({ items: rows })
})
adminRouter.get("/nests", async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT "nest_id" AS id, "nest_name" AS name, count(*)::int AS egg_count FROM "pterodactyl_eggs_cache" GROUP BY 1,2 ORDER BY 1`
  )
  res.json({ items: rows })
})
adminRouter.get("/eggs", async (req, res) => {
  const nestId = Number(req.query.nestId || 0)
  const { rows } = nestId > 0
    ? await getPool().query(`SELECT * FROM "pterodactyl_eggs_cache" WHERE "nest_id" = $1 ORDER BY "id"`, [nestId])
    : await getPool().query(`SELECT * FROM "pterodactyl_eggs_cache" ORDER BY "nest_id", "id" LIMIT 200`)
  res.json({ items: rows })
})
adminRouter.get("/allocations", async (req, res) => {
  const nodeId = Number(req.query.nodeId || 0)
  if (!isBridgeConfigured() || nodeId <= 0) {
    res.json({ items: [], bridgeConfigured: isBridgeConfigured(), hint: "Select a nodeId to inspect live allocations." })
    return
  }
  try {
    const out = await callPteroBridge<{ allocations: unknown[] }>("allocations.list", { nodeId, onlyFree: req.query.onlyFree !== "false" })
    res.json({ items: out.allocations, bridgeConfigured: true })
  } catch (err) {
    res.status(502).json({ error: (err as Error).message })
  }
})
adminRouter.get("/mappings", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT id,plan_id,egg_name,enabled,updated_at FROM pterodactyl_plan_mappings ORDER BY plan_id`)
  res.json({ items: rows })
})
adminRouter.get("/pterodactyl", async (_req, res) => {
  let ping: Record<string, unknown> | null = null
  if (isBridgeConfigured()) {
    try { ping = await callPteroBridge<Record<string, unknown>>("ping", {}, 5000) } catch (e) { ping = { ok: false, error: (e as Error).message } }
  }
  res.json({ bridgeConfigured: isBridgeConfigured(), socket: config.PTERO_BRIDGE_SOCKET, ping, panelUrl: config.PTERODACTYL_PANEL_URL || "https://panel.hypebite.host" })
})
adminRouter.get("/servers", async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT s.*, u."email" AS owner_email FROM "services" s JOIN "user" u ON u."id" = s."user_id" ORDER BY s."created_at" DESC LIMIT 60`
  )
  res.json({ items: rows })
})
adminRouter.get("/provisioning", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "provisioning_jobs" ORDER BY "created_at" DESC LIMIT 60`)
  res.json({ provisioningEnabled: config.PROVISIONING_ENABLED, items: rows })
})

// ---------- WEBSITE CMS, ANNOUNCEMENTS & MEDIA ----------

adminRouter.get("/website", async (_req, res) => {
  const [versions, settings, announcements] = await Promise.all([
    getPool().query(`SELECT * FROM "storefront_content_versions" ORDER BY "version_number" DESC LIMIT 20`),
    getPool().query(`SELECT * FROM "website_settings" ORDER BY "key"`),
    getPool().query(`SELECT * FROM "announcements" ORDER BY "created_at" DESC LIMIT 20`),
  ])
  res.json({ versions: versions.rows, settings: settings.rows, announcements: announcements.rows })
})

adminRouter.put("/website/:key", async (req, res) => {
  const key = String(req.params.key ?? "").trim()
  if (!["seo", "maintenance", "social", "navigation", "footer", "hero"].includes(key)) {
    res.status(400).json({ error: "Unsupported website setting key." })
    return
  }
  const { rows } = await getPool().query(
    `INSERT INTO "website_settings" ("key","value_json","updated_by_user_id","updated_at")
     VALUES ($1,$2::jsonb,$3,now())
     ON CONFLICT ("key") DO UPDATE SET "value_json"=EXCLUDED."value_json","updated_by_user_id"=EXCLUDED."updated_by_user_id","updated_at"=now()
     RETURNING *`,
    [key, JSON.stringify(req.body ?? {}), req.authCtx!.user.id]
  )
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, targetId: key, eventType: "admin.website_setting_updated" })
  res.json({ setting: rows[0] })
})

adminRouter.get("/media", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "admin_media_assets" ORDER BY "created_at" DESC LIMIT 50`)
  res.json({ items: rows })
})

// ---------- SUPPORT ----------

adminRouter.get("/tickets", async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT t.*, u."email" AS customer_email FROM "support_tickets" t JOIN "user" u ON u."id" = t."user_id" ORDER BY t."updated_at" DESC LIMIT 50`
  )
  res.json({ items: rows })
})
adminRouter.get("/tickets/saved-replies", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "ticket_saved_replies" ORDER BY "title" ASC`)
  res.json({ items: rows })
})
adminRouter.post("/tickets/saved-replies", async (req, res) => {
  const parsed = z.object({ title: z.string().trim().min(2).max(100), department: z.string().trim().max(40).default("general"), body: z.string().trim().min(5).max(4000) }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Invalid saved reply." }); return }
  const { rows } = await getPool().query(
    `INSERT INTO "ticket_saved_replies" ("id","title","department","body","created_by_user_id") VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [generateId(), parsed.data.title, parsed.data.department, parsed.data.body, req.authCtx!.user.id]
  )
  res.status(201).json({ reply: rows[0] })
})

// ---------- INTEGRATIONS, SECURITY, SESSIONS & SYSTEM ----------

adminRouter.get("/integrations", async (_req, res) => {
  const [queueStats, webhooks] = await Promise.all([
    getPool().query(`SELECT "channel","status",count(*)::int AS count FROM "notification_jobs" GROUP BY 1,2`),
    getPool().query(`SELECT "id","event_type","environment","signature_valid","outcome","created_at" FROM "webhook_events" ORDER BY "created_at" DESC LIMIT 20`),
  ])
  res.json({
    cashfree: { mode: config.CASHFREE_ENV, active: isCashfreeActive(), liveLatch: config.CASHFREE_LIVE_ENABLED, apiVersion: config.CASHFREE_API_VERSION },
    discord: { oauth: config.discordOAuthConfigured, bot: config.discordBotConfigured, guild: config.discordGuildConfigured, callbackUrl: config.discordRedirectUri },
    email: { provider: config.EMAIL_PROVIDER, from: config.EMAIL_FROM, configured: config.emailConfigured },
    pterodactyl: { bridgeConfigured: isBridgeConfigured(), provisioningEnabled: config.PROVISIONING_ENABLED },
    queueStats: queueStats.rows,
    webhooks: webhooks.rows,
  })
})

adminRouter.get("/discord", async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT "id","event_type","status","attempts","last_error","created_at" FROM "notification_jobs" WHERE "channel"='discord_dm' ORDER BY "created_at" DESC LIMIT 40`
  )
  res.json({ botConfigured: config.discordBotConfigured, oauthConfigured: config.discordOAuthConfigured, guildConfigured: config.discordGuildConfigured, deliveries: rows })
})

adminRouter.get("/email", async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT "id","event_type","status","attempts","last_error","created_at" FROM "notification_jobs" WHERE "channel"='email' ORDER BY "created_at" DESC LIMIT 40`
  )
  res.json({ provider: config.EMAIL_PROVIDER, from: config.EMAIL_FROM, configured: config.emailConfigured, deliveries: rows })
})

adminRouter.get("/webhooks", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "webhook_events" ORDER BY "created_at" DESC LIMIT 50`)
  res.json({ items: rows })
})

adminRouter.get("/sessions", async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT s."id", s."userId", u."email", u."role", s."ipAddress", s."userAgent", s."expiresAt", s."createdAt"
     FROM "session" s JOIN "user" u ON u."id" = s."userId"
     WHERE s."expiresAt" > now() ORDER BY s."createdAt" DESC LIMIT 60`
  )
  res.json({ items: rows })
})

adminRouter.delete("/sessions/:sessionId", requireRecentAuth, async (req, res) => {
  const sid = String(req.params.sessionId ?? "").trim()
  const { rowCount } = await getPool().query(`DELETE FROM "session" WHERE "id" = $1`, [sid])
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, targetId: sid, eventType: "admin.session_revoked" })
  res.json({ ok: Boolean(rowCount), revoked: rowCount ?? 0 })
})

adminRouter.get("/security", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT "id","event_type","target_id","reason","created_at" FROM "security_audit_logs" ORDER BY "created_at" DESC LIMIT 50`)
  res.json({ events: rows })
})

adminRouter.get("/automation", async (_req, res) => {
  const ttl = await getInvoiceExpirationTtlMinutes()
  res.json({
    invoiceExpirationTtlMinutes: ttl,
    renewalGraceHours: config.RENEWAL_GRACE_HOURS,
    provisioningEnabled: config.PROVISIONING_ENABLED,
    cashfreeLiveLatch: config.CASHFREE_LIVE_ENABLED,
    cashfreeAutoDebit: config.CASHFREE_AUTODEBIT_ENABLED,
    workerPollMs: config.WORKER_POLL_INTERVAL_MS,
  })
})

adminRouter.get("/backups", (_req, res) => {
  const readDir = (dir: string) => {
    try {
      return fs.readdirSync(dir)
        .filter((f) => f.endsWith(".sql.gz"))
        .map((f) => {
          const st = fs.statSync(path.join(dir, f))
          return { filename: f, sizeBytes: st.size, createdAt: st.mtime.toISOString() }
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 20)
    } catch {
      return []
    }
  }
  res.json({
    billingPostgres: readDir("/var/backups/hypebite-postgres"),
    panelMariaDb: readDir("/var/backups/hypebite-panel"),
  })
})

adminRouter.get("/system", async (_req, res) => {
  const dbCheck = await getPool().query<{ migrations: string; size: string }>(
    `SELECT (SELECT count(*)::text FROM "schema_migrations") AS migrations,
            pg_size_pretty(pg_database_size(current_database())) AS size`
  )
  res.json({
    nodeVersion: process.version,
    uptimeSeconds: Math.floor(process.uptime()),
    memoryMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
    migrationsApplied: Number(dbCheck.rows[0]?.migrations ?? 0),
    databaseSize: dbCheck.rows[0]?.size ?? "unknown",
    bridgeConfigured: isBridgeConfigured(),
  })
})
