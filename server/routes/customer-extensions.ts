import { Router } from "express"
import { z } from "zod"
import { getSessionFromRequest } from "../auth.ts"
import { computeAuthoritativeQuote, getOfficialCatalogBundle } from "../catalog/authoritative.ts"
import { config } from "../config.ts"
import { getPool } from "../db/pool.ts"
import { validateCouponForOrder } from "../lib/coupons.ts"
import { generateId, getClientIp, getUserAgent, recordAuditLog } from "../lib/security.ts"
import { requireAuth, requireOnboardingComplete } from "../middleware/auth.ts"
import { pgRateLimit } from "../middleware/security.ts"

export const customerExtRouter = Router()

const couponValidateLimiter = pgRateLimit({ name: "coupon_validate", windowSeconds: 60, max: 20 })
const claimLimiter = pgRateLimit({ name: "service_claim", windowSeconds: 60, max: 8 })

// Public: Published storefront content (null when using default code content)
customerExtRouter.get("/storefront/content", async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT "version_number", "hero_headline", "hero_subcopy", "primary_cta_label",
            "primary_cta_href", "hero_artwork_key", "homepage_banner_text", "homepage_banner_href",
            "published_at"
     FROM "storefront_content_versions"
     WHERE "status" = 'published'
     ORDER BY "version_number" DESC
     LIMIT 1`
  )
  res.json({ content: rows[0] ?? null })
})

// Public: Current sales availability switches (location/product/plan)
customerExtRouter.get("/storefront/availability", async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT "scope_type", "scope_key", "location", "enabled", "reason"
     FROM "sales_availability"
     WHERE "enabled" = false`
  )
  res.json({ paused: rows })
})

// Validate coupon code against authoritative server price (does not consume!)
customerExtRouter.post("/coupons/validate", couponValidateLimiter, async (req, res) => {
  const parsed = z
    .object({
      code: z.string().trim().min(2).max(40),
      planId: z.string().trim().min(2).max(120),
      location: z.enum(["Delhi", "Mumbai", "Noida"]),
      cycle: z.enum(["weekly", "monthly", "yearly"]).optional(),
      tier: z.enum(["budget", "standard", "premium"]).optional(),
      ramGb: z.number().int().min(1).max(128).optional(),
      hours: z.number().int().min(1).max(24).optional(),
    })
    .strict()
    .safeParse(req.body)

  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid coupon code and order selection." })
    return
  }

  let live
  try {
    const bundle = getOfficialCatalogBundle()
    const planId = parsed.data.planId
    let sel: Record<string, unknown>
    const mc = bundle.minecraftPlans.find((p) => p.id === planId)
    const lab = bundle.hourlyLabPresets.find((p) => p.id === planId)
    const bot = bundle.discordBotPlans.find((p) => p.id === planId)
    let gamePlan = null
    for (const g of bundle.games) {
      const p = g.plans.find((x) => x.id === planId)
      if (p) { gamePlan = { game: g, plan: p }; break }
    }
    if (mc) {
      sel = { kind: "minecraft", planId: mc.id, tier: mc.tier, ramGb: mc.ramGb, cycle: parsed.data.cycle ?? "monthly" }
    } else if (lab || planId.startsWith("mc-lab-")) {
      sel = { kind: "hourly-lab", planId, tier: parsed.data.tier ?? lab?.tier ?? "budget", ramGb: parsed.data.ramGb ?? lab?.ramGb ?? 2, hours: parsed.data.hours ?? 1 }
    } else if (bot) {
      sel = { kind: "discord-bot", planId: bot.id, cycle: parsed.data.cycle ?? "monthly" }
    } else if (gamePlan) {
      sel = { kind: "game", gameSlug: gamePlan.game.slug, planId: gamePlan.plan.id, cycle: parsed.data.cycle ?? "monthly" }
    } else {
      res.status(400).json({ error: "Plan not eligible for coupons." })
      return
    }
    live = computeAuthoritativeQuote(sel, parsed.data.location)
  } catch {
    res.status(400).json({ error: "Invalid plan selection for coupon check." })
    return
  }

  const sessionCtx = await getSessionFromRequest(req)
  const check = await validateCouponForOrder({
    code: parsed.data.code,
    userId: sessionCtx?.user.id ?? null,
    productKind: live.productKind,
    cycle: parsed.data.cycle ?? null,
    subtotalPaise: live.quote.subtotalPaise,
  })
  if (!check.ok) {
    res.status(400).json({ error: check.error, code: check.code })
    return
  }

  res.json({
    ok: true,
    code: check.coupon.code,
    applyMode: check.coupon.apply_mode,
    discountPaise: check.discountPaise,
    subtotalPaise: live.quote.subtotalPaise,
    finalTotalPaise: Math.max(0, live.quote.subtotalPaise - check.discountPaise),
  })
})

// Customer: Toggle manual vs auto-pay preference for owned service
customerExtRouter.post("/services/:serviceId/renewal", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const serviceId = String(req.params.serviceId ?? "").trim()
  const parsed = z
    .object({
      autoRenewEnabled: z.boolean(),
      renewalMode: z.enum(["manual", "autopay"]).optional(),
    })
    .strict()
    .safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid renewal setting." })
    return
  }

  if (parsed.data.renewalMode === "autopay" && !config.CASHFREE_AUTODEBIT_ENABLED) {
    res.status(503).json({
      error: "Auto-pay mandates are awaiting Cashfree Subscriptions activation. Manual renewal remains available.",
      code: "AUTODEBIT_DISABLED",
    })
    return
  }

  const { rows } = await getPool().query(
    `UPDATE "services"
     SET "auto_renew_enabled" = $3,
         "renewal_mode" = COALESCE($4, "renewal_mode"),
         "updated_at" = now()
     WHERE "id" = $1 AND "user_id" = $2
     RETURNING "id", "auto_renew_enabled", "renewal_mode", "renewal_at", "renewal_price_paise"`,
    [serviceId, ctx.user.id, parsed.data.autoRenewEnabled, parsed.data.renewalMode ?? null]
  )
  if (!rows[0]) {
    res.status(404).json({ error: "Service not found." })
    return
  }
  await recordAuditLog({
    userId: ctx.user.id,
    actorUserId: ctx.user.id,
    targetId: serviceId,
    eventType: "billing.service_renewal_updated",
    metadata: parsed.data,
  })
  res.json({ ok: true, service: rows[0] })
})

// Customer: List & submit existing Pterodactyl service claim requests (never collects passwords!)
customerExtRouter.get("/services/claims", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const { rows } = await getPool().query(
    `SELECT "id", "panel_email", "panel_server_identifier", "requested_plan_id", "status", "review_reason", "created_at", "reviewed_at"
     FROM "service_claims" WHERE "user_id" = $1 ORDER BY "created_at" DESC LIMIT 30`,
    [ctx.user.id]
  )
  res.json({ items: rows })
})

customerExtRouter.post("/services/claims", claimLimiter, requireOnboardingComplete, async (req, res) => {
  const ctx = req.authCtx!
  const parsed = z
    .object({
      panelEmail: z.string().trim().email(),
      panelServerIdentifier: z.string().trim().min(4).max(32),
      requestedPlanId: z.string().trim().max(120).optional(),
      notes: z.string().trim().max(500).default(""),
    })
    .strict()
    .safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Enter your panel email and server short ID (4–32 characters)." })
    return
  }

  const d = parsed.data
  // Enforce verified-email match or flag as ambiguous for Owner review (never reject silently or leak panel info)
  const emailMatches = d.panelEmail.toLowerCase() === ctx.user.email.toLowerCase()
  const initialStatus = emailMatches ? "pending_review" : "ambiguous"

  try {
    const { rows } = await getPool().query(
      `INSERT INTO "service_claims" ("id", "user_id", "panel_email", "panel_server_identifier", "requested_plan_id", "notes", "status")
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING "id", "panel_email", "panel_server_identifier", "status", "created_at"`,
      [generateId(), ctx.user.id, d.panelEmail.toLowerCase(), d.panelServerIdentifier, d.requestedPlanId ?? null, d.notes, initialStatus]
    )
    await recordAuditLog({
      userId: ctx.user.id,
      actorUserId: ctx.user.id,
      targetId: rows[0].id,
      eventType: "provisioning.service_claim_submitted",
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      metadata: { serverIdentifier: d.panelServerIdentifier, emailMatches, status: initialStatus },
    })
    res.status(201).json({ claim: rows[0] })
  } catch (err) {
    if ((err as { code?: string }).code === "23505") {
      res.status(409).json({
        error: "An active or approved claim already exists for that server ID.",
        code: "DUPLICATE_CLAIM",
      })
      return
    }
    throw err
  }
})
