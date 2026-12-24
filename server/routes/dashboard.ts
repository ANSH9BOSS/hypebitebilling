import { Router } from "express"
import { z } from "zod"
import { config } from "../config.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import { isStaffRole } from "../lib/roles.ts"
import { generateId, getClientIp, getUserAgent, recordAuditLog } from "../lib/security.ts"
import {
  computeOnboardingBlockers,
  requireAuth,
  requireOnboardingComplete,
  requireRole,
} from "../middleware/auth.ts"
import { parsePagination, pgRateLimit } from "../middleware/security.ts"
import { enqueueNotification } from "../notifications/outbox.ts"
import { loadUserProfile, toBillingSnapshot } from "./profile.ts"

export const dashboardRouter = Router()

const ticketCreateLimiter = pgRateLimit({ name: "ticket_create", windowSeconds: 60, max: 8 })
const ticketReplyLimiter = pgRateLimit({ name: "ticket_reply", windowSeconds: 60, max: 20 })
const quoteAcceptLimiter = pgRateLimit({ name: "quote_accept", windowSeconds: 60, max: 10 })

// ---------- Helpers ----------

function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
  return base || "announcement"
}

function mapInvoiceStatus(status: string, dueAt: Date | string): string {
  if (status === "awaiting_payment" && new Date(dueAt).getTime() < Date.now()) {
    return "overdue"
  }
  return status
}

function safeLineItems(raw: unknown): Array<{ description: string; detail: string; amountPaise: number }> {
  if (!Array.isArray(raw)) return []
  return raw
    .map((item) => {
      const obj = (item ?? {}) as Record<string, unknown>
      return {
        description: String(obj.description ?? "Item").slice(0, 160),
        detail: String(obj.detail ?? "").slice(0, 240),
        amountPaise: Math.max(0, Math.round(Number(obj.amountPaise ?? 0))),
      }
    })
    .filter((i) => i.description.length > 0)
}

function sanitizePanelUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null
  try {
    const u = new URL(raw.trim())
    if (u.protocol === "https:" || u.protocol === "http:") return u.toString()
    return null
  } catch {
    return null
  }
}

interface CustomerQuoteRow {
  id: string
  quote_number: string
  user_id: string
  title: string
  description: string
  product_kind: string
  location: string
  line_items_json: unknown
  subtotal_paise: number
  taxes_paise: number
  fees_paise: number
  discount_paise: number
  total_paise: number
  currency: string
  status: string
  expires_at: Date
  converted_invoice_id: string | null
  created_at: Date
  updated_at: Date
}

function effectiveQuoteStatus(status: string, expiresAt: Date): string {
  if (status === "ready_for_review" && new Date(expiresAt).getTime() <= Date.now()) {
    return "expired"
  }
  return status
}

function formatCustomerQuote(q: CustomerQuoteRow) {
  const status = effectiveQuoteStatus(q.status, q.expires_at)
  return {
    id: q.id,
    kind: "staff_quote" as const,
    quoteNumber: q.quote_number,
    title: q.title,
    description: q.description,
    productKind: q.product_kind,
    location: q.location,
    lineItems: safeLineItems(q.line_items_json),
    subtotalPaise: q.subtotal_paise,
    taxesPaise: q.taxes_paise,
    feesPaise: q.fees_paise,
    discountPaise: q.discount_paise,
    totalPaise: q.total_paise,
    currency: q.currency,
    status,
    expiresAt: q.expires_at,
    convertedInvoiceId: q.converted_invoice_id,
    canAccept: status === "ready_for_review",
    createdAt: q.created_at,
    updatedAt: q.updated_at,
  }
}

// ---------- DASHBOARD OVERVIEW ----------

dashboardRouter.get("/dashboard/overview", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const pool = getPool()
  const blockers = computeOnboardingBlockers(ctx)

  const [
    svcCountRes,
    staffQuotesRes,
    estQuotesRes,
    ticketCountRes,
    invStatsRes,
    recentServicesRes,
    recentInvoicesRes,
    recentTicketsRes,
    announcementsRes,
    actionInvoicesRes,
    actionTicketsRes,
    actionQuotesRes,
  ] = await Promise.all([
    pool.query<{ total: string }>(`SELECT count(*)::text AS total FROM "services" WHERE "user_id" = $1`, [ctx.user.id]),
    pool.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM "customer_quotes"
       WHERE "user_id" = $1 AND "status" = 'ready_for_review' AND "expires_at" > now()`,
      [ctx.user.id]
    ),
    pool.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM "checkout_quotes"
       WHERE "user_id" = $1 AND "consumed_invoice_id" IS NULL AND "expires_at" > now()`,
      [ctx.user.id]
    ),
    pool.query<{ total: string; awaiting: string }>(
      `SELECT
         count(*) FILTER (WHERE "status" <> 'closed')::text AS total,
         count(*) FILTER (WHERE "status" = 'awaiting_customer')::text AS awaiting
       FROM "support_tickets" WHERE "user_id" = $1`,
      [ctx.user.id]
    ),
    pool.query<{ unpaid_count: string; unpaid_total_paise: string; overdue_count: string }>(
      `SELECT
         count(*) FILTER (WHERE "status" = 'awaiting_payment')::text AS unpaid_count,
         coalesce(sum("amount_due_paise") FILTER (WHERE "status" = 'awaiting_payment'), 0)::text AS unpaid_total_paise,
         count(*) FILTER (WHERE "status" = 'awaiting_payment' AND "due_at" < now())::text AS overdue_count
       FROM "invoices" WHERE "user_id" = $1`,
      [ctx.user.id]
    ),
    pool.query(
      `SELECT "id", "invoice_id", "product_kind", "plan_id", "service_name", "location", "status",
              "billing_cycle", "renewal_at", "panel_url", "created_at"
       FROM "services" WHERE "user_id" = $1 ORDER BY "created_at" DESC LIMIT 5`,
      [ctx.user.id]
    ),
    pool.query(
      `SELECT "id", "invoice_number", "plan_name", "location", "status", "status_label",
              "amount_due_paise", "currency", "due_at", "created_at"
       FROM "invoices" WHERE "user_id" = $1 ORDER BY "created_at" DESC LIMIT 5`,
      [ctx.user.id]
    ),
    pool.query(
      `SELECT "id", "ticket_number", "subject", "department", "priority", "status", "last_reply_at", "last_reply_by"
       FROM "support_tickets" WHERE "user_id" = $1 ORDER BY "last_reply_at" DESC LIMIT 5`,
      [ctx.user.id]
    ),
    pool.query(
      `SELECT "id", "slug", "title", "summary", "category", "published_at"
       FROM "announcements" WHERE "status" = 'published' ORDER BY "published_at" DESC LIMIT 3`
    ),
    pool.query(
      `SELECT "id", "invoice_number", "amount_due_paise", "due_at"
       FROM "invoices"
       WHERE "user_id" = $1 AND "status" = 'awaiting_payment' AND "due_at" < now()
       ORDER BY "due_at" ASC LIMIT 3`,
      [ctx.user.id]
    ),
    pool.query(
      `SELECT "id", "ticket_number", "subject"
       FROM "support_tickets"
       WHERE "user_id" = $1 AND "status" = 'awaiting_customer'
       ORDER BY "last_reply_at" DESC LIMIT 3`,
      [ctx.user.id]
    ),
    pool.query(
      `SELECT "id", "quote_number", "title", "expires_at"
       FROM "customer_quotes"
       WHERE "user_id" = $1 AND "status" = 'ready_for_review' AND "expires_at" > now()
       ORDER BY "expires_at" ASC LIMIT 3`,
      [ctx.user.id]
    ),
  ])

  const actionItems: Array<{
    id: string
    kind: "onboarding" | "overdue_invoice" | "ticket_reply" | "quote_review"
    title: string
    detail: string
    href: string
    severity: "warning" | "danger" | "info"
  }> = []

  if (blockers.length > 0) {
    actionItems.push({
      id: "onboarding-incomplete",
      kind: "onboarding",
      title: "Finish account setup",
      detail: blockers.includes("email_verification")
        ? "Verify your email address to unlock ordering and support."
        : blockers.includes("discord_link")
          ? "Link your Discord account to complete setup."
          : "Complete authenticator MFA enrollment.",
      href: "/onboarding",
      severity: "warning",
    })
  }

  for (const inv of actionInvoicesRes.rows) {
    actionItems.push({
      id: `inv-${inv.id}`,
      kind: "overdue_invoice",
      title: `Overdue invoice ${inv.invoice_number}`,
      detail: `Past due since ${new Date(inv.due_at).toLocaleDateString("en-IN")}.`,
      href: `/invoices/${encodeURIComponent(inv.id)}`,
      severity: "danger",
    })
  }

  for (const q of actionQuotesRes.rows) {
    actionItems.push({
      id: `quote-${q.id}`,
      kind: "quote_review",
      title: `Quote ${q.quote_number} ready for review`,
      detail: q.title,
      href: `/dashboard/quotes/${encodeURIComponent(q.id)}`,
      severity: "info",
    })
  }

  for (const tk of actionTicketsRes.rows) {
    actionItems.push({
      id: `tk-${tk.id}`,
      kind: "ticket_reply",
      title: `Reply needed on ${tk.ticket_number}`,
      detail: tk.subject,
      href: `/dashboard/tickets/${encodeURIComponent(tk.id)}`,
      severity: "warning",
    })
  }

  const pendingQuotesCount =
    Number(staffQuotesRes.rows[0]?.total ?? 0) + Number(estQuotesRes.rows[0]?.total ?? 0)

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
    },
    discord: ctx.discord,
    onboardingComplete: blockers.length === 0,
    onboardingBlockers: blockers,
    counts: {
      services: Number(svcCountRes.rows[0]?.total ?? 0),
      pendingQuotes: pendingQuotesCount,
      openTickets: Number(ticketCountRes.rows[0]?.total ?? 0),
      awaitingReplyTickets: Number(ticketCountRes.rows[0]?.awaiting ?? 0),
      unpaidInvoices: Number(invStatsRes.rows[0]?.unpaid_count ?? 0),
    },
    financials: {
      currency: "INR",
      unpaidTotalPaise: Number(invStatsRes.rows[0]?.unpaid_total_paise ?? 0),
      overdueCount: Number(invStatsRes.rows[0]?.overdue_count ?? 0),
    },
    actionItems,
    recentServices: recentServicesRes.rows.map((s) => ({
      id: s.id,
      invoiceId: s.invoice_id,
      productKind: s.product_kind,
      planId: s.plan_id,
      serviceName: s.service_name,
      location: s.location,
      status: s.status,
      billingCycle: s.billing_cycle,
      renewalAt: s.renewal_at,
      panelUrl: sanitizePanelUrl(s.panel_url),
      createdAt: s.created_at,
    })),
    recentInvoices: recentInvoicesRes.rows.map((inv) => ({
      id: inv.id,
      invoiceNumber: inv.invoice_number,
      planName: inv.plan_name,
      location: inv.location,
      status: mapInvoiceStatus(inv.status, inv.due_at),
      statusLabel:
        inv.status === "awaiting_payment" && new Date(inv.due_at).getTime() < Date.now()
          ? "Overdue"
          : inv.status_label,
      amountDuePaise: inv.amount_due_paise,
      currency: inv.currency,
      dueAt: inv.due_at,
      createdAt: inv.created_at,
    })),
    recentTickets: recentTicketsRes.rows.map((t) => ({
      id: t.id,
      ticketNumber: t.ticket_number,
      subject: t.subject,
      department: t.department,
      priority: t.priority,
      status: t.status,
      lastReplyAt: t.last_reply_at,
      lastReplyBy: t.last_reply_by,
    })),
    announcements: announcementsRes.rows.map((a) => ({
      id: a.id,
      slug: a.slug,
      title: a.title,
      summary: a.summary,
      category: a.category,
      publishedAt: a.published_at,
    })),
  })
})

// ---------- QUOTES (Customer) ----------

dashboardRouter.get("/quotes", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 20, 50)
  const statusFilter = typeof req.query.status === "string" ? req.query.status.trim() : ""

  const [staffRowsRes, estRowsRes] = await Promise.all([
    getPool().query<CustomerQuoteRow>(
      `SELECT * FROM "customer_quotes" WHERE "user_id" = $1 AND "status" <> 'draft' ORDER BY "created_at" DESC`,
      [ctx.user.id]
    ),
    getPool().query<{
      id: string
      product_kind: string
      plan_id: string
      service_summary: string
      location: string
      line_items_json: unknown
      subtotal_paise: number
      taxes_paise: number
      fees_paise: number
      discount_paise: number
      total_paise: number
      currency: string
      expires_at: Date
      consumed_invoice_id: string | null
      created_at: Date
    }>(
      `SELECT "id", "product_kind", "plan_id", "service_summary", "location",
              "line_items_json", "subtotal_paise", "taxes_paise", "fees_paise", "discount_paise",
              "total_paise", "currency", "expires_at", "consumed_invoice_id", "created_at"
       FROM "checkout_quotes"
       WHERE "user_id" = $1 AND "consumed_invoice_id" IS NULL
       ORDER BY "created_at" DESC`,
      [ctx.user.id]
    ),
  ])

  const combined = [
    ...staffRowsRes.rows.map(formatCustomerQuote),
    ...estRowsRes.rows.map((e) => {
      const expired = new Date(e.expires_at).getTime() <= Date.now()
      return {
        id: e.id,
        kind: "estimate" as const,
        quoteNumber: `EST-${e.id.slice(0, 6).toUpperCase()}`,
        title: e.service_summary,
        description: `Checkout estimate (${e.plan_id})`,
        productKind: e.product_kind,
        location: e.location,
        lineItems: safeLineItems(e.line_items_json),
        subtotalPaise: e.subtotal_paise,
        taxesPaise: e.taxes_paise,
        feesPaise: e.fees_paise,
        discountPaise: e.discount_paise,
        totalPaise: e.total_paise,
        currency: e.currency,
        status: expired ? "expired" : "estimate",
        expiresAt: e.expires_at,
        convertedInvoiceId: e.consumed_invoice_id,
        canAccept: false,
        createdAt: e.created_at,
        updatedAt: e.created_at,
      }
    }),
  ]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .filter((q) => {
      if (!statusFilter || statusFilter === "all") return true
      if (statusFilter === "pending") {
        return q.status === "estimate" || q.status === "ready_for_review"
      }
      return q.status === statusFilter
    })

  res.json({
    items: combined.slice(offset, offset + limit),
    page,
    limit,
    total: combined.length,
    discordInviteUrl: config.discordInviteUrl,
  })
})

dashboardRouter.get("/quotes/:quoteId", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const id = String(req.params.quoteId ?? "").trim()

  const { rows: staffRows } = await getPool().query<CustomerQuoteRow>(
    `SELECT * FROM "customer_quotes"
     WHERE "user_id" = $1 AND "status" <> 'draft' AND ("id" = $2 OR upper("quote_number") = upper($2))
     LIMIT 1`,
    [ctx.user.id, id]
  )
  if (staffRows[0]) {
    res.json({ quote: formatCustomerQuote(staffRows[0]), discordInviteUrl: config.discordInviteUrl })
    return
  }

  const { rows: estRows } = await getPool().query(
    `SELECT * FROM "checkout_quotes" WHERE "user_id" = $1 AND "id" = $2 LIMIT 1`,
    [ctx.user.id, id]
  )
  if (estRows[0]) {
    const e = estRows[0]
    const expired = new Date(e.expires_at).getTime() <= Date.now()
    res.json({
      quote: {
        id: e.id,
        kind: "estimate",
        quoteNumber: `EST-${String(e.id).slice(0, 6).toUpperCase()}`,
        title: e.service_summary,
        description: `Checkout estimate (${e.plan_id})`,
        productKind: e.product_kind,
        location: e.location,
        lineItems: safeLineItems(e.line_items_json),
        subtotalPaise: e.subtotal_paise,
        taxesPaise: e.taxes_paise,
        feesPaise: e.fees_paise,
        discountPaise: e.discount_paise,
        totalPaise: e.total_paise,
        currency: e.currency,
        status: e.consumed_invoice_id ? "accepted" : expired ? "expired" : "estimate",
        expiresAt: e.expires_at,
        convertedInvoiceId: e.consumed_invoice_id,
        canAccept: false,
        createdAt: e.created_at,
        updatedAt: e.created_at,
      },
      discordInviteUrl: config.discordInviteUrl,
    })
    return
  }

  res.status(404).json({ error: "Quote not found.", code: "NOT_FOUND" })
})

dashboardRouter.post("/quotes/:quoteId/accept", quoteAcceptLimiter, requireOnboardingComplete, async (req, res) => {
  const ctx = req.authCtx!
  const id = String(req.params.quoteId ?? "").trim()
  const profileSnapshot = toBillingSnapshot(await loadUserProfile(ctx.user.id, ctx.user.name))

  try {
    const out = await withTransaction(async (client) => {
      const { rows } = await client.query<CustomerQuoteRow>(
        `SELECT * FROM "customer_quotes"
         WHERE "user_id" = $1 AND ("id" = $2 OR upper("quote_number") = upper($2))
         FOR UPDATE`,
        [ctx.user.id, id]
      )
      const q = rows[0]
      if (!q || q.status === "draft") {
        throw Object.assign(new Error("Quote not found."), { status: 404, code: "NOT_FOUND" })
      }
      if (q.status === "accepted" && q.converted_invoice_id) {
        return { invoiceId: q.converted_invoice_id, alreadyAccepted: true, quoteNumber: q.quote_number }
      }
      if (q.status !== "ready_for_review") {
        throw Object.assign(new Error("This quote cannot be accepted."), { status: 409, code: "QUOTE_NOT_REVIEWABLE" })
      }
      if (new Date(q.expires_at).getTime() <= Date.now()) {
        await client.query(`UPDATE "customer_quotes" SET "status" = 'expired', "updated_at" = now() WHERE "id" = $1`, [
          q.id,
        ])
        throw Object.assign(new Error("This quote has expired."), { status: 410, code: "QUOTE_EXPIRED" })
      }

      const invoiceId = generateId()
      const seqRes = await client.query<{ num: string }>(`SELECT nextval('invoice_number_seq')::text AS num`)
      const invoiceNumber = `HB-${seqRes.rows[0].num}`
      const dueAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)

      await client.query(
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
           $11,$12,$13,$14,$15,
           $16,$17,$18::jsonb,$19
         )`,
        [
          invoiceId,
          invoiceNumber,
          ctx.user.id,
          `quote-${q.id}`,
          q.location,
          q.product_kind,
          `quote-${q.quote_number.toLowerCase()}`,
          q.title,
          JSON.stringify({ source: "staff_quote", quoteId: q.id, quoteNumber: q.quote_number }),
          JSON.stringify(safeLineItems(q.line_items_json)),
          q.subtotal_paise,
          q.taxes_paise,
          q.fees_paise,
          q.discount_paise,
          q.total_paise,
          ctx.user.email,
          ctx.user.name,
          JSON.stringify(profileSnapshot),
          dueAt,
        ]
      )

      await client.query(
        `UPDATE "customer_quotes"
         SET "status" = 'accepted', "converted_invoice_id" = $2, "updated_at" = now()
         WHERE "id" = $1`,
        [q.id, invoiceId]
      )

      const notifPayload = {
        invoiceId,
        invoiceNumber,
        amountPaise: q.total_paise,
        amountInr: q.total_paise / 100,
        serviceName: q.title,
        planName: q.title,
        location: q.location,
        dueDate: dueAt.toISOString(),
        invoiceUrl: `${config.canonicalAppUrl}/invoices/${encodeURIComponent(invoiceId)}`,
        customerName: ctx.user.name,
      }

      await enqueueNotification(
        {
          idempotencyKey: `billing:invoice_created:email:${invoiceId}`,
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
            idempotencyKey: `billing:invoice_created:discord:${invoiceId}`,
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

      return { invoiceId, invoiceNumber, alreadyAccepted: false, quoteNumber: q.quote_number }
    })

    if (!out.alreadyAccepted) {
      await recordAuditLog({
        userId: ctx.user.id,
        eventType: "billing.quote_accepted",
        requestId: req.requestId,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        metadata: { quoteNumber: out.quoteNumber, invoiceId: out.invoiceId },
      })
    }

    res.status(out.alreadyAccepted ? 200 : 201).json({
      ok: true,
      invoiceId: out.invoiceId,
      alreadyAccepted: out.alreadyAccepted,
    })
  } catch (err) {
    const e = err as { status?: number; code?: string; message?: string }
    if (e.status && e.code) {
      res.status(e.status).json({ error: e.message, code: e.code })
      return
    }
    throw err
  }
})

// ---------- SUPPORT TICKETS (Customer) ----------

const createTicketSchema = z
  .object({
    subject: z.string().trim().min(4, "Subject must be at least 4 characters.").max(140),
    department: z.enum(["billing", "technical", "sales", "general"]).default("general"),
    priority: z.enum(["low", "normal", "high"]).default("normal"),
    message: z.string().trim().min(10, "Describe your issue in at least 10 characters.").max(4000),
    linkedServiceId: z.string().trim().max(100).optional().nullable(),
    linkedInvoiceId: z.string().trim().max(100).optional().nullable(),
  })
  .strict()

const replyTicketSchema = z
  .object({
    body: z.string().trim().min(2, "Reply cannot be empty.").max(4000),
  })
  .strict()

dashboardRouter.get("/tickets", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 20, 50)
  const statusFilter = typeof req.query.status === "string" ? req.query.status.trim() : ""

  const whereParts = [`"user_id" = $1`]
  const params: unknown[] = [ctx.user.id]
  if (statusFilter === "open_all") {
    whereParts.push(`"status" <> 'closed'`)
  } else if (["open", "awaiting_customer", "awaiting_staff", "closed"].includes(statusFilter)) {
    params.push(statusFilter)
    whereParts.push(`"status" = $${params.length}`)
  }
  const where = whereParts.join(" AND ")

  const [{ rows }, { rows: countRows }] = await Promise.all([
    getPool().query(
      `SELECT "id", "ticket_number", "subject", "department", "priority", "status",
              "linked_service_id", "linked_invoice_id", "last_reply_at", "last_reply_by",
              "closed_at", "created_at", "updated_at"
       FROM "support_tickets"
       WHERE ${where}
       ORDER BY "last_reply_at" DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
    getPool().query<{ total: string }>(`SELECT count(*)::text AS total FROM "support_tickets" WHERE ${where}`, params),
  ])

  res.json({
    items: rows.map((t) => ({
      id: t.id,
      ticketNumber: t.ticket_number,
      subject: t.subject,
      department: t.department,
      priority: t.priority,
      status: t.status,
      linkedServiceId: t.linked_service_id,
      linkedInvoiceId: t.linked_invoice_id,
      lastReplyAt: t.last_reply_at,
      lastReplyBy: t.last_reply_by,
      closedAt: t.closed_at,
      createdAt: t.created_at,
      updatedAt: t.updated_at,
    })),
    page,
    limit,
    total: Number(countRows[0]?.total ?? 0),
  })
})

dashboardRouter.post("/tickets", ticketCreateLimiter, requireOnboardingComplete, async (req, res) => {
  const ctx = req.authCtx!
  const parsed = createTicketSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid ticket payload." })
    return
  }

  const data = parsed.data
  const pool = getPool()

  // Verify linked service/invoice ownership strictly
  let linkedServiceId: string | null = null
  if (data.linkedServiceId) {
    const svc = await pool.query<{ id: string }>(
      `SELECT "id" FROM "services" WHERE "id" = $1 AND "user_id" = $2 LIMIT 1`,
      [data.linkedServiceId, ctx.user.id]
    )
    if (!svc.rows[0]) {
      res.status(400).json({ error: "Linked service not found on your account." })
      return
    }
    linkedServiceId = svc.rows[0].id
  }

  let linkedInvoiceId: string | null = null
  if (data.linkedInvoiceId) {
    const inv = await pool.query<{ id: string }>(
      `SELECT "id" FROM "invoices" WHERE ("id" = $1 OR upper("invoice_number") = upper($1)) AND "user_id" = $2 LIMIT 1`,
      [data.linkedInvoiceId, ctx.user.id]
    )
    if (!inv.rows[0]) {
      res.status(400).json({ error: "Linked invoice not found on your account." })
      return
    }
    linkedInvoiceId = inv.rows[0].id
  }

  const ticket = await withTransaction(async (client) => {
    const ticketId = generateId()
    const msgId = generateId()
    const seqRes = await client.query<{ num: string }>(`SELECT nextval('ticket_number_seq')::text AS num`)
    const ticketNumber = `TK-${seqRes.rows[0].num}`

    const { rows } = await client.query(
      `INSERT INTO "support_tickets" (
         "id", "ticket_number", "user_id", "subject", "department", "priority",
         "status", "linked_service_id", "linked_invoice_id", "last_reply_at", "last_reply_by"
       ) VALUES ($1,$2,$3,$4,$5,$6,'open',$7,$8,now(),'customer')
       RETURNING *`,
      [ticketId, ticketNumber, ctx.user.id, data.subject, data.department, data.priority, linkedServiceId, linkedInvoiceId]
    )

    await client.query(
      `INSERT INTO "support_ticket_messages" (
         "id", "ticket_id", "author_user_id", "author_role", "author_name", "body", "is_internal_note"
       ) VALUES ($1,$2,$3,'customer',$4,$5,false)`,
      [msgId, ticketId, ctx.user.id, ctx.user.name || ctx.user.email, data.message]
    )

    const payload = {
      subject: `Support ticket ${ticketNumber} opened`,
      title: `Ticket ${ticketNumber} opened`,
      message: `We received your request: "${data.subject}". Our team will reply here and notify you when an update is posted.`,
      ticketId,
      ticketNumber,
      ticketSubject: data.subject,
      url: `${config.canonicalAppUrl}/dashboard/tickets/${encodeURIComponent(ticketId)}`,
    }

    await enqueueNotification(
      {
        idempotencyKey: `support:ticket_created:email:${ticketId}`,
        domain: "support",
        eventType: "support.ticket_created",
        channel: "email",
        recipientUserId: ctx.user.id,
        recipientAddress: ctx.user.email,
        payload,
      },
      client
    )

    if (ctx.discord) {
      await enqueueNotification(
        {
          idempotencyKey: `support:ticket_created:discord:${ticketId}`,
          domain: "support",
          eventType: "support.ticket_created",
          channel: "discord_dm",
          recipientUserId: ctx.user.id,
          recipientAddress: ctx.discord.discordUserId,
          fallbackEmail: ctx.user.emailVerified ? ctx.user.email : null,
          payload,
        },
        client
      )
    }

    return rows[0]
  })

  await recordAuditLog({
    userId: ctx.user.id,
    eventType: "support.ticket_created",
    requestId: req.requestId,
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
    metadata: { ticketId: ticket.id, ticketNumber: ticket.ticket_number },
  })

  res.status(201).json({
    ticket: {
      id: ticket.id,
      ticketNumber: ticket.ticket_number,
      subject: ticket.subject,
      department: ticket.department,
      priority: ticket.priority,
      status: ticket.status,
      linkedServiceId: ticket.linked_service_id,
      linkedInvoiceId: ticket.linked_invoice_id,
      lastReplyAt: ticket.last_reply_at,
      lastReplyBy: ticket.last_reply_by,
      createdAt: ticket.created_at,
    },
  })
})

dashboardRouter.get("/tickets/:ticketId", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const lookup = String(req.params.ticketId ?? "").trim()
  const pool = getPool()

  const { rows: tRows } = await pool.query(
    `SELECT * FROM "support_tickets"
     WHERE "user_id" = $1 AND ("id" = $2 OR upper("ticket_number") = upper($2))
     LIMIT 1`,
    [ctx.user.id, lookup]
  )
  const t = tRows[0]
  if (!t) {
    res.status(404).json({ error: "Ticket not found.", code: "NOT_FOUND" })
    return
  }

  // Strictly exclude staff-only internal notes
  const { rows: messages } = await pool.query(
    `SELECT "id", "author_role", "author_name", "body", "created_at"
     FROM "support_ticket_messages"
     WHERE "ticket_id" = $1 AND "is_internal_note" = false
     ORDER BY "created_at" ASC`,
    [t.id]
  )

  res.json({
    ticket: {
      id: t.id,
      ticketNumber: t.ticket_number,
      subject: t.subject,
      department: t.department,
      priority: t.priority,
      status: t.status,
      linkedServiceId: t.linked_service_id,
      linkedInvoiceId: t.linked_invoice_id,
      lastReplyAt: t.last_reply_at,
      lastReplyBy: t.last_reply_by,
      closedAt: t.closed_at,
      createdAt: t.created_at,
      updatedAt: t.updated_at,
    },
    messages: messages.map((m) => ({
      id: m.id,
      authorRole: m.author_role,
      authorName: m.author_name,
      body: m.body,
      createdAt: m.created_at,
    })),
  })
})

dashboardRouter.post("/tickets/:ticketId/replies", ticketReplyLimiter, requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const lookup = String(req.params.ticketId ?? "").trim()
  const parsed = replyTicketSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Reply cannot be empty." })
    return
  }

  const out = await withTransaction(async (client) => {
    const { rows: tRows } = await client.query(
      `SELECT "id", "ticket_number", "subject", "status" FROM "support_tickets"
       WHERE "user_id" = $1 AND ("id" = $2 OR upper("ticket_number") = upper($2))
       FOR UPDATE`,
      [ctx.user.id, lookup]
    )
    const t = tRows[0]
    if (!t) return null

    const msgId = generateId()
    const { rows: mRows } = await client.query(
      `INSERT INTO "support_ticket_messages" (
         "id", "ticket_id", "author_user_id", "author_role", "author_name", "body", "is_internal_note"
       ) VALUES ($1,$2,$3,'customer',$4,$5,false)
       RETURNING "id", "author_role", "author_name", "body", "created_at"`,
      [msgId, t.id, ctx.user.id, ctx.user.name || ctx.user.email, parsed.data.body]
    )

    await client.query(
      `UPDATE "support_tickets"
       SET "status" = 'awaiting_staff', "last_reply_at" = now(), "last_reply_by" = 'customer',
           "closed_at" = NULL, "updated_at" = now()
       WHERE "id" = $1`,
      [t.id]
    )

    return { ticketId: t.id, ticketNumber: t.ticket_number, message: mRows[0] }
  })

  if (!out) {
    res.status(404).json({ error: "Ticket not found.", code: "NOT_FOUND" })
    return
  }

  await recordAuditLog({
    userId: ctx.user.id,
    eventType: "support.ticket_replied",
    requestId: req.requestId,
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
    metadata: { ticketId: out.ticketId, by: "customer" },
  })

  res.status(201).json({
    ok: true,
    status: "awaiting_staff",
    message: {
      id: out.message.id,
      authorRole: out.message.author_role,
      authorName: out.message.author_name,
      body: out.message.body,
      createdAt: out.message.created_at,
    },
  })
})

dashboardRouter.post("/tickets/:ticketId/close", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const lookup = String(req.params.ticketId ?? "").trim()
  const { rowCount } = await getPool().query(
    `UPDATE "support_tickets"
     SET "status" = 'closed', "closed_at" = now(), "updated_at" = now()
     WHERE "user_id" = $1 AND ("id" = $2 OR upper("ticket_number") = upper($2))`,
    [ctx.user.id, lookup]
  )
  if (!rowCount) {
    res.status(404).json({ error: "Ticket not found.", code: "NOT_FOUND" })
    return
  }
  res.json({ ok: true, status: "closed" })
})

// ---------- ANNOUNCEMENTS (Public published only) ----------

dashboardRouter.get("/announcements", async (req, res) => {
  const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 12, 50)
  const [{ rows }, { rows: countRows }] = await Promise.all([
    getPool().query(
      `SELECT "id", "slug", "title", "summary", "body", "category", "published_at"
       FROM "announcements"
       WHERE "status" = 'published'
       ORDER BY "published_at" DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    ),
    getPool().query<{ total: string }>(`SELECT count(*)::text AS total FROM "announcements" WHERE "status" = 'published'`),
  ])
  res.json({
    items: rows.map((a) => ({
      id: a.id,
      slug: a.slug,
      title: a.title,
      summary: a.summary,
      body: a.body,
      category: a.category,
      publishedAt: a.published_at,
    })),
    page,
    limit,
    total: Number(countRows[0]?.total ?? 0),
  })
})

dashboardRouter.get("/announcements/:slugOrId", async (req, res) => {
  const lookup = String(req.params.slugOrId ?? "").trim()
  const { rows } = await getPool().query(
    `SELECT "id", "slug", "title", "summary", "body", "category", "published_at"
     FROM "announcements"
     WHERE "status" = 'published' AND ("id" = $1 OR "slug" = $1)
     LIMIT 1`,
    [lookup]
  )
  if (!rows[0]) {
    res.status(404).json({ error: "Announcement not found.", code: "NOT_FOUND" })
    return
  }
  const a = rows[0]
  res.json({
    id: a.id,
    slug: a.slug,
    title: a.title,
    summary: a.summary,
    body: a.body,
    category: a.category,
    publishedAt: a.published_at,
  })
})

// ---------- STAFF MANAGEMENT ROUTES (Strictly staff + MFA) ----------

const staffGuard = [requireOnboardingComplete, requireRole("support", "admin", "owner")] as const

dashboardRouter.get("/staff/quotes", ...staffGuard, async (req, res) => {
  const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 20, 50)
  const [{ rows }, { rows: countRows }] = await Promise.all([
    getPool().query<CustomerQuoteRow & { customer_email: string }>(
      `SELECT q.*, u."email" AS customer_email
       FROM "customer_quotes" q
       JOIN "user" u ON u."id" = q."user_id"
       ORDER BY q."created_at" DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    ),
    getPool().query<{ total: string }>(`SELECT count(*)::text AS total FROM "customer_quotes"`),
  ])
  res.json({
    items: rows.map((r) => ({ ...formatCustomerQuote(r), customerEmail: r.customer_email })),
    page,
    limit,
    total: Number(countRows[0]?.total ?? 0),
  })
})

const staffCreateQuoteSchema = z
  .object({
    userEmail: z.string().trim().email(),
    title: z.string().trim().min(3).max(160),
    description: z.string().trim().max(2000).default(""),
    location: z.enum(["Delhi", "Mumbai", "Noida"]).default("Delhi"),
    productKind: z.string().trim().min(2).max(40).default("custom"),
    lineItems: z
      .array(
        z.object({
          description: z.string().trim().min(1).max(160),
          detail: z.string().trim().max(240).default(""),
          amountPaise: z.number().int().min(0).max(500_000_000),
        })
      )
      .min(1)
      .max(20),
    expiresInDays: z.number().int().min(1).max(90).default(14),
    publish: z.boolean().default(true),
  })
  .strict()

dashboardRouter.post("/staff/quotes", ...staffGuard, async (req, res) => {
  const ctx = req.authCtx!
  const parsed = staffCreateQuoteSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid quote payload." })
    return
  }
  const d = parsed.data
  const pool = getPool()
  const { rows: targetRows } = await pool.query<{ id: string }>(
    `SELECT "id" FROM "user" WHERE lower("email") = lower($1) LIMIT 1`,
    [d.userEmail]
  )
  if (!targetRows[0]) {
    res.status(404).json({ error: "Customer account not found for that email." })
    return
  }

  const subtotalPaise = d.lineItems.reduce((sum, i) => sum + i.amountPaise, 0)
  const qId = generateId()
  const seqRes = await pool.query<{ num: string }>(`SELECT nextval('quote_number_seq')::text AS num`)
  const quoteNumber = `Q-${seqRes.rows[0].num}`
  const expiresAt = new Date(Date.now() + d.expiresInDays * 24 * 60 * 60 * 1000)
  const status = d.publish ? "ready_for_review" : "draft"

  const { rows } = await pool.query<CustomerQuoteRow>(
    `INSERT INTO "customer_quotes" (
       "id", "quote_number", "user_id", "created_by_user_id", "title", "description",
       "product_kind", "location", "line_items_json", "subtotal_paise", "total_paise",
       "currency", "status", "expires_at"
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$10,'INR',$11,$12)
     RETURNING *`,
    [
      qId,
      quoteNumber,
      targetRows[0].id,
      ctx.user.id,
      d.title,
      d.description,
      d.productKind,
      d.location,
      JSON.stringify(d.lineItems),
      subtotalPaise,
      status,
      expiresAt,
    ]
  )

  await recordAuditLog({
    userId: ctx.user.id,
    eventType: "staff.quote_created",
    requestId: req.requestId,
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
    metadata: { quoteId: qId, quoteNumber, targetUserId: targetRows[0].id, status, totalPaise: subtotalPaise },
  })

  res.status(201).json({ quote: formatCustomerQuote(rows[0]) })
})

dashboardRouter.get("/staff/tickets", ...staffGuard, async (req, res) => {
  const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 20, 50)
  const [{ rows }, { rows: countRows }] = await Promise.all([
    getPool().query(
      `SELECT t.*, u."email" AS customer_email, u."name" AS customer_name
       FROM "support_tickets" t
       JOIN "user" u ON u."id" = t."user_id"
       ORDER BY t."last_reply_at" DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    ),
    getPool().query<{ total: string }>(`SELECT count(*)::text AS total FROM "support_tickets"`),
  ])
  res.json({
    items: rows.map((t) => ({
      id: t.id,
      ticketNumber: t.ticket_number,
      subject: t.subject,
      department: t.department,
      priority: t.priority,
      status: t.status,
      customerEmail: t.customer_email,
      customerName: t.customer_name,
      lastReplyAt: t.last_reply_at,
      lastReplyBy: t.last_reply_by,
      createdAt: t.created_at,
    })),
    page,
    limit,
    total: Number(countRows[0]?.total ?? 0),
  })
})

dashboardRouter.get("/staff/tickets/:ticketId", ...staffGuard, async (req, res) => {
  const lookup = String(req.params.ticketId ?? "").trim()
  const pool = getPool()
  const { rows: tRows } = await pool.query(
    `SELECT t.*, u."email" AS customer_email, u."name" AS customer_name
     FROM "support_tickets" t
     JOIN "user" u ON u."id" = t."user_id"
     WHERE t."id" = $1 OR upper(t."ticket_number") = upper($1)
     LIMIT 1`,
    [lookup]
  )
  const t = tRows[0]
  if (!t) {
    res.status(404).json({ error: "Ticket not found." })
    return
  }
  const { rows: messages } = await pool.query(
    `SELECT "id", "author_role", "author_name", "body", "is_internal_note", "created_at"
     FROM "support_ticket_messages" WHERE "ticket_id" = $1 ORDER BY "created_at" ASC`,
    [t.id]
  )
  res.json({
    ticket: {
      id: t.id,
      ticketNumber: t.ticket_number,
      subject: t.subject,
      department: t.department,
      priority: t.priority,
      status: t.status,
      customerEmail: t.customer_email,
      customerName: t.customer_name,
      createdAt: t.created_at,
    },
    messages: messages.map((m) => ({
      id: m.id,
      authorRole: m.author_role,
      authorName: m.author_name,
      body: m.body,
      isInternalNote: m.is_internal_note,
      createdAt: m.created_at,
    })),
  })
})

const staffReplySchema = z
  .object({
    body: z.string().trim().min(2).max(4000),
    isInternalNote: z.boolean().default(false),
    status: z.enum(["awaiting_customer", "open", "closed"]).optional(),
  })
  .strict()

dashboardRouter.post("/staff/tickets/:ticketId/replies", ...staffGuard, async (req, res) => {
  const ctx = req.authCtx!
  const lookup = String(req.params.ticketId ?? "").trim()
  const parsed = staffReplySchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid reply payload." })
    return
  }
  const d = parsed.data

  const out = await withTransaction(async (client) => {
    const { rows: tRows } = await client.query(
      `SELECT t.*, u."email" AS customer_email, u."emailVerified" AS customer_email_verified,
              dp."discord_user_id" AS customer_discord_id
       FROM "support_tickets" t
       JOIN "user" u ON u."id" = t."user_id"
       LEFT JOIN "discord_profiles" dp ON dp."user_id" = t."user_id"
       WHERE t."id" = $1 OR upper(t."ticket_number") = upper($1)
       FOR UPDATE OF t`,
      [lookup]
    )
    const t = tRows[0]
    if (!t) return null

    const msgId = generateId()
    await client.query(
      `INSERT INTO "support_ticket_messages" (
         "id", "ticket_id", "author_user_id", "author_role", "author_name", "body", "is_internal_note"
       ) VALUES ($1,$2,$3,'staff',$4,$5,$6)`,
      [msgId, t.id, ctx.user.id, ctx.user.name || "HypeBite Support", d.body, d.isInternalNote]
    )

    if (!d.isInternalNote) {
      const nextStatus = d.status ?? "awaiting_customer"
      await client.query(
        `UPDATE "support_tickets"
         SET "status" = $2, "last_reply_at" = now(), "last_reply_by" = 'staff',
             "closed_at" = CASE WHEN $2 = 'closed' THEN now() ELSE NULL END,
             "updated_at" = now()
         WHERE "id" = $1`,
        [t.id, nextStatus]
      )

      // Notify customer via email + Discord DM (NEVER include internal notes)
      const payload = {
        subject: `Reply on ticket ${t.ticket_number}: ${t.subject}`,
        title: `New reply on ${t.ticket_number}`,
        message: `HypeBite Support replied to "${t.subject}". Open the ticket to read and respond.`,
        ticketId: t.id,
        ticketNumber: t.ticket_number,
        ticketSubject: t.subject,
        url: `${config.canonicalAppUrl}/dashboard/tickets/${encodeURIComponent(t.id)}`,
      }

      await enqueueNotification(
        {
          idempotencyKey: `support:ticket_reply:email:${msgId}`,
          domain: "support",
          eventType: "support.ticket_replied",
          channel: "email",
          recipientUserId: t.user_id,
          recipientAddress: t.customer_email,
          payload,
        },
        client
      )

      if (t.customer_discord_id) {
        await enqueueNotification(
          {
            idempotencyKey: `support:ticket_reply:discord:${msgId}`,
            domain: "support",
            eventType: "support.ticket_replied",
            channel: "discord_dm",
            recipientUserId: t.user_id,
            recipientAddress: t.customer_discord_id,
            fallbackEmail: t.customer_email_verified ? t.customer_email : null,
            payload,
          },
          client
        )
      }
    }

    return { ticketId: t.id, msgId }
  })

  if (!out) {
    res.status(404).json({ error: "Ticket not found." })
    return
  }

  await recordAuditLog({
    userId: ctx.user.id,
    eventType: d.isInternalNote ? "staff.ticket_note_added" : "staff.ticket_replied",
    requestId: req.requestId,
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
    metadata: { ticketId: out.ticketId, messageId: out.msgId, isInternalNote: d.isInternalNote },
  })

  res.status(201).json({ ok: true, messageId: out.msgId, isInternalNote: d.isInternalNote })
})

dashboardRouter.get("/staff/announcements", ...staffGuard, async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT "id", "slug", "title", "summary", "body", "category", "status", "published_at", "created_at", "updated_at"
     FROM "announcements" ORDER BY "created_at" DESC LIMIT 50`
  )
  res.json({
    items: rows.map((a) => ({
      id: a.id,
      slug: a.slug,
      title: a.title,
      summary: a.summary,
      body: a.body,
      category: a.category,
      status: a.status,
      publishedAt: a.published_at,
      createdAt: a.created_at,
      updatedAt: a.updated_at,
    })),
  })
})

const announcementCreateSchema = z
  .object({
    title: z.string().trim().min(4).max(160),
    summary: z.string().trim().min(8).max(320),
    body: z.string().trim().min(10).max(8000),
    category: z.enum(["maintenance", "update", "incident", "billing"]).default("update"),
    status: z.enum(["draft", "published"]).default("draft"),
  })
  .strict()

dashboardRouter.post("/staff/announcements", ...staffGuard, async (req, res) => {
  const ctx = req.authCtx!
  const parsed = announcementCreateSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid announcement." })
    return
  }
  const d = parsed.data
  const id = generateId()
  const slug = `${slugify(d.title)}-${id.slice(0, 6).toLowerCase()}`
  const { rows } = await getPool().query(
    `INSERT INTO "announcements" ("id", "slug", "title", "summary", "body", "category", "status", "published_at", "author_user_id")
     VALUES ($1,$2,$3,$4,$5,$6,$7,CASE WHEN $7 = 'published' THEN now() ELSE NULL END,$8)
     RETURNING *`,
    [id, slug, d.title, d.summary, d.body, d.category, d.status, ctx.user.id]
  )
  await recordAuditLog({
    userId: ctx.user.id,
    eventType: "staff.announcement_created",
    requestId: req.requestId,
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
    metadata: { announcementId: id, status: d.status },
  })
  const a = rows[0]
  res.status(201).json({
    announcement: {
      id: a.id,
      slug: a.slug,
      title: a.title,
      summary: a.summary,
      body: a.body,
      category: a.category,
      status: a.status,
      publishedAt: a.published_at,
    },
  })
})

const announcementPatchSchema = z
  .object({
    title: z.string().trim().min(4).max(160).optional(),
    summary: z.string().trim().min(8).max(320).optional(),
    body: z.string().trim().min(10).max(8000).optional(),
    category: z.enum(["maintenance", "update", "incident", "billing"]).optional(),
    status: z.enum(["draft", "published"]).optional(),
  })
  .strict()

dashboardRouter.patch("/staff/announcements/:id", ...staffGuard, async (req, res) => {
  const ctx = req.authCtx!
  const id = String(req.params.id ?? "").trim()
  const parsed = announcementPatchSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid update payload." })
    return
  }
  const d = parsed.data
  const { rows } = await getPool().query(
    `UPDATE "announcements"
     SET "title" = COALESCE($2, "title"),
         "summary" = COALESCE($3, "summary"),
         "body" = COALESCE($4, "body"),
         "category" = COALESCE($5, "category"),
         "status" = COALESCE($6, "status"),
         "published_at" = CASE
           WHEN $6 = 'published' AND "published_at" IS NULL THEN now()
           WHEN $6 = 'draft' THEN NULL
           ELSE "published_at"
         END,
         "updated_at" = now()
     WHERE "id" = $1
     RETURNING *`,
    [id, d.title ?? null, d.summary ?? null, d.body ?? null, d.category ?? null, d.status ?? null]
  )
  if (!rows[0]) {
    res.status(404).json({ error: "Announcement not found." })
    return
  }
  await recordAuditLog({
    userId: ctx.user.id,
    eventType: "staff.announcement_updated",
    requestId: req.requestId,
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
    metadata: { announcementId: id, status: rows[0].status },
  })
  res.json({ announcement: rows[0] })
})
