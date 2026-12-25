import { mappingLocationSQL } from "../lib/mapping-selection.ts"
import { Router } from "express"
import { z } from "zod"
import {
  computeAuthoritativeQuote,
  getOfficialCatalogBundle,
  QuoteValidationError,
} from "../catalog/authoritative.ts"
import { config } from "../config.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import { isStaffRole } from "../lib/roles.ts"
import { generateId, getClientIp, getUserAgent, recordAuditLog } from "../lib/security.ts"
import { computeOnboardingBlockers, isSessionRecent, requireAuth, requireOnboardingComplete, requireRole } from "../middleware/auth.ts"
import { parsePagination, pgRateLimit } from "../middleware/security.ts"
import { enqueueNotification } from "../notifications/outbox.ts"
import {
  computeProfileCompletion,
  loadUserProfile,
  toBillingSnapshot,
} from "./profile.ts"
import { getUserRestrictions } from "./customer-mgmt.ts"
import type { HostingLocation, InvoiceLineItem, OrderSelection } from "../../src/api/types.ts"

export const apiV1Router = Router()

const quoteLimiter = pgRateLimit({ name: "checkout_quote", windowSeconds: 60, max: 40 })
const invoiceLimiter = pgRateLimit({ name: "invoice_create", windowSeconds: 60, max: 12 })
const profileLimiter = pgRateLimit({ name: "profile_patch", windowSeconds: 60, max: 25 })

// Strict whitelists — unknown / forbidden fields (role, ownerId, userId, amount, currency, paymentStatus, provisioningStatus) are REJECTED (400).
const meProfilePatchSchema = z
  .object({
    firstName: z.string().trim().max(80).optional(),
    lastName: z.string().trim().max(80).optional(),
    phoneCountryCode: z
      .string()
      .trim()
      .regex(/^\+\d{1,4}$/, "Use a valid country code like +91.")
      .optional(),
    phoneNumber: z
      .string()
      .trim()
      .max(20)
      .refine((v) => v === "" || /^[0-9\s\-()]{6,20}$/.test(v), "Enter a valid phone number.")
      .optional(),
    companyName: z.string().trim().max(120).optional(),
    taxId: z.string().trim().max(40).optional(),
    addressLine1: z.string().trim().max(160).optional(),
    addressLine2: z.string().trim().max(160).optional(),
    city: z.string().trim().max(80).optional(),
    stateRegion: z.string().trim().max(80).optional(),
    postalCode: z
      .string()
      .trim()
      .max(20)
      .refine((v) => v === "" || /^[A-Za-z0-9\s\-]{3,20}$/.test(v), "Enter a valid postal code.")
      .optional(),
    country: z.string().trim().min(2).max(80).optional(),
  })
  .strict()

const mePreferencesPatchSchema = z
  .object({
    themePreference: z.enum(["obsidian", "porcelain", "system"]).optional(),
    language: z.enum(["en"]).optional(),
    billingContactPreference: z.enum(["account_email", "discord_and_email"]).optional(),
    notifyProductUpdates: z.boolean().optional(),
    notifySupportUpdates: z.boolean().optional(),
    notifyMarketing: z.boolean().optional(),
  })
  .strict()

const strictQuoteRequestSchema = z
  .object({
    planId: z.string().trim().min(2).max(120),
    location: z.enum(["Delhi", "Mumbai", "Noida"]),
    cycle: z.enum(["weekly", "monthly", "yearly"]).optional(),
    tier: z.enum(["budget", "standard", "premium"]).optional(),
    ramGb: z.number().int().min(1).max(128).optional(),
    hours: z.number().int().min(1).max(24).optional(),
  })
  .strict()

const strictInvoiceCreateSchema = z
  .object({
    quoteId: z.string().trim().min(4).max(100),
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
  })
  .strict()

function inferPlanKind(planId: string): "minecraft" | "hourly-lab" | "discord-bot" | "game" | "vps" | "unknown" {
  const bundle = getOfficialCatalogBundle()
  if (bundle.minecraftPlans.some((p) => p.id === planId)) return "minecraft"
  if (bundle.hourlyLabPresets.some((p) => p.id === planId) || planId.startsWith("mc-lab-")) return "hourly-lab"
  if (bundle.discordBotPlans.some((p) => p.id === planId)) return "discord-bot"
  if (bundle.games.some((g) => g.plans.some((p) => p.id === planId))) return "game"
  if (bundle.vpsPlatforms.some((v) => v.id === planId) || planId.startsWith("vps-") || planId.startsWith("vds-")) {
    return "vps"
  }
  return "unknown"
}

// ---------- PUBLIC & CATALOG ----------

// GET /api/catalog
apiV1Router.get("/catalog", (_req, res) => {
  res.json(getOfficialCatalogBundle())
})

// GET /api/catalog/plans/:planId
apiV1Router.get("/catalog/plans/:planId", (req, res) => {
  const planId = String(req.params.planId ?? "").trim()
  const bundle = getOfficialCatalogBundle()

  const mc = bundle.minecraftPlans.find((p) => p.id === planId)
  if (mc) {
    res.json({
      kind: "minecraft",
      plan: mc,
      supportedCycles: ["weekly", "monthly", "yearly"],
      locations: ["Delhi", "Mumbai", "Noida"],
      currency: "INR",
      checkoutEnabled: true,
    })
    return
  }

  const lab = bundle.hourlyLabPresets.find((p) => p.id === planId)
  if (lab) {
    res.json({
      kind: "hourly-lab",
      plan: lab,
      supportedHours: { min: 1, max: 24 },
      supportedRamGb: { min: 1, max: 128 },
      locations: ["Delhi", "Mumbai", "Noida"],
      currency: "INR",
      checkoutEnabled: true,
    })
    return
  }

  const bot = bundle.discordBotPlans.find((p) => p.id === planId)
  if (bot) {
    res.json({
      kind: "discord-bot",
      plan: bot,
      supportedCycles: ["weekly", "monthly", "yearly"],
      locations: ["Delhi", "Mumbai", "Noida"],
      currency: "INR",
      checkoutEnabled: true,
    })
    return
  }

  for (const game of bundle.games) {
    const plan = game.plans.find((p) => p.id === planId)
    if (plan) {
      res.json({
        kind: "game",
        game: { slug: game.slug, name: game.name, category: game.category },
        plan,
        supportedCycles: ["weekly", "monthly", "yearly"],
        locations: ["Delhi", "Mumbai", "Noida"],
        currency: "INR",
        checkoutEnabled: true,
      })
      return
    }
  }

  const vps = bundle.vpsPlatforms.find((v) => v.id === planId)
  if (vps) {
    res.json({
      kind: "vps",
      plan: vps,
      currency: "INR",
      checkoutEnabled: false,
      inquiryOnly: true,
      discordInviteUrl: config.discordInviteUrl,
    })
    return
  }

  res.status(404).json({ error: "Plan not found.", code: "PLAN_NOT_FOUND" })
})

// ---------- CURRENT ACCOUNT (/api/me) ----------

apiV1Router.get("/me", requireAuth, (req, res) => {
  const ctx = req.authCtx!
  const blockers = computeOnboardingBlockers(ctx)
  res.json({
    id: ctx.user.id,
    name: ctx.user.name,
    email: ctx.user.email,
    emailVerified: ctx.user.emailVerified,
    role: ctx.user.role,
    isStaff: isStaffRole(ctx.user.role),
    twoFactorEnabled: ctx.user.twoFactorEnabled,
    mfaVerified: ctx.session.mfaVerified,
    recentAuth: isSessionRecent(ctx),
    discordLinked: Boolean(ctx.discord),
    onboardingComplete: blockers.length === 0,
    onboardingBlockers: blockers,
  })
})

apiV1Router.get("/me/sessions", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const { rows } = await getPool().query(
    `SELECT "id", "createdAt", "updatedAt", "expiresAt", "ipAddress", "userAgent", "authMethod", "mfaVerified"
     FROM "session"
     WHERE "userId" = $1 AND "expiresAt" > now()
     ORDER BY "updatedAt" DESC
     LIMIT 50`,
    [ctx.user.id]
  )
  res.json({
    sessions: rows.map((s) => ({
      ...s,
      isCurrent: s.id === ctx.session.id,
    })),
  })
})

apiV1Router.delete("/me/sessions/:sessionId", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const sessionId = String(req.params.sessionId ?? "").trim()
  if (!sessionId) {
    res.status(400).json({ error: "Invalid session ID.", code: "INVALID_REQUEST" })
    return
  }

  const { rowCount } = await getPool().query(`DELETE FROM "session" WHERE "id" = $1 AND "userId" = $2`, [
    sessionId,
    ctx.user.id,
  ])
  if (!rowCount) {
    res.status(404).json({ error: "Session not found.", code: "NOT_FOUND" })
    return
  }

  await recordAuditLog({
    userId: ctx.user.id,
    eventType: "auth.session_revoked",
    requestId: req.requestId,
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
    metadata: { revokedSessionId: sessionId, self: sessionId === ctx.session.id },
  })
  res.json({ ok: true, revokedCurrent: sessionId === ctx.session.id })
})

apiV1Router.get("/me/discord", requireAuth, (req, res) => {
  const ctx = req.authCtx!
  res.json({
    linked: Boolean(ctx.discord),
    discord: ctx.discord
      ? {
          discordUserId: ctx.discord.discordUserId,
          username: ctx.discord.username,
          globalName: ctx.discord.globalName,
          avatar: ctx.discord.avatar,
          linkedAt: ctx.discord.linkedAt,
          welcomeDmStatus: ctx.discord.welcomeDmStatus,
          guildMembershipStatus: ctx.discord.guildMembershipStatus,
          guildMembershipCheckedAt: ctx.discord.guildMembershipCheckedAt,
          guildMembershipError: ctx.discord.guildMembershipError,
        }
      : null,
    inviteUrl: config.discordInviteUrl,
    guildJoinConfigured: config.discordGuildConfigured,
  })
})

// ---------- PROFILE & PREFERENCES ----------

apiV1Router.get("/me/profile", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const p = await loadUserProfile(ctx.user.id, ctx.user.name)
  res.json({
    email: ctx.user.email,
    emailVerified: ctx.user.emailVerified,
    profile: {
      firstName: p.firstName,
      lastName: p.lastName,
      phoneCountryCode: p.phoneCountryCode,
      phoneNumber: p.phoneNumber,
      companyName: p.companyName,
      taxId: p.taxId,
      addressLine1: p.addressLine1,
      addressLine2: p.addressLine2,
      city: p.city,
      stateRegion: p.stateRegion,
      postalCode: p.postalCode,
      country: p.country,
      updatedAt: p.updatedAt,
    },
    completion: computeProfileCompletion(p),
  })
})

apiV1Router.patch("/me/profile", profileLimiter, requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const parsed = meProfilePatchSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid or forbidden fields in profile update.",
      code: "VALIDATION_ERROR",
      issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    })
    return
  }

  const current = await loadUserProfile(ctx.user.id, ctx.user.name)
  const next = { ...current, ...parsed.data }

  await getPool().query(
    `INSERT INTO "user_profiles" (
       "user_id", "first_name", "last_name", "phone_country_code", "phone_number",
       "company_name", "tax_id", "address_line_1", "address_line_2", "city",
       "state_region", "postal_code", "country", "updated_at"
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,now())
     ON CONFLICT ("user_id") DO UPDATE SET
       "first_name" = EXCLUDED."first_name",
       "last_name" = EXCLUDED."last_name",
       "phone_country_code" = EXCLUDED."phone_country_code",
       "phone_number" = EXCLUDED."phone_number",
       "company_name" = EXCLUDED."company_name",
       "tax_id" = EXCLUDED."tax_id",
       "address_line_1" = EXCLUDED."address_line_1",
       "address_line_2" = EXCLUDED."address_line_2",
       "city" = EXCLUDED."city",
       "state_region" = EXCLUDED."state_region",
       "postal_code" = EXCLUDED."postal_code",
       "country" = EXCLUDED."country",
       "updated_at" = now()`,
    [
      ctx.user.id,
      next.firstName,
      next.lastName,
      next.phoneCountryCode,
      next.phoneNumber,
      next.companyName,
      next.taxId,
      next.addressLine1,
      next.addressLine2,
      next.city,
      next.stateRegion,
      next.postalCode,
      next.country,
    ]
  )

  const fullName = `${next.firstName} ${next.lastName}`.trim()
  if (fullName && fullName !== ctx.user.name) {
    await getPool().query(`UPDATE "user" SET "name" = $2, "updatedAt" = now() WHERE "id" = $1`, [
      ctx.user.id,
      fullName,
    ])
  }

  await recordAuditLog({
    userId: ctx.user.id,
    eventType: "account.profile_updated",
    requestId: req.requestId,
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
  })

  const updated = await loadUserProfile(ctx.user.id, ctx.user.name)
  res.json({
    ok: true,
    profile: {
      firstName: updated.firstName,
      lastName: updated.lastName,
      phoneCountryCode: updated.phoneCountryCode,
      phoneNumber: updated.phoneNumber,
      companyName: updated.companyName,
      taxId: updated.taxId,
      addressLine1: updated.addressLine1,
      addressLine2: updated.addressLine2,
      city: updated.city,
      stateRegion: updated.stateRegion,
      postalCode: updated.postalCode,
      country: updated.country,
      updatedAt: updated.updatedAt,
    },
    completion: computeProfileCompletion(updated),
  })
})

apiV1Router.get("/me/preferences", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const p = await loadUserProfile(ctx.user.id, ctx.user.name)
  res.json({
    themePreference: p.themePreference,
    language: p.language,
    billingContactPreference: p.billingContactPreference,
    notifyProductUpdates: p.notifyProductUpdates,
    notifySupportUpdates: p.notifySupportUpdates,
    notifyMarketing: p.notifyMarketing,
  })
})

apiV1Router.patch("/me/preferences", profileLimiter, requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const parsed = mePreferencesPatchSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid or forbidden fields in preferences update.",
      code: "VALIDATION_ERROR",
      issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    })
    return
  }

  const current = await loadUserProfile(ctx.user.id, ctx.user.name)
  const next = { ...current, ...parsed.data }

  await getPool().query(
    `INSERT INTO "user_profiles" (
       "user_id", "theme_preference", "language", "billing_contact_preference",
       "notify_product_updates", "notify_support_updates", "notify_marketing", "updated_at"
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,now())
     ON CONFLICT ("user_id") DO UPDATE SET
       "theme_preference" = EXCLUDED."theme_preference",
       "language" = EXCLUDED."language",
       "billing_contact_preference" = EXCLUDED."billing_contact_preference",
       "notify_product_updates" = EXCLUDED."notify_product_updates",
       "notify_support_updates" = EXCLUDED."notify_support_updates",
       "notify_marketing" = EXCLUDED."notify_marketing",
       "updated_at" = now()`,
    [
      ctx.user.id,
      next.themePreference,
      next.language,
      next.billingContactPreference,
      next.notifyProductUpdates,
      next.notifySupportUpdates,
      next.notifyMarketing,
    ]
  )

  await recordAuditLog({
    userId: ctx.user.id,
    eventType: "account.preferences_updated",
    requestId: req.requestId,
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
  })

  res.json({
    ok: true,
    preferences: {
      themePreference: next.themePreference,
      language: next.language,
      billingContactPreference: next.billingContactPreference,
      notifyProductUpdates: next.notifyProductUpdates,
      notifySupportUpdates: next.notifySupportUpdates,
      notifyMarketing: next.notifyMarketing,
    },
  })
})

// ---------- CHECKOUT QUOTES & INVOICES ----------

// POST /api/checkout/quote — accepts ONLY planId and supported options; persists authoritative quote in DB
apiV1Router.post("/checkout/quote", quoteLimiter, async (req, res) => {
  const parsed = strictQuoteRequestSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid quote payload. Only planId, location, and supported options are allowed.",
      code: "VALIDATION_ERROR",
      issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    })
    return
  }

  const input = parsed.data
  const kind = inferPlanKind(input.planId)
  if (kind === "unknown") {
    res.status(404).json({ error: "Plan not found.", code: "PLAN_NOT_FOUND" })
    return
  }
  if (kind === "vps") {
    res.status(400).json({
      error: "VPS and VDS orders are handled via Discord inquiry.",
      code: "INQUIRY_ONLY",
    })
    return
  }

  const selectionPayload =
    kind === "hourly-lab"
      ? {
          kind: "hourly-lab",
          planId: input.planId,
          tier: input.tier ?? "budget",
          ramGb: input.ramGb,
          hours: input.hours ?? 1,
        }
      : {
          kind,
          planId: input.planId,
          cycle: input.cycle ?? "monthly",
        }

  let computed
  try {
    computed = computeAuthoritativeQuote(selectionPayload, input.location)
  } catch (err) {
    if (err instanceof QuoteValidationError) {
      res.status(err.status).json({ error: err.message, code: err.code })
      return
    }
    throw err
  }

  const { getSessionFromRequest } = await import("../auth.ts")
  const sessionCtx = await getSessionFromRequest(req)

  await getPool().query(
    `INSERT INTO "checkout_quotes" (
       "id", "user_id", "quote_version", "product_kind", "plan_id", "service_summary",
       "location", "selection_json", "line_items_json",
       "subtotal_paise", "taxes_paise", "fees_paise", "discount_paise", "total_paise",
       "currency", "expires_at"
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,0,0,0,$11,'INR',$12)`,
    [
      computed.quote.quoteId,
      sessionCtx?.user.id ?? null,
      computed.quote.quoteVersion,
      computed.productKind,
      computed.planId,
      computed.serviceSummary,
      computed.quote.location,
      JSON.stringify(computed.canonicalSelection),
      JSON.stringify(computed.lineItems),
      computed.quote.subtotalPaise,
      computed.quote.totalPaise,
      computed.quote.expiresAt,
    ]
  )

  res.status(201).json({
    quoteId: computed.quote.quoteId,
    quoteVersion: computed.quote.quoteVersion,
    expiresAt: computed.quote.expiresAt,
    currency: "INR",
    location: computed.quote.location,
    planId: computed.planId,
    serviceSummary: computed.serviceSummary,
    lineItems: computed.lineItems,
    subtotalPaise: computed.quote.subtotalPaise,
    taxesPaise: 0,
    feesPaise: 0,
    discountPaise: 0,
    totalPaise: computed.quote.totalPaise,
  })
})

interface InvoiceDbRow {
  id: string
  invoice_number: string
  user_id: string
  idempotency_key: string
  status: string
  status_label: string
  currency: "INR"
  location: HostingLocation
  product_kind: string
  plan_id: string
  plan_name: string
  selection_json: OrderSelection
  line_items_json: InvoiceLineItem[]
  billing_snapshot_json: Record<string, unknown> | null
  subtotal_paise: number
  taxes_paise: number
  fees_paise: number
  discount_paise: number
  amount_due_paise: number
  customer_email: string
  customer_name: string
  due_at: Date
  created_at: Date
}

function formatInvoiceOut(row: InvoiceDbRow) {
  return {
    id: row.id,
    invoiceNumber: row.invoice_number,
    idempotencyKey: row.idempotency_key,
    status: row.status,
    statusLabel: row.status_label,
    currency: row.currency,
    location: row.location,
    planId: row.plan_id,
    planName: row.plan_name,
    lineItems: row.line_items_json,
    subtotalPaise: row.subtotal_paise,
    taxesPaise: row.taxes_paise,
    feesPaise: row.fees_paise,
    discountPaise: row.discount_paise,
    amountDuePaise: row.amount_due_paise,
    selection: row.selection_json,
    billingDetails: row.billing_snapshot_json ?? null,
    customerEmail: row.customer_email,
    customerName: row.customer_name,
    dueAt: new Date(row.due_at).toISOString(),
    createdAt: new Date(row.created_at).toISOString(),
  }
}

// POST /api/invoices — creates ONE unpaid invoice from a valid server-persisted quote ID + Idempotency-Key
apiV1Router.post("/invoices", invoiceLimiter, requireOnboardingComplete, async (req, res) => {
  const ctx = req.authCtx!
  const headerKey = typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"].trim() : ""

  const parsed = strictInvoiceCreateSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid invoice request. Only quoteId and idempotencyKey are accepted.",
      code: "VALIDATION_ERROR",
      issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    })
    return
  }

  const idempotencyKey = (headerKey || parsed.data.idempotencyKey || "").trim()
  if (idempotencyKey.length < 8 || idempotencyKey.length > 128) {
    res.status(400).json({
      error: "A valid Idempotency-Key header (8-128 chars) is required.",
      code: "IDEMPOTENCY_KEY_REQUIRED",
    })
    return
  }

  const restrictions = await getUserRestrictions(ctx.user.id)
  if (restrictions.blockPurchases) {
    res.status(403).json({
      error: restrictions.customerMessage || "New purchases are currently restricted on your account.",
      code: "ACCOUNT_RESTRICTED",
    })
    return
  }

  const profileSnapshot = toBillingSnapshot(await loadUserProfile(ctx.user.id, ctx.user.name))
  const ipAddress = getClientIp(req)
  const userAgent = getUserAgent(req)

  let resultInvoice: InvoiceDbRow | null = null
  let reused = false

  try {
    await withTransaction(async (client) => {
      // 1. Idempotency check FIRST inside transaction
      const dup = await client.query<InvoiceDbRow>(
        `SELECT * FROM "invoices" WHERE "user_id" = $1 AND "idempotency_key" = $2 LIMIT 1`,
        [ctx.user.id, idempotencyKey]
      )
      if (dup.rows[0]) {
        resultInvoice = dup.rows[0]
        reused = true
        return
      }

      // 2. Load & lock server-persisted quote
      const { rows: quoteRows } = await client.query<{
        id: string
        user_id: string | null
        quote_version: string
        product_kind: string
        plan_id: string
        service_summary: string
        location: HostingLocation
        selection_json: OrderSelection
        line_items_json: InvoiceLineItem[]
        subtotal_paise: number
        total_paise: number
        expires_at: Date
      }>(`SELECT * FROM "checkout_quotes" WHERE "id" = $1 FOR UPDATE`, [parsed.data.quoteId])

      const q = quoteRows[0]
      if (!q) {
        throw Object.assign(new Error("Quote not found."), { status: 404, code: "QUOTE_NOT_FOUND" })
      }
      if (q.user_id && q.user_id !== ctx.user.id) {
        throw Object.assign(new Error("Quote not found."), { status: 404, code: "QUOTE_NOT_FOUND" })
      }
      if (new Date(q.expires_at).getTime() <= Date.now()) {
        throw Object.assign(new Error("This quote has expired. Please refresh your quote."), {
          status: 410,
          code: "QUOTE_EXPIRED",
        })
      }

      // 3a. Enforce dynamic billing_locations toggles + product-level matrix overrides (server-authoritative!)
      const { rows: blRows } = await client.query<{
        id: string
        enabled: boolean
        accept_new_orders: boolean
        maintenance_mode: boolean
        public_message: string
      }>(
        `SELECT "id","enabled","accept_new_orders","maintenance_mode","public_message"
         FROM "billing_locations" WHERE lower("name") = lower($1) OR lower("slug") = lower($1) LIMIT 1`,
        [q.location]
      )
      if (blRows[0]) {
        const bl = blRows[0]
        if (!bl.enabled || !bl.accept_new_orders || bl.maintenance_mode) {
          throw Object.assign(
            new Error(bl.public_message || `${q.location} is temporarily unavailable for new orders.`),
            { status: 409, code: "LOCATION_UNAVAILABLE" }
          )
        }
        const { rows: ruleBlk } = await client.query(
          `SELECT 1 FROM "location_product_rules"
           WHERE "location_id" = $1 AND "enabled" = false AND (
             ("scope_type" = 'product' AND "scope_key" = $2) OR
             ("scope_type" = 'plan' AND "scope_key" = $3)
           ) LIMIT 1`,
          [bl.id, q.product_kind, q.plan_id]
        )
        if (ruleBlk.length > 0) {
          throw Object.assign(
            new Error(`This plan is currently unavailable in ${q.location}.`),
            { status: 409, code: "LOCATION_UNAVAILABLE" }
          )
        }
      }

      // 3. Revalidate live catalog availability, Owner sales switches & mapping availability
      const { rows: availBlocks } = await client.query<{ scope_type: string; scope_key: string }>(
        `SELECT "scope_type", "scope_key" FROM "sales_availability"
         WHERE "enabled" = false AND (
           ("scope_type" = 'location' AND "scope_key" = $1) OR
           ("scope_type" = 'product' AND "scope_key" = $2) OR
           ("scope_type" = 'plan' AND "scope_key" = $3)
         ) LIMIT 1`,
        [q.location, q.product_kind, q.plan_id]
      )
      if (availBlocks.length > 0) {
        throw Object.assign(new Error("New sales for this plan or location are temporarily paused."), {
          status: 409,
          code: "PLAN_UNAVAILABLE",
        })
      }
      const { rows: mapBlock } = await client.query<{ is_available: boolean }>(
        `SELECT bool_or(m.enabled AND m.is_available AND ${mappingLocationSQL})
         AS is_available FROM pterodactyl_plan_mappings m WHERE plan_id=$1`,
        [q.plan_id,q.location]
      )
      if (mapBlock[0] && mapBlock[0].is_available === false) {
        throw Object.assign(new Error("This plan configuration is currently unavailable for new orders."), {
          status: 409,
          code: "PLAN_UNAVAILABLE",
        })
      }

      let live
      try {
        live = computeAuthoritativeQuote(q.selection_json, q.location)
      } catch {
        throw Object.assign(new Error("Selected plan is no longer available."), {
          status: 409,
          code: "PLAN_UNAVAILABLE",
        })
      }
      if (live.quote.totalPaise !== q.total_paise || live.quote.quoteVersion !== q.quote_version) {
        throw Object.assign(
          new Error("Pricing changed since this quote was created. Request and confirm a fresh quote."),
          { status: 409, code: "QUOTE_CHANGED" }
        )
      }

      const invoiceId = generateId()
      const dueAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
      const seqRes = await client.query<{ num: string }>(`SELECT nextval('invoice_number_seq')::text AS num`)
      const invoiceNumber = `HB-${seqRes.rows[0].num}`

      const { rows: inserted } = await client.query<InvoiceDbRow>(
        `INSERT INTO "invoices" (
           "id", "invoice_number", "user_id", "idempotency_key",
           "status", "status_label", "currency", "location",
           "product_kind", "plan_id", "plan_name",
           "selection_json", "line_items_json",
           "subtotal_paise", "taxes_paise", "fees_paise", "discount_paise", "amount_due_paise",
           "customer_email", "customer_name", "billing_snapshot_json", "due_at"
         ) VALUES (
           $1,$2,$3,$4,
           'awaiting_payment','Awaiting payment','INR',$5,
           $6,$7,$8,
           $9::jsonb,$10::jsonb,
           $11,0,0,0,$12,
           $13,$14,$15::jsonb,$16
         ) RETURNING *`,
        [
          invoiceId,
          invoiceNumber,
          ctx.user.id,
          idempotencyKey,
          live.quote.location,
          live.productKind,
          live.planId,
          live.planName,
          JSON.stringify(live.canonicalSelection),
          JSON.stringify(live.lineItems),
          live.quote.subtotalPaise,
          live.quote.totalPaise,
          ctx.user.email,
          ctx.user.name,
          JSON.stringify(profileSnapshot),
          dueAt,
        ]
      )
      resultInvoice = inserted[0]

      await client.query(`UPDATE "checkout_quotes" SET "consumed_invoice_id" = $2, "user_id" = $3 WHERE "id" = $1`, [
        q.id,
        invoiceId,
        ctx.user.id,
      ])

      const notifPayload = {
        invoiceId: resultInvoice.id,
        invoiceNumber: resultInvoice.invoice_number,
        amountPaise: resultInvoice.amount_due_paise,
        amountInr: resultInvoice.amount_due_paise / 100,
        serviceName: live.serviceSummary,
        planName: live.planName,
        location: resultInvoice.location,
        dueDate: dueAt.toISOString(),
        invoiceUrl: `${config.canonicalAppUrl}/invoices/${encodeURIComponent(resultInvoice.id)}`,
        customerName: ctx.user.name,
      }

      // Same transaction: enqueue ONE email + ONE Discord DM (with blocked-DM email fallback)
      await enqueueNotification(
        {
          idempotencyKey: `billing:invoice_created:email:${resultInvoice.id}`,
          domain: "billing",
          eventType: "billing.invoice_created",
          channel: "email",
          recipientUserId: ctx.user.id,
          recipientAddress: ctx.user.email,
          payload: notifPayload,
        },
        client
      )

      if (ctx.discord) {
        await enqueueNotification(
          {
            idempotencyKey: `billing:invoice_created:discord:${resultInvoice.id}`,
            domain: "billing",
            eventType: "billing.invoice_created",
            channel: "discord_dm",
            recipientUserId: ctx.user.id,
            recipientAddress: ctx.discord.discordUserId,
            fallbackEmail: ctx.user.emailVerified ? ctx.user.email : null,
            payload: notifPayload,
          },
          client
        )
      }
    })
  } catch (err) {
    const e = err as { status?: number; code?: string; message?: string }
    if (e.code === "23505") {
      const retry = await getPool().query<InvoiceDbRow>(
        `SELECT * FROM "invoices" WHERE "user_id" = $1 AND "idempotency_key" = $2 LIMIT 1`,
        [ctx.user.id, idempotencyKey]
      )
      if (retry.rows[0]) {
        res.status(200).json({ invoice: formatInvoiceOut(retry.rows[0]), reusedFromIdempotency: true })
        return
      }
    }
    if (e.status && e.code) {
      res.status(e.status).json({ error: e.message, code: e.code, requestId: req.requestId })
      return
    }
    throw err
  }

  const inv = resultInvoice!
  if (!reused) {
    await recordAuditLog({
      userId: ctx.user.id,
      eventType: "billing.invoice_created",
      requestId: req.requestId,
      ipAddress,
      userAgent,
      metadata: {
        invoiceId: inv.id,
        invoiceNumber: inv.invoice_number,
        amountDuePaise: inv.amount_due_paise,
        planId: inv.plan_id,
      },
    })
  }

  res.status(reused ? 200 : 201).json({
    invoice: formatInvoiceOut(inv),
    ...(reused ? { reusedFromIdempotency: true } : {}),
  })
})

// GET /api/invoices — paginated strictly to current user (supports ?status=unpaid|awaiting_payment|overdue|paid|cancelled|refunded)
apiV1Router.get("/invoices", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 20, 50)
  const rawStatus = typeof req.query.status === "string" ? req.query.status.trim().toLowerCase() : ""
  let statusClause = ""
  const params: unknown[] = [ctx.user.id]
  if (rawStatus === "unpaid" || rawStatus === "awaiting_payment") {
    statusClause = ` AND "status" = 'awaiting_payment'`
  } else if (rawStatus === "overdue") {
    statusClause = ` AND "status" = 'awaiting_payment' AND "due_at" < now()`
  } else if (["paid", "cancelled", "refunded", "expired"].includes(rawStatus)) {
    params.push(rawStatus)
    statusClause = ` AND "status" = $${params.length}`
  }

  const [{ rows }, { rows: countRows }] = await Promise.all([
    getPool().query<InvoiceDbRow>(
      `SELECT * FROM "invoices" WHERE "user_id" = $1${statusClause} ORDER BY "created_at" DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
    getPool().query<{ total: string }>(`SELECT count(*)::text AS total FROM "invoices" WHERE "user_id" = $1${statusClause}`, params),
  ])
  res.json({
    items: rows.map((r) => {
      const out = formatInvoiceOut(r)
      if (r.status === "awaiting_payment" && new Date(r.due_at).getTime() < Date.now()) {
        return { ...out, isOverdue: true }
      }
      return { ...out, isOverdue: false }
    }),
    page,
    limit,
    total: Number(countRows[0]?.total ?? 0),
  })
})

// GET /api/invoices/:invoiceId — strictly scoped to owning user (404 otherwise)
apiV1Router.get("/invoices/:invoiceId", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const lookup = String(req.params.invoiceId ?? "").trim()
  const { rows } = await getPool().query<InvoiceDbRow>(
    `SELECT * FROM "invoices"
     WHERE "user_id" = $1 AND ("id" = $2 OR upper("invoice_number") = upper($2))
     LIMIT 1`,
    [ctx.user.id, lookup]
  )
  if (!rows[0]) {
    res.status(404).json({ error: "Invoice not found.", code: "NOT_FOUND" })
    return
  }
  res.json(formatInvoiceOut(rows[0]))
})

// GET /api/services — paginated strictly to current user (empty state when none exist)
apiV1Router.get("/services", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 20, 50)
  const rawStatus = typeof req.query.status === "string" ? req.query.status.trim().toLowerCase() : ""
  const params: unknown[] = [ctx.user.id]
  let statusClause = ""
  if (["pending_payment", "provisioning", "active", "suspended", "terminated"].includes(rawStatus)) {
    params.push(rawStatus)
    statusClause = ` AND "status" = $${params.length}`
  }
  const [{ rows }, { rows: countRows }] = await Promise.all([
    getPool().query(
      `SELECT "id", "invoice_id", "product_kind", "plan_id", "service_name", "location", "status",
              "billing_cycle", "renewal_at", "panel_url", "specs_json", "configuration_json",
              "created_at", "updated_at"
       FROM "services" WHERE "user_id" = $1${statusClause} ORDER BY "created_at" DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
    getPool().query<{ total: string }>(`SELECT count(*)::text AS total FROM "services" WHERE "user_id" = $1${statusClause}`, params),
  ])
  res.json({
    items: rows,
    page,
    limit,
    total: Number(countRows[0]?.total ?? 0),
  })
})

// GET /api/services/:serviceId — strictly scoped to owning user (404 otherwise)
apiV1Router.get("/services/:serviceId", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const serviceId = String(req.params.serviceId ?? "").trim()
  const { rows } = await getPool().query(
    `SELECT "id", "invoice_id", "product_kind", "plan_id", "service_name", "location", "status",
            "billing_cycle", "renewal_at", "panel_url", "specs_json", "configuration_json",
            "created_at", "updated_at"
     FROM "services" WHERE "id" = $1 AND "user_id" = $2 LIMIT 1`,
    [serviceId, ctx.user.id]
  )
  if (!rows[0]) {
    res.status(404).json({ error: "Service not found.", code: "NOT_FOUND" })
    return
  }
  res.json(rows[0])
})

// Separately authorized & audited staff invoice view
apiV1Router.get(
  "/staff/invoices",
  requireOnboardingComplete,
  requireRole("owner"),
  async (req, res) => {
    const ctx = req.authCtx!
    const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 20, 50)
    const [{ rows }, { rows: countRows }] = await Promise.all([
      getPool().query<InvoiceDbRow>(
        `SELECT * FROM "invoices" ORDER BY "created_at" DESC LIMIT $1 OFFSET $2`,
        [limit, offset]
      ),
      getPool().query<{ total: string }>(`SELECT count(*)::text AS total FROM "invoices"`),
    ])
    await recordAuditLog({
      userId: ctx.user.id,
      eventType: "staff.invoices_viewed",
      requestId: req.requestId,
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      metadata: { page, limit },
    })
    res.json({
      items: rows.map(formatInvoiceOut),
      page,
      limit,
      total: Number(countRows[0]?.total ?? 0),
    })
  }
)
