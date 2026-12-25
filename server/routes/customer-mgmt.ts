import { Router } from "express"
import { z } from "zod"
import { config } from "../config.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import { generateId, getClientIp, getUserAgent, randomToken, recordAuditLog, sha256Hex } from "../lib/security.ts"
import { requireOnboardingComplete, requireOwner, requireRecentAuth } from "../middleware/auth.ts"
import { parsePagination, pgRateLimit, redactSensitive } from "../middleware/security.ts"
import { enqueueNotification } from "../notifications/outbox.ts"

export const adminCustomerMgmtRouter = Router()
adminCustomerMgmtRouter.use(requireOnboardingComplete, requireOwner)

const notifSendLimiter = pgRateLimit({ name: "admin_cust_notif", windowSeconds: 60, max: 20 })

function csvEsc(val: unknown): string {
  const s = String(val ?? "")
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s
  return `"${safe.replace(/"/g, '""')}"`
}

async function countActiveOwners(): Promise<number> {
  const { rows } = await getPool().query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt FROM "user" WHERE "role" = 'owner' AND "suspended_at" IS NULL`
  )
  return Number(rows[0]?.cnt ?? 0)
}

export async function createInAppNotification(params: {
  userId: string
  category: "support" | "billing" | "security" | "service" | "announcement" | "maintenance" | "account"
  title: string
  body: string
  href?: string
}): Promise<void> {
  try {
    await getPool().query(
      `INSERT INTO "in_app_notifications" ("id","user_id","category","title","body","href") VALUES ($1,$2,$3,$4,$5,$6)`,
      [generateId(), params.userId, params.category, params.title.slice(0, 140), params.body.slice(0, 500), params.href ?? "/dashboard"]
    )
  } catch (err) {
    console.error("[notif] Failed to insert in-app notification:", (err as Error).message)
  }
}

export async function getUserRestrictions(userId: string): Promise<{
  blockPurchases: boolean
  blockCoupons: boolean
  blockHourlyLab: boolean
  blockUpgrades: boolean
  blockTickets: boolean
  requireExtraVerification: boolean
  disableLogin: boolean
  requirePasswordReset: boolean
  restrictBillingEdits: boolean
  reason: string
  customerMessage: string
}> {
  const { rows } = await getPool().query(
    `SELECT * FROM "account_restrictions" WHERE "user_id" = $1 AND ("expires_at" IS NULL OR "expires_at" > now()) LIMIT 1`,
    [userId]
  )
  const r = rows[0]
  return {
    blockPurchases: Boolean(r?.block_purchases),
    blockCoupons: Boolean(r?.block_coupons),
    blockHourlyLab: Boolean(r?.block_hourly_lab),
    blockUpgrades: Boolean(r?.block_upgrades),
    blockTickets: Boolean(r?.block_tickets),
    requireExtraVerification: Boolean(r?.require_extra_verification),
    disableLogin: Boolean(r?.disable_login),
    requirePasswordReset: Boolean(r?.require_password_reset),
    restrictBillingEdits: Boolean(r?.restrict_billing_edits),
    reason: String(r?.reason ?? ""),
    customerMessage: String(r?.customer_message ?? ""),
  }
}

// ---------- 1. CUSTOMER DASHBOARD, SEARCH, KPIS & EXPORT ----------

adminCustomerMgmtRouter.get("/customers", async (req, res) => {
  const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 25, 100)
  const q = typeof req.query.q === "string" ? req.query.q.trim() : ""
  const filter = typeof req.query.status === "string" ? req.query.status.trim() : ""
  const sortKey = typeof req.query.sort === "string" ? req.query.sort.trim() : "createdAt"
  const dir = req.query.dir === "asc" ? "ASC" : "DESC"

  const sortColMap: Record<string, string> = {
    createdAt: `u."createdAt"`,
    email: `u."email"`,
    name: `u."name"`,
    spending: `lifetime_spent_paise`,
    services: `service_count`,
    lastLogin: `u."last_login_at"`,
  }
  const orderBy = sortColMap[sortKey] ?? `u."createdAt"`

  const conds: string[] = []
  const params: unknown[] = []
  if (q) {
    params.push(`%${q}%`)
    const idx = params.length
    conds.push(`(
      u."id" ILIKE $${idx} OR COALESCE(u."customer_code",'') ILIKE $${idx} OR
      u."email" ILIKE $${idx} OR u."name" ILIKE $${idx} OR COALESCE(u."username",'') ILIKE $${idx} OR
      COALESCE(dp."username",'') ILIKE $${idx} OR COALESCE(dp."discord_user_id",'') ILIKE $${idx} OR
      EXISTS (SELECT 1 FROM "pterodactyl_accounts" pa WHERE pa."user_id" = u."id" AND pa."pterodactyl_user_id"::text ILIKE $${idx}) OR
      EXISTS (SELECT 1 FROM "invoices" inv WHERE inv."user_id" = u."id" AND inv."invoice_number" ILIKE $${idx}) OR
      EXISTS (SELECT 1 FROM "services" sv WHERE sv."user_id" = u."id" AND (sv."id" ILIKE $${idx} OR COALESCE(sv."service_name",'') ILIKE $${idx}))
    )`)
  }
  if (filter === "suspended") conds.push(`u."suspended_at" IS NOT NULL`)
  if (filter === "active") conds.push(`u."suspended_at" IS NULL`)
  if (filter === "verified") conds.push(`u."emailVerified" = true`)
  if (filter === "unverified") conds.push(`u."emailVerified" = false`)
  if (filter === "mfa") conds.push(`u."twoFactorEnabled" = true`)
  if (filter === "discord") conds.push(`dp."discord_user_id" IS NOT NULL`)
  if (filter === "owner") conds.push(`u."role" = 'owner'`)
  if (filter === "customer") conds.push(`u."role" = 'customer'`)
  if (filter === "deletion") conds.push(`u."deletion_requested_at" IS NOT NULL`)

  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : ""
  const pool = getPool()

  const [{ rows }, { rows: cnt }, { rows: kpis }] = await Promise.all([
    pool.query(
      `SELECT u."id", u."customer_code", u."name", u."username", u."email", u."image", u."role",
              u."emailVerified", u."twoFactorEnabled", u."suspended_at", u."suspended_reason",
              u."force_password_reset", u."login_locked_until", u."last_login_at",
              u."deletion_requested_at", u."createdAt",
              dp."username" AS discord_username, dp."discord_user_id", dp."guild_membership_status",
              (SELECT count(*)::int FROM "services" s WHERE s."user_id" = u."id" AND s."status" = 'active') AS service_count,
              (SELECT count(*)::int FROM "invoices" i WHERE i."user_id" = u."id") AS invoice_count,
              (SELECT COALESCE(SUM(p."amount_paise"),0)::bigint FROM "payments" p WHERE p."user_id" = u."id" AND p."status" = 'success' AND p."environment" = 'production') AS lifetime_spent_paise,
              (SELECT COALESCE(SUM(i."amount_due_paise"),0)::bigint FROM "invoices" i WHERE i."user_id" = u."id" AND i."status" = 'awaiting_payment') AS outstanding_paise,
              EXISTS (SELECT 1 FROM "pterodactyl_accounts" pa WHERE pa."user_id" = u."id") AS ptero_linked
       FROM "user" u
       LEFT JOIN "discord_profiles" dp ON dp."user_id" = u."id"
       ${where}
       ORDER BY ${orderBy} ${dir} NULLS LAST
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
    pool.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM "user" u LEFT JOIN "discord_profiles" dp ON dp."user_id" = u."id" ${where}`,
      params
    ),
    pool.query(`
      SELECT
        count(*)::int AS total_customers,
        count(*) FILTER (WHERE "suspended_at" IS NULL)::int AS active_customers,
        count(*) FILTER (WHERE "suspended_at" IS NOT NULL)::int AS suspended_customers,
        count(*) FILTER (WHERE "createdAt" >= date_trunc('day', now()))::int AS new_today,
        count(*) FILTER (WHERE "createdAt" >= date_trunc('month', now()))::int AS new_this_month,
        count(*) FILTER (WHERE "emailVerified" = true)::int AS verified_customers,
        count(*) FILTER (WHERE "emailVerified" = false)::int AS unverified_customers,
        count(*) FILTER (WHERE "twoFactorEnabled" = true)::int AS mfa_enabled,
        (SELECT count(*)::int FROM "discord_profiles") AS discord_linked,
        (SELECT count(*)::int FROM "pterodactyl_accounts") AS ptero_linked,
        (SELECT count(DISTINCT "user_id")::int FROM "services" WHERE "status" = 'active') AS with_active_services,
        (SELECT count(DISTINCT "user_id")::int FROM "invoices" WHERE "status" = 'awaiting_payment' AND "due_at" < now()) AS with_overdue_invoices,
        (SELECT count(DISTINCT "user_id")::int FROM "support_tickets" WHERE "status" NOT IN ('closed','archived','resolved')) AS with_open_tickets,
        (SELECT count(*)::int FROM "account_deletion_requests" WHERE "status" IN ('pending','scheduled')) AS pending_deletions
      FROM "user"
    `),
  ])

  res.json({
    items: rows.map((r) => ({
      ...r,
      lifetime_spent_paise: Number(r.lifetime_spent_paise ?? 0),
      outstanding_paise: Number(r.outstanding_paise ?? 0),
    })),
    kpis: kpis[0] ?? {},
    page,
    limit,
    total: Number(cnt[0]?.total ?? 0),
  })
})

adminCustomerMgmtRouter.get("/customers/export.csv", async (req, res) => {
  const { rows } = await getPool().query(
    `SELECT u."customer_code", u."id", u."name", u."email", u."role", u."emailVerified",
            u."twoFactorEnabled", u."suspended_at", dp."username" AS discord_username, u."createdAt"
     FROM "user" u LEFT JOIN "discord_profiles" dp ON dp."user_id" = u."id"
     ORDER BY u."createdAt" DESC LIMIT 2000`
  )
  await recordAuditLog({
    actorUserId: req.authCtx!.user.id,
    eventType: "admin.customers_exported",
    requestId: req.requestId,
    metadata: { rows: rows.length },
  })
  const header = "CustomerCode,ID,Name,Email,Role,EmailVerified,MFA,Suspended,Discord,CreatedAt"
  const lines = rows.map((r) =>
    [r.customer_code, r.id, r.name, r.email, r.role, r.emailVerified, r.twoFactorEnabled, r.suspended_at ? "yes" : "no", r.discord_username, new Date(r.createdAt).toISOString()]
      .map(csvEsc)
      .join(",")
  )
  res.setHeader("Content-Type", "text/csv; charset=utf-8")
  res.setHeader("Content-Disposition", `attachment; filename="hypebite-customers-${new Date().toISOString().slice(0, 10)}.csv"`)
  res.send([header, ...lines].join("\n"))
})

// ---------- 2. MANUAL CUSTOMER CREATION (SECURE INVITATION, NEVER OWNER-KNOWN PASSWORD) ----------

adminCustomerMgmtRouter.post("/customers", async (req, res) => {
  const ctx = req.authCtx!
  const parsed = z.object({
    firstName: z.string().trim().min(1).max(60),
    lastName: z.string().trim().max(60).default(""),
    email: z.string().trim().email().max(180),
    username: z.string().trim().min(2).max(40).regex(/^[a-zA-Z0-9._-]+$/).optional(),
    phone: z.string().trim().max(32).default(""),
    country: z.string().trim().max(60).default("India"),
    state: z.string().trim().max(60).default(""),
    city: z.string().trim().max(60).default(""),
    postalCode: z.string().trim().max(24).default(""),
    addressLine1: z.string().trim().max(180).default(""),
    companyName: z.string().trim().max(120).default(""),
    taxId: z.string().trim().max(64).default(""),
    language: z.string().trim().max(16).default("en"),
    notes: z.string().trim().max(1000).default(""),
    welcomeMessage: z.string().trim().max(400).default(""),
    sendEmail: z.boolean().default(true),
  }).strict().safeParse(req.body)

  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid customer payload." })
    return
  }

  const d = parsed.data
  const email = d.email.toLowerCase()
  const pool = getPool()

  const existing = await pool.query(`SELECT "id" FROM "user" WHERE lower("email") = $1 LIMIT 1`, [email])
  if (existing.rows[0]) {
    res.status(409).json({ error: "An account with this email already exists.", code: "EMAIL_EXISTS" })
    return
  }

  const token = randomToken(32)
  const tokenHash = sha256Hex(token)
  const inviteId = generateId()
  const fullName = [d.firstName, d.lastName].filter(Boolean).join(" ")
  const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000)

  await pool.query(
    `INSERT INTO "account_invitations" ("id","email","name","role","token_hash","status","invited_by_user_id","expires_at")
     VALUES ($1,$2,$3,'customer',$4,'pending',$5,$6)`,
    [inviteId, email, fullName, tokenHash, ctx.user.id, expiresAt]
  )

  if (d.sendEmail) {
    const setupUrl = `${config.canonicalAppUrl}/auth?invite=${encodeURIComponent(token)}&email=${encodeURIComponent(email)}`
    await enqueueNotification({
      idempotencyKey: `account:invite:${inviteId}`,
      domain: "auth",
      eventType: "auth.email_verification",
      channel: "email",
      recipientAddress: email,
      payload: {
        subject: "Finish setting up your HypeBite account",
        title: "You're invited to HypeBite",
        message: d.welcomeMessage || "An administrator created an invitation for your HypeBite account. Use the secure link below to set your password and complete onboarding.",
        url: setupUrl,
        ctaLabel: "Activate account",
        expiresAt: expiresAt.toISOString(),
      },
    })
  }

  await recordAuditLog({
    actorUserId: ctx.user.id,
    targetId: inviteId,
    eventType: "owner.customer_invited",
    requestId: req.requestId,
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
    metadata: { email, fullName, sendEmail: d.sendEmail },
  })

  res.status(201).json({
    ok: true,
    invitation: { id: inviteId, email, name: fullName, role: "customer", status: "pending", expiresAt },
    note: "Secure single-use activation link queued. No plaintext password was created or shared.",
  })
})

// ---------- 3. FULL CUSTOMER PROFILE, EDIT, SECURITY, RESTRICTIONS, SUSPENSION, NOTES, GRANTS ----------

adminCustomerMgmtRouter.get("/customers/:id", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const pool = getPool()
  const { rows: uRows } = await pool.query(
    `SELECT u."id", u."customer_code", u."name", u."username", u."email", u."image", u."role",
            u."emailVerified", u."twoFactorEnabled", u."suspended_at", u."suspended_reason",
            u."force_password_reset", u."login_locked_until", u."last_login_at",
            u."deletion_requested_at", u."deletion_scheduled_for", u."createdAt",
            dp."discord_user_id", dp."username" AS discord_username, dp."global_name" AS discord_global_name,
            dp."guild_membership_status", dp."welcome_dm_status", dp."linked_at" AS discord_linked_at
     FROM "user" u LEFT JOIN "discord_profiles" dp ON dp."user_id" = u."id"
     WHERE u."id" = $1 OR u."customer_code" = $1 LIMIT 1`,
    [id]
  )
  if (!uRows[0]) { res.status(404).json({ error: "Customer not found." }); return }
  const uid = String(uRows[0].id)

  const [profile, restrictions, services, invoices, payments, tickets, sessions, activity, notes, pteroAcc, deletions] = await Promise.all([
    pool.query(`SELECT * FROM "user_profiles" WHERE "user_id" = $1 LIMIT 1`, [uid]),
    pool.query(`SELECT * FROM "account_restrictions" WHERE "user_id" = $1 LIMIT 1`, [uid]),
    pool.query(`SELECT * FROM "services" WHERE "user_id" = $1 ORDER BY "created_at" DESC LIMIT 40`, [uid]),
    pool.query(`SELECT * FROM "invoices" WHERE "user_id" = $1 ORDER BY "created_at" DESC LIMIT 40`, [uid]),
    pool.query(`SELECT "id","provider_payment_id","environment","amount_paise","status","payment_method","paid_at","created_at" FROM "payments" WHERE "user_id" = $1 ORDER BY "created_at" DESC LIMIT 40`, [uid]),
    pool.query(`SELECT "id","ticket_number","subject","department","status","priority","created_at","last_reply_at" FROM "support_tickets" WHERE "user_id" = $1 ORDER BY "last_reply_at" DESC LIMIT 30`, [uid]),
    pool.query(`SELECT "id","ipAddress","userAgent","authMethod","mfaVerified","expiresAt","createdAt","updatedAt" FROM "session" WHERE "userId" = $1 AND "expiresAt" > now() ORDER BY "updatedAt" DESC LIMIT 30`, [uid]),
    pool.query(`SELECT "id","category","severity","event_type","reason","metadata","created_at" FROM "security_audit_logs" WHERE "user_id" = $1 OR "target_id" = $1 ORDER BY "created_at" DESC LIMIT 40`, [uid]),
    pool.query(`SELECT n.*, u."email" AS author_email FROM "customer_internal_notes" n LEFT JOIN "user" u ON u."id" = n."author_user_id" WHERE n."user_id" = $1 ORDER BY n."pinned" DESC, n."created_at" DESC`, [uid]),
    pool.query(`SELECT "pterodactyl_user_id","pterodactyl_username","pterodactyl_email","linked_via","created_at" FROM "pterodactyl_accounts" WHERE "user_id" = $1 LIMIT 1`, [uid]),
    pool.query(`SELECT * FROM "account_deletion_requests" WHERE "user_id" = $1 ORDER BY "requested_at" DESC LIMIT 5`, [uid]),
  ])

  const lifetimeSpentPaise = payments.rows
    .filter((p) => p.status === "success" && p.environment === "production")
    .reduce((a, p) => a + Number(p.amount_paise ?? 0), 0)
  const outstandingPaise = invoices.rows
    .filter((i) => i.status === "awaiting_payment")
    .reduce((a, i) => a + Number(i.amount_due_paise ?? 0), 0)

  res.json({
    customer: { ...uRows[0], lifetimeSpentPaise, outstandingPaise },
    profile: profile.rows[0] ?? null,
    restrictions: restrictions.rows[0] ?? null,
    pterodactylAccount: pteroAcc.rows[0] ?? null,
    services: services.rows,
    invoices: invoices.rows,
    payments: payments.rows,
    tickets: tickets.rows,
    sessions: sessions.rows,
    activity: activity.rows.map((r) => ({ ...r, metadata: redactSensitive(r.metadata) })),
    notes: notes.rows,
    deletionRequests: deletions.rows,
  })
})

adminCustomerMgmtRouter.patch("/customers/:id/profile", async (req, res) => {
  const uid = String(req.params.id ?? "").trim()
  const parsed = z.object({
    name: z.string().trim().min(1).max(120).optional(),
    firstName: z.string().trim().max(60).optional(),
    lastName: z.string().trim().max(60).optional(),
    phoneNumber: z.string().trim().max(32).optional(),
    companyName: z.string().trim().max(120).optional(),
    taxId: z.string().trim().max(64).optional(),
    addressLine1: z.string().trim().max(180).optional(),
    city: z.string().trim().max(60).optional(),
    stateRegion: z.string().trim().max(60).optional(),
    postalCode: z.string().trim().max(24).optional(),
    country: z.string().trim().max(60).optional(),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid profile update." }); return }
  const d = parsed.data
  await withTransaction(async (client) => {
    if (d.name) {
      await client.query(`UPDATE "user" SET "name" = $2, "updatedAt" = now() WHERE "id" = $1`, [uid, d.name])
    }
    await client.query(
      `INSERT INTO "user_profiles" ("user_id","first_name","last_name","phone_number","company_name","tax_id","address_line1","city","state_region","postal_code","country","updated_at")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now())
       ON CONFLICT ("user_id") DO UPDATE SET
         "first_name"=COALESCE(EXCLUDED."first_name","user_profiles"."first_name"),
         "last_name"=COALESCE(EXCLUDED."last_name","user_profiles"."last_name"),
         "phone_number"=COALESCE(EXCLUDED."phone_number","user_profiles"."phone_number"),
         "company_name"=COALESCE(EXCLUDED."company_name","user_profiles"."company_name"),
         "tax_id"=COALESCE(EXCLUDED."tax_id","user_profiles"."tax_id"),
         "address_line1"=COALESCE(EXCLUDED."address_line1","user_profiles"."address_line1"),
         "city"=COALESCE(EXCLUDED."city","user_profiles"."city"),
         "state_region"=COALESCE(EXCLUDED."state_region","user_profiles"."state_region"),
         "postal_code"=COALESCE(EXCLUDED."postal_code","user_profiles"."postal_code"),
         "country"=COALESCE(EXCLUDED."country","user_profiles"."country"),
         "updated_at"=now()`,
      [uid, d.firstName ?? "", d.lastName ?? "", d.phoneNumber ?? "", d.companyName ?? "", d.taxId ?? "", d.addressLine1 ?? "", d.city ?? "", d.stateRegion ?? "", d.postalCode ?? "", d.country ?? "India"]
    )
  })
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, targetId: uid, eventType: "owner.customer_profile_updated", requestId: req.requestId })
  res.json({ ok: true })
})

adminCustomerMgmtRouter.post("/customers/:id/password-reset", async (req, res) => {
  const uid = String(req.params.id ?? "").trim()
  const { rows } = await getPool().query<{ id: string; email: string; name: string }>(
    `SELECT "id","email","name" FROM "user" WHERE "id" = $1 LIMIT 1`,
    [uid]
  )
  if (!rows[0]) { res.status(404).json({ error: "Customer not found." }); return }
  const token = randomToken(32)
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000)
  await getPool().query(
    `DELETE FROM "verification" WHERE "identifier" LIKE $1`,
    [`reset-password:%`]
  ).catch(() => {})
  await getPool().query(
    `INSERT INTO "verification" ("id","identifier","value","expiresAt","createdAt","updatedAt")
     VALUES ($1,$2,$3,$4,now(),now())`,
    [generateId(), `owner-reset:${rows[0].id}`, sha256Hex(token), expiresAt]
  )
  await getPool().query(`UPDATE "user" SET "force_password_reset" = true WHERE "id" = $1`, [uid])
  const resetUrl = `${config.canonicalAppUrl}/forgot-password?email=${encodeURIComponent(rows[0].email)}`
  await enqueueNotification({
    idempotencyKey: `auth:owner_reset:${uid}:${Math.floor(Date.now() / 60000)}`,
    domain: "auth",
    eventType: "auth.password_reset",
    channel: "email",
    recipientAddress: rows[0].email,
    payload: {
      subject: "Reset your HypeBite password",
      title: "Password reset requested",
      message: "An administrator requested a password reset for your HypeBite account. Request a fresh link on the reset page below to set a new password.",
      url: resetUrl,
      ctaLabel: "Reset password",
      expiresAt: expiresAt.toISOString(),
    },
  })
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, targetId: uid, eventType: "owner.customer_password_reset_initiated", requestId: req.requestId })
  res.json({ ok: true, message: "Password reset email queued. Token was not exposed." })
})

adminCustomerMgmtRouter.post("/customers/:id/sessions/revoke", async (req, res) => {
  const uid = String(req.params.id ?? "").trim()
  const { rowCount } = await getPool().query(`DELETE FROM "session" WHERE "userId" = $1`, [uid])
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, targetId: uid, eventType: "owner.customer_sessions_revoked", metadata: { revoked: rowCount ?? 0 } })
  res.json({ ok: true, revoked: rowCount ?? 0 })
})

adminCustomerMgmtRouter.get("/customers/:id/restrictions", async (req, res) => {
  const uid = String(req.params.id ?? "").trim()
  res.json({ restrictions: await getUserRestrictions(uid) })
})

adminCustomerMgmtRouter.put("/customers/:id/restrictions", async (req, res) => {
  const uid = String(req.params.id ?? "").trim()
  const parsed = z.object({
    blockPurchases: z.boolean().default(false),
    blockCoupons: z.boolean().default(false),
    blockHourlyLab: z.boolean().default(false),
    blockUpgrades: z.boolean().default(false),
    blockTickets: z.boolean().default(false),
    requireExtraVerification: z.boolean().default(false),
    disableLogin: z.boolean().default(false),
    requirePasswordReset: z.boolean().default(false),
    restrictBillingEdits: z.boolean().default(false),
    reason: z.string().trim().max(300).default(""),
    customerMessage: z.string().trim().max(300).default(""),
    expiresAt: z.string().datetime().optional().nullable(),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Invalid restrictions payload." }); return }
  const d = parsed.data
  const { rows } = await getPool().query(
    `INSERT INTO "account_restrictions" (
       "user_id","block_purchases","block_coupons","block_hourly_lab","block_upgrades",
       "block_tickets","require_extra_verification","disable_login","require_password_reset",
       "restrict_billing_edits","reason","customer_message","expires_at","updated_by_user_id","updated_at"
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,now())
     ON CONFLICT ("user_id") DO UPDATE SET
       "block_purchases"=EXCLUDED."block_purchases","block_coupons"=EXCLUDED."block_coupons",
       "block_hourly_lab"=EXCLUDED."block_hourly_lab","block_upgrades"=EXCLUDED."block_upgrades",
       "block_tickets"=EXCLUDED."block_tickets","require_extra_verification"=EXCLUDED."require_extra_verification",
       "disable_login"=EXCLUDED."disable_login","require_password_reset"=EXCLUDED."require_password_reset",
       "restrict_billing_edits"=EXCLUDED."restrict_billing_edits","reason"=EXCLUDED."reason",
       "customer_message"=EXCLUDED."customer_message","expires_at"=EXCLUDED."expires_at",
       "updated_by_user_id"=EXCLUDED."updated_by_user_id","updated_at"=now()
     RETURNING *`,
    [
      uid, d.blockPurchases, d.blockCoupons, d.blockHourlyLab, d.blockUpgrades,
      d.blockTickets, d.requireExtraVerification, d.disableLogin, d.requirePasswordReset,
      d.restrictBillingEdits, d.reason, d.customerMessage, d.expiresAt ?? null, req.authCtx!.user.id,
    ]
  )
  if (d.disableLogin) {
    await getPool().query(`DELETE FROM "session" WHERE "userId" = $1`, [uid])
  }
  await createInAppNotification({
    userId: uid,
    category: "account",
    title: "Account restrictions updated",
    body: d.customerMessage || "Some actions on your account have been updated. Contact support for help.",
    href: "/dashboard/tickets",
  })
  await recordAuditLog({
    actorUserId: req.authCtx!.user.id,
    targetId: uid,
    reason: d.reason || "Restrictions updated",
    eventType: "owner.customer_restrictions_updated",
    metadata: { blockPurchases: d.blockPurchases, blockTickets: d.blockTickets, disableLogin: d.disableLogin },
  })
  res.json({ ok: true, restrictions: rows[0] })
})

adminCustomerMgmtRouter.post("/customers/:id/suspend", async (req, res) => {
  const uid = String(req.params.id ?? "").trim()
  const reason = typeof (req.body as { reason?: string })?.reason === "string" && (req.body as { reason: string }).reason.trim()
    ? (req.body as { reason: string }).reason.trim().slice(0, 300)
    : "Administrative suspension"
  const { rows: target } = await getPool().query<{ role: string; suspended_at: Date | null }>(
    `SELECT "role","suspended_at" FROM "user" WHERE "id" = $1 LIMIT 1`,
    [uid]
  )
  if (!target[0]) { res.status(404).json({ error: "Customer not found." }); return }
  if (target[0].role === "owner" && !target[0].suspended_at && (await countActiveOwners()) <= 1) {
    res.status(409).json({ error: "Cannot suspend the last active Owner.", code: "LAST_OWNER" })
    return
  }
  await withTransaction(async (client) => {
    await client.query(`UPDATE "user" SET "suspended_at" = now(), "suspended_reason" = $2, "updatedAt" = now() WHERE "id" = $1`, [uid, reason])
    await client.query(`DELETE FROM "session" WHERE "userId" = $1`, [uid])
  })
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, targetId: uid, reason, eventType: "owner.customer_suspended" })
  res.json({ ok: true, suspended: true, reason })
})

adminCustomerMgmtRouter.post("/customers/:id/restore", async (req, res) => {
  const uid = String(req.params.id ?? "").trim()
  const reason = typeof (req.body as { reason?: string })?.reason === "string" && (req.body as { reason: string }).reason.trim()
    ? (req.body as { reason: string }).reason.trim().slice(0, 300)
    : "Administrative restore"
  const { rowCount } = await getPool().query(
    `UPDATE "user" SET "suspended_at" = NULL, "suspended_reason" = NULL, "updatedAt" = now() WHERE "id" = $1`,
    [uid]
  )
  if (!rowCount) { res.status(404).json({ error: "Customer not found." }); return }
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, targetId: uid, reason, eventType: "owner.customer_restored" })
  res.json({ ok: true, suspended: false })
})

adminCustomerMgmtRouter.post("/customers/:id/notes", async (req, res) => {
  const userId = String(req.params.id ?? "").trim()
  const parsed = z.object({
    note: z.string().trim().min(2).max(2000),
    category: z.enum(["general", "billing", "technical", "security", "followup", "service", "dispute"]).default("general"),
    pinned: z.boolean().default(false),
    linkedTicketId: z.string().trim().max(100).optional().nullable(),
    linkedInvoiceId: z.string().trim().max(100).optional().nullable(),
    linkedServiceId: z.string().trim().max(100).optional().nullable(),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Enter a note (2-2000 chars)." }); return }
  const d = parsed.data
  const { rows } = await getPool().query(
    `INSERT INTO "customer_internal_notes" ("id","user_id","author_user_id","note","category","pinned","linked_ticket_id","linked_invoice_id","linked_service_id")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [generateId(), userId, req.authCtx!.user.id, d.note, d.category, d.pinned, d.linkedTicketId ?? null, d.linkedInvoiceId ?? null, d.linkedServiceId ?? null]
  )
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, targetId: userId, eventType: "admin.customer_note_added", metadata: { category: d.category, pinned: d.pinned } })
  res.status(201).json({ note: rows[0] })
})

adminCustomerMgmtRouter.patch("/customers/:id/notes/:noteId", async (req, res) => {
  const { id: userId, noteId } = req.params
  const parsed = z.object({
    note: z.string().trim().min(2).max(2000).optional(),
    pinned: z.boolean().optional(),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Invalid note update." }); return }
  const { rows: prev } = await getPool().query(`SELECT * FROM "customer_internal_notes" WHERE "id" = $1 AND "user_id" = $2`, [noteId, userId])
  if (!prev[0]) { res.status(404).json({ error: "Note not found." }); return }
  const revisions = Array.isArray(prev[0].revisions_json) ? [...prev[0].revisions_json] : []
  if (parsed.data.note && parsed.data.note !== prev[0].note) {
    revisions.push({ previousNote: prev[0].note, editedAt: new Date().toISOString(), by: req.authCtx!.user.email })
  }
  const { rows } = await getPool().query(
    `UPDATE "customer_internal_notes" SET "note"=COALESCE($3,"note"), "pinned"=COALESCE($4,"pinned"), "revisions_json"=$5::jsonb, "updated_at"=now()
     WHERE "id"=$1 AND "user_id"=$2 RETURNING *`,
    [noteId, userId, parsed.data.note ?? null, parsed.data.pinned ?? null, JSON.stringify(revisions)]
  )
  res.json({ note: rows[0] })
})

adminCustomerMgmtRouter.post("/customers/:id/notifications", notifSendLimiter, async (req, res) => {
  const uid = String(req.params.id ?? "").trim()
  const parsed = z.object({
    channel: z.enum(["email", "discord_dm", "in_app", "all"]).default("in_app"),
    subject: z.string().trim().min(2).max(140),
    message: z.string().trim().min(4).max(1500),
    href: z.string().trim().max(200).default("/dashboard"),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Invalid notification payload." }); return }
  const d = parsed.data
  const { rows } = await getPool().query(
    `SELECT u."id", u."email", dp."discord_user_id" FROM "user" u LEFT JOIN "discord_profiles" dp ON dp."user_id" = u."id" WHERE u."id" = $1`,
    [uid]
  )
  if (!rows[0]) { res.status(404).json({ error: "Customer not found." }); return }
  const u = rows[0]
  if (d.channel === "in_app" || d.channel === "all") {
    await createInAppNotification({ userId: uid, category: "account", title: d.subject, body: d.message, href: d.href })
  }
  if (d.channel === "email" || d.channel === "all") {
    await enqueueNotification({
      idempotencyKey: `owner:msg:email:${uid}:${generateId()}`,
      domain: "auth",
      eventType: "account.security_alert",
      channel: "email",
      recipientAddress: u.email,
      payload: { subject: d.subject, title: d.subject, message: d.message, url: `${config.canonicalAppUrl}${d.href.startsWith("/") ? d.href : "/dashboard"}` },
    })
  }
  if ((d.channel === "discord_dm" || d.channel === "all") && u.discord_user_id) {
    await enqueueNotification({
      idempotencyKey: `owner:msg:dm:${uid}:${generateId()}`,
      domain: "auth",
      eventType: "account.security_alert",
      channel: "discord_dm",
      recipientAddress: u.discord_user_id,
      payload: { title: d.subject, message: d.message, url: `${config.canonicalAppUrl}${d.href.startsWith("/") ? d.href : "/dashboard"}` },
    })
  }
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, targetId: uid, eventType: "owner.customer_notification_sent", metadata: { channel: d.channel, subject: d.subject } })
  res.json({ ok: true })
})

adminCustomerMgmtRouter.post("/customers/:id/grants", async (req, res) => {
  const uid = String(req.params.id ?? "").trim()
  const parsed = z.object({
    name: z.string().trim().min(2).max(100),
    planId: z.string().trim().min(2).max(80).default("mc-budget-pluto"),
    productKind: z.string().trim().default("minecraft"),
    location: z.string().trim().default("Delhi"),
    durationDays: z.number().int().min(1).max(365).default(30),
    reason: z.string().trim().min(3).max(240),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid grant." }); return }
  const d = parsed.data
  const svcId = generateId()
  const expiresAt = new Date(Date.now() + d.durationDays * 86_400_000)
  const { rows } = await getPool().query(
    `INSERT INTO "services" (
       "id","user_id","service_name","product_kind","plan_id","location","status","billing_status","provisioning_status","runtime_status","renewal_at","specs_json"
     ) VALUES ($1,$2,$3,$4,$5,$6,'provisioning','complimentary','queued','offline',$7,$8::jsonb) RETURNING *`,
    [svcId, uid, d.name, d.productKind, d.planId, d.location, expiresAt, JSON.stringify({ complimentary: true, grantReason: d.reason, grantedBy: req.authCtx!.user.email })]
  )
  await createInAppNotification({
    userId: uid,
    category: "service",
    title: `Complimentary service granted: ${d.name}`,
    body: `An administrator granted ${d.name} for ${d.durationDays} days.`,
    href: "/dashboard/services",
  })
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, targetId: uid, reason: d.reason, eventType: "owner.complimentary_grant_created", metadata: { serviceId: svcId, planId: d.planId, durationDays: d.durationDays } })
  res.status(201).json({ service: rows[0] })
})

// ---------- 4. ACCOUNT DELETION REQUESTS & OWNER MANAGEMENT ----------

adminCustomerMgmtRouter.get("/deletion-requests", async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT r.*, u."email", u."name", u."customer_code"
     FROM "account_deletion_requests" r JOIN "user" u ON u."id" = r."user_id"
     ORDER BY CASE WHEN r."status" IN ('pending','scheduled') THEN 0 ELSE 1 END, r."requested_at" DESC LIMIT 50`
  )
  res.json({ items: rows })
})

adminCustomerMgmtRouter.post("/deletion-requests/:id/cancel", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const { rows } = await getPool().query(
    `UPDATE "account_deletion_requests" SET "status"='cancelled',"reviewed_by_user_id"=$2,"reviewed_at"=now() WHERE "id"=$1 RETURNING *`,
    [id, req.authCtx!.user.id]
  )
  if (!rows[0]) { res.status(404).json({ error: "Request not found." }); return }
  await getPool().query(`UPDATE "user" SET "deletion_requested_at"=NULL,"deletion_scheduled_for"=NULL WHERE "id"=$1`, [rows[0].user_id])
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, targetId: rows[0].user_id, eventType: "owner.deletion_request_cancelled" })
  res.json({ request: rows[0] })
})

adminCustomerMgmtRouter.post("/owners/invite", requireRecentAuth, async (req, res) => {
  const parsed = z.object({
    email: z.string().trim().email().max(180),
    name: z.string().trim().min(2).max(120),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Enter a valid name and email address." }); return }
  const cleanEmail = parsed.data.email.toLowerCase()
  const id = generateId()
  const token = randomToken(32)
  const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000)

  const { rows: existingUser } = await getPool().query<{ id: string; role: string }>(
    `SELECT "id","role" FROM "user" WHERE lower("email") = $1 LIMIT 1`,
    [cleanEmail]
  )
  if (existingUser[0]?.role === "owner") {
    res.status(409).json({ error: "This account is already an Owner." })
    return
  }

  await getPool().query(
    `INSERT INTO "account_invitations" ("id","email","name","role","token_hash","status","invited_by_user_id","expires_at")
     VALUES ($1,$2,$3,'owner',$4,'pending',$5,$6)`,
    [id, cleanEmail, parsed.data.name, sha256Hex(token), req.authCtx!.user.id, expiresAt]
  )

  await enqueueNotification({
    idempotencyKey: `owner:invite:${id}`,
    domain: "auth",
    eventType: "account.security_alert",
    channel: "email",
    recipientAddress: cleanEmail,
    payload: {
      subject: "You've been invited as a HypeBite Owner",
      title: "HypeBite Owner Invitation",
      message: `${req.authCtx!.user.name || "An Owner"} invited you to join HypeBite Admin as an Owner. Open your Dashboard to accept the invitation (2FA is optional; an email verification code is required for Owner login).`,
      url: `${config.canonicalAppUrl}/dashboard`,
    },
  }).catch(() => undefined)

  // Also deliver an instant in-app Dashboard/Inbox notification if the account already exists
  if (existingUser[0]?.id) {
    await createInAppNotification({
      userId: existingUser[0].id,
      category: "account",
      title: "Owner Invitation Pending",
      body: `${req.authCtx!.user.name || "An Owner"} invited you to become a HypeBite Owner. Open your Dashboard to accept or decline.`,
      href: "/dashboard",
    }).catch(() => undefined)
  }

  await recordAuditLog({ actorUserId: req.authCtx!.user.id, targetId: id, eventType: "owner.owner_invited", metadata: { email: cleanEmail } })
  res.status(201).json({ ok: true, id, email: cleanEmail, expiresAt })
})

adminCustomerMgmtRouter.post("/owners/promote", requireRecentAuth, async (req, res) => {
  const parsed = z.object({
    email: z.string().trim().email().max(180),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Valid email required." }); return }
  const cleanEmail = parsed.data.email.toLowerCase()
  const { rows } = await getPool().query<{ id: string; role: string }>(
    `SELECT "id","role" FROM "user" WHERE lower("email") = $1 LIMIT 1`,
    [cleanEmail]
  )
  if (!rows[0]) { res.status(404).json({ error: "No account found with that email." }); return }
  if (rows[0].role === "owner") { res.json({ ok: true, alreadyOwner: true }); return }
  await getPool().query(`UPDATE "user" SET "role" = 'owner', "updatedAt" = now() WHERE "id" = $1`, [rows[0].id])
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, targetId: rows[0].id, eventType: "owner.owner_promoted", metadata: { email: cleanEmail } })
  res.json({ ok: true, userId: rows[0].id })
})

adminCustomerMgmtRouter.delete("/owners/invitations/:id", requireRecentAuth, async (req, res) => {
  const invId = String(req.params.id ?? "").trim()
  await getPool().query(`DELETE FROM "account_invitations" WHERE "id" = $1 AND "status" = 'pending'`, [invId])
  res.json({ ok: true })
})

adminCustomerMgmtRouter.post("/owners/:id/demote", requireRecentAuth, async (req, res) => {
  const uid = String(req.params.id ?? "").trim()
  if ((await countActiveOwners()) <= 1) {
    res.status(409).json({ error: "Cannot demote the last active Owner.", code: "LAST_OWNER" })
    return
  }
  await getPool().query(`UPDATE "user" SET "role" = 'customer' WHERE "id" = $1 AND "role" = 'owner'`, [uid])
  await getPool().query(`DELETE FROM "session" WHERE "userId" = $1`, [uid])
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, targetId: uid, eventType: "owner.owner_demoted" })
  res.json({ ok: true })
})
