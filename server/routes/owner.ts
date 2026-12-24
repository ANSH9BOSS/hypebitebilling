import { Router } from "express"
import { z } from "zod"
import { config } from "../config.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import {
  getPterodactylConfig,
  listPterodactylLocations,
  listPterodactylNodes,
  verifyEggBelongsToNest,
} from "../lib/pterodactyl.ts"
import { generateId, getClientIp, getUserAgent, randomToken, recordAuditLog, sha256Hex } from "../lib/security.ts"
import { requireOnboardingComplete, requireOwner, requireRecentAuth } from "../middleware/auth.ts"
import { parsePagination, pgRateLimit, redactSensitive } from "../middleware/security.ts"
import { enqueueNotification } from "../notifications/outbox.ts"

export const ownerRouter = Router()

// EVERY /api/owner/* route strictly enforces: authenticated + Owner role + verified email + linked Discord + MFA!
ownerRouter.use(requireOnboardingComplete, requireOwner)

const testSendLimiter = pgRateLimit({ name: "owner_test_send", windowSeconds: 60, max: 5 })

async function countActiveOwners(): Promise<number> {
  const { rows } = await getPool().query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt FROM "user" WHERE "role" = 'owner' AND "suspended_at" IS NULL`
  )
  return Number(rows[0]?.cnt ?? 0)
}

// ---------- 1. STOREFRONT CONTENT (Draft / Preview / Publish / Rollback) ----------

ownerRouter.get("/storefront", async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT * FROM "storefront_content_versions" ORDER BY "version_number" DESC LIMIT 25`
  )
  res.json({ versions: rows })
})

ownerRouter.post("/storefront/draft", async (req, res) => {
  const ctx = req.authCtx!
  const parsed = z
    .object({
      heroHeadline: z.string().trim().min(3).max(120),
      heroSubcopy: z.string().trim().min(5).max(320),
      primaryCtaLabel: z.string().trim().min(2).max(48),
      primaryCtaHref: z.string().trim().min(1).max(200).refine((v) => v.startsWith("/") || v.startsWith("https://"), "Use a relative path or https:// URL."),
      heroArtworkKey: z.string().trim().max(64).default("default"),
      homepageBannerText: z.string().trim().max(240).default(""),
      homepageBannerHref: z.string().trim().max(200).default(""),
    })
    .strict()
    .safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid storefront draft." })
    return
  }
  const d = parsed.data
  const id = generateId()
  const { rows } = await getPool().query(
    `INSERT INTO "storefront_content_versions" (
       "id", "status", "hero_headline", "hero_subcopy", "primary_cta_label", "primary_cta_href",
       "hero_artwork_key", "homepage_banner_text", "homepage_banner_href", "created_by_user_id"
     ) VALUES ($1,'draft',$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING *`,
    [id, d.heroHeadline, d.heroSubcopy, d.primaryCtaLabel, d.primaryCtaHref, d.heroArtworkKey, d.homepageBannerText, d.homepageBannerHref, ctx.user.id]
  )
  await recordAuditLog({
    actorUserId: ctx.user.id,
    targetId: id,
    eventType: "owner.storefront_draft_created",
    requestId: req.requestId,
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
    metadata: { versionNumber: rows[0].version_number },
  })
  res.status(201).json({ version: rows[0] })
})

ownerRouter.post("/storefront/:id/publish", async (req, res) => {
  const ctx = req.authCtx!
  const id = String(req.params.id ?? "").trim()
  const updated = await withTransaction(async (client) => {
    const check = await client.query(`SELECT "id", "version_number" FROM "storefront_content_versions" WHERE "id" = $1`, [id])
    if (!check.rows[0]) return null
    await client.query(`UPDATE "storefront_content_versions" SET "status" = 'archived' WHERE "status" = 'published'`)
    const { rows } = await client.query(
      `UPDATE "storefront_content_versions" SET "status" = 'published', "published_at" = now() WHERE "id" = $1 RETURNING *`,
      [id]
    )
    return rows[0]
  })
  if (!updated) {
    res.status(404).json({ error: "Storefront version not found." })
    return
  }
  await recordAuditLog({
    actorUserId: ctx.user.id,
    targetId: id,
    eventType: "owner.storefront_published",
    requestId: req.requestId,
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
    metadata: { versionNumber: updated.version_number },
  })
  res.json({ version: updated })
})

ownerRouter.post("/storefront/:id/rollback", async (req, res) => {
  const ctx = req.authCtx!
  const id = String(req.params.id ?? "").trim()
  const updated = await withTransaction(async (client) => {
    const check = await client.query(`SELECT "id", "version_number" FROM "storefront_content_versions" WHERE "id" = $1`, [id])
    if (!check.rows[0]) return null
    await client.query(`UPDATE "storefront_content_versions" SET "status" = 'archived' WHERE "status" = 'published'`)
    const { rows } = await client.query(
      `UPDATE "storefront_content_versions" SET "status" = 'published', "published_at" = now() WHERE "id" = $1 RETURNING *`,
      [id]
    )
    return rows[0]
  })
  if (!updated) {
    res.status(404).json({ error: "Version not found." })
    return
  }
  await recordAuditLog({
    actorUserId: ctx.user.id,
    targetId: id,
    eventType: "owner.storefront_rollback",
    reason: String((req.body as { reason?: string })?.reason ?? "Owner rollback").slice(0, 200),
    requestId: req.requestId,
    metadata: { versionNumber: updated.version_number },
  })
  res.json({ version: updated })
})

// ---------- 2. CATALOG & PRICING ----------

ownerRouter.get("/catalog", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "catalog_plans" ORDER BY "updated_at" DESC`)
  res.json({ plans: rows })
})

const planUpsertSchema = z
  .object({
    planId: z.string().trim().min(2).max(120).regex(/^[a-z0-9-]+$/, "Use lowercase alphanumeric plan IDs with hyphens."),
    productKind: z.string().trim().min(2).max(40),
    tier: z.string().trim().max(40).optional().nullable(),
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(500).default(""),
    ramGb: z.number().positive().max(1024).optional().nullable(),
    cpuPercent: z.number().int().positive().max(6400).optional().nullable(),
    storageGb: z.number().positive().max(20000).optional().nullable(),
    backups: z.number().int().min(0).max(50).default(0),
    databases: z.number().int().min(0).max(50).default(0),
    ports: z.number().int().min(1).max(50).default(1),
    weeklyPaise: z.number().int().min(0).optional().nullable(),
    monthlyPaise: z.number().int().min(0).optional().nullable(),
    yearlyPaise: z.number().int().min(0).optional().nullable(),
    hourlyRatePerGbPaise: z.number().int().min(0).optional().nullable(),
    status: z.enum(["draft", "published", "archived"]).default("draft"),
    renewalPricingPolicy: z.enum(["grandfather_existing", "apply_next_cycle"]).optional(),
  })
  .strict()

ownerRouter.post("/catalog/plans", async (req, res) => {
  const ctx = req.authCtx!
  const parsed = planUpsertSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid plan payload." })
    return
  }
  const d = parsed.data
  const pool = getPool()
  const existing = await pool.query(`SELECT "monthly_paise" FROM "catalog_plans" WHERE "plan_id" = $1`, [d.planId])
  if (
    existing.rows[0] &&
    existing.rows[0].monthly_paise !== d.monthlyPaise &&
    !d.renewalPricingPolicy
  ) {
    res.status(400).json({
      error: "Changing an existing plan's price requires an explicit renewalPricingPolicy (grandfather_existing or apply_next_cycle).",
      code: "RENEWAL_POLICY_REQUIRED",
    })
    return
  }

  const { rows } = await pool.query(
    `INSERT INTO "catalog_plans" (
       "plan_id","product_kind","tier","name","description","ram_gb","cpu_percent","storage_gb",
       "backups","databases","ports","weekly_paise","monthly_paise","yearly_paise",
       "hourly_rate_per_gb_paise","status","renewal_pricing_policy","updated_by_user_id","updated_at"
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,now())
     ON CONFLICT ("plan_id") DO UPDATE SET
       "product_kind"=EXCLUDED."product_kind","tier"=EXCLUDED."tier","name"=EXCLUDED."name",
       "description"=EXCLUDED."description","ram_gb"=EXCLUDED."ram_gb","cpu_percent"=EXCLUDED."cpu_percent",
       "storage_gb"=EXCLUDED."storage_gb","backups"=EXCLUDED."backups","databases"=EXCLUDED."databases",
       "ports"=EXCLUDED."ports","weekly_paise"=EXCLUDED."weekly_paise","monthly_paise"=EXCLUDED."monthly_paise",
       "yearly_paise"=EXCLUDED."yearly_paise","hourly_rate_per_gb_paise"=EXCLUDED."hourly_rate_per_gb_paise",
       "status"=EXCLUDED."status","renewal_pricing_policy"=EXCLUDED."renewal_pricing_policy",
       "updated_by_user_id"=EXCLUDED."updated_by_user_id","updated_at"=now()
     RETURNING *`,
    [
      d.planId, d.productKind, d.tier ?? null, d.name, d.description, d.ramGb ?? null, d.cpuPercent ?? null,
      d.storageGb ?? null, d.backups, d.databases, d.ports, d.weeklyPaise ?? null, d.monthlyPaise ?? null,
      d.yearlyPaise ?? null, d.hourlyRatePerGbPaise ?? null, d.status,
      d.renewalPricingPolicy ?? "grandfather_existing", ctx.user.id,
    ]
  )

  await recordAuditLog({
    actorUserId: ctx.user.id,
    targetId: d.planId,
    eventType: "owner.catalog_plan_saved",
    metadata: { status: d.status, monthlyPaise: d.monthlyPaise, renewalPricingPolicy: d.renewalPricingPolicy ?? "grandfather_existing" },
  })
  res.status(existing.rows[0] ? 200 : 201).json({ plan: rows[0] })
})

// ---------- 3. LOCATIONS & SALES AVAILABILITY ----------

ownerRouter.get("/availability", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "sales_availability" ORDER BY "scope_type", "scope_key", "location"`)
  res.json({ items: rows })
})

ownerRouter.put("/availability", async (req, res) => {
  const ctx = req.authCtx!
  const parsed = z
    .object({
      scopeType: z.enum(["location", "product", "plan"]),
      scopeKey: z.string().trim().min(2).max(120),
      location: z.enum(["all", "Delhi", "Mumbai", "Noida"]).default("all"),
      enabled: z.boolean(),
      reason: z.string().trim().max(240).default(""),
    })
    .strict()
    .safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid availability rule." })
    return
  }
  const d = parsed.data
  const { rows } = await getPool().query(
    `INSERT INTO "sales_availability" ("id", "scope_type", "scope_key", "location", "enabled", "reason", "updated_by_user_id", "updated_at")
     VALUES ($1,$2,$3,$4,$5,$6,$7,now())
     ON CONFLICT ("scope_type", "scope_key", "location") DO UPDATE SET
       "enabled"=EXCLUDED."enabled","reason"=EXCLUDED."reason","updated_by_user_id"=EXCLUDED."updated_by_user_id","updated_at"=now()
     RETURNING *`,
    [generateId(), d.scopeType, d.scopeKey, d.location, d.enabled, d.reason, ctx.user.id]
  )
  await recordAuditLog({
    actorUserId: ctx.user.id,
    targetId: `${d.scopeType}:${d.scopeKey}:${d.location}`,
    reason: d.reason,
    eventType: "owner.availability_updated",
    metadata: { enabled: d.enabled },
  })
  res.json({ rule: rows[0] })
})

// ---------- 4. ACTIVITY & AUDIT LOGS ----------

ownerRouter.get("/activity", async (req, res) => {
  const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 25, 100)
  const eventFilter = typeof req.query.eventType === "string" ? req.query.eventType.trim() : ""
  const params: unknown[] = []
  let where = ""
  if (eventFilter) {
    params.push(`${eventFilter}%`)
    where = `WHERE "event_type" ILIKE $1`
  }
  const [{ rows }, { rows: cntRows }] = await Promise.all([
    getPool().query(
      `SELECT "id", "user_id", "actor_user_id", "target_id", "reason", "event_type", "request_id", "metadata", "created_at"
       FROM "security_audit_logs" ${where}
       ORDER BY "created_at" DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
    getPool().query<{ total: string }>(`SELECT count(*)::text AS total FROM "security_audit_logs" ${where}`, params),
  ])
  res.json({
    items: rows.map((r) => ({ ...r, metadata: redactSensitive(r.metadata) })),
    page,
    limit,
    total: Number(cntRows[0]?.total ?? 0),
  })
})

// ---------- 5. ACCOUNTS (Invites, Reset, Revoke Sessions, Suspend/Restore, Last-Owner Guard) ----------

ownerRouter.get("/accounts", async (req, res) => {
  const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 25, 100)
  const search = typeof req.query.q === "string" ? req.query.q.trim() : ""
  const params: unknown[] = []
  let where = ""
  if (search) {
    params.push(`%${search}%`)
    where = `WHERE u."email" ILIKE $1 OR u."name" ILIKE $1`
  }
  const [{ rows }, { rows: cntRows }] = await Promise.all([
    getPool().query(
      `SELECT u."id", u."name", u."email", u."role", u."emailVerified", u."twoFactorEnabled",
              u."suspended_at", u."suspended_reason", u."createdAt",
              dp."username" AS discord_username,
              (SELECT count(*)::int FROM "services" s WHERE s."user_id" = u."id") AS service_count
       FROM "user" u
       LEFT JOIN "discord_profiles" dp ON dp."user_id" = u."id"
       ${where}
       ORDER BY u."createdAt" DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
    getPool().query<{ total: string }>(`SELECT count(*)::text AS total FROM "user" u ${where}`, params),
  ])
  res.json({ items: rows, page, limit, total: Number(cntRows[0]?.total ?? 0) })
})

ownerRouter.post("/accounts/invite", async (req, res) => {
  const ctx = req.authCtx!
  const parsed = z.object({ email: z.string().trim().email(), name: z.string().trim().min(2).max(100) }).strict().safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid name and email." })
    return
  }
  const rawToken = randomToken(24)
  const id = generateId()
  const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000)
  await getPool().query(
    `INSERT INTO "account_invitations" ("id", "email", "name", "token_hash", "invited_by_user_id", "expires_at")
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [id, parsed.data.email.toLowerCase(), parsed.data.name, sha256Hex(rawToken), ctx.user.id, expiresAt]
  )
  // Invite links are sent exclusively by email (never returned to owner as passwords!)
  await enqueueNotification({
    idempotencyKey: `owner:invite:${id}`,
    domain: "auth",
    eventType: "auth.email_verification",
    channel: "email",
    recipientAddress: parsed.data.email.toLowerCase(),
    payload: {
      name: parsed.data.name,
      url: `${config.canonicalAppUrl}/signup?invite=${encodeURIComponent(rawToken)}`,
      isInvite: true,
    },
  })
  await recordAuditLog({
    actorUserId: ctx.user.id,
    targetId: id,
    eventType: "owner.account_invited",
    metadata: { emailDomain: parsed.data.email.split("@")[1] ?? "" },
  })
  res.status(201).json({ ok: true, invitationId: id, expiresAt })
})

ownerRouter.post("/accounts/:userId/revoke-sessions", async (req, res) => {
  const ctx = req.authCtx!
  const targetId = String(req.params.userId ?? "").trim()
  const { rowCount } = await getPool().query(`DELETE FROM "session" WHERE "userId" = $1`, [targetId])
  await recordAuditLog({
    actorUserId: ctx.user.id,
    targetId,
    reason: String((req.body as { reason?: string })?.reason ?? "Owner session revocation").slice(0, 200),
    eventType: "owner.sessions_revoked",
    metadata: { count: rowCount ?? 0 },
  })
  res.json({ ok: true, revokedCount: rowCount ?? 0 })
})

ownerRouter.post("/accounts/:userId/suspend", requireRecentAuth, async (req, res) => {
  const ctx = req.authCtx!
  const targetId = String(req.params.userId ?? "").trim()
  const parsed = z.object({ reason: z.string().trim().min(4).max(240) }).strict().safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "A suspension reason is required." })
    return
  }
  const { rows } = await getPool().query<{ role: string; suspended_at: Date | null }>(
    `SELECT "role", "suspended_at" FROM "user" WHERE "id" = $1 LIMIT 1`,
    [targetId]
  )
  if (!rows[0]) {
    res.status(404).json({ error: "Account not found." })
    return
  }
  if (rows[0].role === "owner" && !rows[0].suspended_at && (await countActiveOwners()) <= 1) {
    res.status(409).json({ error: "Cannot suspend the last active Owner.", code: "LAST_OWNER_PROTECTED" })
    return
  }
  await withTransaction(async (client) => {
    await client.query(`UPDATE "user" SET "suspended_at" = now(), "suspended_reason" = $2, "updatedAt" = now() WHERE "id" = $1`, [
      targetId,
      parsed.data.reason,
    ])
    await client.query(`DELETE FROM "session" WHERE "userId" = $1`, [targetId])
  })
  await recordAuditLog({
    actorUserId: ctx.user.id,
    targetId,
    reason: parsed.data.reason,
    eventType: "owner.account_suspended",
  })
  res.json({ ok: true })
})

ownerRouter.post("/accounts/:userId/restore", async (req, res) => {
  const ctx = req.authCtx!
  const targetId = String(req.params.userId ?? "").trim()
  const { rowCount } = await getPool().query(
    `UPDATE "user" SET "suspended_at" = NULL, "suspended_reason" = NULL, "updatedAt" = now() WHERE "id" = $1`,
    [targetId]
  )
  if (!rowCount) {
    res.status(404).json({ error: "Account not found." })
    return
  }
  await recordAuditLog({
    actorUserId: ctx.user.id,
    targetId,
    reason: String((req.body as { reason?: string })?.reason ?? "Owner restore").slice(0, 200),
    eventType: "owner.account_restored",
  })
  res.json({ ok: true })
})

ownerRouter.patch("/accounts/:userId/role", requireRecentAuth, async (req, res) => {
  const ctx = req.authCtx!
  const targetId = String(req.params.userId ?? "").trim()
  const parsed = z
    .object({ role: z.enum(["customer", "owner"]), reason: z.string().trim().min(4).max(240) })
    .strict()
    .safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Valid role and reason required." })
    return
  }
  const { rows } = await getPool().query<{ role: string }>(`SELECT "role" FROM "user" WHERE "id" = $1 LIMIT 1`, [targetId])
  if (!rows[0]) {
    res.status(404).json({ error: "Account not found." })
    return
  }
  if (rows[0].role === "owner" && parsed.data.role !== "owner" && (await countActiveOwners()) <= 1) {
    res.status(409).json({ error: "Cannot demote the last active Owner.", code: "LAST_OWNER_PROTECTED" })
    return
  }
  await getPool().query(`UPDATE "user" SET "role" = $2, "updatedAt" = now() WHERE "id" = $1`, [targetId, parsed.data.role])
  await recordAuditLog({
    actorUserId: ctx.user.id,
    targetId,
    reason: parsed.data.reason,
    eventType: "owner.account_role_changed",
    metadata: { from: rows[0].role, to: parsed.data.role },
  })
  res.json({ ok: true, role: parsed.data.role })
})

// ---------- 6. PAYMENTS OVERVIEW ----------

ownerRouter.get("/payments", async (_req, res) => {
  const pool = getPool()
  const [orders, payments, webhooks, flagged] = await Promise.all([
    pool.query(`SELECT "id","invoice_id","order_id","environment","amount_paise","currency","status","expires_at","created_at" FROM "payment_orders" ORDER BY "created_at" DESC LIMIT 30`),
    pool.query(`SELECT "id","invoice_id","provider_payment_id","environment","amount_paise","currency","status","payment_method","flagged_for_review","flag_reason","paid_at","created_at" FROM "payments" ORDER BY "created_at" DESC LIMIT 30`),
    pool.query(`SELECT "id","event_type","signature_valid","outcome","error_message","processed_at","created_at" FROM "webhook_events" ORDER BY "created_at" DESC LIMIT 30`),
    pool.query(`SELECT count(*)::int AS c FROM "payments" WHERE "flagged_for_review" = true`),
  ])
  res.json({
    cashfree: {
      mode: config.CASHFREE_ENV,
      apiVersion: config.CASHFREE_API_VERSION,
      credentialsSet: Boolean(config.CASHFREE_CLIENT_ID && config.CASHFREE_CLIENT_SECRET),
      liveLatchEnabled: config.CASHFREE_LIVE_ENABLED,
      autoDebitEnabled: config.CASHFREE_AUTODEBIT_ENABLED,
      active: config.cashfreeConfigured,
    },
    flaggedCount: flagged.rows[0]?.c ?? 0,
    orders: orders.rows,
    payments: payments.rows,
    webhooks: webhooks.rows,
  })
})

// ---------- 7. EMAIL & DISCORD INTEGRATIONS ----------

ownerRouter.get("/integrations", async (_req, res) => {
  const { rows: queueStats } = await getPool().query(
    `SELECT "channel", "status", count(*)::int AS count FROM "notification_jobs" GROUP BY "channel", "status" ORDER BY "channel", "status"`
  )
  res.json({
    email: {
      provider: config.EMAIL_PROVIDER,
      from: config.EMAIL_FROM,
      configured: config.emailConfigured,
      resendKeySet: Boolean(config.RESEND_API_KEY),
      smtpHostSet: Boolean(config.SMTP_HOST),
      requiredEnvNames: ["EMAIL_PROVIDER", "EMAIL_FROM", "RESEND_API_KEY", "SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS"],
    },
    discord: {
      oauthConfigured: config.discordOAuthConfigured,
      botConfigured: config.discordBotConfigured,
      guildConfigured: config.discordGuildConfigured,
      inviteUrl: config.discordInviteUrl,
      callbackUrl: config.discordRedirectUri,
      requiredEnvNames: ["DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET", "DISCORD_BOT_TOKEN", "DISCORD_GUILD_ID", "DISCORD_INVITE_URL"],
    },
    pterodactyl: {
      configured: getPterodactylConfig().configured,
      panelUrlSet: Boolean(config.PTERODACTYL_PANEL_URL),
      appKeySet: Boolean(config.PTERODACTYL_APP_KEY),
      provisioningEnabled: config.PROVISIONING_ENABLED,
      requiredEnvNames: ["PTERODACTYL_PANEL_URL", "PTERODACTYL_APP_KEY", "PROVISIONING_ENABLED"],
    },
    queueStats,
  })
})

ownerRouter.post("/integrations/test-email", testSendLimiter, async (req, res) => {
  const ctx = req.authCtx!
  const parsed = z.object({ to: z.string().trim().email() }).strict().safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid recipient email." })
    return
  }
  await enqueueNotification({
    idempotencyKey: `owner:test_email:${ctx.user.id}:${Date.now()}`,
    domain: "auth",
    eventType: "auth.email_welcome",
    channel: "email",
    recipientUserId: ctx.user.id,
    recipientAddress: parsed.data.to,
    payload: { name: ctx.user.name, test: true },
  })
  await recordAuditLog({ actorUserId: ctx.user.id, eventType: "owner.test_email_queued", targetId: parsed.data.to })
  res.json({ ok: true, queued: true })
})

ownerRouter.post("/integrations/test-discord", testSendLimiter, async (req, res) => {
  const ctx = req.authCtx!
  if (!ctx.discord) {
    res.status(400).json({ error: "Link your Discord account first to receive a test DM." })
    return
  }
  await enqueueNotification({
    idempotencyKey: `owner:test_discord:${ctx.user.id}:${Date.now()}`,
    domain: "auth",
    eventType: "auth.discord_linked",
    channel: "discord_dm",
    recipientUserId: ctx.user.id,
    recipientAddress: ctx.discord.discordUserId,
    fallbackEmail: ctx.user.emailVerified ? ctx.user.email : null,
    payload: { test: true },
  })
  await recordAuditLog({ actorUserId: ctx.user.id, eventType: "owner.test_discord_queued", targetId: ctx.discord.discordUserId })
  res.json({ ok: true, queued: true })
})

// ---------- 8. PROVISIONING, MAPPINGS, GRANTS & CLAIMS ----------

ownerRouter.get("/provisioning", async (_req, res) => {
  const pool = getPool()
  const [mappings, jobs, claims, services] = await Promise.all([
    pool.query(`SELECT * FROM "pterodactyl_plan_mappings" ORDER BY "plan_id"`),
    pool.query(`SELECT * FROM "provisioning_jobs" ORDER BY "created_at" DESC LIMIT 40`),
    pool.query(`SELECT sc.*, u."email" AS user_email FROM "service_claims" sc JOIN "user" u ON u."id" = sc."user_id" ORDER BY sc."created_at" DESC LIMIT 40`),
    pool.query(`SELECT "id","user_id","plan_id","service_name","location","status","is_complimentary","grant_reason","grant_expires_at","claimed_unbilled","pterodactyl_server_identifier","renewal_at","created_at" FROM "services" ORDER BY "created_at" DESC LIMIT 40`),
  ])
  res.json({
    pterodactylConfigured: getPterodactylConfig().configured,
    provisioningEnabled: config.PROVISIONING_ENABLED,
    mappings: mappings.rows,
    jobs: jobs.rows,
    claims: claims.rows,
    services: services.rows,
  })
})

ownerRouter.get("/pterodactyl/inventory", async (_req, res) => {
  if (!getPterodactylConfig().configured) {
    res.status(503).json({ error: "Set PTERODACTYL_PANEL_URL and PTERODACTYL_APP_KEY in VPS .env.", code: "PTERO_NOT_CONFIGURED" })
    return
  }
  try {
    const [locations, nodes] = await Promise.all([listPterodactylLocations(), listPterodactylNodes()])
    res.json({ locations, nodes })
  } catch (err) {
    res.status(502).json({ error: (err as Error).message, code: "PTERO_API_ERROR" })
  }
})

ownerRouter.put("/mappings", async (req, res) => {
  const ctx = req.authCtx!
  const parsed = z
    .object({
      planId: z.string().trim().min(2).max(120),
      softwareKey: z.string().trim().min(2).max(40).default("paper"),
      nestId: z.number().int().positive(),
      eggId: z.number().int().positive(),
      eligibleLocationIds: z.record(z.string(), z.number().int().positive()),
      eligibleNodeIds: z.array(z.number().int().positive()).min(1),
      cpuPercent: z.number().int().positive().max(6400),
      diskMb: z.number().int().positive(),
      backups: z.number().int().min(0).max(50).default(2),
      databases: z.number().int().min(0).max(50).default(1),
      extraPorts: z.number().int().min(0).max(20).default(1),
      environmentJson: z.record(z.string(), z.string()).default({}),
      verifyLive: z.boolean().default(true),
    })
    .strict()
    .safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid mapping payload." })
    return
  }
  const d = parsed.data
  let eggName = ""
  let dockerImage = ""
  let startup = ""
  let verified = false

  if (d.verifyLive && getPterodactylConfig().configured) {
    try {
      const egg = await verifyEggBelongsToNest(d.nestId, d.eggId)
      eggName = egg.name
      dockerImage = egg.dockerImage
      startup = egg.startup
      verified = true
    } catch (err) {
      res.status(400).json({ error: `Egg verification failed: ${(err as Error).message}` })
      return
    }
  }

  const { rows } = await getPool().query(
    `INSERT INTO "pterodactyl_plan_mappings" (
       "id","plan_id","software_key","nest_id","egg_id","egg_name","docker_image","startup",
       "environment_json","eligible_location_ids","eligible_node_ids",
       "cpu_percent","disk_mb","backups","databases","extra_ports",
       "verified","verified_at","verified_by_user_id","updated_at"
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11::int[],$12,$13,$14,$15,$16,$17,CASE WHEN $17 THEN now() ELSE NULL END,$18,now())
     ON CONFLICT ("plan_id", "software_key") DO UPDATE SET
       "nest_id"=EXCLUDED."nest_id","egg_id"=EXCLUDED."egg_id","egg_name"=EXCLUDED."egg_name",
       "docker_image"=EXCLUDED."docker_image","startup"=EXCLUDED."startup",
       "environment_json"=EXCLUDED."environment_json","eligible_location_ids"=EXCLUDED."eligible_location_ids",
       "eligible_node_ids"=EXCLUDED."eligible_node_ids","cpu_percent"=EXCLUDED."cpu_percent",
       "disk_mb"=EXCLUDED."disk_mb","backups"=EXCLUDED."backups","databases"=EXCLUDED."databases",
       "extra_ports"=EXCLUDED."extra_ports","verified"=EXCLUDED."verified",
       "verified_at"=EXCLUDED."verified_at","verified_by_user_id"=EXCLUDED."verified_by_user_id","updated_at"=now()
     RETURNING *`,
    [
      generateId(), d.planId, d.softwareKey, d.nestId, d.eggId, eggName, dockerImage, startup,
      JSON.stringify(d.environmentJson), JSON.stringify(d.eligibleLocationIds), d.eligibleNodeIds,
      d.cpuPercent, d.diskMb, d.backups, d.databases, d.extraPorts, verified, verified ? ctx.user.id : null,
    ]
  )
  await recordAuditLog({
    actorUserId: ctx.user.id,
    targetId: `${d.planId}:${d.softwareKey}`,
    eventType: "owner.ptero_mapping_saved",
    metadata: { nestId: d.nestId, eggId: d.eggId, verified },
  })
  res.json({ mapping: rows[0] })
})

// Complimentary server grant — NEVER creates a fake paid Cashfree invoice!
ownerRouter.post("/provisioning/grants", requireRecentAuth, async (req, res) => {
  const ctx = req.authCtx!
  const parsed = z
    .object({
      userEmail: z.string().trim().email(),
      planId: z.string().trim().min(2).max(120),
      serviceName: z.string().trim().min(2).max(120),
      location: z.enum(["Delhi", "Mumbai", "Noida"]).default("Delhi"),
      reason: z.string().trim().min(5).max(240),
      expiresAt: z.string().datetime().optional().nullable(),
    })
    .strict()
    .safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid grant payload." })
    return
  }
  const d = parsed.data
  const { rows: uRows } = await getPool().query<{ id: string }>(
    `SELECT "id" FROM "user" WHERE lower("email") = lower($1) LIMIT 1`,
    [d.userEmail]
  )
  if (!uRows[0]) {
    res.status(404).json({ error: "Customer account not found." })
    return
  }

  const out = await withTransaction(async (client) => {
    const serviceId = generateId()
    const externalId = `hb-grant-${serviceId.slice(0, 12)}`
    const { rows: svc } = await client.query(
      `INSERT INTO "services" (
         "id","user_id","product_kind","plan_id","service_name","location","status",
         "external_id","is_complimentary","grant_reason","grant_expires_at","auto_renew_enabled"
       ) VALUES ($1,$2,'minecraft',$3,$4,$5,'provisioning',$6,true,$7,$8,false)
       RETURNING *`,
      [serviceId, uRows[0].id, d.planId, d.serviceName, d.location, externalId, d.reason, d.expiresAt ?? null]
    )
    const { rows: job } = await client.query(
      `INSERT INTO "provisioning_jobs" (
         "id","service_id","user_id","kind","external_id","plan_id","location","status",
         "grant_reason","grant_expires_at","created_by_user_id"
       ) VALUES ($1,$2,$3,'grant',$4,$5,$6,'pending',$7,$8,$9)
       RETURNING *`,
      [generateId(), serviceId, uRows[0].id, externalId, d.planId, d.location, d.reason, d.expiresAt ?? null, ctx.user.id]
    )
    return { service: svc[0], job: job[0] }
  })

  await recordAuditLog({
    actorUserId: ctx.user.id,
    targetId: out.service.id,
    reason: d.reason,
    eventType: "owner.complimentary_grant_created",
    metadata: { planId: d.planId, targetUserId: uRows[0].id, expiresAt: d.expiresAt ?? null },
  })
  res.status(201).json(out)
})

ownerRouter.post("/provisioning/jobs/:id/retry", async (req, res) => {
  const ctx = req.authCtx!
  const id = String(req.params.id ?? "").trim()
  const { rows } = await getPool().query(
    `UPDATE "provisioning_jobs" SET "status" = 'pending', "last_error" = NULL, "updated_at" = now()
     WHERE "id" = $1 AND "status" IN ('failed', 'needs_capacity')
     RETURNING *`,
    [id]
  )
  if (!rows[0]) {
    res.status(404).json({ error: "Retryable job not found." })
    return
  }
  await recordAuditLog({ actorUserId: ctx.user.id, targetId: id, eventType: "owner.provisioning_job_retried" })
  res.json({ job: rows[0] })
})

ownerRouter.post("/services/:id/suspend", async (req, res) => {
  const ctx = req.authCtx!
  const id = String(req.params.id ?? "").trim()
  const { rowCount } = await getPool().query(`UPDATE "services" SET "status" = 'suspended', "updated_at" = now() WHERE "id" = $1`, [id])
  if (!rowCount) {
    res.status(404).json({ error: "Service not found." })
    return
  }
  await recordAuditLog({
    actorUserId: ctx.user.id,
    targetId: id,
    reason: String((req.body as { reason?: string })?.reason ?? "Owner suspension").slice(0, 200),
    eventType: "owner.service_suspended",
  })
  res.json({ ok: true })
})

ownerRouter.post("/services/:id/restore", async (req, res) => {
  const ctx = req.authCtx!
  const id = String(req.params.id ?? "").trim()
  const { rowCount } = await getPool().query(`UPDATE "services" SET "status" = 'active', "updated_at" = now() WHERE "id" = $1`, [id])
  if (!rowCount) {
    res.status(404).json({ error: "Service not found." })
    return
  }
  await recordAuditLog({
    actorUserId: ctx.user.id,
    targetId: id,
    reason: String((req.body as { reason?: string })?.reason ?? "Owner restoration").slice(0, 200),
    eventType: "owner.service_restored",
  })
  res.json({ ok: true })
})

ownerRouter.post("/claims/:id/review", async (req, res) => {
  const ctx = req.authCtx!
  const id = String(req.params.id ?? "").trim()
  const parsed = z
    .object({
      decision: z.enum(["approved", "rejected"]),
      reason: z.string().trim().min(3).max(240),
      pterodactylServerId: z.number().int().positive().optional(),
      serviceName: z.string().trim().max(120).optional(),
      location: z.enum(["Delhi", "Mumbai", "Noida"]).default("Delhi"),
    })
    .strict()
    .safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid review payload." })
    return
  }
  const d = parsed.data
  const out = await withTransaction(async (client) => {
    const { rows } = await client.query(`SELECT * FROM "service_claims" WHERE "id" = $1 FOR UPDATE`, [id])
    const claim = rows[0]
    if (!claim) return null
    await client.query(
      `UPDATE "service_claims" SET "status" = $2, "review_reason" = $3, "reviewed_by_user_id" = $4, "reviewed_at" = now() WHERE "id" = $1`,
      [id, d.decision, d.reason, ctx.user.id]
    )
    let service = null
    if (d.decision === "approved") {
      // Imported claimed services remain active and UNBILLED until plan, renewal date, price, and cycle are confirmed!
      const svcRes = await client.query(
        `INSERT INTO "services" (
           "id","user_id","product_kind","plan_id","service_name","location","status",
           "external_id","pterodactyl_server_id","pterodactyl_server_identifier",
           "claimed_unbilled","auto_renew_enabled"
         ) VALUES ($1,$2,'minecraft',$3,$4,$5,'active',$6,$7,$8,true,false)
         RETURNING *`,
        [
          generateId(),
          claim.user_id,
          claim.requested_plan_id || "claimed-unassigned",
          d.serviceName || `Claimed Server (${claim.panel_server_identifier})`,
          d.location,
          `hb-claim-${claim.panel_server_identifier}`,
          d.pterodactylServerId ?? null,
          claim.panel_server_identifier,
        ]
      )
      service = svcRes.rows[0]
    }
    return { claimId: id, decision: d.decision, service }
  })
  if (!out) {
    res.status(404).json({ error: "Claim not found." })
    return
  }
  await recordAuditLog({
    actorUserId: ctx.user.id,
    targetId: id,
    reason: d.reason,
    eventType: `owner.service_claim_${d.decision}`,
  })
  res.json(out)
})

// ---------- 9. COUPONS ----------

ownerRouter.get("/coupons", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "coupons" ORDER BY "created_at" DESC LIMIT 50`)
  res.json({ coupons: rows })
})

ownerRouter.post("/coupons", async (req, res) => {
  const ctx = req.authCtx!
  const parsed = z
    .object({
      code: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9_-]+$/, "Use letters, numbers, - or _."),
      discountType: z.enum(["fixed_inr", "percent"]),
      discountValue: z.number().int().positive(),
      maxDiscountPaise: z.number().int().positive().optional().nullable(),
      minOrderPaise: z.number().int().min(0).default(0),
      allowedProductKinds: z.array(z.string().trim()).default([]),
      allowedCycles: z.array(z.string().trim()).default([]),
      applyMode: z.enum(["first_invoice_only", "recurring"]).default("first_invoice_only"),
      globalLimit: z.number().int().positive().optional().nullable(),
      perCustomerLimit: z.number().int().positive().default(1),
      validUntil: z.string().datetime().optional().nullable(),
    })
    .strict()
    .safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid coupon." })
    return
  }
  const d = parsed.data
  if (d.discountType === "percent" && d.discountValue > 100) {
    res.status(400).json({ error: "Percentage discount cannot exceed 100%." })
    return
  }
  try {
    const { rows } = await getPool().query(
      `INSERT INTO "coupons" (
         "id","code","discount_type","discount_value","max_discount_paise","min_order_paise",
         "allowed_product_kinds","allowed_cycles","apply_mode","global_limit","per_customer_limit",
         "valid_until","active","created_by_user_id"
       ) VALUES ($1,$2,$3,$4,$5,$6,$7::text[],$8::text[],$9,$10,$11,$12,true,$13)
       RETURNING *`,
      [
        generateId(), d.code.toUpperCase(), d.discountType, d.discountValue,
        d.maxDiscountPaise ?? null, d.minOrderPaise, d.allowedProductKinds, d.allowedCycles,
        d.applyMode, d.globalLimit ?? null, d.perCustomerLimit, d.validUntil ?? null, ctx.user.id,
      ]
    )
    await recordAuditLog({
      actorUserId: ctx.user.id,
      targetId: rows[0].id,
      eventType: "owner.coupon_created",
      metadata: { code: rows[0].code, discountType: d.discountType, applyMode: d.applyMode },
    })
    res.status(201).json({ coupon: rows[0] })
  } catch (err) {
    if ((err as { code?: string }).code === "23505") {
      res.status(409).json({ error: "That coupon code already exists." })
      return
    }
    throw err
  }
})

ownerRouter.patch("/coupons/:id", async (req, res) => {
  const ctx = req.authCtx!
  const id = String(req.params.id ?? "").trim()
  const parsed = z.object({ active: z.boolean() }).strict().safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid update." })
    return
  }
  const { rows } = await getPool().query(
    `UPDATE "coupons" SET "active" = $2, "updated_at" = now() WHERE "id" = $1 RETURNING *`,
    [id, parsed.data.active]
  )
  if (!rows[0]) {
    res.status(404).json({ error: "Coupon not found." })
    return
  }
  await recordAuditLog({
    actorUserId: ctx.user.id,
    targetId: id,
    eventType: "owner.coupon_toggled",
    metadata: { active: parsed.data.active },
  })
  res.json({ coupon: rows[0] })
})
