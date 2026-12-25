import { Router } from "express"
import { z } from "zod"
import { KB_CATEGORIES, KB_STARTER_ARTICLES } from "../db/kb-starter-articles.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import { creditWallet } from "../lib/automation.ts"
import { buildPageMeta, parseStrictPagination } from "../lib/pagination.ts"
import { CACHE_TTLS, cacheAside, invalidateCachePrefix } from "../lib/redis-cache.ts"
import { generateId, recordAuditLog } from "../lib/security.ts"
import { requireAuth, requireOnboardingComplete, requireOwner } from "../middleware/auth.ts"

export const kbPublicRouter = Router()
export const kbAdminRouter = Router()
export const referralsCustomerRouter = Router()
export const referralsAdminRouter = Router()

export async function ensureKbSeeded(): Promise<void> {
  const pool = getPool()
  for (const c of KB_CATEGORIES) {
    await pool.query(
      `INSERT INTO "kb_categories" ("id","slug","name","description","sort_order")
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT ("slug") DO NOTHING`,
      [`kbcat_${c.slug}`, c.slug, c.name, c.description, c.sortOrder]
    )
  }
  const { rows } = await pool.query<{ cnt: number }>(`SELECT count(*)::int AS cnt FROM "kb_articles"`)
  if ((rows[0]?.cnt ?? 0) === 0) {
    for (const a of KB_STARTER_ARTICLES) {
      await pool.query(
        `INSERT INTO "kb_articles" ("id","slug","category_slug","title","summary","content_md","status","published_at")
         VALUES ($1,$2,$3,$4,$5,$6,'published',now()) ON CONFLICT ("slug") DO NOTHING`,
        [`kb_${a.slug}`, a.slug, a.categorySlug, a.title, a.summary, a.contentMd]
      )
    }
  }
}

// =========================================================
// PUBLIC KNOWLEDGE BASE (/api/kb/*)
// =========================================================

kbPublicRouter.get("/kb", async (req, res) => {
  await ensureKbSeeded()
  const pool = getPool()
  const q = String(req.query.q ?? "").trim().slice(0, 120)
  const category = String(req.query.category ?? "").trim().slice(0, 64)
  const { page, limit, offset } = parseStrictPagination(req.query as Record<string, unknown>, 20, 100)

  const cacheKey = `kb:list:${category || "all"}:p${page}:l${limit}`
  if (!q) {
    const { data, cacheStatus } = await cacheAside(cacheKey, CACHE_TTLS.kb, async () => {
      const conds = [`"status" = 'published'`]
      const params: unknown[] = []
      if (category) {
        params.push(category)
        conds.push(`"category_slug" = $${params.length}`)
      }
      const where = conds.join(" AND ")
      const [catRes, artRes, cntRes] = await Promise.all([
        pool.query(`SELECT * FROM "kb_categories" ORDER BY "sort_order" ASC`),
        pool.query(
          `SELECT "id","slug","category_slug","title","summary","views","helpful_yes","helpful_no","updated_at"
           FROM "kb_articles" WHERE ${where}
           ORDER BY "views" DESC, "updated_at" DESC, "id" ASC
           LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, limit, offset]
        ),
        pool.query<{ total: string }>(`SELECT COUNT(*)::text AS total FROM "kb_articles" WHERE ${where}`, params),
      ])
      const meta = buildPageMeta(Number(cntRes.rows[0]?.total ?? 0), page, limit)
      return { categories: catRes.rows, articles: artRes.rows, ...meta }
    })
    res.setHeader("X-Cache", cacheStatus)
    res.setHeader("Cache-Control", "public, max-age=60")
    res.json(data)
    return
  }

  const conds = [`"status" = 'published'`]
  const params: unknown[] = []
  if (category) {
    params.push(category)
    conds.push(`"category_slug" = $${params.length}`)
  }
  params.push(`%${q}%`)
  conds.push(`("title" ILIKE $${params.length} OR "summary" ILIKE $${params.length} OR "category_slug" ILIKE $${params.length})`)
  const where = conds.join(" AND ")

  const [catRes, artRes, cntRes] = await Promise.all([
    pool.query(`SELECT * FROM "kb_categories" ORDER BY "sort_order" ASC`),
    pool.query(
      `SELECT "id","slug","category_slug","title","summary","views","helpful_yes","helpful_no","updated_at"
       FROM "kb_articles" WHERE ${where}
       ORDER BY "views" DESC, "updated_at" DESC, "id" ASC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
    pool.query<{ total: string }>(`SELECT COUNT(*)::text AS total FROM "kb_articles" WHERE ${where}`, params),
  ])
  const total = Number(cntRes.rows[0]?.total ?? 0)
  void pool.query(`INSERT INTO "kb_search_logs" ("id","query","results_count") VALUES ($1,$2,$3)`, [generateId(), q, total]).catch(() => undefined)
  res.json({ categories: catRes.rows, articles: artRes.rows, ...buildPageMeta(total, page, limit) })
})

kbPublicRouter.get("/kb/:slug", async (req, res) => {
  await ensureKbSeeded()
  const pool = getPool()
  const slug = String(req.params.slug ?? "").trim().slice(0, 120)
  const { data, cacheStatus } = await cacheAside(`kb:article:${slug}`, CACHE_TTLS.kb, async () => {
    const { rows } = await pool.query(`SELECT * FROM "kb_articles" WHERE "slug" = $1 AND "status" = 'published' LIMIT 1`, [slug])
    const article = rows[0]
    if (!article) return null
    const related = await pool.query(
      `SELECT "slug","title","summary" FROM "kb_articles" WHERE "category_slug" = $1 AND "id" <> $2 AND "status" = 'published' LIMIT 4`,
      [article.category_slug, article.id]
    )
    return { article, related: related.rows }
  })
  if (!data) { res.status(404).json({ error: "Article not found." }); return }
  void pool.query(`UPDATE "kb_articles" SET "views" = "views" + 1 WHERE "id" = $1`, [data.article.id]).catch(() => undefined)
  res.setHeader("X-Cache", cacheStatus)
  res.setHeader("Cache-Control", "public, max-age=120")
  res.json(data)
})

kbPublicRouter.post("/kb/:slug/vote", async (req, res) => {
  const helpful = Boolean(req.body?.helpful)
  const col = helpful ? `"helpful_yes"` : `"helpful_no"`
  await getPool().query(`UPDATE "kb_articles" SET ${col} = ${col} + 1 WHERE "slug" = $1`, [req.params.slug])
  res.json({ ok: true })
})

// Push notification preferences
kbPublicRouter.get("/me/push-preferences", requireAuth, async (req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "push_preferences" WHERE "user_id" = $1 LIMIT 1`, [req.authCtx!.user.id])
  res.json({
    preferences: rows[0] ?? { invoices: true, payments: true, services: true, tickets: true, maintenance: true, referrals: true, sla: true },
  })
})

kbPublicRouter.put("/me/push-preferences", requireAuth, async (req, res) => {
  const parsed = z.object({
    invoices: z.boolean().default(true),
    payments: z.boolean().default(true),
    services: z.boolean().default(true),
    tickets: z.boolean().default(true),
    maintenance: z.boolean().default(true),
    referrals: z.boolean().default(true),
    sla: z.boolean().default(true),
  }).safeParse(req.body ?? {})
  if (!parsed.success) { res.status(400).json({ error: "Invalid preferences." }); return }
  const d = parsed.data
  await getPool().query(
    `INSERT INTO "push_preferences" ("user_id","invoices","payments","services","tickets","maintenance","referrals","sla","updated_at")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now())
     ON CONFLICT ("user_id") DO UPDATE SET
       "invoices"=EXCLUDED."invoices","payments"=EXCLUDED."payments","services"=EXCLUDED."services",
       "tickets"=EXCLUDED."tickets","maintenance"=EXCLUDED."maintenance","referrals"=EXCLUDED."referrals",
       "sla"=EXCLUDED."sla","updated_at"=now()`,
    [req.authCtx!.user.id, d.invoices, d.payments, d.services, d.tickets, d.maintenance, d.referrals, d.sla]
  )
  res.json({ ok: true })
})

// =========================================================
// ADMIN KNOWLEDGE BASE (/api/admin/kb/*)
// =========================================================

kbAdminRouter.use(requireOnboardingComplete, requireOwner)

kbAdminRouter.get("/", async (_req, res) => {
  await ensureKbSeeded()
  const pool = getPool()
  const [cats, arts, searches] = await Promise.all([
    pool.query(`SELECT * FROM "kb_categories" ORDER BY "sort_order" ASC`),
    pool.query(`SELECT * FROM "kb_articles" ORDER BY "updated_at" DESC`),
    pool.query(`SELECT "query", COUNT(*)::int AS hits FROM "kb_search_logs" GROUP BY 1 ORDER BY hits DESC LIMIT 15`),
  ])
  res.json({ categories: cats.rows, articles: arts.rows, topSearches: searches.rows })
})

kbAdminRouter.post("/articles", async (req, res) => {
  const parsed = z.object({
    id: z.string().optional(),
    slug: z.string().trim().min(2).max(100).regex(/^[a-z0-9-]+$/),
    categorySlug: z.string().trim().min(2),
    title: z.string().trim().min(3).max(180),
    summary: z.string().trim().max(400).default(""),
    contentMd: z.string().min(10),
    status: z.enum(["draft", "published", "archived"]).default("published"),
  }).safeParse(req.body ?? {})
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid article." }); return }
  const d = parsed.data
  const id = d.id || generateId()
  const { rows } = await getPool().query(
    `INSERT INTO "kb_articles" ("id","slug","category_slug","title","summary","content_md","status","author_user_id","published_at","updated_at")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,CASE WHEN $7='published' THEN now() ELSE NULL END,now())
     ON CONFLICT ("slug") DO UPDATE SET
       "category_slug"=EXCLUDED."category_slug","title"=EXCLUDED."title","summary"=EXCLUDED."summary",
       "content_md"=EXCLUDED."content_md","status"=EXCLUDED."status","version"="kb_articles"."version"+1,"updated_at"=now()
     RETURNING *`,
    [id, d.slug, d.categorySlug, d.title, d.summary, d.contentMd, d.status, req.authCtx!.user.id]
  )
  await getPool().query(`INSERT INTO "kb_article_versions" ("id","article_id","version","title","content_md","edited_by_user_id") VALUES ($1,$2,$3,$4,$5,$6)`,
    [generateId(), rows[0].id, rows[0].version, d.title, d.contentMd, req.authCtx!.user.id]).catch(() => undefined)
  void invalidateCachePrefix("kb:")
  res.status(201).json({ article: rows[0] })
})

kbAdminRouter.delete("/articles/:id", async (req, res) => {
  await getPool().query(`UPDATE "kb_articles" SET "status" = 'archived', "updated_at" = now() WHERE "id" = $1`, [req.params.id])
  void invalidateCachePrefix("kb:")
  res.json({ ok: true })
})

// =========================================================
// REFERRAL SYSTEM (Rewards OFF by default until approved!)
// =========================================================

referralsCustomerRouter.get("/referrals/me", requireAuth, async (req, res) => {
  const pool = getPool()
  const userId = req.authCtx!.user.id
  let codeRes = await pool.query<{ code: string; clicks: number; unique_visitors: number }>(`SELECT "code","clicks","unique_visitors" FROM "referral_codes" WHERE "user_id" = $1 LIMIT 1`, [userId])
  if (!codeRes.rows[0]) {
    const base = (req.authCtx!.user.name || req.authCtx!.user.email.split("@")[0] || "HB").replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 10) || "HB"
    const code = `${base}${generateId().slice(0, 4).toUpperCase()}`
    await pool.query(`INSERT INTO "referral_codes" ("id","user_id","code") VALUES ($1,$2,$3) ON CONFLICT ("user_id") DO NOTHING`, [generateId(), userId, code])
    codeRes = await pool.query(`SELECT "code","clicks","unique_visitors" FROM "referral_codes" WHERE "user_id" = $1 LIMIT 1`, [userId])
  }
  const [settingsRes, attRes, commRes] = await Promise.all([
    pool.query(`SELECT * FROM "referral_settings" WHERE "id" = 'default' LIMIT 1`),
    pool.query(`SELECT COUNT(*)::int AS registrations FROM "referral_attributions" WHERE "referrer_user_id" = $1`, [userId]),
    pool.query(`SELECT * FROM "referral_commissions" WHERE "referrer_user_id" = $1 ORDER BY "created_at" DESC LIMIT 50`, [userId]),
  ])
  const commissions = commRes.rows
  const pendingPaise = commissions.filter((c) => c.status === "pending").reduce((s, c) => s + Number(c.commission_paise), 0)
  const approvedPaise = commissions.filter((c) => c.status === "approved" || c.status === "paid").reduce((s, c) => s + Number(c.commission_paise), 0)
  const payingCount = commissions.filter((c) => !["rejected", "reversed"].includes(String(c.status))).length
  const code = codeRes.rows[0]?.code ?? ""
  res.json({
    settings: settingsRes.rows[0] ?? { enabled: false, rewards_approved: false, commission_pct: 10, referred_discount_pct: 5, min_purchase_paise: 10000, hold_days: 7, milestones_json: [] },
    code,
    shareUrl: `https://billing.hypebite.host/auth?ref=${encodeURIComponent(code)}`,
    stats: {
      clicks: Number(codeRes.rows[0]?.clicks ?? 0),
      uniqueVisitors: Number(codeRes.rows[0]?.unique_visitors ?? 0),
      registrations: Number(attRes.rows[0]?.registrations ?? 0),
      payingReferrals: payingCount,
      pendingPaise,
      approvedPaise,
      lifetimePaise: pendingPaise + approvedPaise,
    },
    commissions,
  })
})

referralsCustomerRouter.post("/referrals/click", async (req, res) => {
  const code = String(req.body?.code ?? "").trim().toUpperCase()
  if (code) {
    await getPool().query(`UPDATE "referral_codes" SET "clicks" = "clicks" + 1, "unique_visitors" = "unique_visitors" + 1 WHERE upper("code") = $1`, [code]).catch(() => undefined)
  }
  res.json({ ok: true })
})

referralsAdminRouter.use(requireOnboardingComplete, requireOwner)

referralsAdminRouter.get("/", async (_req, res) => {
  const pool = getPool()
  const [settingsRes, topRes, commRes, revRes] = await Promise.all([
    pool.query(`SELECT * FROM "referral_settings" WHERE "id" = 'default' LIMIT 1`),
    pool.query(
      `SELECT rc."code", rc."clicks", u."email", u."name",
              (SELECT COUNT(*)::int FROM "referral_attributions" a WHERE a."referrer_user_id" = rc."user_id") AS regs,
              (SELECT COALESCE(SUM(c."commission_paise"),0)::bigint FROM "referral_commissions" c WHERE c."referrer_user_id" = rc."user_id" AND c."status" IN ('pending','approved','paid')) AS earned_paise
       FROM "referral_codes" rc JOIN "user" u ON u."id" = rc."user_id"
       ORDER BY earned_paise DESC, rc."clicks" DESC LIMIT 40`
    ),
    pool.query(
      `SELECT c.*, r."email" AS referrer_email, u."email" AS referred_email
       FROM "referral_commissions" c
       JOIN "user" r ON r."id" = c."referrer_user_id"
       JOIN "user" u ON u."id" = c."referred_user_id"
       ORDER BY c."created_at" DESC LIMIT 80`
    ),
    pool.query(`SELECT COALESCE(SUM("order_amount_paise"),0)::bigint AS rev_paise, COALESCE(SUM("commission_paise"),0)::bigint AS cost_paise FROM "referral_commissions" WHERE "status" IN ('pending','approved','paid')`),
  ])
  res.json({
    settings: settingsRes.rows[0] ?? null,
    topAffiliates: topRes.rows.map((r) => ({ ...r, earned_paise: Number(r.earned_paise) })),
    commissions: commRes.rows,
    totals: { revenuePaise: Number(revRes.rows[0]?.rev_paise ?? 0), costPaise: Number(revRes.rows[0]?.cost_paise ?? 0) },
  })
})

referralsAdminRouter.put("/settings", async (req, res) => {
  const parsed = z.object({
    enabled: z.boolean(),
    rewardsApproved: z.boolean(),
    commissionPct: z.number().int().min(0).max(50),
    fixedRewardPaise: z.number().int().min(0).max(500_000),
    referredDiscountPct: z.number().int().min(0).max(50),
    minPurchasePaise: z.number().int().min(0).max(5_000_000),
    maxCommissionPaise: z.number().int().min(0).max(5_000_000),
    holdDays: z.number().int().min(0).max(90),
    recurringEnabled: z.boolean(),
  }).safeParse(req.body ?? {})
  if (!parsed.success) { res.status(400).json({ error: "Invalid referral settings." }); return }
  const d = parsed.data
  await getPool().query(
    `UPDATE "referral_settings" SET
       "enabled"=$1,"rewards_approved"=$2,"commission_pct"=$3,"fixed_reward_paise"=$4,
       "referred_discount_pct"=$5,"min_purchase_paise"=$6,"max_commission_paise"=$7,
       "hold_days"=$8,"recurring_enabled"=$9,"updated_by_user_id"=$10,"updated_at"=now()
     WHERE "id"='default'`,
    [d.enabled, d.rewardsApproved, d.commissionPct, d.fixedRewardPaise, d.referredDiscountPct, d.minPurchasePaise, d.maxCommissionPaise, d.holdDays, d.recurringEnabled, req.authCtx!.user.id]
  )
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, eventType: "owner.referral_settings_updated", metadata: d })
  res.json({ ok: true })
})

referralsAdminRouter.post("/commissions/:id/approve", async (req, res) => {
  const actorId = req.authCtx!.user.id
  const out = await withTransaction(async (client) => {
    const { rows } = await client.query<{ id: string; referrer_user_id: string; commission_paise: number; status: string }>(`SELECT * FROM "referral_commissions" WHERE "id" = $1 FOR UPDATE`, [req.params.id])
    const c = rows[0]
    if (!c) return { ok: false, error: "Commission not found." }
    if (c.status === "paid") return { ok: true, duplicate: true }
    const cred = await creditWallet(client, {
      userId: c.referrer_user_id,
      amountPaise: c.commission_paise,
      kind: "promo_credit",
      referenceId: `ref:${c.id}`,
      description: `Referral commission (${c.id.slice(0, 8)})`,
      actorUserId: actorId,
      reason: "Approved referral commission",
    })
    await client.query(`UPDATE "referral_commissions" SET "status"='paid',"wallet_tx_id"=$2,"reviewed_by_user_id"=$3,"updated_at"=now() WHERE "id"=$1`, [c.id, cred.transactionId, actorId])
    return { ok: true, walletTxId: cred.transactionId }
  })
  res.status(out.ok ? 200 : 400).json(out)
})

referralsAdminRouter.post("/commissions/:id/reject", async (req, res) => {
  await getPool().query(`UPDATE "referral_commissions" SET "status"='rejected',"reviewed_by_user_id"=$2,"updated_at"=now() WHERE "id"=$1 AND "status" IN ('pending','flagged')`, [req.params.id, req.authCtx!.user.id])
  res.json({ ok: true })
})
