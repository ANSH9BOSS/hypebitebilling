import crypto from "node:crypto"
import { Router } from "express"
import { z } from "zod"
import { config } from "../config.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import { broadcastPublicEvent } from "../lib/live-bus.ts"
import { generateId, recordAuditLog } from "../lib/security.ts"
import { requireOnboardingComplete, requireOwner } from "../middleware/auth.ts"
import { pgRateLimit } from "../middleware/security.ts"
import { enqueueNotification } from "../notifications/outbox.ts"

export const PUBLIC_POLICY_SLUGS = [
  "contact",
  "terms",
  "refund-policy",
  "privacy",
  "delivery-policy",
] as const

export type PolicySlug = (typeof PUBLIC_POLICY_SLUGS)[number]

export interface PolicySection {
  id: string
  heading: string
  body: string
  bullets?: string[]
  callout?: string
}

export const PUBLIC_MAILBOXES = [
  { department: "general", label: "General Enquiries", email: "mail@hypebite.host" },
  { department: "support", label: "Technical Support", email: "support@hypebite.host" },
  { department: "billing", label: "Billing & Invoices", email: "billing@hypebite.host" },
  { department: "abuse", label: "Abuse Reports", email: "abuse@hypebite.host" },
  { department: "partnerships", label: "Partnerships", email: "partnerships@hypebite.host" },
] as const

const DEPARTMENT_EMAIL_MAP: Record<string, string> = {
  general: "mail@hypebite.host",
  support: "support@hypebite.host",
  billing: "billing@hypebite.host",
  abuse: "abuse@hypebite.host",
  partnerships: "partnerships@hypebite.host",
}

const DEFAULT_DISCORD_INVITE = "https://discord.gg/z9HHWfQ5Bm"

const policySectionSchema = z.object({
  id: z.string().trim().min(1).max(64).regex(/^[a-z0-9-]+$/i),
  heading: z.string().trim().min(1).max(160),
  body: z.string().trim().min(1).max(4000),
  bullets: z.array(z.string().trim().min(1).max(500)).max(25).optional(),
  callout: z.string().trim().max(600).optional(),
})

const policyUpdateSchema = z.object({
  title: z.string().trim().min(2).max(120),
  subtitle: z.string().trim().max(320).default(""),
  metaDescription: z.string().trim().max(320).default(""),
  sections: z.array(policySectionSchema).min(1).max(30),
  missingDetails: z.array(z.string().trim().min(1).max(400)).max(30).default([]),
  status: z.enum(["draft", "published"]).default("draft"),
  changeNote: z.string().trim().max(240).default(""),
})

const contactFormSchema = z.object({
  name: z.string().trim().min(2, "Please enter your name.").max(120),
  email: z.string().trim().email("Please enter a valid email address.").max(180),
  department: z.enum(["general", "support", "billing", "abuse", "partnerships"]),
  subject: z.string().trim().min(3, "Please enter a brief subject.").max(160),
  message: z.string().trim().min(15, "Please include at least 15 characters in your message.").max(4000),
  // Spam protection fields
  website: z.string().max(200).optional(),
  challengeToken: z.string().min(10).max(300),
})

function signChallengeTimestamp(ts: number): string {
  const payload = String(ts)
  const mac = crypto
    .createHmac("sha256", `${config.authSecret}:contact-challenge`)
    .update(payload)
    .digest("base64url")
  return `${payload}.${mac}`
}

function verifyChallengeTimestamp(token: string): { ok: boolean; elapsedMs: number } {
  const parts = token.split(".")
  if (parts.length !== 2) return { ok: false, elapsedMs: 0 }
  const [tsRaw, sig] = parts
  const ts = Number(tsRaw)
  if (!Number.isFinite(ts) || ts <= 0) return { ok: false, elapsedMs: 0 }
  const expected = signChallengeTimestamp(ts).split(".")[1]
  const a = Buffer.from(sig)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, elapsedMs: 0 }
  const elapsedMs = Date.now() - ts
  if (elapsedMs < 0 || elapsedMs > 1000 * 60 * 60 * 6) return { ok: false, elapsedMs }
  return { ok: true, elapsedMs }
}

function countUrls(text: string): number {
  const matches = text.match(/https?:\/\/|www\./gi)
  return matches ? matches.length : 0
}

function hashIp(ip: string | undefined): string | null {
  if (!ip) return null
  return crypto.createHash("sha256").update(`${config.authSecret}:ip:${ip}`).digest("hex").slice(0, 32)
}

export const publicPoliciesRouter = Router()
export const adminPoliciesRouter = Router()

adminPoliciesRouter.use(requireOnboardingComplete, requireOwner)

// List published policy pages (metadata only)
publicPoliciesRouter.get("/public/policies", async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT "slug", "title", "subtitle", "meta_description", "version", "published_at", "updated_at"
     FROM "policy_pages"
     WHERE "status" = 'published'
     ORDER BY array_position(ARRAY['contact','terms','refund-policy','privacy','delivery-policy']::text[], "slug") ASC NULLS LAST, "slug" ASC`
  )
  res.setHeader("Cache-Control", "public, max-age=15, stale-while-revalidate=30")
  res.json({ items: rows })
})

// Single published policy page (never exposes owner-only missing_details_json checklist)
publicPoliciesRouter.get("/public/policies/:slug", async (req, res) => {
  const slug = String(req.params.slug ?? "").trim().toLowerCase()
  const { rows } = await getPool().query(
    `SELECT "slug", "title", "subtitle", "meta_description", "sections_json", "version", "published_at", "updated_at"
     FROM "policy_pages"
     WHERE "slug" = $1 AND "status" = 'published'
     LIMIT 1`,
    [slug]
  )
  if (!rows[0]) {
    res.status(404).json({ error: "Policy page not found." })
    return
  }
  const row = rows[0]
  res.setHeader("Cache-Control", "public, max-age=15, stale-while-revalidate=30")
  res.json({
    page: {
      slug: row.slug,
      title: row.title,
      subtitle: row.subtitle,
      metaDescription: row.meta_description,
      sections: Array.isArray(row.sections_json) ? row.sections_json : [],
      version: row.version,
      publishedAt: row.published_at,
      updatedAt: row.updated_at,
    },
    ...(slug === "contact"
      ? {
          mailboxes: PUBLIC_MAILBOXES,
          discordInviteUrl: config.discordInviteUrl ?? DEFAULT_DISCORD_INVITE,
        }
      : {}),
  })
})

// Signed anti-spam timing token for the public contact form (no annoying CAPTCHA)
publicPoliciesRouter.get("/public/contact/challenge", (_req, res) => {
  res.setHeader("Cache-Control", "no-store")
  res.json({ challengeToken: signChallengeTimestamp(Date.now()) })
})

// Public contact form with rate limiting, honeypot, signed timing token, and URL spam check
publicPoliciesRouter.post(
  "/public/contact",
  pgRateLimit({ name: "public_contact", windowSeconds: 900, max: 5 }),
  async (req, res) => {
    const parsed = contactFormSchema.safeParse(req.body)
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]
      res.status(400).json({ error: firstIssue?.message ?? "Please check the form fields.", code: "VALIDATION_ERROR" })
      return
    }
    const data = parsed.data

    // Honeypot triggered: silently accept so bots don't learn how to bypass it
    if (data.website && data.website.trim().length > 0) {
      res.status(200).json({ ok: true, referenceId: `HB-INQ-${generateId().slice(0, 6).toUpperCase()}` })
      return
    }

    const timing = verifyChallengeTimestamp(data.challengeToken)
    if (!timing.ok) {
      res.status(400).json({
        error: "Form session expired. Please refresh and try sending again.",
        code: "INVALID_CHALLENGE",
      })
      return
    }
    if (timing.elapsedMs < 1500) {
      res.status(429).json({
        error: "Please take a moment before submitting your message.",
        code: "TOO_FAST",
      })
      return
    }

    // Excessive links heuristic -> mark as spam silently rather than forwarding spam mail
    const linkCount = countUrls(`${data.subject} ${data.message}`)
    const isLikelySpam = linkCount > 3

    const id = generateId()
    const referenceId = `HB-INQ-${id.slice(-6).toUpperCase()}`
    const targetEmail = DEPARTMENT_EMAIL_MAP[data.department] ?? "mail@hypebite.host"
    const ipHash = hashIp(req.ip)
    const userAgent = String(req.headers["user-agent"] ?? "").slice(0, 240)

    await getPool().query(
      `INSERT INTO "contact_inquiries" ("id", "name", "email", "department", "subject", "message", "ip_hash", "user_agent", "status")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        data.name,
        data.email.toLowerCase(),
        data.department,
        data.subject,
        data.message,
        ipHash,
        userAgent,
        isLikelySpam ? "spam" : "new",
      ]
    )

    if (!isLikelySpam) {
      await enqueueNotification({
        idempotencyKey: `contact:inquiry:${id}`,
        domain: "support",
        eventType: "support.contact_inquiry",
        channel: "email",
        recipientAddress: targetEmail,
        payload: {
          referenceId,
          senderName: data.name,
          senderEmail: data.email.toLowerCase(),
          department: data.department,
          subject: data.subject,
          message: data.message,
          url: `${config.canonicalAppUrl}/admin/tickets/inquiries`,
        },
      })
    }

    res.status(201).json({
      ok: true,
      referenceId,
      departmentEmail: targetEmail,
    })
  }
)

// ==================================================
// OWNER ADMIN POLICY & CONTACT INQUIRY ROUTES
// ==================================================

adminPoliciesRouter.get("/policies", async (_req, res) => {
  const pool = getPool()
  const [pagesRes, inqCountRes] = await Promise.all([
    pool.query(
      `SELECT "slug", "title", "subtitle", "meta_description", "sections_json", "missing_details_json",
              "status", "version", "published_at", "updated_at"
       FROM "policy_pages"
       ORDER BY array_position(ARRAY['contact','terms','refund-policy','privacy','delivery-policy']::text[], "slug") ASC NULLS LAST, "slug" ASC`
    ),
    pool.query(`SELECT count(*)::int AS cnt FROM "contact_inquiries" WHERE "status" = 'new'`),
  ])
  res.json({
    items: pagesRes.rows.map((r) => ({
      slug: r.slug,
      title: r.title,
      subtitle: r.subtitle,
      metaDescription: r.meta_description,
      sections: Array.isArray(r.sections_json) ? r.sections_json : [],
      missingDetails: Array.isArray(r.missing_details_json) ? r.missing_details_json : [],
      status: r.status,
      version: r.version,
      publishedAt: r.published_at,
      updatedAt: r.updated_at,
    })),
    unreadInquiries: inqCountRes.rows[0]?.cnt ?? 0,
  })
})

adminPoliciesRouter.get("/policies/:slug", async (req, res) => {
  const slug = String(req.params.slug ?? "").trim().toLowerCase()
  const pool = getPool()
  const [pageRes, versionsRes] = await Promise.all([
    pool.query(`SELECT * FROM "policy_pages" WHERE "slug" = $1 LIMIT 1`, [slug]),
    pool.query(
      `SELECT "id", "version", "title", "status", "change_note", "created_at"
       FROM "policy_page_versions"
       WHERE "slug" = $1
       ORDER BY "version" DESC, "created_at" DESC
       LIMIT 25`,
      [slug]
    ),
  ])
  if (!pageRes.rows[0]) {
    res.status(404).json({ error: "Policy page not found." })
    return
  }
  const r = pageRes.rows[0]
  res.json({
    page: {
      slug: r.slug,
      title: r.title,
      subtitle: r.subtitle,
      metaDescription: r.meta_description,
      sections: Array.isArray(r.sections_json) ? r.sections_json : [],
      missingDetails: Array.isArray(r.missing_details_json) ? r.missing_details_json : [],
      status: r.status,
      version: r.version,
      publishedAt: r.published_at,
      updatedAt: r.updated_at,
    },
    versions: versionsRes.rows,
  })
})

adminPoliciesRouter.put("/policies/:slug", async (req, res) => {
  const slug = String(req.params.slug ?? "").trim().toLowerCase()
  if (!PUBLIC_POLICY_SLUGS.includes(slug as PolicySlug)) {
    res.status(404).json({ error: "Unknown policy slug." })
    return
  }
  const parsed = policyUpdateSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid policy payload." })
    return
  }
  const data = parsed.data
  const actorId = req.authCtx!.user.id

  const updated = await withTransaction(async (client) => {
    const existing = await client.query<{ version: number; status: string; published_at: string | null }>(
      `SELECT "version", "status", "published_at" FROM "policy_pages" WHERE "slug" = $1 FOR UPDATE`,
      [slug]
    )
    if (!existing.rows[0]) return null
    const nextVersion = Number(existing.rows[0].version) + 1
    const nextPublishedAt =
      data.status === "published" ? new Date().toISOString() : existing.rows[0].published_at

    await client.query(
      `UPDATE "policy_pages"
       SET "title" = $2,
           "subtitle" = $3,
           "meta_description" = $4,
           "sections_json" = $5::jsonb,
           "missing_details_json" = $6::jsonb,
           "status" = $7,
           "version" = $8,
           "published_at" = $9,
           "updated_by_user_id" = $10,
           "updated_at" = now()
       WHERE "slug" = $1`,
      [
        slug,
        data.title,
        data.subtitle,
        data.metaDescription,
        JSON.stringify(data.sections),
        JSON.stringify(data.missingDetails),
        data.status,
        nextVersion,
        nextPublishedAt,
        actorId,
      ]
    )

    await client.query(
      `INSERT INTO "policy_page_versions"
       ("id", "slug", "version", "title", "subtitle", "meta_description", "sections_json", "missing_details_json", "status", "change_note", "edited_by_user_id")
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11)`,
      [
        generateId(),
        slug,
        nextVersion,
        data.title,
        data.subtitle,
        data.metaDescription,
        JSON.stringify(data.sections),
        JSON.stringify(data.missingDetails),
        data.status,
        data.changeNote || (data.status === "published" ? "Published update" : "Saved draft"),
        actorId,
      ]
    )

    return { slug, version: nextVersion, status: data.status, publishedAt: nextPublishedAt }
  })

  if (!updated) {
    res.status(404).json({ error: "Policy page not found." })
    return
  }

  await recordAuditLog({
    actorUserId: actorId,
    userId: actorId,
    eventType: data.status === "published" ? "policy.published" : "policy.draft_saved",
    targetId: slug,
    requestId: req.requestId,
    ipAddress: req.ip,
    metadata: { version: updated.version, status: updated.status },
  })

  broadcastPublicEvent("policies")
  res.json({ ok: true, ...updated })
})

adminPoliciesRouter.post("/policies/:slug/restore/:versionId", async (req, res) => {
  const slug = String(req.params.slug ?? "").trim().toLowerCase()
  const versionId = String(req.params.versionId ?? "").trim()
  const actorId = req.authCtx!.user.id

  const restored = await withTransaction(async (client) => {
    const snapRes = await client.query(
      `SELECT * FROM "policy_page_versions" WHERE "id" = $1 AND "slug" = $2 LIMIT 1`,
      [versionId, slug]
    )
    if (!snapRes.rows[0]) return null
    const snap = snapRes.rows[0]
    const curRes = await client.query<{ version: number }>(
      `SELECT "version" FROM "policy_pages" WHERE "slug" = $1 FOR UPDATE`,
      [slug]
    )
    if (!curRes.rows[0]) return null
    const nextVersion = Number(curRes.rows[0].version) + 1

    await client.query(
      `UPDATE "policy_pages"
       SET "title" = $2,
           "subtitle" = $3,
           "meta_description" = $4,
           "sections_json" = $5::jsonb,
           "missing_details_json" = $6::jsonb,
           "status" = 'published',
           "version" = $7,
           "published_at" = now(),
           "updated_by_user_id" = $8,
           "updated_at" = now()
       WHERE "slug" = $1`,
      [
        slug,
        snap.title,
        snap.subtitle,
        snap.meta_description,
        JSON.stringify(snap.sections_json),
        JSON.stringify(snap.missing_details_json),
        nextVersion,
        actorId,
      ]
    )

    await client.query(
      `INSERT INTO "policy_page_versions"
       ("id", "slug", "version", "title", "subtitle", "meta_description", "sections_json", "missing_details_json", "status", "change_note", "edited_by_user_id")
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, 'published', $9, $10)`,
      [
        generateId(),
        slug,
        nextVersion,
        snap.title,
        snap.subtitle,
        snap.meta_description,
        JSON.stringify(snap.sections_json),
        JSON.stringify(snap.missing_details_json),
        `Restored from v${snap.version}`,
        actorId,
      ]
    )

    return { slug, version: nextVersion, restoredFrom: snap.version }
  })

  if (!restored) {
    res.status(404).json({ error: "Policy version not found." })
    return
  }

  await recordAuditLog({
    actorUserId: actorId,
    userId: actorId,
    eventType: "policy.restored",
    targetId: slug,
    requestId: req.requestId,
    ipAddress: req.ip,
    metadata: restored,
  })

  broadcastPublicEvent("policies")
  res.json({ ok: true, ...restored })
})

// Contact inquiries management
adminPoliciesRouter.get("/contact-inquiries", async (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status.trim() : ""
  const department = typeof req.query.department === "string" ? req.query.department.trim() : ""
  const params: unknown[] = []
  const conds: string[] = []
  if (status && ["new", "read", "replied", "spam", "closed"].includes(status)) {
    params.push(status)
    conds.push(`"status" = $${params.length}`)
  }
  if (department && ["general", "support", "billing", "abuse", "partnerships"].includes(department)) {
    params.push(department)
    conds.push(`"department" = $${params.length}`)
  }
  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : ""
  const { rows } = await getPool().query(
    `SELECT "id", "name", "email", "department", "subject", "message", "status", "created_at", "updated_at"
     FROM "contact_inquiries"
     ${where}
     ORDER BY "created_at" DESC
     LIMIT 200`,
    params
  )
  res.json({ items: rows })
})

adminPoliciesRouter.patch("/contact-inquiries/:id", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const parsed = z.object({ status: z.enum(["new", "read", "replied", "spam", "closed"]) }).safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid status." })
    return
  }
  const { rowCount } = await getPool().query(
    `UPDATE "contact_inquiries" SET "status" = $2, "updated_at" = now() WHERE "id" = $1`,
    [id, parsed.data.status]
  )
  if (!rowCount) {
    res.status(404).json({ error: "Inquiry not found." })
    return
  }
  res.json({ ok: true })
})

adminPoliciesRouter.delete("/contact-inquiries/:id", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const { rowCount } = await getPool().query(`DELETE FROM "contact_inquiries" WHERE "id" = $1`, [id])
  if (!rowCount) {
    res.status(404).json({ error: "Inquiry not found." })
    return
  }
  res.json({ ok: true })
})
