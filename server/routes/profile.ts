import { hashPassword } from "better-auth/crypto"
import { Router } from "express"
import { rateLimit } from "express-rate-limit"
import { z } from "zod"
import { config } from "../config.ts"
import { getPool } from "../db/pool.ts"
import { isStaffRole } from "../lib/roles.ts"
import { getClientIp, getUserAgent, recordAuditLog } from "../lib/security.ts"
import { requireAuth } from "../middleware/auth.ts"

export const profileRouter = Router()

const profileWriteLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many profile updates. Please wait a moment.", code: "RATE_LIMITED" },
})

const passwordSetLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 8,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many password requests. Please wait a moment.", code: "RATE_LIMITED" },
})

export interface UserProfileData {
  firstName: string
  lastName: string
  phoneCountryCode: string
  phoneNumber: string
  companyName: string
  taxId: string
  addressLine1: string
  addressLine2: string
  city: string
  stateRegion: string
  postalCode: string
  country: string
  themePreference: "obsidian" | "porcelain" | "system"
  language: "en"
  billingContactPreference: "account_email" | "discord_and_email"
  notifyProductUpdates: boolean
  notifySupportUpdates: boolean
  notifyMarketing: boolean
  updatedAt: string | null
}

export interface ProfileCompletion {
  percent: number
  complete: boolean
  billingReady: boolean
  missingFields: string[]
}

export const profileUpdateSchema = z
  .object({
    firstName: z.string().trim().max(80).default(""),
    lastName: z.string().trim().max(80).default(""),
    phoneCountryCode: z
      .string()
      .trim()
      .regex(/^\+\d{1,4}$/, "Use a valid country code like +91.")
      .default("+91"),
    phoneNumber: z
      .string()
      .trim()
      .max(20)
      .refine((v) => v === "" || /^[0-9\s\-()]{6,20}$/.test(v), "Enter a valid phone number.")
      .default(""),
    companyName: z.string().trim().max(120).default(""),
    taxId: z.string().trim().max(40).default(""),
    addressLine1: z.string().trim().max(160).default(""),
    addressLine2: z.string().trim().max(160).default(""),
    city: z.string().trim().max(80).default(""),
    stateRegion: z.string().trim().max(80).default(""),
    postalCode: z
      .string()
      .trim()
      .max(20)
      .refine((v) => v === "" || /^[A-Za-z0-9\s\-]{3,20}$/.test(v), "Enter a valid postal code.")
      .default(""),
    country: z.string().trim().min(2, "Select or enter a country.").max(80).default("India"),
    themePreference: z.enum(["obsidian", "porcelain", "system"]).default("obsidian"),
    language: z.enum(["en"]).default("en"),
    billingContactPreference: z.enum(["account_email", "discord_and_email"]).default("account_email"),
    notifyProductUpdates: z.boolean().default(true),
    notifySupportUpdates: z.boolean().default(true),
    notifyMarketing: z.boolean().default(false),
  })
  .strict()

export function defaultUserProfile(userName?: string): UserProfileData {
  const parts = (userName ?? "").trim().split(/\s+/).filter(Boolean)
  return {
    firstName: parts[0] ?? "",
    lastName: parts.slice(1).join(" "),
    phoneCountryCode: "+91",
    phoneNumber: "",
    companyName: "",
    taxId: "",
    addressLine1: "",
    addressLine2: "",
    city: "",
    stateRegion: "",
    postalCode: "",
    country: "India",
    themePreference: "obsidian",
    language: "en",
    billingContactPreference: "account_email",
    notifyProductUpdates: true,
    notifySupportUpdates: true,
    notifyMarketing: false,
    updatedAt: null,
  }
}

export function computeProfileCompletion(profile: UserProfileData): ProfileCompletion {
  const required: Array<{ key: keyof UserProfileData; label: string }> = [
    { key: "firstName", label: "First name" },
    { key: "lastName", label: "Last name" },
    { key: "phoneNumber", label: "Phone number" },
    { key: "addressLine1", label: "Address line 1" },
    { key: "city", label: "City" },
    { key: "stateRegion", label: "State or region" },
    { key: "postalCode", label: "Postal code" },
    { key: "country", label: "Country" },
  ]
  const missingFields = required
    .filter((f) => String(profile[f.key] ?? "").trim().length === 0)
    .map((f) => f.label)
  const completedCount = required.length - missingFields.length
  const percent = Math.round((completedCount / required.length) * 100)
  return {
    percent,
    complete: missingFields.length === 0,
    billingReady: missingFields.length === 0,
    missingFields,
  }
}

interface ProfileRow {
  first_name: string
  last_name: string
  phone_country_code: string
  phone_number: string
  company_name: string
  tax_id: string
  address_line_1: string
  address_line_2: string
  city: string
  state_region: string
  postal_code: string
  country: string
  theme_preference: "obsidian" | "porcelain" | "system"
  language: "en"
  billing_contact_preference: "account_email" | "discord_and_email"
  notify_product_updates: boolean
  notify_support_updates: boolean
  notify_marketing: boolean
  updated_at: Date
}

function mapRow(row: ProfileRow): UserProfileData {
  return {
    firstName: row.first_name,
    lastName: row.last_name,
    phoneCountryCode: row.phone_country_code,
    phoneNumber: row.phone_number,
    companyName: row.company_name,
    taxId: row.tax_id,
    addressLine1: row.address_line_1,
    addressLine2: row.address_line_2,
    city: row.city,
    stateRegion: row.state_region,
    postalCode: row.postal_code,
    country: row.country,
    themePreference: row.theme_preference,
    language: row.language,
    billingContactPreference: row.billing_contact_preference,
    notifyProductUpdates: Boolean(row.notify_product_updates),
    notifySupportUpdates: Boolean(row.notify_support_updates),
    notifyMarketing: Boolean(row.notify_marketing),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
  }
}

export async function loadUserProfile(userId: string, fallbackName?: string): Promise<UserProfileData> {
  const { rows } = await getPool().query<ProfileRow>(
    `SELECT * FROM "user_profiles" WHERE "user_id" = $1 LIMIT 1`,
    [userId]
  )
  return rows[0] ? mapRow(rows[0]) : defaultUserProfile(fallbackName)
}

export interface BillingSnapshot {
  firstName: string
  lastName: string
  phone: string
  companyName: string
  taxId: string
  addressLine1: string
  addressLine2: string
  city: string
  stateRegion: string
  postalCode: string
  country: string
}

export function toBillingSnapshot(profile: UserProfileData): BillingSnapshot {
  return {
    firstName: profile.firstName,
    lastName: profile.lastName,
    phone: profile.phoneNumber ? `${profile.phoneCountryCode} ${profile.phoneNumber}`.trim() : "",
    companyName: profile.companyName,
    taxId: profile.taxId,
    addressLine1: profile.addressLine1,
    addressLine2: profile.addressLine2,
    city: profile.city,
    stateRegion: profile.stateRegion,
    postalCode: profile.postalCode,
    country: profile.country,
  }
}

// GET /api/account/profile — strictly reads authenticated user's own profile
profileRouter.get("/profile", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const profile = await loadUserProfile(ctx.user.id, ctx.user.name)
  const { rows: credRows } = await getPool().query<{ id: string }>(
    `SELECT "id" FROM "account" WHERE "userId" = $1 AND "providerId" = 'credential' LIMIT 1`,
    [ctx.user.id]
  )

  res.json({
    user: {
      id: ctx.user.id,
      name: ctx.user.name,
      email: ctx.user.email,
      emailVerified: ctx.user.emailVerified,
      image: ctx.user.image,
      role: ctx.user.role,
      isStaff: isStaffRole(ctx.user.role),
      twoFactorEnabled: ctx.user.twoFactorEnabled,
      hasPassword: credRows.length > 0,
    },
    profile,
    completion: computeProfileCompletion(profile),
    discord: ctx.discord,
    providers: {
      discordOAuthConfigured: config.discordOAuthConfigured,
      discordGuildConfigured: config.discordGuildConfigured,
      discordInviteUrl: config.discordInviteUrl,
    },
  })
})

// PUT /api/account/profile — strictly updates authenticated user's own profile
profileRouter.put("/profile", profileWriteLimiter, requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const parsed = profileUpdateSchema.safeParse(req.body)
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "form")
      if (!fieldErrors[key]) fieldErrors[key] = issue.message
    }
    res.status(400).json({
      error: "Please fix the highlighted fields.",
      code: "VALIDATION_ERROR",
      fieldErrors,
    })
    return
  }

  const p = parsed.data
  const { rows } = await getPool().query<ProfileRow>(
    `INSERT INTO "user_profiles" (
       "user_id", "first_name", "last_name", "phone_country_code", "phone_number",
       "company_name", "tax_id", "address_line_1", "address_line_2", "city",
       "state_region", "postal_code", "country",
       "theme_preference", "language", "billing_contact_preference",
       "notify_product_updates", "notify_support_updates", "notify_marketing", "updated_at"
     ) VALUES (
       $1,$2,$3,$4,$5,
       $6,$7,$8,$9,$10,
       $11,$12,$13,
       $14,$15,$16,
       $17,$18,$19,now()
     )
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
       "theme_preference" = EXCLUDED."theme_preference",
       "language" = EXCLUDED."language",
       "billing_contact_preference" = EXCLUDED."billing_contact_preference",
       "notify_product_updates" = EXCLUDED."notify_product_updates",
       "notify_support_updates" = EXCLUDED."notify_support_updates",
       "notify_marketing" = EXCLUDED."notify_marketing",
       "updated_at" = now()
     RETURNING *`,
    [
      ctx.user.id,
      p.firstName,
      p.lastName,
      p.phoneCountryCode,
      p.phoneNumber,
      p.companyName,
      p.taxId,
      p.addressLine1,
      p.addressLine2,
      p.city,
      p.stateRegion,
      p.postalCode,
      p.country,
      p.themePreference,
      p.language,
      p.billingContactPreference,
      p.notifyProductUpdates,
      p.notifySupportUpdates,
      p.notifyMarketing,
    ]
  )

  // Keep user.name in sync when first/last name are supplied
  const fullName = `${p.firstName} ${p.lastName}`.trim()
  if (fullName && fullName !== ctx.user.name) {
    await getPool().query(`UPDATE "user" SET "name" = $2, "updatedAt" = now() WHERE "id" = $1`, [
      ctx.user.id,
      fullName,
    ])
  }

  await recordAuditLog({
    userId: ctx.user.id,
    eventType: "account.profile_updated",
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
  })

  const saved = mapRow(rows[0])
  res.json({
    ok: true,
    profile: saved,
    completion: computeProfileCompletion(saved),
  })
})

// POST /api/account/password/set — allows Discord-only accounts with a verified email to set an initial password
profileRouter.post("/password/set", passwordSetLimiter, requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  if (!ctx.user.emailVerified) {
    res.status(403).json({
      error: "Verify your email address before adding a password.",
      code: "EMAIL_NOT_VERIFIED",
    })
    return
  }
  const schema = z.object({
    newPassword: z.string().min(8, "Password must be at least 8 characters.").max(128),
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid password." })
    return
  }

  const { rows: existing } = await getPool().query<{ id: string }>(
    `SELECT "id" FROM "account" WHERE "userId" = $1 AND "providerId" = 'credential' LIMIT 1`,
    [ctx.user.id]
  )
  if (existing.length > 0) {
    res.status(409).json({
      error: "A password is already set on this account. Use Account Security or password reset to change it.",
      code: "PASSWORD_ALREADY_SET",
    })
    return
  }

  const passwordHash = await hashPassword(parsed.data.newPassword)
  await getPool().query(
    `INSERT INTO "account" ("id", "accountId", "providerId", "userId", "password", "createdAt", "updatedAt")
     VALUES ($1, $2, 'credential', $2, $3, now(), now())`,
    [`cred-${ctx.user.id}-${Date.now()}`, ctx.user.id, passwordHash]
  )
  await getPool().query(`UPDATE "session" SET "recentAuthAt" = now(), "updatedAt" = now() WHERE "id" = $1`, [
    ctx.session.id,
  ])

  await recordAuditLog({
    userId: ctx.user.id,
    eventType: "auth.password_set",
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
  })

  res.status(201).json({ ok: true, hasPassword: true })
})
