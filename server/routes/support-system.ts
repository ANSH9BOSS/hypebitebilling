import fs from "node:fs"
import path from "node:path"
import { Router } from "express"
import { z } from "zod"
import { config } from "../config.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import { generateId, getClientIp, getUserAgent, recordAuditLog } from "../lib/security.ts"
import { requireAuth, requireOnboardingComplete, requireOwner } from "../middleware/auth.ts"
import { parsePagination, pgRateLimit } from "../middleware/security.ts"
import { enqueueNotification } from "../notifications/outbox.ts"
import { createInAppNotification, getUserRestrictions } from "./customer-mgmt.ts"

export const customerSupportRouter = Router()
export const adminSupportRouter = Router()
export const notificationsRouter = Router()

adminSupportRouter.use(requireOnboardingComplete, requireOwner)

const createTicketLimiter = pgRateLimit({ name: "sup_ticket_create", windowSeconds: 60, max: 8 })
const replyLimiter = pgRateLimit({ name: "sup_ticket_reply", windowSeconds: 60, max: 20 })

const ATTACH_DIR = process.env.TICKET_ATTACHMENTS_DIR || "/var/lib/hypebite-attachments"
const ALLOWED_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".pdf", ".txt", ".log", ".conf", ".cfg", ".yml", ".yaml", ".json", ".properties"])
const ALLOWED_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "application/pdf", "text/plain", "application/json"])

function ensureAttachDir(): void {
  try { fs.mkdirSync(ATTACH_DIR, { recursive: true, mode: 0o700 }) } catch {}
}

function renderTemplate(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_, k: string) => vars[k.toLowerCase()] ?? "")
}

async function addTicketEvent(ticketId: string, actorUserId: string | null, actorName: string, eventType: string, detail: string, visibility: "public" | "internal" = "public") {
  await getPool().query(
    `INSERT INTO "support_ticket_events" ("id","ticket_id","actor_user_id","actor_name","event_type","detail","visibility")
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [generateId(), ticketId, actorUserId, actorName, eventType, detail, visibility]
  )
}

async function notifyOwnersNewTicketOrReply(title: string, body: string, href: string) {
  const { rows: owners } = await getPool().query<{ id: string }>(`SELECT "id" FROM "user" WHERE "role" = 'owner' AND "suspended_at" IS NULL`)
  for (const o of owners) {
    await createInAppNotification({ userId: o.id, category: "support", title, body, href })
  }
}

// ---------- IN-APP NOTIFICATIONS (/api/notifications/*) ----------

notificationsRouter.use(requireAuth)

notificationsRouter.get("/", async (req, res) => {
  const uid = req.authCtx!.user.id
  const cat = typeof req.query.category === "string" ? req.query.category.trim() : ""
  const params: unknown[] = [uid]
  let where = `"user_id" = $1`
  if (cat && ["support", "billing", "security", "service", "announcement", "maintenance", "account"].includes(cat)) {
    params.push(cat)
    where += ` AND "category" = $2`
  }
  const [{ rows }, { rows: unread }] = await Promise.all([
    getPool().query(`SELECT * FROM "in_app_notifications" WHERE ${where} ORDER BY "created_at" DESC LIMIT 60`, params),
    getPool().query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM "in_app_notifications" WHERE "user_id" = $1 AND "read_at" IS NULL`, [uid]),
  ])
  res.json({ items: rows, unreadCount: Number(unread[0]?.cnt ?? 0) })
})

notificationsRouter.get("/unread", async (req, res) => {
  const { rows } = await getPool().query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt FROM "in_app_notifications" WHERE "user_id" = $1 AND "read_at" IS NULL`,
    [req.authCtx!.user.id]
  )
  res.json({ unreadCount: Number(rows[0]?.cnt ?? 0) })
})

notificationsRouter.post("/:id/read", async (req, res) => {
  await getPool().query(
    `UPDATE "in_app_notifications" SET "read_at" = now() WHERE "id" = $1 AND "user_id" = $2 AND "read_at" IS NULL`,
    [String(req.params.id ?? ""), req.authCtx!.user.id]
  )
  res.json({ ok: true })
})

notificationsRouter.post("/read-all", async (req, res) => {
  await getPool().query(
    `UPDATE "in_app_notifications" SET "read_at" = now() WHERE "user_id" = $1 AND "read_at" IS NULL`,
    [req.authCtx!.user.id]
  )
  res.json({ ok: true })
})

notificationsRouter.get("/stream", async (req, res) => {
  const uid = req.authCtx!.user.id
  res.setHeader("Content-Type", "text/event-stream")
  res.setHeader("Cache-Control", "no-cache, no-transform")
  res.setHeader("Connection", "keep-alive")
  res.setHeader("X-Accel-Buffering", "no")
  res.flushHeaders?.()

  let lastTs = new Date().toISOString()
  const seenIds = new Set<string>()
  const rememberSeen = (id: string) => {
    seenIds.add(id)
    if (seenIds.size > 500) {
      const first = seenIds.values().next().value
      if (first) seenIds.delete(first)
    }
  }
  const { rows: initRows } = await getPool().query<{ id: string }>(
    `SELECT "id" FROM "in_app_notifications" WHERE "user_id" = $1 ORDER BY "created_at" DESC LIMIT 60`,
    [uid]
  )
  for (const ir of initRows) rememberSeen(String(ir.id))
  const { rows: initCnt } = await getPool().query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM "in_app_notifications" WHERE "user_id" = $1 AND "read_at" IS NULL`, [uid])
  res.write(`event: connected\ndata: ${JSON.stringify({ unreadCount: Number(initCnt[0]?.cnt ?? 0) })}\n\n`)

  const timer = setInterval(async () => {
    try {
      // Use >= with seenIds deduplication because JS Date.toISOString() truncates PostgreSQL microseconds
      const { rows } = await getPool().query(
        `SELECT * FROM "in_app_notifications" WHERE "user_id" = $1 AND "created_at" >= $2::timestamptz ORDER BY "created_at" ASC LIMIT 25`,
        [uid, lastTs]
      )
      for (const r of rows) {
        const rid = String(r.id)
        const tsIso = new Date(r.created_at).toISOString()
        if (tsIso > lastTs) lastTs = tsIso
        if (seenIds.has(rid)) continue
        rememberSeen(rid)
        res.write(`event: notification\ndata: ${JSON.stringify(r)}\n\n`)
      }
    } catch {}
  }, 2500)
  const hb = setInterval(() => { try { res.write(": heartbeat\n\n") } catch {} }, 15000)
  req.on("close", () => { clearInterval(timer); clearInterval(hb) })
})

// ---------- CUSTOMER SUPPORT TICKETS (/api/tickets/*) ----------

customerSupportRouter.get("/departments", async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT "id","slug","name","description","default_priority","allow_attachments","expected_response_minutes"
     FROM "support_departments" WHERE "enabled" = true ORDER BY "display_order" ASC, "name" ASC`
  )
  res.json({ items: rows })
})

customerSupportRouter.get("/", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 20, 50)
  const statusFilter = typeof req.query.status === "string" ? req.query.status.trim() : ""
  const conds = [`"user_id" = $1`]
  const params: unknown[] = [ctx.user.id]
  if (statusFilter === "open_all") conds.push(`"status" NOT IN ('closed','archived')`)
  else if (statusFilter) { params.push(statusFilter); conds.push(`"status" = $${params.length}`) }
  const where = conds.join(" AND ")

  const [{ rows }, { rows: cnt }] = await Promise.all([
    getPool().query(
      `SELECT "id","ticket_number","subject","department","priority","status","linked_service_id",
              "linked_invoice_id","unread_customer","last_reply_at","last_reply_by","closed_at","resolved_at","created_at","updated_at"
       FROM "support_tickets" WHERE ${where} ORDER BY "last_reply_at" DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
    getPool().query<{ total: string }>(`SELECT count(*)::text AS total FROM "support_tickets" WHERE ${where}`, params),
  ])
  res.json({ items: rows.map(mapTicketCamel), page, limit, total: Number(cnt[0]?.total ?? 0) })
})

function mapTicketCamel(t: Record<string, unknown>) {
  return {
    id: t.id,
    ticketNumber: t.ticket_number,
    subject: t.subject,
    department: t.department,
    priority: t.priority,
    status: t.status,
    linkedServiceId: t.linked_service_id,
    linkedInvoiceId: t.linked_invoice_id,
    unreadCustomer: Boolean(t.unread_customer),
    lastReplyAt: t.last_reply_at,
    lastReplyBy: t.last_reply_by,
    closedAt: t.closed_at,
    resolvedAt: t.resolved_at,
    createdAt: t.created_at,
    updatedAt: t.updated_at,
  }
}

customerSupportRouter.post("/", createTicketLimiter, requireOnboardingComplete, async (req, res) => {
  const ctx = req.authCtx!
  const restrictions = await getUserRestrictions(ctx.user.id)
  if (restrictions.blockTickets) {
    res.status(403).json({ error: restrictions.customerMessage || "Ticket creation is currently restricted on your account.", code: "ACCOUNT_RESTRICTED" })
    return
  }

  const parsed = z.object({
    subject: z.string().trim().min(4).max(140),
    department: z.string().trim().min(2).max(40).default("general"),
    priority: z.enum(["low", "normal", "high", "urgent", "critical"]).default("normal"),
    message: z.string().trim().min(10).max(6000),
    linkedServiceId: z.string().trim().max(100).optional().nullable(),
    linkedInvoiceId: z.string().trim().max(100).optional().nullable(),
    preferredChannel: z.enum(["both", "email", "discord", "panel"]).default("both"),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid ticket." }); return }

  const d = parsed.data
  const pool = getPool()

  const { rows: auto } = await pool.query(`SELECT "max_open_tickets_per_customer" FROM "support_automation_settings" WHERE "id"='default'`)
  const maxOpen = Number(auto[0]?.max_open_tickets_per_customer ?? 10)
  const { rows: openCnt } = await pool.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM "support_tickets" WHERE "user_id" = $1 AND "status" NOT IN ('closed','archived','resolved')`, [ctx.user.id])
  if (Number(openCnt[0]?.cnt ?? 0) >= maxOpen) {
    res.status(429).json({ error: `You already have ${maxOpen} open tickets. Close a resolved ticket before opening another.` })
    return
  }

  let linkedServiceId: string | null = null
  if (d.linkedServiceId) {
    const svc = await pool.query(`SELECT "id" FROM "services" WHERE "id" = $1 AND "user_id" = $2 LIMIT 1`, [d.linkedServiceId, ctx.user.id])
    if (!svc.rows[0]) { res.status(400).json({ error: "Linked service not found on your account." }); return }
    linkedServiceId = String(svc.rows[0].id)
  }
  let linkedInvoiceId: string | null = null
  if (d.linkedInvoiceId) {
    const inv = await pool.query(`SELECT "id" FROM "invoices" WHERE ("id" = $1 OR upper("invoice_number") = upper($1)) AND "user_id" = $2 LIMIT 1`, [d.linkedInvoiceId, ctx.user.id])
    if (!inv.rows[0]) { res.status(400).json({ error: "Linked invoice not found on your account." }); return }
    linkedInvoiceId = String(inv.rows[0].id)
  }

  const created = await withTransaction(async (client) => {
    const ticketId = generateId()
    const msgId = generateId()
    const seq = await client.query<{ num: string }>(`SELECT nextval('ticket_number_seq')::text AS num`)
    const ticketNumber = `HB-TKT-${String(seq.rows[0].num).padStart(6, "0")}`
    const { rows } = await client.query(
      `INSERT INTO "support_tickets" (
         "id","ticket_number","user_id","subject","department","priority","status",
         "linked_service_id","linked_invoice_id","preferred_channel","last_reply_at","last_reply_by","unread_owner","unread_customer"
       ) VALUES ($1,$2,$3,$4,$5,$6,'open',$7,$8,$9,now(),'customer',true,false) RETURNING *`,
      [ticketId, ticketNumber, ctx.user.id, d.subject, d.department, d.priority, linkedServiceId, linkedInvoiceId, d.preferredChannel]
    )
    await client.query(
      `INSERT INTO "support_ticket_messages" ("id","ticket_id","author_user_id","author_role","author_name","body","is_internal_note")
       VALUES ($1,$2,$3,'customer',$4,$5,false)`,
      [msgId, ticketId, ctx.user.id, ctx.user.name || ctx.user.email, d.message]
    )
    await client.query(
      `INSERT INTO "support_ticket_events" ("id","ticket_id","actor_user_id","actor_name","event_type","detail","visibility")
       VALUES ($1,$2,$3,$4,'created',$5,'public')`,
      [generateId(), ticketId, ctx.user.id, ctx.user.name || ctx.user.email, `Ticket ${ticketNumber} opened (${d.department} · ${d.priority})`]
    )
    await enqueueNotification({
      idempotencyKey: `support:ticket_created:email:${ticketId}`,
      domain: "support",
      eventType: "support.ticket_created",
      channel: "email",
      recipientAddress: ctx.user.email,
      payload: {
        subject: `${ticketNumber}: ${d.subject}`,
        title: `Ticket ${ticketNumber} received`,
        message: `We received your request in ${d.department}. Our team will reply directly in your dashboard.`,
        ticketId,
        ticketNumber,
        url: `${config.canonicalAppUrl}/dashboard/tickets/${encodeURIComponent(ticketId)}`,
      },
    }, client)
    return rows[0]
  })

  await notifyOwnersNewTicketOrReply(
    `New ticket ${created.ticket_number}`,
    `${ctx.user.email}: ${d.subject}`,
    `/admin/tickets/${encodeURIComponent(created.id)}`
  )
  await recordAuditLog({
    userId: ctx.user.id,
    targetId: created.id,
    eventType: "support.ticket_created",
    requestId: req.requestId,
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
    metadata: { ticketNumber: created.ticket_number, department: d.department, priority: d.priority },
  })
  res.status(201).json({ ticket: mapTicketCamel(created) })
})

customerSupportRouter.get("/:id", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const id = String(req.params.id ?? "").trim()
  const { rows } = await getPool().query(
    `SELECT * FROM "support_tickets" WHERE "id" = $1 AND "user_id" = $2 LIMIT 1`,
    [id, ctx.user.id]
  )
  if (!rows[0]) { res.status(404).json({ error: "Ticket not found." }); return }
  const [msgs, events, atts, rating] = await Promise.all([
    // STRICT customer privacy: internal notes are NEVER returned in SQL!
    getPool().query(
      `SELECT "id","author_role","author_name","body","reply_to_message_id","edited_at","created_at"
       FROM "support_ticket_messages" WHERE "ticket_id" = $1 AND "is_internal_note" = false ORDER BY "created_at" ASC`,
      [id]
    ),
    getPool().query(
      `SELECT "id","actor_name","event_type","detail","created_at"
       FROM "support_ticket_events" WHERE "ticket_id" = $1 AND "visibility" = 'public' ORDER BY "created_at" ASC`,
      [id]
    ),
    getPool().query(
      `SELECT "id","original_name","mime_type","size_bytes","created_at"
       FROM "support_ticket_attachments" WHERE "ticket_id" = $1 AND "is_internal" = false ORDER BY "created_at" DESC`,
      [id]
    ),
    getPool().query(`SELECT "rating","resolved","feedback","created_at" FROM "support_ticket_ratings" WHERE "ticket_id" = $1 LIMIT 1`, [id]),
  ])
  res.json({
    ticket: mapTicketCamel(rows[0]),
    messages: msgs.rows.map((m) => ({
      id: m.id,
      authorRole: m.author_role,
      authorName: m.author_name,
      body: m.body,
      replyToMessageId: m.reply_to_message_id,
      editedAt: m.edited_at,
      createdAt: m.created_at,
    })),
    events: events.rows,
    attachments: atts.rows,
    rating: rating.rows[0] ?? null,
  })
})

customerSupportRouter.get("/:id/stream", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const id = String(req.params.id ?? "").trim()
  const { rows: own } = await getPool().query(`SELECT "id" FROM "support_tickets" WHERE "id" = $1 AND "user_id" = $2 LIMIT 1`, [id, ctx.user.id])
  if (!own[0]) { res.status(404).json({ error: "Ticket not found." }); return }

  res.setHeader("Content-Type", "text/event-stream")
  res.setHeader("Cache-Control", "no-cache, no-transform")
  res.setHeader("Connection", "keep-alive")
  res.setHeader("X-Accel-Buffering", "no")
  res.flushHeaders?.()

  let lastTs = new Date(Date.now() - 5000).toISOString()
  let lastStatus = ""
  const seenMsgIds = new Set<string>()
  const { rows: initMsgs } = await getPool().query<{ id: string }>(
    `SELECT "id" FROM "support_ticket_messages" WHERE "ticket_id" = $1 AND "is_internal_note" = false ORDER BY "created_at" DESC LIMIT 100`,
    [id]
  )
  for (const m of initMsgs) seenMsgIds.add(String(m.id))
  const { rows: initSt } = await getPool().query<{ status: string }>(`SELECT "status" FROM "support_tickets" WHERE "id" = $1`, [id])
  lastStatus = String(initSt[0]?.status ?? "")
  res.write(`event: connected\ndata: ${JSON.stringify({ ticketId: id, status: lastStatus })}\n\n`)

  const timer = setInterval(async () => {
    try {
      const { rows } = await getPool().query(
        `SELECT "id","author_role","author_name","body","reply_to_message_id","created_at"
         FROM "support_ticket_messages"
         WHERE "ticket_id" = $1 AND "is_internal_note" = false AND "created_at" >= $2::timestamptz
         ORDER BY "created_at" ASC LIMIT 30`,
        [id, lastTs]
      )
      for (const m of rows) {
        const mid = String(m.id)
        const tsIso = new Date(m.created_at).toISOString()
        if (tsIso > lastTs) lastTs = tsIso
        if (seenMsgIds.has(mid)) continue
        seenMsgIds.add(mid)
        res.write(`event: message\ndata: ${JSON.stringify({ id: m.id, authorRole: m.author_role, authorName: m.author_name, body: m.body, replyToMessageId: m.reply_to_message_id, createdAt: m.created_at })}\n\n`)
      }
      const { rows: stRows } = await getPool().query<{ status: string }>(`SELECT "status" FROM "support_tickets" WHERE "id" = $1`, [id])
      const nextStatus = stRows[0] ? String(stRows[0].status) : "deleted"
      if (nextStatus !== lastStatus) {
        lastStatus = nextStatus
        res.write(`event: status\ndata: ${JSON.stringify({ ticketId: id, status: nextStatus })}\n\n`)
      }
    } catch {}
  }, 1500)
  const hb = setInterval(() => { try { res.write(": heartbeat\n\n") } catch {} }, 15000)
  req.on("close", () => { clearInterval(timer); clearInterval(hb) })
})

customerSupportRouter.post("/:id/messages", replyLimiter, requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const id = String(req.params.id ?? "").trim()
  const parsed = z.object({
    body: z.string().trim().min(1).max(6000),
    replyToMessageId: z.string().trim().max(100).optional().nullable(),
    clientMsgId: z.string().trim().max(80).optional().nullable(),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Reply cannot be empty." }); return }

  const { rows: tRows } = await getPool().query(`SELECT * FROM "support_tickets" WHERE "id" = $1 AND "user_id" = $2 LIMIT 1`, [id, ctx.user.id])
  if (!tRows[0]) { res.status(404).json({ error: "Ticket not found." }); return }
  if (["closed", "archived"].includes(tRows[0].status)) {
    res.status(409).json({ error: "Reopen this ticket before posting a new reply." })
    return
  }

  const msgId = generateId()
  const { rows: inserted } = await getPool().query(
    `INSERT INTO "support_ticket_messages" ("id","ticket_id","author_user_id","author_role","author_name","body","is_internal_note","reply_to_message_id","client_msg_id")
     VALUES ($1,$2,$3,'customer',$4,$5,false,$6,$7)
     ON CONFLICT ("ticket_id","client_msg_id") WHERE "client_msg_id" IS NOT NULL DO NOTHING
     RETURNING "id","author_role","author_name","body","reply_to_message_id","created_at"`,
    [msgId, id, ctx.user.id, ctx.user.name || ctx.user.email, parsed.data.body, parsed.data.replyToMessageId ?? null, parsed.data.clientMsgId ?? null]
  )
  await getPool().query(
    `UPDATE "support_tickets" SET "status" = CASE WHEN "status"='awaiting_customer' THEN 'awaiting_owner' ELSE "status" END,
     "last_reply_at" = now(), "last_reply_by" = 'customer', "unread_owner" = true, "unread_customer" = false, "updated_at" = now()
     WHERE "id" = $1`,
    [id]
  )
  await notifyOwnersNewTicketOrReply(`Reply on ${tRows[0].ticket_number}`, `${ctx.user.email}: ${parsed.data.body.slice(0, 120)}`, `/admin/tickets/${encodeURIComponent(id)}`)
  res.status(201).json({ ok: true, message: inserted[0] ?? null, deduplicated: !inserted[0] })
})

customerSupportRouter.post("/:id/read", requireAuth, async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  await getPool().query(`UPDATE "support_tickets" SET "unread_customer" = false WHERE "id" = $1 AND "user_id" = $2`, [id, req.authCtx!.user.id])
  await getPool().query(`UPDATE "support_ticket_messages" SET "read_by_customer_at" = now() WHERE "ticket_id" = $1 AND "is_internal_note" = false AND "author_role" = 'staff' AND "read_by_customer_at" IS NULL`, [id])
  res.json({ ok: true })
})

customerSupportRouter.post("/:id/close", requireAuth, async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const { rows } = await getPool().query(
    `UPDATE "support_tickets" SET "status"='closed',"closed_at"=now(),"updated_at"=now() WHERE "id"=$1 AND "user_id"=$2 RETURNING *`,
    [id, req.authCtx!.user.id]
  )
  if (!rows[0]) { res.status(404).json({ error: "Ticket not found." }); return }
  await addTicketEvent(id, req.authCtx!.user.id, req.authCtx!.user.name || req.authCtx!.user.email, "closed", "Closed by customer", "public")
  res.json({ ok: true, ticket: mapTicketCamel(rows[0]) })
})

customerSupportRouter.delete("/:id", requireAuth, async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const { rows } = await getPool().query<{ id: string; status: string }>(
    `SELECT "id","status" FROM "support_tickets" WHERE "id" = $1 AND "user_id" = $2 LIMIT 1`,
    [id, req.authCtx!.user.id]
  )
  if (!rows[0]) { res.status(404).json({ error: "Ticket not found." }); return }
  if (!["closed", "archived", "resolved"].includes(rows[0].status)) {
    res.status(409).json({ error: "Close this ticket before deleting it." })
    return
  }
  const { rows: atts } = await getPool().query<{ storage_key: string }>(`SELECT "storage_key" FROM "support_ticket_attachments" WHERE "ticket_id" = $1`, [id])
  await getPool().query(`DELETE FROM "support_tickets" WHERE "id" = $1 AND "user_id" = $2`, [id, req.authCtx!.user.id])
  for (const a of atts) {
    try { fs.unlinkSync(path.join(ATTACH_DIR, path.basename(a.storage_key))) } catch {}
  }
  res.json({ ok: true, deleted: id })
})

customerSupportRouter.post("/:id/reopen", requireAuth, async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const { rows } = await getPool().query(
    `UPDATE "support_tickets" SET "status"='open',"closed_at"=NULL,"reopened_count"="reopened_count"+1,"unread_owner"=true,"updated_at"=now()
     WHERE "id"=$1 AND "user_id"=$2 RETURNING *`,
    [id, req.authCtx!.user.id]
  )
  if (!rows[0]) { res.status(404).json({ error: "Ticket not found." }); return }
  await addTicketEvent(id, req.authCtx!.user.id, req.authCtx!.user.name || req.authCtx!.user.email, "reopened", "Reopened by customer", "public")
  res.json({ ok: true, ticket: mapTicketCamel(rows[0]) })
})

customerSupportRouter.post("/:id/rating", requireAuth, async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const parsed = z.object({
    rating: z.number().int().min(1).max(5),
    resolved: z.boolean().default(true),
    feedback: z.string().trim().max(1000).default(""),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Rating must be 1 to 5 stars." }); return }
  const { rows: own } = await getPool().query(`SELECT "id" FROM "support_tickets" WHERE "id" = $1 AND "user_id" = $2`, [id, req.authCtx!.user.id])
  if (!own[0]) { res.status(404).json({ error: "Ticket not found." }); return }
  const { rows } = await getPool().query(
    `INSERT INTO "support_ticket_ratings" ("id","ticket_id","user_id","rating","resolved","feedback")
     VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT ("ticket_id") DO NOTHING RETURNING *`,
    [generateId(), id, req.authCtx!.user.id, parsed.data.rating, parsed.data.resolved, parsed.data.feedback]
  )
  if (!rows[0]) { res.status(409).json({ error: "You have already rated this ticket." }); return }
  res.status(201).json({ rating: rows[0] })
})

// Base64 JSON attachment upload (strictly validated; blocks executables, HTML, SVG, JS)
customerSupportRouter.post("/:id/attachments", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const id = String(req.params.id ?? "").trim()
  const { rows: own } = await getPool().query(`SELECT "id" FROM "support_tickets" WHERE "id" = $1 AND "user_id" = $2`, [id, ctx.user.id])
  if (!own[0]) { res.status(404).json({ error: "Ticket not found." }); return }

  const parsed = z.object({
    filename: z.string().trim().min(1).max(120),
    mimeType: z.string().trim().max(80),
    contentBase64: z.string().min(1).max(7_000_000),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Invalid attachment payload." }); return }

  const ext = path.extname(parsed.data.filename).toLowerCase()
  if (!ALLOWED_EXTS.has(ext) || !ALLOWED_MIMES.has(parsed.data.mimeType.toLowerCase())) {
    res.status(400).json({ error: "File type not permitted. Allowed: PNG, JPG, WEBP, PDF, TXT, LOG, YAML, JSON, CONF." })
    return
  }
  const buf = Buffer.from(parsed.data.contentBase64, "base64")
  if (buf.length > 5 * 1024 * 1024) {
    res.status(400).json({ error: "Attachment exceeds 5 MB limit." })
    return
  }
  ensureAttachDir()
  const attId = generateId()
  const storageKey = `${id}_${attId}${ext}`
  fs.writeFileSync(path.join(ATTACH_DIR, storageKey), buf, { mode: 0o600 })
  const { rows } = await getPool().query(
    `INSERT INTO "support_ticket_attachments" ("id","ticket_id","uploaded_by_user_id","original_name","storage_key","mime_type","size_bytes","is_internal")
     VALUES ($1,$2,$3,$4,$5,$6,$7,false) RETURNING "id","original_name","mime_type","size_bytes","created_at"`,
    [attId, id, ctx.user.id, path.basename(parsed.data.filename), storageKey, parsed.data.mimeType, buf.length]
  )
  res.status(201).json({ attachment: rows[0] })
})

customerSupportRouter.get("/:id/attachments/:attId", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const { id, attId } = req.params
  const { rows } = await getPool().query(
    `SELECT a.*, t."user_id" FROM "support_ticket_attachments" a JOIN "support_tickets" t ON t."id" = a."ticket_id"
     WHERE a."id" = $1 AND a."ticket_id" = $2 AND a."is_internal" = false LIMIT 1`,
    [attId, id]
  )
  if (!rows[0] || (rows[0].user_id !== ctx.user.id && ctx.user.role !== "owner")) {
    res.status(404).json({ error: "Attachment not found." })
    return
  }
  const fullPath = path.join(ATTACH_DIR, path.basename(rows[0].storage_key))
  if (!fs.existsSync(fullPath)) { res.status(404).json({ error: "Attachment file unavailable." }); return }
  res.setHeader("X-Content-Type-Options", "nosniff")
  res.setHeader("Content-Type", String(rows[0].mime_type))
  res.setHeader("Content-Disposition", `attachment; filename="${String(rows[0].original_name).replace(/["\r\n]/g, "")}"`)
  fs.createReadStream(fullPath).pipe(res)
})

// ---------- OWNER SUPPORT INBOX (/api/admin/tickets/*) ----------

adminSupportRouter.get("/analytics", async (_req, res) => {
  const pool = getPool()
  const [counts, avgTimes, byDept, byOwner, ratings] = await Promise.all([
    pool.query(`
      SELECT
        count(*)::int AS total_tickets,
        count(*) FILTER (WHERE "status" NOT IN ('closed','archived','resolved'))::int AS open_tickets,
        count(*) FILTER (WHERE "status" IN ('closed','resolved'))::int AS closed_tickets,
        count(*) FILTER (WHERE "assigned_owner_id" IS NULL AND "status" NOT IN ('closed','archived'))::int AS unassigned_tickets,
        count(*) FILTER (WHERE "status" IN ('open','new','awaiting_owner','awaiting_staff'))::int AS awaiting_owner,
        count(*) FILTER (WHERE "status" = 'escalated')::int AS escalated_tickets,
        count(*) FILTER (WHERE "reopened_count" > 0)::int AS reopened_tickets
      FROM "support_tickets"
    `),
    pool.query(`
      SELECT
        COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM ("first_response_at" - "created_at")) / 60))::int, 0) AS avg_first_response_min,
        COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM ("resolved_at" - "created_at")) / 60))::int, 0) AS avg_resolution_min
      FROM "support_tickets"
    `),
    pool.query(`SELECT "department", count(*)::int AS count FROM "support_tickets" GROUP BY 1 ORDER BY 2 DESC`),
    pool.query(`
      SELECT COALESCE(u."email",'Unassigned') AS owner_email, count(*)::int AS count
      FROM "support_tickets" t LEFT JOIN "user" u ON u."id" = t."assigned_owner_id"
      GROUP BY 1 ORDER BY 2 DESC
    `),
    pool.query(`SELECT count(*)::int AS total_ratings, COALESCE(ROUND(AVG("rating")::numeric, 2), 0)::float AS avg_rating FROM "support_ticket_ratings"`),
  ])
  const c = counts.rows[0] ?? {}
  res.json({
    ...c,
    ...avgTimes.rows[0],
    reopenRatePct: c.total_tickets > 0 ? Math.round((Number(c.reopened_tickets) / Number(c.total_tickets)) * 100) : 0,
    ratings: ratings.rows[0] ?? { total_ratings: 0, avg_rating: 0 },
    byDepartment: byDept.rows,
    byOwner: byOwner.rows,
  })
})

adminSupportRouter.get("/departments", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "support_departments" ORDER BY "display_order" ASC, "name" ASC`)
  res.json({ items: rows })
})

adminSupportRouter.post("/departments", async (req, res) => {
  const parsed = z.object({
    slug: z.string().trim().min(2).max(40).regex(/^[a-z0-9-]+$/),
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(240).default(""),
    defaultPriority: z.enum(["low", "normal", "high", "urgent", "critical"]).default("normal"),
    expectedResponseMinutes: z.number().int().min(5).max(10080).default(60),
    enabled: z.boolean().default(true),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid department." }); return }
  const d = parsed.data
  const { rows } = await getPool().query(
    `INSERT INTO "support_departments" ("id","slug","name","description","default_priority","expected_response_minutes","enabled")
     VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT ("slug") DO UPDATE SET
       "name"=EXCLUDED."name","description"=EXCLUDED."description","default_priority"=EXCLUDED."default_priority",
       "expected_response_minutes"=EXCLUDED."expected_response_minutes","enabled"=EXCLUDED."enabled","updated_at"=now()
     RETURNING *`,
    [`dept-${d.slug}`, d.slug, d.name, d.description, d.defaultPriority, d.expectedResponseMinutes, d.enabled]
  )
  res.status(201).json({ department: rows[0] })
})

adminSupportRouter.get("/templates", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "ticket_saved_replies" ORDER BY "is_favorite" DESC, "title" ASC`)
  res.json({ items: rows })
})

adminSupportRouter.post("/templates", async (req, res) => {
  const parsed = z.object({
    id: z.string().trim().optional(),
    title: z.string().trim().min(2).max(100),
    department: z.string().trim().max(40).default("general"),
    category: z.string().trim().max(40).default("general"),
    body: z.string().trim().min(4).max(3000),
    isFavorite: z.boolean().default(false),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Invalid template." }); return }
  const d = parsed.data
  const { rows } = await getPool().query(
    `INSERT INTO "ticket_saved_replies" ("id","title","department","category","body","is_favorite","created_by_user_id")
     VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT ("id") DO UPDATE SET
       "title"=EXCLUDED."title","department"=EXCLUDED."department","category"=EXCLUDED."category","body"=EXCLUDED."body","is_favorite"=EXCLUDED."is_favorite","updated_at"=now()
     RETURNING *`,
    [d.id || generateId(), d.title, d.department, d.category, d.body, d.isFavorite, req.authCtx!.user.id]
  )
  res.status(201).json({ template: rows[0] })
})

adminSupportRouter.delete("/templates/:id", async (req, res) => {
  await getPool().query(`DELETE FROM "ticket_saved_replies" WHERE "id" = $1`, [String(req.params.id ?? "")])
  res.json({ ok: true })
})

adminSupportRouter.get("/automation", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "support_automation_settings" WHERE "id"='default' LIMIT 1`)
  res.json({ settings: rows[0] ?? null })
})

adminSupportRouter.put("/automation", async (req, res) => {
  const parsed = z.object({
    firstUnansweredAlertMinutes: z.number().int().min(5).max(1440).default(30),
    followUpAlertMinutes: z.number().int().min(10).max(2880).default(120),
    customerInactivityReminderHours: z.number().int().min(1).max(336).default(24),
    autoCloseAwaitingCustomerHours: z.number().int().min(1).max(720).default(72),
    reopenWindowDays: z.number().int().min(1).max(90).default(7),
    roundRobinEnabled: z.boolean().default(true),
    maxOpenTicketsPerCustomer: z.number().int().min(1).max(100).default(10),
    maxMessagesPerMinute: z.number().int().min(1).max(120).default(15),
    maxAttachmentSizeMb: z.number().int().min(1).max(25).default(5),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Invalid automation settings." }); return }
  const d = parsed.data
  const { rows } = await getPool().query(
    `UPDATE "support_automation_settings" SET
       "first_unanswered_alert_minutes"=$1,"follow_up_alert_minutes"=$2,"customer_inactivity_reminder_hours"=$3,
       "auto_close_awaiting_customer_hours"=$4,"reopen_window_days"=$5,"round_robin_enabled"=$6,
       "max_open_tickets_per_customer"=$7,"max_messages_per_minute"=$8,"max_attachment_size_mb"=$9,
       "updated_by_user_id"=$10,"updated_at"=now()
     WHERE "id"='default' RETURNING *`,
    [d.firstUnansweredAlertMinutes, d.followUpAlertMinutes, d.customerInactivityReminderHours, d.autoCloseAwaitingCustomerHours, d.reopenWindowDays, d.roundRobinEnabled, d.maxOpenTicketsPerCustomer, d.maxMessagesPerMinute, d.maxAttachmentSizeMb, req.authCtx!.user.id]
  )
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, eventType: "admin.support_automation_updated", metadata: d })
  res.json({ settings: rows[0] })
})

adminSupportRouter.get("/settings", async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "support_automation_settings" WHERE "id"='default' LIMIT 1`)
  res.json({ settings: rows[0] ?? null })
})

adminSupportRouter.get("/", async (req, res) => {
  const view = typeof req.query.view === "string" ? req.query.view.trim() : "inbox"
  const q = typeof req.query.q === "string" ? req.query.q.trim() : ""
  const conds: string[] = []
  const params: unknown[] = []
  if (view === "unassigned") conds.push(`t."assigned_owner_id" IS NULL AND t."status" NOT IN ('closed','archived')`)
  else if (view === "open") conds.push(`t."status" IN ('new','open','in_progress','awaiting_owner','awaiting_staff','escalated')`)
  else if (view === "pending") conds.push(`t."status" IN ('awaiting_customer','on_hold')`)
  else if (view === "closed") conds.push(`t."status" IN ('closed','resolved')`)
  else if (view === "archived") conds.push(`t."status" = 'archived'`)
  if (q) {
    params.push(`%${q}%`)
    conds.push(`(t."ticket_number" ILIKE $${params.length} OR t."subject" ILIKE $${params.length} OR u."email" ILIKE $${params.length})`)
  }
  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : ""
  const { rows } = await getPool().query(
    `SELECT t.*, u."email" AS customer_email, u."name" AS customer_name, u."customer_code",
            ow."email" AS assigned_owner_email,
            (SELECT m."body" FROM "support_ticket_messages" m WHERE m."ticket_id" = t."id" ORDER BY m."created_at" DESC LIMIT 1) AS last_message_preview
     FROM "support_tickets" t
     JOIN "user" u ON u."id" = t."user_id"
     LEFT JOIN "user" ow ON ow."id" = t."assigned_owner_id"
     ${where}
     ORDER BY t."pinned" DESC, t."unread_owner" DESC, t."last_reply_at" DESC LIMIT 100`,
    params
  )
  res.json({ items: rows })
})

adminSupportRouter.get("/:id", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const pool = getPool()
  const { rows: tRows } = await pool.query(
    `SELECT t.*, u."email" AS customer_email, u."name" AS customer_name, u."customer_code",
            u."emailVerified", u."twoFactorEnabled", u."suspended_at",
            dp."username" AS discord_username
     FROM "support_tickets" t
     JOIN "user" u ON u."id" = t."user_id"
     LEFT JOIN "discord_profiles" dp ON dp."user_id" = u."id"
     WHERE t."id" = $1 LIMIT 1`,
    [id]
  )
  if (!tRows[0]) { res.status(404).json({ error: "Ticket not found." }); return }
  const uid = String(tRows[0].user_id)
  const [msgs, events, atts, notes, recentTickets, services, rating, templates] = await Promise.all([
    pool.query(`SELECT * FROM "support_ticket_messages" WHERE "ticket_id" = $1 ORDER BY "created_at" ASC`, [id]),
    pool.query(`SELECT * FROM "support_ticket_events" WHERE "ticket_id" = $1 ORDER BY "created_at" ASC`, [id]),
    pool.query(`SELECT "id","original_name","mime_type","size_bytes","is_internal","created_at" FROM "support_ticket_attachments" WHERE "ticket_id" = $1 ORDER BY "created_at" DESC`, [id]),
    pool.query(`SELECT "id","note","category","pinned","created_at" FROM "customer_internal_notes" WHERE "user_id" = $1 ORDER BY "pinned" DESC, "created_at" DESC LIMIT 10`, [uid]),
    pool.query(`SELECT "id","ticket_number","subject","status","created_at" FROM "support_tickets" WHERE "user_id" = $1 AND "id" <> $2 ORDER BY "created_at" DESC LIMIT 5`, [uid, id]),
    pool.query(`SELECT "id","service_name" AS name,"plan_id","status" FROM "services" WHERE "user_id" = $1 ORDER BY "created_at" DESC LIMIT 10`, [uid]),
    pool.query(`SELECT * FROM "support_ticket_ratings" WHERE "ticket_id" = $1 LIMIT 1`, [id]),
    pool.query(`SELECT * FROM "ticket_saved_replies" ORDER BY "is_favorite" DESC, "title" ASC`),
  ])
  await pool.query(`UPDATE "support_tickets" SET "unread_owner" = false WHERE "id" = $1`, [id])
  res.json({
    ticket: tRows[0],
    messages: msgs.rows,
    events: events.rows,
    attachments: atts.rows,
    customerNotes: notes.rows,
    previousTickets: recentTickets.rows,
    customerServices: services.rows,
    rating: rating.rows[0] ?? null,
    templates: templates.rows,
  })
})

adminSupportRouter.get("/:id/stream", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  res.setHeader("Content-Type", "text/event-stream")
  res.setHeader("Cache-Control", "no-cache, no-transform")
  res.setHeader("Connection", "keep-alive")
  res.setHeader("X-Accel-Buffering", "no")
  res.flushHeaders?.()

  let lastTs = new Date(Date.now() - 5000).toISOString()
  let lastStatus = ""
  const seenMsgIds = new Set<string>()
  const { rows: initMsgs } = await getPool().query<{ id: string }>(
    `SELECT "id" FROM "support_ticket_messages" WHERE "ticket_id" = $1 ORDER BY "created_at" DESC LIMIT 100`,
    [id]
  )
  for (const m of initMsgs) seenMsgIds.add(String(m.id))
  const { rows: initSt } = await getPool().query<{ status: string }>(`SELECT "status" FROM "support_tickets" WHERE "id" = $1`, [id])
  lastStatus = String(initSt[0]?.status ?? "")
  res.write(`event: connected\ndata: ${JSON.stringify({ ticketId: id, status: lastStatus })}\n\n`)
  const timer = setInterval(async () => {
    try {
      const { rows } = await getPool().query(
        `SELECT * FROM "support_ticket_messages" WHERE "ticket_id" = $1 AND "created_at" >= $2::timestamptz ORDER BY "created_at" ASC LIMIT 30`,
        [id, lastTs]
      )
      for (const m of rows) {
        const mid = String(m.id)
        const tsIso = new Date(m.created_at).toISOString()
        if (tsIso > lastTs) lastTs = tsIso
        if (seenMsgIds.has(mid)) continue
        seenMsgIds.add(mid)
        res.write(`event: message\ndata: ${JSON.stringify(m)}\n\n`)
      }
      const { rows: stRows } = await getPool().query<{ status: string }>(`SELECT "status" FROM "support_tickets" WHERE "id" = $1`, [id])
      const nextStatus = stRows[0] ? String(stRows[0].status) : "deleted"
      if (nextStatus !== lastStatus) {
        lastStatus = nextStatus
        res.write(`event: status\ndata: ${JSON.stringify({ ticketId: id, status: nextStatus })}\n\n`)
      }
    } catch {}
  }, 1500)
  const hb = setInterval(() => { try { res.write(": heartbeat\n\n") } catch {} }, 15000)
  req.on("close", () => { clearInterval(timer); clearInterval(hb) })
})

adminSupportRouter.post("/:id/messages", async (req, res) => {
  const ctx = req.authCtx!
  const id = String(req.params.id ?? "").trim()
  const parsed = z.object({ body: z.string().trim().min(1).max(6000), replyToMessageId: z.string().optional().nullable() }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Reply body required." }); return }
  const { rows: tRows } = await getPool().query(
    `SELECT t.*, u."email" AS customer_email, u."name" AS customer_name, dp."discord_user_id"
     FROM "support_tickets" t JOIN "user" u ON u."id" = t."user_id" LEFT JOIN "discord_profiles" dp ON dp."user_id" = u."id"
     WHERE t."id" = $1 LIMIT 1`,
    [id]
  )
  if (!tRows[0]) { res.status(404).json({ error: "Ticket not found." }); return }
  const t = tRows[0]
  const rendered = renderTemplate(parsed.data.body, {
    customer_name: t.customer_name || t.customer_email,
    ticket_id: t.ticket_number,
    owner_name: ctx.user.name || "HypeBite Support",
    support_url: `${config.canonicalAppUrl}/dashboard/tickets/${encodeURIComponent(id)}`,
  })
  const msgId = generateId()
  const { rows: inserted } = await getPool().query(
    `INSERT INTO "support_ticket_messages" ("id","ticket_id","author_user_id","author_role","author_name","body","is_internal_note","reply_to_message_id")
     VALUES ($1,$2,$3,'staff',$4,$5,false,$6) RETURNING *`,
    [msgId, id, ctx.user.id, ctx.user.name || "HypeBite Team", rendered, parsed.data.replyToMessageId ?? null]
  )
  await getPool().query(
    `UPDATE "support_tickets" SET
       "status" = 'awaiting_customer',
       "first_response_at" = COALESCE("first_response_at", now()),
       "last_reply_at" = now(), "last_reply_by" = 'staff',
       "unread_customer" = true, "unread_owner" = false, "updated_at" = now()
     WHERE "id" = $1`,
    [id]
  )
  await createInAppNotification({
    userId: t.user_id,
    category: "support",
    title: `Reply on ${t.ticket_number}`,
    body: rendered.slice(0, 140),
    href: `/dashboard/tickets/${encodeURIComponent(id)}`,
  })
  await enqueueNotification({
    idempotencyKey: `support:reply:email:${msgId}`,
    domain: "support",
    eventType: "support.ticket_reply",
    channel: "email",
    recipientAddress: t.customer_email,
    payload: {
      subject: `Re: ${t.ticket_number} — ${t.subject}`,
      title: `New reply on ${t.ticket_number}`,
      message: rendered.slice(0, 300),
      ticketId: id,
      ticketNumber: t.ticket_number,
      url: `${config.canonicalAppUrl}/dashboard/tickets/${encodeURIComponent(id)}`,
    },
  })
  if (t.discord_user_id) {
    await enqueueNotification({
      idempotencyKey: `support:reply:dm:${msgId}`,
      domain: "support",
      eventType: "support.ticket_reply",
      channel: "discord_dm",
      recipientAddress: t.discord_user_id,
      payload: {
        title: `Support reply on ${t.ticket_number}`,
        message: rendered.slice(0, 260),
        ticketNumber: t.ticket_number,
        url: `${config.canonicalAppUrl}/dashboard/tickets/${encodeURIComponent(id)}`,
      },
    })
  }
  await recordAuditLog({ actorUserId: ctx.user.id, targetId: id, eventType: "owner.ticket_replied" })
  res.status(201).json({ message: inserted[0] })
})

// PRIVATE Owner-only internal note (NEVER emailed, NEVER DMed, NEVER sent to customer SSE!)
adminSupportRouter.post("/:id/notes", async (req, res) => {
  const ctx = req.authCtx!
  const id = String(req.params.id ?? "").trim()
  const parsed = z.object({ body: z.string().trim().min(2).max(4000) }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Note body required." }); return }
  const { rows } = await getPool().query(
    `INSERT INTO "support_ticket_messages" ("id","ticket_id","author_user_id","author_role","author_name","body","is_internal_note")
     VALUES ($1,$2,$3,'staff',$4,$5,true) RETURNING *`,
    [generateId(), id, ctx.user.id, `${ctx.user.name || "Owner"} (Internal)`, parsed.data.body]
  )
  await addTicketEvent(id, ctx.user.id, ctx.user.name || "Owner", "internal_note", "Added internal note", "internal")
  res.status(201).json({ note: rows[0] })
})

adminSupportRouter.patch("/:id/status", async (req, res) => {
  const ctx = req.authCtx!
  const id = String(req.params.id ?? "").trim()
  const parsed = z.object({ status: z.enum(["new","open","in_progress","awaiting_owner","awaiting_customer","on_hold","escalated","resolved","closed","archived"]) }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Invalid status." }); return }
  const st = parsed.data.status
  const { rows } = await getPool().query(
    `UPDATE "support_tickets" SET "status"=$2,
       "resolved_at"=CASE WHEN $2='resolved' THEN COALESCE("resolved_at",now()) ELSE "resolved_at" END,
       "closed_at"=CASE WHEN $2 IN ('closed','archived') THEN now() ELSE "closed_at" END,
       "updated_at"=now()
     WHERE "id"=$1 RETURNING *`,
    [id, st]
  )
  if (!rows[0]) { res.status(404).json({ error: "Ticket not found." }); return }
  await addTicketEvent(id, ctx.user.id, ctx.user.name || "Owner", "status_changed", `Status changed to ${st}`, "public")
  await recordAuditLog({ actorUserId: ctx.user.id, targetId: id, eventType: "owner.ticket_status_changed", metadata: { status: st } })
  res.json({ ticket: rows[0] })
})

adminSupportRouter.patch("/:id/priority", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const parsed = z.object({ priority: z.enum(["low","normal","high","urgent","critical"]) }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Invalid priority." }); return }
  const { rows } = await getPool().query(`UPDATE "support_tickets" SET "priority"=$2,"updated_at"=now() WHERE "id"=$1 RETURNING *`, [id, parsed.data.priority])
  if (!rows[0]) { res.status(404).json({ error: "Ticket not found." }); return }
  await addTicketEvent(id, req.authCtx!.user.id, req.authCtx!.user.name || "Owner", "priority_changed", `Priority changed to ${parsed.data.priority}`, "internal")
  res.json({ ticket: rows[0] })
})

adminSupportRouter.patch("/:id/assign", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const ownerId = (req.body as { ownerId?: string | null })?.ownerId ?? null
  const { rows } = await getPool().query(`UPDATE "support_tickets" SET "assigned_owner_id"=$2,"updated_at"=now() WHERE "id"=$1 RETURNING *`, [id, ownerId])
  if (!rows[0]) { res.status(404).json({ error: "Ticket not found." }); return }
  await addTicketEvent(id, req.authCtx!.user.id, req.authCtx!.user.name || "Owner", "assigned", ownerId ? `Assigned to ${ownerId}` : "Unassigned", "internal")
  res.json({ ticket: rows[0] })
})

adminSupportRouter.post("/:id/merge", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const parsed = z.object({ targetTicketId: z.string().trim().min(2) }).strict().safeParse(req.body)
  if (!parsed.success || parsed.data.targetTicketId === id) { res.status(400).json({ error: "Select a valid target ticket." }); return }
  await withTransaction(async (client) => {
    await client.query(`UPDATE "support_tickets" SET "status"='archived',"merged_into_ticket_id"=$2,"updated_at"=now() WHERE "id"=$1`, [id, parsed.data.targetTicketId])
  })
  await addTicketEvent(id, req.authCtx!.user.id, req.authCtx!.user.name || "Owner", "merged", `Merged into ${parsed.data.targetTicketId}`, "public")
  res.json({ ok: true })
})

adminSupportRouter.patch("/:id/department", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const parsed = z.object({ department: z.string().trim().min(2).max(40) }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Invalid department." }); return }
  const { rows } = await getPool().query(`UPDATE "support_tickets" SET "department"=$2,"updated_at"=now() WHERE "id"=$1 RETURNING *`, [id, parsed.data.department])
  if (!rows[0]) { res.status(404).json({ error: "Ticket not found." }); return }
  await addTicketEvent(id, req.authCtx!.user.id, req.authCtx!.user.name || "Owner", "department_changed", `Moved to ${parsed.data.department}`, "public")
  res.json({ ticket: rows[0] })
})

adminSupportRouter.patch("/:id/pin", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const parsed = z.object({ pinned: z.boolean() }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Invalid pin value." }); return }
  const { rows } = await getPool().query(`UPDATE "support_tickets" SET "pinned"=$2,"updated_at"=now() WHERE "id"=$1 RETURNING *`, [id, parsed.data.pinned])
  if (!rows[0]) { res.status(404).json({ error: "Ticket not found." }); return }
  res.json({ ticket: rows[0] })
})

adminSupportRouter.get("/:id/transcript", async (req, res) => {
  const id = String(req.params.id ?? "").trim()
  const includeInternal = req.query.internal === "1"
  const { rows: tRows } = await getPool().query(
    `SELECT t.*, u."email" AS customer_email, u."name" AS customer_name FROM "support_tickets" t JOIN "user" u ON u."id" = t."user_id" WHERE t."id" = $1 LIMIT 1`,
    [id]
  )
  if (!tRows[0]) { res.status(404).json({ error: "Ticket not found." }); return }
  const t = tRows[0]
  const { rows: msgs } = await getPool().query(
    `SELECT "author_name","author_role","body","is_internal_note","created_at"
     FROM "support_ticket_messages" WHERE "ticket_id" = $1 ${includeInternal ? "" : "AND \"is_internal_note\" = false"} ORDER BY "created_at" ASC`,
    [id]
  )
  const lines = [
    `HypeBite Hosting — Support Ticket Transcript`,
    `Ticket: ${t.ticket_number}`,
    `Subject: ${t.subject}`,
    `Customer: ${t.customer_name} <${t.customer_email}>`,
    `Department: ${t.department} | Priority: ${t.priority} | Status: ${t.status}`,
    `Exported: ${new Date().toISOString()}`,
    `============================================================`,
    ``,
    ...msgs.map((m) => `[${new Date(m.created_at).toISOString()}] ${m.author_name}${m.is_internal_note ? " [INTERNAL]" : ""}:\n${m.body}\n`),
  ]
  res.setHeader("Content-Type", "text/plain; charset=utf-8")
  res.setHeader("Content-Disposition", `attachment; filename="${String(t.ticket_number).replace(/[^A-Za-z0-9_-]/g, "")}.txt"`)
  res.send(lines.join("\n"))
})

adminSupportRouter.post("/bulk", async (req, res) => {
  const ctx = req.authCtx!
  const parsed = z.object({
    ids: z.array(z.string().trim().min(1)).min(1).max(100),
    action: z.enum(["close", "reopen", "archive", "delete"]),
  }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Select at least one ticket and valid action." }); return }
  const { ids, action } = parsed.data
  const pool = getPool()

  if (action === "delete") {
    const { rows: atts } = await pool.query<{ storage_key: string }>(`SELECT "storage_key" FROM "support_ticket_attachments" WHERE "ticket_id" = ANY($1::text[])`, [ids])
    const { rowCount } = await pool.query(`DELETE FROM "support_tickets" WHERE "id" = ANY($1::text[])`, [ids])
    for (const a of atts) {
      try { fs.unlinkSync(path.join(ATTACH_DIR, path.basename(a.storage_key))) } catch {}
    }
    await recordAuditLog({ actorUserId: ctx.user.id, eventType: "owner.tickets_bulk_deleted", metadata: { count: rowCount ?? 0 } })
    res.json({ ok: true, affected: rowCount ?? 0 })
    return
  }

  const nextStatus = action === "close" ? "closed" : action === "archive" ? "archived" : "open"
  const { rowCount } = await pool.query(
    `UPDATE "support_tickets"
     SET "status" = $2,
         "closed_at" = CASE WHEN $2 IN ('closed','archived') THEN now() ELSE NULL END,
         "updated_at" = now()
     WHERE "id" = ANY($1::text[])`,
    [ids, nextStatus]
  )
  await recordAuditLog({ actorUserId: ctx.user.id, eventType: "owner.tickets_bulk_updated", metadata: { action, count: rowCount ?? 0 } })
  res.json({ ok: true, affected: rowCount ?? 0 })
})

adminSupportRouter.delete("/:id", async (req, res) => {
  const ctx = req.authCtx!
  const id = String(req.params.id ?? "").trim()
  const pool = getPool()
  const { rows: existing } = await pool.query<{ id: string; ticket_number: string }>(`SELECT "id","ticket_number" FROM "support_tickets" WHERE "id" = $1 LIMIT 1`, [id])
  if (!existing[0]) { res.status(404).json({ error: "Ticket not found." }); return }
  const { rows: atts } = await pool.query<{ storage_key: string }>(`SELECT "storage_key" FROM "support_ticket_attachments" WHERE "ticket_id" = $1`, [id])
  await pool.query(`DELETE FROM "support_tickets" WHERE "id" = $1`, [id])
  for (const a of atts) {
    try { fs.unlinkSync(path.join(ATTACH_DIR, path.basename(a.storage_key))) } catch {}
  }
  await recordAuditLog({ actorUserId: ctx.user.id, targetId: id, eventType: "owner.ticket_deleted", metadata: { ticketNumber: existing[0].ticket_number } })
  res.json({ ok: true, deleted: id })
})
