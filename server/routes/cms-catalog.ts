import { Router } from "express"
import { z } from "zod"
import { importOfficialCatalogIntoDb, recordCatalogHistory } from "../catalog/import-official.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import { broadcastPublicEvent, registerPublicLiveSse, type PublicLiveTopic } from "../lib/live-bus.ts"
import { CACHE_TTLS, cacheAside, invalidateCachePrefix } from "../lib/redis-cache.ts"
import { generateId, recordAuditLog } from "../lib/security.ts"
import { requireOnboardingComplete, requireOwner } from "../middleware/auth.ts"

export const publicCmsRouter = Router()
export const adminCmsCatalogRouter = Router()

adminCmsCatalogRouter.use(requireOnboardingComplete, requireOwner)

// Simple in-memory version bump for instant server cache invalidation + real-time SSE broadcast on publish
let cmsCacheVersion = Date.now()
export function bumpCmsCacheVersion(topic: PublicLiveTopic = "settings") {
  cmsCacheVersion = Date.now()
  void invalidateCachePrefix("website:")
  void invalidateCachePrefix("catalog:")
  void invalidateCachePrefix("node:")
  broadcastPublicEvent(topic)
}

// Public real-time SSE stream for instant website updates without page refresh
publicCmsRouter.get("/public/live", (req, res) => {
  registerPublicLiveSse(req, res)
})

// ==================================================
// PUBLIC READ-ONLY CMS & CATALOG ENDPOINTS
// ==================================================

async function publishDueScheduledHero() {
  try {
    const { rows } = await getPool().query<{ id: string }>(
      `SELECT "id" FROM "storefront_content_versions"
       WHERE "status" = 'draft' AND "scheduled_at" IS NOT NULL AND "scheduled_at" <= now()
       ORDER BY "scheduled_at" ASC LIMIT 1`
    )
    if (rows[0]) {
      await withTransaction(async (client) => {
        await client.query(`UPDATE "storefront_content_versions" SET "status" = 'archived' WHERE "status" = 'published'`)
        await client.query(`UPDATE "storefront_content_versions" SET "status" = 'published', "published_at" = now() WHERE "id" = $1`, [rows[0].id])
      })
      bumpCmsCacheVersion()
    }
  } catch {
    // Non-fatal
  }
}

publicCmsRouter.get("/public/hero", async (_req, res) => {
  const { data, cacheStatus } = await cacheAside("website:hero", CACHE_TTLS.website, async () => {
    await publishDueScheduledHero()
    const { rows } = await getPool().query(
      `SELECT "id","version_number","hero_headline","hero_subcopy","primary_cta_label","primary_cta_href",
              "hero_artwork_key","homepage_banner_text","homepage_banner_href","hero_config_json","published_at"
       FROM "storefront_content_versions"
       WHERE "status" = 'published'
       ORDER BY "published_at" DESC NULLS LAST, "version_number" DESC LIMIT 1`
    )
    return { version: cmsCacheVersion, hero: rows[0] ?? null }
  })
  res.setHeader("X-Cache", cacheStatus)
  res.setHeader("Cache-Control", "public, max-age=15, stale-while-revalidate=30")
  res.json(data)
})

publicCmsRouter.get("/public/website", async (_req, res) => {
  const { data, cacheStatus } = await cacheAside("website:config", CACHE_TTLS.website, async () => {
    await publishDueScheduledHero()
    const pool = getPool()
    const [heroRes, settingsRes, sectionsRes] = await Promise.all([
      pool.query(`SELECT * FROM "storefront_content_versions" WHERE "status" = 'published' ORDER BY "published_at" DESC NULLS LAST LIMIT 1`),
      pool.query(`SELECT "key","value_json" FROM "website_settings"`),
      pool.query(`SELECT * FROM "homepage_sections" WHERE "enabled" = true AND ("scheduled_at" IS NULL OR "scheduled_at" <= now()) ORDER BY "sort_order" ASC`),
    ])
    const settings: Record<string, unknown> = {}
    for (const r of settingsRes.rows) settings[r.key] = r.value_json
    return { version: cmsCacheVersion, hero: heroRes.rows[0] ?? null, settings, sections: sectionsRes.rows }
  })
  res.setHeader("X-Cache", cacheStatus)
  res.setHeader("Cache-Control", "public, max-age=15, stale-while-revalidate=30")
  res.json(data)
})

publicCmsRouter.get("/public/announcements", async (req, res) => {
  const pos = typeof req.query.position === "string" ? req.query.position.trim().slice(0, 48) : ""
  const cat = typeof req.query.category === "string" ? req.query.category.trim().slice(0, 48) : ""
  const cacheKey = `website:announcements:${pos || "all"}:${cat || "all"}`
  const { data, cacheStatus } = await cacheAside(cacheKey, CACHE_TTLS.publicStats, async () => {
    const params: unknown[] = []
    const conds = [
      `a."status" = 'published'`,
      `(a."starts_at" IS NULL OR a."starts_at" <= now())`,
      `(a."expires_at" IS NULL OR a."expires_at" > now())`,
      `(a."coupon_code" IS NULL OR a."coupon_code" = '' OR EXISTS (
          SELECT 1 FROM "coupons" c
          WHERE upper(c."code") = upper(a."coupon_code")
            AND c."active" = true
            AND c."is_public" = true
            AND (c."valid_until" IS NULL OR c."valid_until" > now())
            AND (c."global_limit" IS NULL OR c."used_count" < c."global_limit")
        ))`,
    ]
    if (pos) {
      params.push(pos)
      conds.push(`$${params.length} = ANY(a."display_positions")`)
    }
    if (cat) {
      params.push(cat)
      conds.push(`a."category" = $${params.length}`)
    }
    const { rows } = await getPool().query(
      `SELECT a."id", a."slug", a."title", a."summary", a."body", a."category", a."announcement_type",
              a."cover_image", a."icon", a."accent_color", a."priority", a."display_positions",
              a."cta_label", a."cta_href", a."dismissible", a."pinned", a."starts_at", a."expires_at",
              a."coupon_code", a."product_id", a."show_countdown", a."published_at",
              CASE WHEN c."is_public" = true THEN json_build_object(
                'code', c."code",
                'discountType', c."discount_type",
                'discountValue', c."discount_value",
                'maxDiscountPaise', c."max_discount_paise",
                'minOrderPaise', c."min_order_paise",
                'validUntil', c."valid_until",
                'allowedProductKinds', c."allowed_product_kinds",
                'allowedCycles', c."allowed_cycles"
              ) ELSE NULL END AS coupon
       FROM "announcements" a
       LEFT JOIN "coupons" c ON upper(c."code") = upper(a."coupon_code") AND c."is_public" = true AND c."active" = true
       WHERE ${conds.join(" AND ")}
       ORDER BY a."pinned" DESC, a."priority" DESC, a."published_at" DESC NULLS LAST
       LIMIT 50`,
      params
    )
    return { items: rows }
  })
  res.setHeader("X-Cache", cacheStatus)
  res.setHeader("Cache-Control", "public, max-age=15")
  res.json(data)
})

publicCmsRouter.get("/public/announcements/:slug", async (req, res) => {
  const slug = String(req.params.slug ?? "").trim()
  const { rows } = await getPool().query(
    `SELECT a.*,
            CASE WHEN c."is_public" = true THEN json_build_object(
              'code', c."code", 'discountType', c."discount_type", 'discountValue', c."discount_value",
              'maxDiscountPaise', c."max_discount_paise", 'minOrderPaise', c."min_order_paise", 'validUntil', c."valid_until"
            ) ELSE NULL END AS coupon
     FROM "announcements" a
     LEFT JOIN "coupons" c ON upper(c."code") = upper(a."coupon_code") AND c."is_public" = true AND c."active" = true
     WHERE a."slug" = $1 AND a."status" = 'published'
       AND (a."expires_at" IS NULL OR a."expires_at" > now())
     LIMIT 1`,
    [slug]
  )
  if (!rows[0]) { res.status(404).json({ error: "Announcement not found." }); return }
  res.json({ announcement: rows[0] })
})

publicCmsRouter.get("/public/offers", async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT a."id", a."slug", a."title", a."summary", a."cta_label", a."cta_href", a."product_id", a."expires_at",
            c."code", c."discount_type", c."discount_value", c."max_discount_paise", c."min_order_paise",
            c."valid_until", c."allowed_product_kinds", c."allowed_cycles"
     FROM "coupons" c
     LEFT JOIN "announcements" a ON upper(a."coupon_code") = upper(c."code") AND a."status" = 'published'
     WHERE c."is_public" = true
       AND c."active" = true
       AND (c."valid_until" IS NULL OR c."valid_until" > now())
       AND (c."global_limit" IS NULL OR c."used_count" < c."global_limit")
     ORDER BY c."created_at" DESC LIMIT 30`
  )
  res.json({ items: rows })
})

publicCmsRouter.get("/catalog/categories", async (_req, res) => {
  const { data, cacheStatus } = await cacheAside("catalog:categories", CACHE_TTLS.categories, async () => {
    const { rows } = await getPool().query(
      `SELECT * FROM "catalog_categories" WHERE "enabled" = true AND "visible" = true ORDER BY "sort_order" ASC`
    )
    return { items: rows }
  })
  res.setHeader("X-Cache", cacheStatus)
  res.setHeader("Cache-Control", "public, max-age=60")
  res.json(data)
})

publicCmsRouter.get("/catalog/products", async (req, res) => {
  const cat = typeof req.query.category === "string" ? req.query.category.trim().slice(0, 64) : ""
  const cacheKey = `catalog:products:${cat || "all"}`
  const { data, cacheStatus } = await cacheAside(cacheKey, CACHE_TTLS.pricing, async () => {
    const params: unknown[] = []
    let where = `WHERE "status" = 'published' AND "visibility" = 'public'`
    if (cat) {
      params.push(cat)
      where += ` AND ("product_kind" = $1 OR "category_id" = $1)`
    }
    const { rows } = await getPool().query(
      `SELECT * FROM "catalog_plans" ${where} ORDER BY "display_order" ASC, "monthly_paise" ASC NULLS LAST`,
      params
    )
    return { items: rows }
  })
  res.setHeader("X-Cache", cacheStatus)
  res.setHeader("Cache-Control", "public, max-age=60")
  res.json(data)
})

publicCmsRouter.get("/catalog/plans", async (_req, res) => {
  const { data, cacheStatus } = await cacheAside("catalog:plans", CACHE_TTLS.plans, async () => {
    const { rows } = await getPool().query(
      `SELECT * FROM "catalog_plans" WHERE "status" = 'published' AND "visibility" = 'public' ORDER BY "product_kind", "display_order", "ram_gb" NULLS LAST`
    )
    return { items: rows }
  })
  res.setHeader("X-Cache", cacheStatus)
  res.setHeader("Cache-Control", "public, max-age=60")
  res.json(data)
})

publicCmsRouter.get("/catalog/availability", async (_req, res) => {
  const { data, cacheStatus } = await cacheAside("node:catalog_availability", CACHE_TTLS.nodeSummary, async () => {
    const [rules, nodes] = await Promise.all([
      getPool().query(`SELECT "scope_type","scope_key","location","enabled","reason" FROM "sales_availability"`),
      getPool().query(`SELECT "id","name","location_id","maintenance_mode","free_allocations","free_memory_mb","free_disk_mb" FROM "pterodactyl_nodes_cache"`),
    ])
    return { rules: rules.rows, nodes: nodes.rows }
  })
  res.setHeader("X-Cache", cacheStatus)
  res.json(data)
})

// ==================================================
// ADMIN CMS ENDPOINTS (/api/admin/*)
// ==================================================

adminCmsCatalogRouter.get("/website/hero", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "storefront_content_versions" ORDER BY "version_number" DESC LIMIT 30`)
  res.json({ versions: rows })
})

adminCmsCatalogRouter.post("/website/hero", async (req, res) => {
  const parsed = z
    .object({
      heroHeadline: z.string().trim().min(2).max(160),
      heroSubcopy: z.string().trim().min(2).max(500),
      primaryCtaLabel: z.string().trim().min(1).max(60).default("Explore Hosting"),
      primaryCtaHref: z.string().trim().min(1).max(200).refine((v) => v.startsWith("/") || v.startsWith("https://"), "Use relative path or https:// URL."),
      heroArtworkKey: z.string().trim().max(120).default("default"),
      homepageBannerText: z.string().trim().max(240).default(""),
      homepageBannerHref: z.string().trim().max(200).default(""),
      scheduledAt: z.string().datetime().optional().nullable(),
      publishNow: z.boolean().default(false),
      heroConfig: z.record(z.string(), z.unknown()).default({}),
    })
    .strict()
    .safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid hero payload." }); return }
  const d = parsed.data
  const id = generateId()
  const row = await withTransaction(async (client) => {
    if (d.publishNow) {
      await client.query(`UPDATE "storefront_content_versions" SET "status" = 'archived' WHERE "status" = 'published'`)
    }
    const verRes = await client.query<{ next_ver: string }>(
      `SELECT (COALESCE(MAX("version_number"), 0) + 1)::text AS next_ver FROM "storefront_content_versions"`
    )
    const nextVersion = Number(verRes.rows[0]?.next_ver ?? 1)
    const { rows } = await client.query(
      `INSERT INTO "storefront_content_versions" (
         "id","version_number","status","hero_headline","hero_subcopy","primary_cta_label","primary_cta_href",
         "hero_artwork_key","homepage_banner_text","homepage_banner_href","scheduled_at",
         "hero_config_json","created_by_user_id","published_at"
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,CASE WHEN $3='published' THEN now() ELSE NULL END)
       RETURNING *`,
      [
        id, nextVersion, d.publishNow ? "published" : "draft", d.heroHeadline, d.heroSubcopy, d.primaryCtaLabel, d.primaryCtaHref,
        d.heroArtworkKey, d.homepageBannerText, d.homepageBannerHref, d.scheduledAt ?? null,
        JSON.stringify(d.heroConfig), req.authCtx!.user.id,
      ]
    )
    return rows[0]
  })
  if (d.publishNow) bumpCmsCacheVersion("hero")
  await recordCatalogHistory({ entityType: "hero", entityId: id, action: d.publishNow ? "publish" : "draft", actorUserId: req.authCtx!.user.id, updatedJson: row })
  res.status(201).json({ version: row })
})

adminCmsCatalogRouter.post("/website/hero/:id/publish", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const updated = await withTransaction(async (client) => {
    const chk = await client.query(`SELECT "id" FROM "storefront_content_versions" WHERE "id" = $1`, [id])
    if (!chk.rows[0]) return null
    await client.query(`UPDATE "storefront_content_versions" SET "status" = 'archived' WHERE "status" = 'published'`)
    const { rows } = await client.query(`UPDATE "storefront_content_versions" SET "status" = 'published', "published_at" = now() WHERE "id" = $1 RETURNING *`, [id])
    return rows[0]
  })
  if (!updated) { res.status(404).json({ error: "Hero version not found." }); return }
  bumpCmsCacheVersion("hero")
  await recordCatalogHistory({ entityType: "hero", entityId: id, action: "publish", actorUserId: req.authCtx!.user.id, updatedJson: updated })
  res.json({ version: updated })
})

adminCmsCatalogRouter.get("/website/sections", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "homepage_sections" ORDER BY "sort_order" ASC`)
  res.json({ items: rows })
})

adminCmsCatalogRouter.put("/website/sections", async (req, res) => {
  const parsed = z.object({
    sections: z.array(z.object({
      sectionKey: z.string().trim().min(1).max(60),
      title: z.string().trim().min(1).max(120),
      enabled: z.boolean(),
      sortOrder: z.number().int().min(0).max(999),
      layout: z.string().trim().max(40).default("default"),
    })).min(1),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Invalid sections payload." }); return }
  await withTransaction(async (client) => {
    for (const s of parsed.data.sections) {
      await client.query(
        `UPDATE "homepage_sections" SET "title"=$2,"enabled"=$3,"sort_order"=$4,"layout"=$5,"updated_by_user_id"=$6,"updated_at"=now() WHERE "section_key"=$1`,
        [s.sectionKey, s.title, s.enabled, s.sortOrder, s.layout, req.authCtx!.user.id]
      )
    }
  })
  bumpCmsCacheVersion()
  res.json({ ok: true })
})

adminCmsCatalogRouter.post("/website/sections/reset-default", async (_req, res) => {
  const defaults = [
    ["hero", "Hero", 1], ["categories", "Hosting Categories", 2], ["minecraft", "Minecraft Hosting", 3],
    ["games", "Game Hosting", 4], ["discord-bots", "Discord Bot Hosting", 5], ["vps", "VPS Hosting", 6],
    ["vds", "VDS Hosting", 7], ["hourly-lab", "Hourly Testing Lab", 8], ["featured-plans", "Featured Plans", 9],
    ["offers", "Special Offers", 10], ["features", "Features", 11], ["locations", "Locations", 12],
    ["faq", "FAQ", 13], ["announcements", "Announcements & Offers", 14], ["footer", "Footer", 15],
  ] as const
  for (const [k, t, o] of defaults) {
    await getPool().query(`UPDATE "homepage_sections" SET "title"=$2,"enabled"=true,"sort_order"=$3,"layout"='default',"updated_at"=now() WHERE "section_key"=$1`, [k, t, o])
  }
  bumpCmsCacheVersion()
  res.json({ ok: true })
})

adminCmsCatalogRouter.get("/website/branding", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT "key","value_json" FROM "website_settings" WHERE "key" IN ('branding','seo','social','footer','navigation','maintenance')`)
  const map: Record<string, unknown> = {}
  for (const r of rows) map[r.key] = r.value_json
  res.json({ settings: map })
})

adminCmsCatalogRouter.put("/website/branding", async (req, res) => {
  await getPool().query(
    `INSERT INTO "website_settings" ("key","value_json","updated_by_user_id","updated_at")
     VALUES ('branding',$1::jsonb,$2,now())
     ON CONFLICT ("key") DO UPDATE SET "value_json"=EXCLUDED."value_json","updated_by_user_id"=EXCLUDED."updated_by_user_id","updated_at"=now()`,
    [JSON.stringify(req.body ?? {}), req.authCtx!.user.id]
  )
  bumpCmsCacheVersion()
  res.json({ ok: true })
})

// Announcements CRUD
const announcementSchema = z.object({
  title: z.string().trim().min(2).max(160),
  slug: z.string().trim().min(2).max(120).regex(/^[a-z0-9-]+$/).optional(),
  summary: z.string().trim().min(2).max(300),
  body: z.string().trim().min(2).max(8000),
  category: z.string().trim().max(40).default("update"),
  announcementType: z.string().trim().max(40).default("general"),
  status: z.enum(["draft", "scheduled", "published", "hidden", "archived"]).default("draft"),
  priority: z.number().int().min(0).max(100).default(0),
  displayPositions: z.array(z.string().trim()).default(["homepage", "dashboard"]),
  ctaLabel: z.string().trim().max(60).optional().nullable(),
  ctaHref: z.string().trim().max(240).optional().nullable(),
  dismissible: z.boolean().default(true),
  pinned: z.boolean().default(false),
  startsAt: z.string().datetime().optional().nullable(),
  expiresAt: z.string().datetime().optional().nullable(),
  couponCode: z.string().trim().max(64).optional().nullable(),
  productId: z.string().trim().max(120).optional().nullable(),
  showCountdown: z.boolean().default(false),
}).strict()

adminCmsCatalogRouter.get("/announcements", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "announcements" ORDER BY "pinned" DESC, "priority" DESC, "created_at" DESC LIMIT 100`)
  res.json({ items: rows })
})

adminCmsCatalogRouter.post("/announcements", async (req, res) => {
  const parsed = announcementSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid announcement." }); return }
  const d = parsed.data
  const id = generateId()
  const slug = d.slug || `${d.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60)}-${Date.now().toString(36)}`
  const { rows } = await getPool().query(
    `INSERT INTO "announcements" (
       "id","slug","title","summary","body","category","announcement_type","status","priority",
       "display_positions","cta_label","cta_href","dismissible","pinned","starts_at","expires_at",
       "coupon_code","product_id","show_countdown","published_at","author_user_id"
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::text[],$11,$12,$13,$14,$15,$16,$17,$18,$19,CASE WHEN $8='published' THEN now() ELSE NULL END,$20)
     RETURNING *`,
    [
      id, slug, d.title, d.summary, d.body, d.category, d.announcementType, d.status, d.priority,
      d.displayPositions, d.ctaLabel ?? null, d.ctaHref ?? null, d.dismissible, d.pinned,
      d.startsAt ?? null, d.expiresAt ?? null, d.couponCode ?? null, d.productId ?? null,
      d.showCountdown, req.authCtx!.user.id,
    ]
  )
  bumpCmsCacheVersion("announcements")
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, targetId: id, eventType: "admin.announcement_created" })
  res.status(201).json({ announcement: rows[0] })
})

adminCmsCatalogRouter.put("/announcements/:id", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const parsed = announcementSchema.partial().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Invalid update." }); return }
  const d = parsed.data
  const { rows } = await getPool().query(
    `UPDATE "announcements" SET
       "title"=COALESCE($2,"title"), "summary"=COALESCE($3,"summary"), "body"=COALESCE($4,"body"),
       "category"=COALESCE($5,"category"), "status"=COALESCE($6,"status"), "pinned"=COALESCE($7,"pinned"),
       "coupon_code"=COALESCE($8,"coupon_code"), "expires_at"=COALESCE($9,"expires_at"),
       "display_positions"=COALESCE($10::text[],"display_positions"),
       "published_at"=CASE WHEN $6='published' AND "published_at" IS NULL THEN now() ELSE "published_at" END,
       "updated_at"=now()
     WHERE "id"=$1 RETURNING *`,
    [id, d.title ?? null, d.summary ?? null, d.body ?? null, d.category ?? null, d.status ?? null, d.pinned ?? null, d.couponCode ?? null, d.expiresAt ?? null, d.displayPositions ?? null]
  )
  if (!rows[0]) { res.status(404).json({ error: "Not found." }); return }
  bumpCmsCacheVersion("announcements")
  res.json({ announcement: rows[0] })
})

adminCmsCatalogRouter.delete("/announcements/:id", async (req, res) => {
  await getPool().query(`DELETE FROM "announcements" WHERE "id" = $1`, [String(req.params.id ?? "")])
  bumpCmsCacheVersion("announcements")
  res.json({ ok: true })
})

adminCmsCatalogRouter.get("/campaigns", async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT a.*, c."discount_type", c."discount_value", c."used_count", c."global_limit", c."is_public"
     FROM "announcements" a LEFT JOIN "coupons" c ON upper(c."code") = upper(a."coupon_code")
     WHERE a."coupon_code" IS NOT NULL AND a."coupon_code" <> ''
     ORDER BY a."created_at" DESC LIMIT 50`
  )
  res.json({ items: rows })
})

// ==================================================
// ADMIN PRODUCT, CATEGORY, PLAN, PRICING & ADDON APIs
// ==================================================

adminCmsCatalogRouter.post("/catalog/import", async (req, res) => {
  const overwrite = Boolean((req.body as { overwrite?: boolean })?.overwrite)
  const summary = await importOfficialCatalogIntoDb(req.authCtx!.user.id, overwrite)
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, eventType: "admin.catalog_imported", metadata: { ...summary } })
  res.json({ ok: true, summary })
})

adminCmsCatalogRouter.get("/categories", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "catalog_categories" ORDER BY "sort_order" ASC`)
  res.json({ items: rows })
})

adminCmsCatalogRouter.post("/categories", async (req, res) => {
  const parsed = z.object({
    slug: z.string().trim().min(2).max(60).regex(/^[a-z0-9-]+$/),
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(400).default(""),
    routePath: z.string().trim().max(160).default("/"),
    sortOrder: z.number().int().default(10),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid category." }); return }
  const d = parsed.data
  const { rows } = await getPool().query(
    `INSERT INTO "catalog_categories" ("id","slug","name","description","route_path","sort_order") VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [`cat-${d.slug}`, d.slug, d.name, d.description, d.routePath, d.sortOrder]
  )
  await recordCatalogHistory({ entityType: "category", entityId: rows[0].id, action: "create", actorUserId: req.authCtx!.user.id, updatedJson: rows[0] })
  res.status(201).json({ category: rows[0] })
})

adminCmsCatalogRouter.get("/plans", async (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim() : ""
  const cat = typeof req.query.category === "string" ? req.query.category.trim() : ""
  const conds: string[] = []
  const params: unknown[] = []
  if (q) { params.push(`%${q}%`); conds.push(`("name" ILIKE $${params.length} OR "plan_id" ILIKE $${params.length})`) }
  if (cat) { params.push(cat); conds.push(`("product_kind" = $${params.length} OR "category_id" = $${params.length})`) }
  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : ""
  const { rows } = await getPool().query(`SELECT * FROM "catalog_plans" ${where} ORDER BY "product_kind", "display_order", "ram_gb" NULLS LAST LIMIT 300`, params)
  res.json({ items: rows })
})

adminCmsCatalogRouter.post("/plans", async (req, res) => {
  const parsed = z.object({
    planId: z.string().trim().min(2).max(120).regex(/^[a-z0-9-]+$/),
    categoryId: z.string().trim().optional().nullable(),
    productKind: z.string().trim().min(2).max(40),
    tier: z.string().trim().max(40).optional().nullable(),
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(600).default(""),
    ramGb: z.number().positive().max(1024).optional().nullable(),
    cpuPercent: z.number().int().positive().max(6400).optional().nullable(),
    storageGb: z.number().positive().max(20000).optional().nullable(),
    backups: z.number().int().min(0).max(50).default(2),
    databases: z.number().int().min(0).max(50).default(1),
    ports: z.number().int().min(1).max(50).default(1),
    weeklyPaise: z.number().int().min(0).optional().nullable(),
    monthlyPaise: z.number().int().min(0).optional().nullable(),
    yearlyPaise: z.number().int().min(0).optional().nullable(),
    hourlyRatePerGbPaise: z.number().int().min(0).optional().nullable(),
    pricingModel: z.string().trim().default("fixed"),
    status: z.enum(["draft", "published", "archived"]).default("draft"),
    badge: z.string().trim().max(40).optional().nullable(),
    featured: z.boolean().default(false),
    recommended: z.boolean().default(false),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid plan." }); return }
  const d = parsed.data
  const prev = await getPool().query(`SELECT * FROM "catalog_plans" WHERE "plan_id" = $1`, [d.planId])
  const { rows } = await getPool().query(
    `INSERT INTO "catalog_plans" (
       "plan_id","slug","category_id","product_kind","tier","name","description","ram_gb","cpu_percent",
       "storage_gb","backups","databases","ports","weekly_paise","monthly_paise","yearly_paise",
       "hourly_rate_per_gb_paise","pricing_model","status","badge","featured","recommended","updated_by_user_id","updated_at"
     ) VALUES ($1,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,now())
     ON CONFLICT ("plan_id") DO UPDATE SET
       "category_id"=EXCLUDED."category_id","product_kind"=EXCLUDED."product_kind","tier"=EXCLUDED."tier",
       "name"=EXCLUDED."name","description"=EXCLUDED."description","ram_gb"=EXCLUDED."ram_gb",
       "cpu_percent"=EXCLUDED."cpu_percent","storage_gb"=EXCLUDED."storage_gb","backups"=EXCLUDED."backups",
       "databases"=EXCLUDED."databases","ports"=EXCLUDED."ports","weekly_paise"=EXCLUDED."weekly_paise",
       "monthly_paise"=EXCLUDED."monthly_paise","yearly_paise"=EXCLUDED."yearly_paise",
       "hourly_rate_per_gb_paise"=EXCLUDED."hourly_rate_per_gb_paise","pricing_model"=EXCLUDED."pricing_model",
       "status"=EXCLUDED."status","badge"=EXCLUDED."badge","featured"=EXCLUDED."featured",
       "recommended"=EXCLUDED."recommended","version"="catalog_plans"."version"+1,"updated_by_user_id"=EXCLUDED."updated_by_user_id","updated_at"=now()
     RETURNING *`,
    [
      d.planId, d.categoryId ?? null, d.productKind, d.tier ?? null, d.name, d.description, d.ramGb ?? null,
      d.cpuPercent ?? null, d.storageGb ?? null, d.backups, d.databases, d.ports, d.weeklyPaise ?? null,
      d.monthlyPaise ?? null, d.yearlyPaise ?? null, d.hourlyRatePerGbPaise ?? null, d.pricingModel,
      d.status, d.badge ?? null, d.featured, d.recommended, req.authCtx!.user.id,
    ]
  )
  await recordCatalogHistory({
    entityType: "plan",
    entityId: d.planId,
    action: prev.rows[0] ? "update" : "create",
    actorUserId: req.authCtx!.user.id,
    previousJson: prev.rows[0] ?? null,
    updatedJson: rows[0],
  })
  res.status(prev.rows[0] ? 200 : 201).json({ plan: rows[0] })
})

// Bulk Price Adjustment (Preview FIRST -> Atomic Apply with Rollback Snapshot!)
adminCmsCatalogRouter.post("/pricing/bulk", async (req, res) => {
  const parsed = z.object({
    productKind: z.string().trim().min(1).max(40).optional(),
    tier: z.string().trim().max(40).optional(),
    mode: z.enum(["percent_inc", "percent_dec", "fixed_add_paise", "fixed_sub_paise", "per_gb_monthly_paise"]),
    value: z.number().positive(),
    roundToRupee: z.boolean().default(true),
    preview: z.boolean().default(true),
    policy: z.enum(["new_orders_only", "grandfather_existing", "next_renewal"]).default("new_orders_only"),
    reason: z.string().trim().max(240).default("Bulk pricing update"),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid bulk pricing payload." }); return }
  const d = parsed.data
  const conds = [`"monthly_paise" IS NOT NULL`, `"monthly_paise" > 0`]
  const params: unknown[] = []
  if (d.productKind) { params.push(d.productKind); conds.push(`"product_kind" = $${params.length}`) }
  if (d.tier) { params.push(d.tier); conds.push(`"tier" = $${params.length}`) }

  const { rows: plans } = await getPool().query<{ plan_id: string; name: string; ram_gb: string | null; monthly_paise: number }>(
    `SELECT "plan_id","name","ram_gb","monthly_paise" FROM "catalog_plans" WHERE ${conds.join(" AND ")}`,
    params
  )

  const calc = (oldP: number, ramGb: number): number => {
    let next = oldP
    if (d.mode === "percent_inc") next = oldP * (1 + d.value / 100)
    else if (d.mode === "percent_dec") next = oldP * Math.max(0, 1 - d.value / 100)
    else if (d.mode === "fixed_add_paise") next = oldP + d.value
    else if (d.mode === "fixed_sub_paise") next = Math.max(100, oldP - d.value)
    else if (d.mode === "per_gb_monthly_paise") next = Math.max(100, d.value * Math.max(1, ramGb))
    return d.roundToRupee ? Math.round(next / 100) * 100 : Math.round(next)
  }

  const diffRows = plans.map((p) => {
    const newPaise = calc(p.monthly_paise, Number(p.ram_gb ?? 1))
    const deltaPaise = newPaise - p.monthly_paise
    return {
      planId: p.plan_id,
      name: p.name,
      previousPaise: p.monthly_paise,
      newPaise,
      deltaPaise,
      deltaPercent: Number(((deltaPaise / Math.max(1, p.monthly_paise)) * 100).toFixed(2)),
    }
  })

  if (d.preview) {
    const subCnt = await getPool().query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM "services" WHERE "plan_id" = ANY($1::text[]) AND "status" = 'active'`,
      [plans.map((p) => p.plan_id)]
    )
    res.json({ preview: true, affectedPlans: diffRows.length, affectedSubscriptions: Number(subCnt.rows[0]?.cnt ?? 0), policy: d.policy, changes: diffRows })
    return
  }

  await withTransaction(async (client) => {
    for (const ch of diffRows) {
      await client.query(`UPDATE "catalog_plans" SET "monthly_paise"=$2,"version"="version"+1,"updated_at"=now() WHERE "plan_id"=$1`, [ch.planId, ch.newPaise])
    }
  })
  await recordCatalogHistory({
    entityType: "bulk_pricing",
    entityId: `${d.productKind ?? "all"}:${d.tier ?? "all"}`,
    action: "bulk_price_update",
    actorUserId: req.authCtx!.user.id,
    reason: d.reason,
    previousJson: diffRows.map((x) => ({ planId: x.planId, monthly_paise: x.previousPaise })),
    updatedJson: diffRows.map((x) => ({ planId: x.planId, monthly_paise: x.newPaise })),
    affectedCount: diffRows.length,
  })
  res.json({ ok: true, applied: diffRows.length, changes: diffRows })
})

// Add-ons CRUD
adminCmsCatalogRouter.get("/addons", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "catalog_addons" ORDER BY "created_at" DESC`)
  res.json({ items: rows })
})

adminCmsCatalogRouter.post("/addons", async (req, res) => {
  const parsed = z.object({
    slug: z.string().trim().min(2).max(60).regex(/^[a-z0-9-]+$/),
    name: z.string().trim().min(2).max(100),
    description: z.string().trim().max(300).default(""),
    addonType: z.string().trim().default("custom"),
    pricePaise: z.number().int().min(0),
    billingCycle: z.string().trim().default("monthly"),
    maxQty: z.number().int().min(1).max(100).default(5),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Invalid add-on payload." }); return }
  const d = parsed.data
  const { rows } = await getPool().query(
    `INSERT INTO "catalog_addons" ("id","slug","name","description","addon_type","price_paise","billing_cycle","max_qty")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [generateId(), d.slug, d.name, d.description, d.addonType, d.pricePaise, d.billingCycle, d.maxQty]
  )
  res.status(201).json({ addon: rows[0] })
})

// Catalog History & One-Click Rollback
adminCmsCatalogRouter.get("/catalog/history", async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT h.*, u."email" AS actor_email FROM "catalog_change_history" h LEFT JOIN "user" u ON u."id"=h."actor_user_id" ORDER BY h."created_at" DESC LIMIT 50`
  )
  res.json({ items: rows })
})

adminCmsCatalogRouter.post("/catalog/history/:id/rollback", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const { rows } = await getPool().query(`SELECT * FROM "catalog_change_history" WHERE "id" = $1 LIMIT 1`, [id])
  const entry = rows[0]
  if (!entry || !entry.previous_json) {
    res.status(404).json({ error: "Rollback snapshot not found." })
    return
  }
  await withTransaction(async (client) => {
    if (entry.entity_type === "bulk_pricing" && Array.isArray(entry.previous_json)) {
      for (const prev of entry.previous_json as Array<{ planId: string; monthly_paise: number }>) {
        await client.query(`UPDATE "catalog_plans" SET "monthly_paise"=$2,"updated_at"=now() WHERE "plan_id"=$1`, [prev.planId, prev.monthly_paise])
      }
    } else if (entry.entity_type === "plan" && entry.previous_json.plan_id) {
      const p = entry.previous_json as { plan_id: string; monthly_paise: number | null; name: string; status: string }
      await client.query(`UPDATE "catalog_plans" SET "name"=$2,"monthly_paise"=$3,"status"=$4,"updated_at"=now() WHERE "plan_id"=$1`, [p.plan_id, p.name, p.monthly_paise, p.status])
    } else if (entry.entity_type === "hero") {
      await client.query(`UPDATE "storefront_content_versions" SET "status"='archived' WHERE "status"='published'`)
      await client.query(`UPDATE "storefront_content_versions" SET "status"='published',"published_at"=now() WHERE "id"=$1`, [entry.entity_id])
      bumpCmsCacheVersion()
    }
  })
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, targetId: id, eventType: "admin.catalog_rollback" })
  res.json({ ok: true })
})
