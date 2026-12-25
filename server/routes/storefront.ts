import { Router } from "express"
import { rateLimit } from "express-rate-limit"
import { z } from "zod"
import {
  computeAuthoritativeQuote,
  getOfficialCatalogBundle,
  QuoteValidationError,
} from "../catalog/authoritative.ts"
import { getSessionFromRequest } from "../auth.ts"
import { config } from "../config.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import { getAutomationSettings, reserveCheckoutCapacity } from "../lib/automation.ts"
import { reserveCouponAtomically, validateCouponForOrder } from "../lib/coupons.ts"
import { isStaffRole } from "../lib/roles.ts"
import { buildPageMeta, parseStrictPagination } from "../lib/pagination.ts"
import { CACHE_TTLS, cacheAside } from "../lib/redis-cache.ts"
import { generateId, getClientIp, getUserAgent, recordAuditLog } from "../lib/security.ts"
import { requireAuth, requireOnboardingComplete } from "../middleware/auth.ts"
import { enqueueNotification } from "../notifications/outbox.ts"
import { loadUserProfile, toBillingSnapshot } from "./profile.ts"
import { checkLocationAvailabilityForOrder } from "./locations-logging.ts"
import { validatePlanDeploymentChoice } from "../lib/plan-deployment.ts"
import { getUserRestrictions } from "./customer-mgmt.ts"
import type {
  HostingLocation,
  InvoiceLineItem,
  InvoiceRecord,
  NotificationDelivery,
  OrderSelection,
} from "../../src/api/types.ts"

export const storefrontRouter = Router()

const quoteLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many quote requests. Please wait a moment.", code: "RATE_LIMITED" },
})

const invoiceCreateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many invoice requests. Please wait a moment.", code: "RATE_LIMITED" },
})

interface InvoiceRow {
  id: string
  invoice_number: string
  user_id: string
  idempotency_key: string
  invoice_kind?: string
  status: InvoiceRecord["status"]
  status_label: string
  currency: "INR"
  location: HostingLocation
  product_kind: string
  plan_id: string
  plan_name: string
  selection_json: OrderSelection
  line_items_json: InvoiceLineItem[]
  subtotal_paise: number
  taxes_paise: number
  fees_paise: number
  discount_paise: number
  amount_due_paise: number
  customer_email: string
  customer_name: string
  billing_snapshot_json: Record<string, unknown> | null
  due_at: Date
  created_at: Date
}

function mapInvoiceRow(row: InvoiceRow, notifications: NotificationDelivery[]): InvoiceRecord & { billingDetails?: Record<string, unknown> | null } {
  return {
    id: row.id,
    invoiceNumber: row.invoice_number,
    idempotencyKey: row.idempotency_key,
    ...(row.invoice_kind ? { invoiceKind: row.invoice_kind } : {}),
    status: row.status,
    statusLabel: row.status_label,
    currency: row.currency,
    location: row.location,
    lineItems: row.line_items_json,
    subtotalPaise: row.subtotal_paise,
    taxesPaise: row.taxes_paise,
    feesPaise: row.fees_paise,
    discountPaise: row.discount_paise,
    amountDuePaise: row.amount_due_paise,
    selection: row.selection_json,
    customerEmail: row.customer_email,
    customerName: row.customer_name,
    billingDetails: row.billing_snapshot_json ?? null,
    createdAt: new Date(row.created_at).toISOString(),
    notifications,
  }
}

async function fetchInvoiceNotificationsBatch(
  invoices: Array<{ id: string; customer_email: string }>
): Promise<Map<string, NotificationDelivery[]>> {
  const result = new Map<string, NotificationDelivery[]>()
  if (invoices.length === 0) return result

  const emailById = new Map<string, string>()
  const ids: string[] = []
  for (const inv of invoices) {
    ids.push(inv.id)
    emailById.set(inv.id, inv.customer_email)
    result.set(inv.id, [])
  }

  const { rows } = await getPool().query<{
    invoice_id: string | null
    channel: "email" | "discord_dm"
    status: string
    recipient_address: string
    last_error: string | null
  }>(
    `SELECT COALESCE("payload"->>'invoiceId', split_part("idempotency_key", ':', 4)) AS invoice_id,
            "channel", "status", "recipient_address", "last_error"
     FROM "notification_jobs"
     WHERE "domain" = 'billing'
       AND "event_type" = 'billing.invoice_created'
       AND ("payload"->>'invoiceId' = ANY($1::text[]) OR split_part("idempotency_key", ':', 4) = ANY($1::text[]))
     ORDER BY "created_at" ASC`,
    [ids]
  )

  for (const r of rows) {
    if (!r.invoice_id || !result.has(r.invoice_id)) continue
    const customerEmail = emailById.get(r.invoice_id) ?? ""
    result.get(r.invoice_id)!.push({
      channel: r.channel,
      status: "queued",
      target: r.channel === "email" ? customerEmail : `Discord ID ${r.recipient_address}`,
      note:
        r.status === "sent"
          ? "Delivered."
          : r.status === "dead_letter"
            ? r.last_error || "Delivery unavailable; check Account Security."
            : r.status === "failed"
              ? "Retrying delivery automatically."
              : "Queued for delivery.",
    })
  }
  return result
}

async function fetchInvoiceNotifications(invoiceId: string, customerEmail: string): Promise<NotificationDelivery[]> {
  const map = await fetchInvoiceNotificationsBatch([{ id: invoiceId, customer_email: customerEmail }])
  return map.get(invoiceId) ?? []
}

// GET /api/storefront/catalog — Public authoritative catalog (Redis cached, revalidated on checkout)
storefrontRouter.get("/catalog", async (_req, res) => {
  const { data, cacheStatus } = await cacheAside("catalog:official", CACHE_TTLS.plans, async () => getOfficialCatalogBundle())
  res.setHeader("X-Cache", cacheStatus)
  res.setHeader("Cache-Control", "public, max-age=60")
  res.json(data)
})

// POST /api/storefront/quotes — Server-authoritative integer-paise quote
storefrontRouter.post("/quotes", quoteLimiter, async (req, res) => {
  const schema = z.object({
    selection: z.unknown(),
    location: z.string(),
    eggId: z.number().int().positive().optional(),
    couponCode: z.string().trim().max(40).optional(),
    expectedTotalPaise: z.number().finite().optional(),
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid quote request.", code: "INVALID_REQUEST" })
    return
  }

  try {
    const computed = computeAuthoritativeQuote(
      parsed.data.selection,
      parsed.data.location,
      parsed.data.expectedTotalPaise
    )
    const sel = computed.canonicalSelection as {
      kind?: string
      planId?: string
      tier?: string
      ramGb?: number
      eggId?: number
      cycle?: string
    }
    const requestedEggId = parsed.data.eggId ?? sel.eggId ?? null
    const sessionCtx = await getSessionFromRequest(req)

    let appliedCouponCode: string | null = null
    let appliedCouponMode: string | null = null
    let couponError: string | null = null
    let discountPaise = 0

    const rawCoupon = parsed.data.couponCode?.trim()
    if (rawCoupon) {
      const check = await validateCouponForOrder({
        code: rawCoupon,
        userId: sessionCtx?.user.id ?? null,
        productKind: sel.kind ?? computed.productKind,
        cycle: sel.cycle ?? null,
        subtotalPaise: computed.quote.subtotalPaise,
      })
      if (check.ok) {
        appliedCouponCode = check.coupon.code
        appliedCouponMode = check.coupon.apply_mode
        discountPaise = check.discountPaise
      } else {
        couponError = check.error
      }
    }

    const totalPaise = Math.max(0, computed.quote.subtotalPaise - discountPaise)
    const quoteWithCoupon = {
      ...computed.quote,
      discountPaise,
      totalPaise,
      couponCode: appliedCouponCode,
      couponApplyMode: appliedCouponMode,
      couponError,
      // Don't treat a valid coupon discount as an unexpected server price increase/change
      ...(appliedCouponCode ? { priceChanged: false } : {}),
    }

    const locCheck = await checkLocationAvailabilityForOrder(getPool(), {
      location: computed.quote.location,
      productKind: sel.kind ?? computed.productKind,
      planId: sel.planId ?? computed.planId,
      tier: sel.tier,
    })
    const deployCheck = await validatePlanDeploymentChoice(getPool(), {
      planId: sel.planId ?? computed.planId,
      productKind: sel.kind ?? computed.productKind,
      tier: sel.tier,
      ramGb: sel.ramGb,
      location: computed.quote.location,
      eggId: requestedEggId,
      requireEgg: false,
    })
    const enrichedSelection =
      deployCheck.ok && deployCheck.selectedEgg
        ? {
            ...computed.canonicalSelection,
            eggId: deployCheck.selectedEgg.eggId,
            eggName: deployCheck.selectedEgg.name,
            nestId: deployCheck.selectedEgg.nestId,
            nestName: deployCheck.selectedEgg.nestName,
          }
        : computed.canonicalSelection
    const availableLocs =
      deployCheck.ok && deployCheck.options.mapped && deployCheck.options.locations.length > 0
        ? deployCheck.options.locations.filter((l) => l.selectable).map((l) => l.name)
        : !deployCheck.ok
          ? deployCheck.availableLocations
          : locCheck.availableLocations

    if (!locCheck.allowed) {
      res.json({
        ...quoteWithCoupon,
        selection: enrichedSelection,
        unavailable: true,
        unavailableReason: locCheck.reason,
        availableLocations: availableLocs,
      })
      return
    }
    if (!deployCheck.ok) {
      res.json({
        ...quoteWithCoupon,
        selection: enrichedSelection,
        unavailable: deployCheck.code === "LOCATION_UNAVAILABLE",
        unavailableReason: deployCheck.code === "LOCATION_UNAVAILABLE" ? deployCheck.error : undefined,
        availableLocations: deployCheck.availableLocations,
      })
      return
    }
    res.json({
      ...quoteWithCoupon,
      selection: enrichedSelection,
      availableLocations: availableLocs,
    })
  } catch (err) {
    if (err instanceof QuoteValidationError) {
      res.status(err.status).json({ error: err.message, code: err.code })
      return
    }
    throw err
  }
})

// POST /api/storefront/invoices — Onboarding-gated, idempotent invoice creation + notification outbox enqueue
storefrontRouter.post("/invoices", invoiceCreateLimiter, requireOnboardingComplete, async (req, res) => {
  const ctx = req.authCtx!
  const headerKey = typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"].trim() : ""

  const schema = z.object({
    quoteId: z.string().min(1).max(100).optional(),
    quoteVersion: z.string().min(1).max(100).optional(),
    idempotencyKey: z.string().min(8).max(128).optional(),
    selection: z.unknown(),
    location: z.string(),
    eggId: z.number().int().positive().optional(),
    couponCode: z.string().trim().max(40).optional(),
    confirmedTotalPaise: z.number().int().nonnegative(),
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid invoice request.", code: "INVALID_REQUEST" })
    return
  }

  const idempotencyKey = (headerKey || parsed.data.idempotencyKey || "").trim()
  if (idempotencyKey.length < 8 || idempotencyKey.length > 128) {
    res.status(400).json({
      error: "A valid Idempotency-Key (8-128 chars) is required.",
      code: "IDEMPOTENCY_KEY_REQUIRED",
    })
    return
  }

  // Fast path: return existing invoice if this idempotency key was already submitted by this user
  const { rows: existingRows } = await getPool().query<InvoiceRow>(
    `SELECT * FROM "invoices" WHERE "user_id" = $1 AND "idempotency_key" = $2 LIMIT 1`,
    [ctx.user.id, idempotencyKey]
  )
  if (existingRows[0]) {
    const notifications = await fetchInvoiceNotifications(existingRows[0].id, existingRows[0].customer_email)
    res.status(200).json({
      invoice: mapInvoiceRow(existingRows[0], notifications),
      reusedFromIdempotency: true,
    })
    return
  }

  let computed
  try {
    computed = computeAuthoritativeQuote(
      parsed.data.selection,
      parsed.data.location,
      parsed.data.confirmedTotalPaise
    )
  } catch (err) {
    if (err instanceof QuoteValidationError) {
      res.status(err.status).json({ error: err.message, code: err.code })
      return
    }
    throw err
  }

  const requestedCouponCode = parsed.data.couponCode?.trim() || ""
  if (!requestedCouponCode && computed.quote.priceChanged) {
    res.status(409).json({
      error: "The plan price has changed since your quote loaded. Review the updated total before continuing.",
      code: "PRICE_CHANGED",
      quote: computed.quote,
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

  const selForLoc = computed.canonicalSelection as { kind?: string; planId?: string; tier?: string; ramGb?: number; eggId?: number }
  const requestedEggId =
    parsed.data.eggId ??
    (parsed.data.selection && typeof parsed.data.selection === "object"
      ? Number((parsed.data.selection as Record<string, unknown>).eggId || 0) || null
      : null)
  const locAvail = await checkLocationAvailabilityForOrder(getPool(), {
    location: computed.quote.location,
    productKind: selForLoc.kind ?? computed.productKind,
    planId: selForLoc.planId ?? computed.planId,
    tier: selForLoc.tier,
  })
  if (!locAvail.allowed) {
    res.status(409).json({
      error: locAvail.reason || `${computed.quote.location} is temporarily unavailable for new orders.`,
      code: "LOCATION_UNAVAILABLE",
      availableLocations: locAvail.availableLocations,
    })
    return
  }

  const deployCheck = await validatePlanDeploymentChoice(getPool(), {
    planId: selForLoc.planId ?? computed.planId,
    productKind: selForLoc.kind ?? computed.productKind,
    tier: selForLoc.tier,
    ramGb: selForLoc.ramGb,
    location: computed.quote.location,
    eggId: requestedEggId,
    requireEgg: true,
  })
  if (!deployCheck.ok) {
    res.status(deployCheck.status).json({
      error: deployCheck.error,
      code: deployCheck.code,
      availableLocations: deployCheck.availableLocations,
    })
    return
  }

  const finalSelection = deployCheck.selectedEgg
    ? {
        ...computed.canonicalSelection,
        eggId: deployCheck.selectedEgg.eggId,
        eggName: deployCheck.selectedEgg.name,
        nestId: deployCheck.selectedEgg.nestId,
        nestName: deployCheck.selectedEgg.nestName,
        location: computed.quote.location,
      }
    : {
        ...computed.canonicalSelection,
        location: computed.quote.location,
      }
  const finalLineItems = deployCheck.selectedEgg
    ? computed.lineItems.map((item, idx) =>
        idx === 0
          ? {
              ...item,
              detail: `${item.detail} · ${deployCheck.selectedEgg!.name}`,
            }
          : item
      )
    : computed.lineItems

  const invoiceId = generateId()
  const dueAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  const ipAddress = getClientIp(req)
  const userAgent = getUserAgent(req)
  const profileSnapshot = toBillingSnapshot(await loadUserProfile(ctx.user.id, ctx.user.name))

  let createdRow: InvoiceRow | null = null
  let reused = false

  try {
    await withTransaction(async (client) => {
      // Double-check inside transaction in case of concurrent retries
      const dupCheck = await client.query<InvoiceRow>(
        `SELECT * FROM "invoices" WHERE "user_id" = $1 AND "idempotency_key" = $2 LIMIT 1`,
        [ctx.user.id, idempotencyKey]
      )
      if (dupCheck.rows[0]) {
        createdRow = dupCheck.rows[0]
        reused = true
        return
      }

      let finalDiscountPaise = 0
      let appliedCouponId: string | null = null
      let appliedCouponCode: string | null = null
      let lineItemsToSave = [...finalLineItems]

      if (requestedCouponCode) {
        const couponCheck = await validateCouponForOrder({
          code: requestedCouponCode,
          userId: ctx.user.id,
          productKind: selForLoc.kind ?? computed.productKind,
          cycle: (selForLoc as { cycle?: string }).cycle ?? null,
          subtotalPaise: computed.quote.subtotalPaise,
          client,
        })
        if (!couponCheck.ok) {
          throw new QuoteValidationError(couponCheck.error, couponCheck.code, 400)
        }
        finalDiscountPaise = couponCheck.discountPaise
        appliedCouponId = couponCheck.coupon.id
        appliedCouponCode = couponCheck.coupon.code
        lineItemsToSave.push({
          description: `Coupon discount (${appliedCouponCode})`,
          detail: couponCheck.coupon.apply_mode === "recurring" ? "Recurring discount" : "First invoice discount",
          quantity: 1,
          unitPaise: -finalDiscountPaise,
          amountPaise: -finalDiscountPaise,
        })
      }

      const finalAmountDuePaise = Math.max(0, computed.quote.subtotalPaise - finalDiscountPaise)
      if (requestedCouponCode && parsed.data.confirmedTotalPaise !== finalAmountDuePaise) {
        throw new QuoteValidationError(
          "The order total changed after applying the coupon. Refresh your quote and confirm the updated total.",
          "PRICE_CHANGED",
          409
        )
      }

      const seqRes = await client.query<{ num: string }>(`SELECT nextval('invoice_number_seq')::text AS num`)
      const invoiceNumber = `HB-${seqRes.rows[0].num}`
      const isZeroTotal = finalAmountDuePaise === 0

      const insertRes = await client.query<InvoiceRow>(
        `INSERT INTO "invoices" (
           "id", "invoice_number", "user_id", "idempotency_key",
           "status", "status_label", "currency", "location",
           "product_kind", "plan_id", "plan_name",
           "selection_json", "line_items_json",
           "subtotal_paise", "taxes_paise", "fees_paise", "discount_paise", "amount_due_paise",
           "coupon_code", "customer_email", "customer_name", "billing_snapshot_json", "due_at", "paid_at"
         ) VALUES (
           $1,$2,$3,$4,
           $19,$20,'INR',$5,
           $6,$7,$8,
           $9::jsonb,$10::jsonb,
           $11,0,0,$12,$13,
           $14,$15,$16,$17::jsonb,$18,$21
         ) RETURNING *`,
        [
          invoiceId,
          invoiceNumber,
          ctx.user.id,
          idempotencyKey,
          computed.quote.location,
          computed.productKind,
          computed.planId,
          computed.planName,
          JSON.stringify(finalSelection),
          JSON.stringify(lineItemsToSave),
          computed.quote.subtotalPaise,
          finalDiscountPaise,
          finalAmountDuePaise,
          appliedCouponCode,
          ctx.user.email,
          ctx.user.name,
          JSON.stringify(profileSnapshot),
          dueAt,
          isZeroTotal ? "paid" : "awaiting_payment",
          isZeroTotal ? "Paid (Free)" : "Awaiting payment",
          isZeroTotal ? new Date() : null,
        ]
      )
      createdRow = insertRes.rows[0]

      if (appliedCouponId && finalDiscountPaise > 0) {
        const redemptionId = await reserveCouponAtomically(client, {
          couponId: appliedCouponId,
          userId: ctx.user.id,
          invoiceId: createdRow.id,
          discountPaise: finalDiscountPaise,
        })
        if (isZeroTotal) {
          await client.query(
            `UPDATE "coupon_redemptions" SET "status" = 'consumed' WHERE "id" = $1`,
            [redemptionId]
          )
        }
        await client.query(
          `UPDATE "invoices" SET "coupon_redemption_id" = $2 WHERE "id" = $1`,
          [createdRow.id, redemptionId]
        )
      }

      if (isZeroTotal) {
        // ₹0 invoice skips payment gateway completely and delivers server directly
        await client.query(
          `INSERT INTO "payments" (
             "id", "invoice_id", "user_id", "provider", "environment",
             "provider_payment_id", "amount_paise", "currency", "status", "payment_method",
             "flagged_for_review", "raw_summary_json", "paid_at"
           ) VALUES ($1,$2,$3,'coupon',$4,$5,0,'INR','success','100% Coupon / Free',false,$6::jsonb,now())
           ON CONFLICT ("provider_payment_id") DO NOTHING`,
          [
            generateId(),
            createdRow.id,
            ctx.user.id,
            config.CASHFREE_ENV,
            `free-${createdRow.id}`,
            JSON.stringify({ zeroTotal: true, couponCode: appliedCouponCode }),
          ]
        )

        if (config.PROVISIONING_ENABLED) {
          await client.query(
            `INSERT INTO "provisioning_jobs" ("id","invoice_id","user_id","kind","environment","external_id","plan_id","location","status")
             VALUES ($1,$2,$3,'provision',$4,$5,$6,$7,'pending')
             ON CONFLICT ("external_id") DO NOTHING`,
            [
              generateId(),
              createdRow.id,
              ctx.user.id,
              config.CASHFREE_ENV,
              `hb-inv-${createdRow.id}`,
              createdRow.plan_id ?? createdRow.plan_name,
              createdRow.location,
            ]
          )
        }

        const paidPayload = {
          invoiceId: createdRow.id,
          invoiceNumber: createdRow.invoice_number,
          amountPaise: 0,
          amountInr: 0,
          serviceName: computed.serviceSummary,
          planName: computed.planName,
          location: createdRow.location,
          paymentMethod: appliedCouponCode ? `Coupon ${appliedCouponCode} (₹0)` : "Free order (₹0)",
          paidAt: new Date().toISOString(),
          invoiceUrl: `${config.canonicalAppUrl}/invoices/${encodeURIComponent(createdRow.id)}`,
          customerName: ctx.user.name,
        }

        await enqueueNotification(
          {
            idempotencyKey: `billing:invoice_paid:email:${createdRow.id}`,
            domain: "billing",
            eventType: "billing.invoice_paid",
            channel: "email",
            recipientUserId: ctx.user.id,
            recipientAddress: ctx.user.email,
            payload: paidPayload,
          },
          client
        )

        if (ctx.discord) {
          await enqueueNotification(
            {
              idempotencyKey: `billing:invoice_paid:discord:${createdRow.id}`,
              domain: "billing",
              eventType: "billing.invoice_paid",
              channel: "discord_dm",
              recipientUserId: ctx.user.id,
              recipientAddress: ctx.discord.discordUserId,
              fallbackEmail: ctx.user.emailVerified ? ctx.user.email : null,
              payload: paidPayload,
            },
            client
          )
        }
      } else {
        // Reserve capacity during checkout window using Owner-configured TTL
        const autoSettings = await getAutomationSettings(client)
        const ramGbForResv = Number((finalSelection as { ramGb?: number }).ramGb ?? 0)
        if (ramGbForResv > 0 && autoSettings.checkoutCapacityReserveMinutes > 0) {
          await reserveCheckoutCapacity(client, {
            invoiceId: createdRow.id,
            userId: ctx.user.id,
            locationNameOrSlug: createdRow.location,
            memoryMb: ramGbForResv * 1024,
            diskMb: Math.max(4096, ramGbForResv * 4096),
            ttlMinutes: autoSettings.checkoutCapacityReserveMinutes,
          })
        }

        const notificationPayload = {
          invoiceId: createdRow.id,
          invoiceNumber: createdRow.invoice_number,
          amountPaise: createdRow.amount_due_paise,
          amountInr: createdRow.amount_due_paise / 100,
          serviceName: computed.serviceSummary,
          planName: computed.planName,
          location: createdRow.location,
          dueDate: dueAt.toISOString(),
          invoiceUrl: `${config.canonicalAppUrl}/invoices/${encodeURIComponent(createdRow.id)}`,
          customerName: ctx.user.name,
        }

        // Queue ONE Invoice Issued email + ONE Discord DM (with blocked-DM email fallback)
        await enqueueNotification(
          {
            idempotencyKey: `billing:invoice_created:email:${createdRow.id}`,
            domain: "billing",
            eventType: "billing.invoice_created",
            channel: "email",
            recipientUserId: ctx.user.id,
            recipientAddress: ctx.user.email,
            payload: notificationPayload,
          },
          client
        )

        if (ctx.discord) {
          await enqueueNotification(
            {
              idempotencyKey: `billing:invoice_created:discord:${createdRow.id}`,
              domain: "billing",
              eventType: "billing.invoice_created",
              channel: "discord_dm",
              recipientUserId: ctx.user.id,
              recipientAddress: ctx.discord.discordUserId,
              fallbackEmail: ctx.user.emailVerified ? ctx.user.email : null,
              payload: notificationPayload,
            },
            client
          )
        }
      }
    })
  } catch (err) {
    if (err instanceof QuoteValidationError) {
      res.status(err.status).json({ error: err.message, code: err.code })
      return
    }
    const pgErr = err as { code?: string }
    if (pgErr?.code === "23505") {
      const retry = await getPool().query<InvoiceRow>(
        `SELECT * FROM "invoices" WHERE "user_id" = $1 AND "idempotency_key" = $2 LIMIT 1`,
        [ctx.user.id, idempotencyKey]
      )
      if (retry.rows[0]) {
        const notifications = await fetchInvoiceNotifications(retry.rows[0].id, retry.rows[0].customer_email)
        res.status(200).json({
          invoice: mapInvoiceRow(retry.rows[0], notifications),
          reusedFromIdempotency: true,
        })
        return
      }
    }
    throw err
  }

  const finalRow = createdRow!
  if (!reused) {
    await recordAuditLog({
      userId: ctx.user.id,
      eventType: "billing.invoice_created",
      ipAddress,
      userAgent,
      metadata: {
        invoiceId: finalRow.id,
        invoiceNumber: finalRow.invoice_number,
        amountDuePaise: finalRow.amount_due_paise,
        planId: finalRow.plan_id,
      },
    })
  }

  const notifications = await fetchInvoiceNotifications(finalRow.id, finalRow.customer_email)
  res.status(reused ? 200 : 201).json({
    invoice: mapInvoiceRow(finalRow, notifications),
    ...(reused ? { reusedFromIdempotency: true } : {}),
  })
})

// GET /api/storefront/invoices — Paginated, zero-N+1 owning customer's invoices (or all for staff with ?scope=all)
storefrontRouter.get("/invoices", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const allowAll = req.query.scope === "all" && isStaffRole(ctx.user.role)
  const { page, limit, offset } = parseStrictPagination(req.query as Record<string, unknown>, 20, 100)
  const search = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 80) : ""
  const statusFilter = typeof req.query.status === "string" ? req.query.status.trim().slice(0, 40) : ""

  const conds: string[] = []
  const params: unknown[] = []
  if (!allowAll) {
    params.push(ctx.user.id)
    conds.push(`"user_id" = $${params.length}`)
  }
  if (statusFilter && statusFilter !== "all") {
    params.push(statusFilter)
    conds.push(`"status" = $${params.length}`)
  }
  if (search) {
    params.push(`%${search}%`)
    conds.push(`("invoice_number" ILIKE $${params.length} OR "plan_name" ILIKE $${params.length} OR "customer_email" ILIKE $${params.length})`)
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : ""

  const [{ rows }, { rows: cntRows }] = await Promise.all([
    getPool().query<InvoiceRow>(
      `SELECT * FROM "invoices" ${where} ORDER BY "created_at" DESC, "id" DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
    getPool().query<{ total: string }>(`SELECT COUNT(*)::text AS total FROM "invoices" ${where}`, params),
  ])

  const total = Number(cntRows[0]?.total ?? rows.length)
  const notifMap = await fetchInvoiceNotificationsBatch(rows)
  const results = rows.map((row) => mapInvoiceRow(row, notifMap.get(row.id) ?? []))
  const meta = buildPageMeta(total, page, limit)

  res.setHeader("X-Total-Count", String(meta.total))
  res.setHeader("X-Page", String(meta.page))
  res.setHeader("X-Limit", String(meta.limit))
  res.setHeader("X-Total-Pages", String(meta.totalPages))

  if (req.query.paginated === "1") {
    res.json({ items: results, ...meta })
    return
  }
  res.json(results)
})

// GET /api/storefront/invoices/:id — Strict ownership (or staff) check; supports UUID id or HB-XXXX invoiceNumber
storefrontRouter.get("/invoices/:id", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const lookup = String(req.params.id ?? "").trim()
  if (!lookup) {
    res.status(404).json({ error: "Invoice not found.", code: "NOT_FOUND" })
    return
  }

  const { rows } = await getPool().query<InvoiceRow>(
    `SELECT * FROM "invoices" WHERE "id" = $1 OR upper("invoice_number") = upper($1) LIMIT 1`,
    [lookup]
  )
  const row = rows[0]
  if (!row) {
    res.status(404).json({ error: "Invoice not found.", code: "NOT_FOUND" })
    return
  }

  if (row.user_id !== ctx.user.id && !isStaffRole(ctx.user.role)) {
    res.status(404).json({ error: "Invoice not found.", code: "NOT_FOUND" })
    return
  }

  const notifications = await fetchInvoiceNotifications(row.id, row.customer_email)
  res.json(mapInvoiceRow(row, notifications))
})
