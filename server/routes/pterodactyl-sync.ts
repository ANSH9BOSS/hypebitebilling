import { Router } from "express"
import { z } from "zod"
import { config } from "../config.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import { callPteroBridge, isBridgeConfigured, type BridgeServerEnriched, type BridgeUserSummary } from "../lib/ptero-bridge.ts"
import { isOwnerRole } from "../lib/roles.ts"
import { generateId, getClientIp, getUserAgent, recordAuditLog } from "../lib/security.ts"
import { enqueueServerDeliveryNotifications } from "../lib/server-delivery.ts"
import { requireAuth, requireOnboardingComplete, requireOwner } from "../middleware/auth.ts"
import { pgRateLimit } from "../middleware/security.ts"

export const pterodactylCustomerRouter = Router()
export const pterodactylAdminRouter = Router()

function panelBase(): string {
  return (config.PTERODACTYL_PANEL_URL || "https://panel.hypebite.host").replace(/\/+$/, "")
}

async function upsertServerCache(s: BridgeServerEnriched): Promise<void> {
  await getPool().query(
    `INSERT INTO "pterodactyl_servers_cache" (
       "pterodactyl_server_id","uuid","identifier","external_id","name",
       "owner_pterodactyl_user_id","owner_username","owner_email","owner_uuid","owner_root_admin",
       "node_id","node_name","location_id","location_short","nest_id","nest_name","egg_id","egg_name",
       "allocation_id","connection_address","memory_mb","disk_mb","cpu_percent",
       "database_limit","backup_limit","allocation_limit","status","suspended","installed","install_failed","synced_at"
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,now()
     )
     ON CONFLICT ("pterodactyl_server_id") DO UPDATE SET
       "uuid"=EXCLUDED."uuid",
       "identifier"=EXCLUDED."identifier",
       "external_id"=EXCLUDED."external_id",
       "name"=EXCLUDED."name",
       "owner_pterodactyl_user_id"=EXCLUDED."owner_pterodactyl_user_id",
       "owner_username"=EXCLUDED."owner_username",
       "owner_email"=EXCLUDED."owner_email",
       "owner_uuid"=EXCLUDED."owner_uuid",
       "owner_root_admin"=EXCLUDED."owner_root_admin",
       "node_id"=EXCLUDED."node_id",
       "node_name"=EXCLUDED."node_name",
       "location_id"=EXCLUDED."location_id",
       "location_short"=EXCLUDED."location_short",
       "nest_id"=EXCLUDED."nest_id",
       "nest_name"=EXCLUDED."nest_name",
       "egg_id"=EXCLUDED."egg_id",
       "egg_name"=EXCLUDED."egg_name",
       "allocation_id"=EXCLUDED."allocation_id",
       "connection_address"=EXCLUDED."connection_address",
       "memory_mb"=EXCLUDED."memory_mb",
       "disk_mb"=EXCLUDED."disk_mb",
       "cpu_percent"=EXCLUDED."cpu_percent",
       "database_limit"=EXCLUDED."database_limit",
       "backup_limit"=EXCLUDED."backup_limit",
       "allocation_limit"=EXCLUDED."allocation_limit",
       "status"=EXCLUDED."status",
       "suspended"=EXCLUDED."suspended",
       "installed"=EXCLUDED."installed",
       "install_failed"=EXCLUDED."install_failed",
       "synced_at"=now()`,
    [
      s.id, s.uuid, s.identifier, s.externalId, s.name,
      s.ownerId, s.ownerUsername, s.ownerEmail, s.ownerUuid, Boolean(s.ownerRootAdmin),
      s.nodeId, s.nodeName, s.locationId, s.locationShort, s.nestId, s.nestName, s.eggId, s.eggName,
      s.allocationId, s.connectionAddress, s.memoryMb, s.diskMb, s.cpuPercent,
      s.databaseLimit, s.backupLimit, s.allocationLimit, s.status, s.suspended, s.installed, s.installFailed,
    ]
  )
}

async function importServerForUser(
  userId: string,
  s: BridgeServerEnriched,
  opts: { isComplimentary?: boolean; planId?: string; billed?: boolean } = {}
): Promise<{ serviceId: string; created: boolean }> {
  const pool = getPool()
  const pBase = panelBase()
  const existing = await pool.query<{ id: string; user_id: string }>(
    `SELECT "id","user_id" FROM "services" WHERE "pterodactyl_server_id" = $1 OR "pterodactyl_server_identifier" = $2 LIMIT 1`,
    [s.id, s.identifier]
  )
  if (existing.rows[0]) {
    if (existing.rows[0].user_id !== userId) {
      throw new Error(`Server ${s.identifier} is already linked to a different billing account.`)
    }
    await pool.query(
      `UPDATE "services"
       SET "service_name" = $2,
           "pterodactyl_node_id" = $3,
           "connection_address" = COALESCE($4, "connection_address"),
           "panel_url" = $5,
           "software_name" = COALESCE($6, "software_name"),
           "provisioning_status" = CASE WHEN $7 THEN 'ready' ELSE "provisioning_status" END,
           "runtime_status" = CASE WHEN $8 THEN 'suspended' ELSE "runtime_status" END,
           "last_synced_at" = now(),
           "updated_at" = now()
       WHERE "id" = $1`,
      [
        existing.rows[0].id,
        s.name,
        s.nodeId,
        s.connectionAddress,
        `${pBase}/server/${encodeURIComponent(s.identifier)}`,
        s.eggName,
        s.installed,
        s.suspended,
      ]
    )
    return { serviceId: existing.rows[0].id, created: false }
  }

  const serviceId = generateId()
  const specs = {
    memoryMb: s.memoryMb,
    diskMb: s.diskMb,
    cpuPercent: s.cpuPercent,
    backups: s.backupLimit,
    databases: s.databaseLimit,
    ports: s.allocationLimit,
    eggName: s.eggName ?? undefined,
    nestName: s.nestName ?? undefined,
    nodeName: s.nodeName ?? undefined,
    importedFromPanel: true,
  }
  const billingStatus = opts.isComplimentary ? "complimentary" : "unbilled"
  await pool.query(
    `INSERT INTO "services" (
       "id","user_id","product_kind","plan_id","service_name","location",
       "status","billing_status","provisioning_status","runtime_status","lifecycle_state",
       "external_id","pterodactyl_server_id","pterodactyl_server_identifier","pterodactyl_node_id",
       "connection_address","panel_url","software_name","specs_json",
       "is_complimentary","claimed_unbilled","last_synced_at"
     ) VALUES (
       $1,$2,'imported',$3,$4,$5,
       $6,$7,'claimed_unbilled',$8,$9,
       $10,$11,$12,$13,
       $14,$15,$16,$17::jsonb,
       $18,true,now()
     )`,
    [
      serviceId,
      userId,
      opts.planId || "panel-imported",
      s.name,
      s.locationShort || "Imported",
      s.suspended ? "suspended" : "active",
      billingStatus,
      s.suspended ? "suspended" : "offline",
      s.suspended ? "suspended" : s.installed ? "active" : "installing",
      s.externalId || `ptero-import-${s.id}`,
      s.id,
      s.identifier,
      s.nodeId,
      s.connectionAddress,
      `${pBase}/server/${encodeURIComponent(s.identifier)}`,
      s.eggName,
      JSON.stringify(specs),
      Boolean(opts.isComplimentary),
    ]
  )
  return { serviceId, created: true }
}

export async function syncCustomerPanelServers(
  userId: string,
  kind: "customer" | "link" = "customer",
  actorUserId?: string
): Promise<{ serversSeen: number; serversImported: number; serversUpdated: number }> {
  const pool = getPool()
  const { rows } = await pool.query<{
    id: string
    pterodactyl_user_id: number
    pterodactyl_uuid: string | null
    pterodactyl_email: string
  }>(
    `SELECT "id","pterodactyl_user_id","pterodactyl_uuid","pterodactyl_email"
     FROM "pterodactyl_accounts" WHERE "user_id" = $1 LIMIT 1`,
    [userId]
  )
  const acct = rows[0]
  if (!acct) {
    throw new Error("No Pterodactyl account is linked to your profile yet.")
  }

  let uuid = acct.pterodactyl_uuid
  if (!uuid) {
    const found = await callPteroBridge<{ user: BridgeUserSummary | null }>("users.find", {
      id: acct.pterodactyl_user_id,
    })
    if (!found.user || found.user.rootAdmin || found.user.email.toLowerCase() !== acct.pterodactyl_email.toLowerCase()) {
      throw new Error("Panel identity could not be verified automatically. Ask an owner to review your link.")
    }
    uuid = found.user.uuid
    await pool.query(`UPDATE "pterodactyl_accounts" SET "pterodactyl_uuid" = $2, "updated_at" = now() WHERE "id" = $1`, [acct.id, uuid])
  }

  const runId = generateId()
  await pool.query(
    `INSERT INTO "pterodactyl_sync_runs" ("id","kind","status","actor_user_id","target_user_id") VALUES ($1,$2,'running',$3,$4)`,
    [runId, kind, actorUserId ?? userId, userId]
  )

  try {
    const inv = await callPteroBridge<{
      id: number
      uuid: string
      username: string
      email: string
      servers: BridgeServerEnriched[]
    }>("panel.inventory", {
      id: acct.pterodactyl_user_id,
      email: acct.pterodactyl_email,
      uuid,
    })

    let serversImported = 0
    let serversUpdated = 0
    for (const s of inv.servers) {
      await upsertServerCache(s)
      const res = await importServerForUser(userId, s)
      if (res.created) serversImported++
      else serversUpdated++
    }

    await pool.query(
      `UPDATE "pterodactyl_accounts"
       SET "pterodactyl_username" = $2, "pterodactyl_email" = $3, "last_synced_at" = now(),
           "sync_status" = 'synced', "sync_error" = NULL, "updated_at" = now()
       WHERE "id" = $1`,
      [acct.id, inv.username, inv.email]
    )
    await pool.query(
      `UPDATE "pterodactyl_sync_runs"
       SET "status" = 'completed', "accounts_checked" = 1, "servers_seen" = $2,
           "servers_imported" = $3, "servers_updated" = $4, "finished_at" = now(),
           "summary" = $5
       WHERE "id" = $1`,
      [runId, inv.servers.length, serversImported, serversUpdated, `Synced ${inv.servers.length} server(s) (${serversImported} imported, ${serversUpdated} updated).`]
    )
    return { serversSeen: inv.servers.length, serversImported, serversUpdated }
  } catch (err) {
    const msg = (err as Error).message
    await pool.query(
      `UPDATE "pterodactyl_accounts" SET "sync_status" = 'error', "sync_error" = $2, "updated_at" = now() WHERE "id" = $1`,
      [acct.id, msg.slice(0, 300)]
    )
    await pool.query(
      `UPDATE "pterodactyl_sync_runs"
       SET "status" = 'failed', "errors_count" = 1, "summary" = $2, "finished_at" = now()
       WHERE "id" = $1`,
      [runId, msg.slice(0, 300)]
    )
    throw err
  }
}

export async function syncAllPterodactylInventory(
  actorUserId: string | null,
  kind: "auto" | "manual" = "auto"
): Promise<{
  runId: string
  serversSeen: number
  serversUpdated: number
  readyNotificationsSent: number
  errorsCount: number
}> {
  const pool = getPool()
  const runId = generateId()
  await pool.query(
    `INSERT INTO "pterodactyl_sync_runs" ("id","kind","status","actor_user_id") VALUES ($1,$2,'running',$3)`,
    [runId, kind, actorUserId]
  )

  let serversSeen = 0
  let serversUpdated = 0
  let readyNotificationsSent = 0
  let errorsCount = 0

  try {
    let offset = 0
    const limit = 200
    const allServers: BridgeServerEnriched[] = []
    while (true) {
      const page = await callPteroBridge<{ total: number; servers: BridgeServerEnriched[] }>("servers.listAll", {
        limit,
        offset,
      })
      allServers.push(...page.servers)
      if (allServers.length >= page.total || page.servers.length === 0) break
      offset += page.servers.length
    }
    serversSeen = allServers.length

    for (const s of allServers) {
      await upsertServerCache(s)

      // Match existing billing service row (never auto-create for unlinked owners!)
      const { rows: svcRows } = await pool.query<{
        id: string
        provisioning_status: string
        delivery_ready_notified_at: Date | null
        status: string
      }>(
        `SELECT "id","provisioning_status","delivery_ready_notified_at","status"
         FROM "services"
         WHERE "pterodactyl_server_id" = $1 OR ("external_id" IS NOT NULL AND "external_id" = $2)
         LIMIT 1`,
        [s.id, s.externalId ?? ""]
      )
      const svc = svcRows[0]
      if (!svc) continue

      const becameReady = svc.provisioning_status === "installing" && s.installed && !svc.delivery_ready_notified_at
      const newProvStatus = s.installFailed
        ? "failed"
        : s.installed
          ? svc.provisioning_status === "claimed_unbilled"
            ? "claimed_unbilled"
            : "ready"
          : "installing"
      const expectedSusp = svc.status === "suspended"
      const discrepancy =
        s.suspended !== expectedSusp ? `panel_suspended=${s.suspended}, billing_status=${svc.status}` : null

      await pool.query(
        `UPDATE "services"
         SET "connection_address" = COALESCE($2, "connection_address"),
             "pterodactyl_node_id" = $3,
             "software_name" = COALESCE($4, "software_name"),
             "provisioning_status" = $5,
             "lifecycle_state" = CASE
               WHEN "status" = 'suspended' THEN 'suspended'
               WHEN $6 THEN 'provisioning_failed'
               WHEN $7 THEN 'active'
               ELSE 'installing'
             END,
             "runtime_status" = CASE WHEN $8 THEN 'suspended' ELSE "runtime_status" END,
             "sync_discrepancy" = $9,
             "last_synced_at" = now(),
             "updated_at" = now()
         WHERE "id" = $1`,
        [svc.id, s.connectionAddress, s.nodeId, s.eggName, newProvStatus, s.installFailed, s.installed, s.suspended, discrepancy]
      )
      serversUpdated++

      if (becameReady) {
        try {
          await enqueueServerDeliveryNotifications({
            serviceId: svc.id,
            eventType: "hosting.server_ready",
            idempotencySuffix: `ready:${svc.id}`,
            overrides: {
              connectionAddress: s.connectionAddress,
              location: s.locationShort,
              softwareName: s.eggName,
              memoryMb: s.memoryMb,
              cpuPercent: s.cpuPercent,
              diskMb: s.diskMb,
            },
          })
          await pool.query(`UPDATE "services" SET "delivery_ready_notified_at" = now() WHERE "id" = $1`, [svc.id])
          readyNotificationsSent++
        } catch {
          errorsCount++
        }
      }
    }

    const { rows: acctCount } = await pool.query<{ c: number }>(`SELECT count(*)::int AS c FROM "pterodactyl_accounts"`)
    await pool.query(
      `UPDATE "pterodactyl_sync_runs"
       SET "status" = $2, "accounts_checked" = $3, "servers_seen" = $4,
           "servers_updated" = $5, "ready_notifications_sent" = $6,
           "errors_count" = $7, "finished_at" = now(), "summary" = $8
       WHERE "id" = $1`,
      [
        runId,
        errorsCount > 0 ? "partial" : "completed",
        acctCount[0]?.c ?? 0,
        serversSeen,
        serversUpdated,
        readyNotificationsSent,
        errorsCount,
        `Scanned ${serversSeen} panel server(s), updated ${serversUpdated} linked service(s), sent ${readyNotificationsSent} ready alert(s).`,
      ]
    )
    return { runId, serversSeen, serversUpdated, readyNotificationsSent, errorsCount }
  } catch (err) {
    await pool.query(
      `UPDATE "pterodactyl_sync_runs"
       SET "status" = 'failed', "errors_count" = $2, "summary" = $3, "finished_at" = now()
       WHERE "id" = $1`,
      [runId, errorsCount + 1, (err as Error).message.slice(0, 300)]
    )
    throw err
  }
}

// =========================================================
// CUSTOMER ROUTES (/api/pterodactyl/*)
// =========================================================

pterodactylCustomerRouter.get("/account", requireAuth, async (req, res) => {
  const userId = req.authCtx!.user.id
  const pool = getPool()
  const [acctRes, svcRes, reqRes] = await Promise.all([
    pool.query(
      `SELECT "id","pterodactyl_user_id","pterodactyl_username","pterodactyl_email","pterodactyl_uuid",
              "linked_via","verified_at","last_synced_at","sync_status","sync_error","created_at"
       FROM "pterodactyl_accounts" WHERE "user_id" = $1 LIMIT 1`,
      [userId]
    ),
    pool.query(
      `SELECT "id","service_name","plan_id","location","status","billing_status","provisioning_status",
              "pterodactyl_server_id","pterodactyl_server_identifier","connection_address","panel_url",
              "software_name","specs_json","claimed_unbilled","last_synced_at"
       FROM "services"
       WHERE "user_id" = $1 AND "pterodactyl_server_id" IS NOT NULL
       ORDER BY "created_at" DESC`,
      [userId]
    ),
    pool.query(
      `SELECT "id","server_identifier","notes","status","review_reason","created_at"
       FROM "pterodactyl_link_requests"
       WHERE "user_id" = $1
       ORDER BY "created_at" DESC LIMIT 10`,
      [userId]
    ),
  ])

  const pBase = panelBase()
  res.json({
    linked: Boolean(acctRes.rows[0]),
    account: acctRes.rows[0] ?? null,
    servers: svcRes.rows,
    requests: reqRes.rows,
    panelUrl: pBase,
    linkGuideUrl: `${pBase}/hypebite/link`,
    resetPasswordUrl: `${pBase}/auth/password`,
    bridgeOnline: isBridgeConfigured(),
  })
})

// POST /api/pterodactyl/password — Set/reset the authenticated customer's own linked Pterodactyl panel password directly
pterodactylCustomerRouter.post(
  "/password",
  requireAuth,
  requireOnboardingComplete,
  pgRateLimit({ name: "ptero_set_password", windowSeconds: 60, max: 10 }),
  async (req, res) => {
    const parsed = z
      .object({
        password: z.string().min(8, "Password must be at least 8 characters.").max(128, "Password must be 128 characters or fewer."),
        confirmPassword: z.string().min(8).max(128),
      })
      .strict()
      .safeParse(req.body ?? {})

    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid password." })
      return
    }
    if (parsed.data.password !== parsed.data.confirmPassword) {
      res.status(400).json({ error: "Passwords do not match." })
      return
    }
    if (!/[A-Za-z]/.test(parsed.data.password) || !/[0-9]/.test(parsed.data.password)) {
      res.status(400).json({ error: "Use at least one letter and one number." })
      return
    }

    const ctx = req.authCtx!
    const pool = getPool()
    const { rows: acctRows } = await pool.query<{
      id: string
      pterodactyl_user_id: number
      pterodactyl_username: string
      pterodactyl_email: string
    }>(
      `SELECT "id","pterodactyl_user_id","pterodactyl_username","pterodactyl_email"
       FROM "pterodactyl_accounts"
       WHERE "user_id" = $1
       LIMIT 1`,
      [ctx.user.id]
    )
    const acct = acctRows[0]
    if (!acct) {
      res.status(404).json({ error: "No Pterodactyl account is linked yet.", code: "PANEL_NOT_LINKED" })
      return
    }

    try {
      const result = await callPteroBridge<{ ok: boolean; id: number; username: string; email: string }>(
        "users.setPassword",
        {
          id: acct.pterodactyl_user_id,
          email: acct.pterodactyl_email,
          password: parsed.data.password,
          allowRootAdmin: isOwnerRole(ctx.user.role),
        }
      )

      await recordAuditLog({
        userId: ctx.user.id,
        eventType: "pterodactyl.password_updated",
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        metadata: {
          pterodactylUserId: acct.pterodactyl_user_id,
          username: acct.pterodactyl_username,
        },
      })

      res.json({
        ok: true,
        username: result.username,
        email: result.email,
        panelUrl: panelBase(),
      })
    } catch (err) {
      res.status(502).json({
        error: (err as Error).message || "Could not update panel password right now. Please try again.",
      })
    }
  }
)

pterodactylCustomerRouter.post(
  "/sso",
  requireAuth,
  requireOnboardingComplete,
  pgRateLimit({ name: "ptero_sso", windowSeconds: 60, max: 20 }),
  async (req, res) => {
    const parsed = z.object({ serviceId: z.string().min(1).max(120).optional() }).safeParse(req.body ?? {})
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid SSO request." })
      return
    }
    const ctx = req.authCtx!
    const pool = getPool()
    const ip = getClientIp(req)
    const ua = getUserAgent(req)

    // Check suspension directly from DB
    const { rows: uRows } = await pool.query<{ suspended_at: Date | null }>(
      `SELECT "suspended_at" FROM "user" WHERE "id" = $1 LIMIT 1`,
      [ctx.user.id]
    )
    if (uRows[0]?.suspended_at) {
      await pool.query(
        `INSERT INTO "pterodactyl_sso_logs" ("id","user_id","event","outcome","reason","ip_address","user_agent")
         VALUES ($1,$2,'ticket_denied','denied','account_suspended',$3,$4)`,
        [generateId(), ctx.user.id, ip, ua]
      )
      res.status(403).json({ error: "Suspended accounts cannot use single sign-on." })
      return
    }

    const { rows: acctRows } = await pool.query<{
      id: string
      pterodactyl_user_id: number
      pterodactyl_email: string
      pterodactyl_uuid: string | null
    }>(
      `SELECT "id","pterodactyl_user_id","pterodactyl_email","pterodactyl_uuid"
       FROM "pterodactyl_accounts" WHERE "user_id" = $1 LIMIT 1`,
      [ctx.user.id]
    )
    const acct = acctRows[0]
    if (!acct) {
      res.status(404).json({ error: "No Pterodactyl account is linked yet.", code: "PANEL_NOT_LINKED" })
      return
    }

    let identifier = ""
    if (parsed.data.serviceId) {
      const { rows: sRows } = await pool.query<{ pterodactyl_server_identifier: string | null }>(
        `SELECT "pterodactyl_server_identifier" FROM "services" WHERE "id" = $1 AND "user_id" = $2 LIMIT 1`,
        [parsed.data.serviceId, ctx.user.id]
      )
      if (!sRows[0]?.pterodactyl_server_identifier) {
        await pool.query(
          `INSERT INTO "pterodactyl_sso_logs" ("id","user_id","pterodactyl_user_id","service_id","event","outcome","reason","ip_address","user_agent")
           VALUES ($1,$2,$3,$4,'ticket_denied','denied','not_owner',$5,$6)`,
          [generateId(), ctx.user.id, acct.pterodactyl_user_id, parsed.data.serviceId, ip, ua]
        )
        res.status(404).json({ error: "Server not found on your account." })
        return
      }
      identifier = sRows[0].pterodactyl_server_identifier
    }

    try {
      let uuid = acct.pterodactyl_uuid
      if (!uuid) {
        const found = await callPteroBridge<{ user: BridgeUserSummary | null }>("users.find", {
          id: acct.pterodactyl_user_id,
        })
        if (!found.user || found.user.rootAdmin || found.user.email.toLowerCase() !== acct.pterodactyl_email.toLowerCase()) {
          throw new Error("Panel account could not be verified for SSO. Please sign in to the panel directly.")
        }
        uuid = found.user.uuid
        await pool.query(`UPDATE "pterodactyl_accounts" SET "pterodactyl_uuid" = $2, "updated_at" = now() WHERE "id" = $1`, [acct.id, uuid])
      }

      const issued = await callPteroBridge<{ ticket: string; destination: string; expiresInSeconds: number }>("panel.ticket", {
        id: acct.pterodactyl_user_id,
        email: acct.pterodactyl_email,
        uuid,
        identifier,
      })

      await pool.query(
        `INSERT INTO "pterodactyl_sso_logs" ("id","user_id","pterodactyl_user_id","service_id","server_identifier","event","outcome","ip_address","user_agent")
         VALUES ($1,$2,$3,$4,$5,'ticket_issued','ok',$6,$7)`,
        [generateId(), ctx.user.id, acct.pterodactyl_user_id, parsed.data.serviceId ?? null, identifier || null, ip, ua]
      )
      res.json({
        actionUrl: `${panelBase()}/hypebite/enter`,
        ticket: issued.ticket,
        destination: issued.destination,
        expiresInSeconds: issued.expiresInSeconds,
      })
    } catch (err) {
      const msg = (err as Error).message
      await pool.query(
        `INSERT INTO "pterodactyl_sso_logs" ("id","user_id","pterodactyl_user_id","service_id","server_identifier","event","outcome","reason","ip_address","user_agent")
         VALUES ($1,$2,$3,$4,$5,'ticket_denied','denied',$6,$7,$8)`,
        [generateId(), ctx.user.id, acct.pterodactyl_user_id, parsed.data.serviceId ?? null, identifier || null, msg.slice(0, 160), ip, ua]
      )
      res.status(403).json({
        error: msg || "Single sign-on is temporarily unavailable. Use standard panel login.",
        fallbackUrl: identifier ? `${panelBase()}/server/${encodeURIComponent(identifier)}` : `${panelBase()}/auth/login`,
      })
    }
  }
)

pterodactylCustomerRouter.post(
  "/link/claim",
  requireAuth,
  requireOnboardingComplete,
  pgRateLimit({ name: "ptero_link_claim", windowSeconds: 60, max: 10 }),
  async (req, res) => {
    const parsed = z.object({ code: z.string().trim().regex(/^[a-f0-9]{48}$/i, "Enter the 48-character linking code from the panel.") }).safeParse(req.body ?? {})
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid linking code." })
      return
    }
    const ctx = req.authCtx!
    const pool = getPool()
    const ip = getClientIp(req)
    const ua = getUserAgent(req)

    try {
      const claimed = await callPteroBridge<{ id: number; username: string; email: string; uuid: string }>("panel.claim", {
        code: parsed.data.code.toLowerCase(),
        email: ctx.user.email,
      })

      await withTransaction(async (client) => {
        const other = await client.query<{ user_id: string }>(
          `SELECT "user_id" FROM "pterodactyl_accounts" WHERE "pterodactyl_user_id" = $1 LIMIT 1`,
          [claimed.id]
        )
        if (other.rows[0] && other.rows[0].user_id !== ctx.user.id) {
          throw new Error("This Pterodactyl account is already linked to a different HypeBite account.")
        }
        const mine = await client.query<{ pterodactyl_user_id: number }>(
          `SELECT "pterodactyl_user_id" FROM "pterodactyl_accounts" WHERE "user_id" = $1 LIMIT 1`,
          [ctx.user.id]
        )
        if (mine.rows[0] && mine.rows[0].pterodactyl_user_id !== claimed.id) {
          throw new Error("Your billing account is already linked to a different Pterodactyl account. Contact support to replace it.")
        }
        await client.query(
          `INSERT INTO "pterodactyl_accounts" (
             "id","user_id","pterodactyl_user_id","pterodactyl_uuid","pterodactyl_username","pterodactyl_email","linked_via","verified_at","sync_status"
           ) VALUES ($1,$2,$3,$4,$5,$6,'claim_verified',now(),'synced')
           ON CONFLICT ("user_id") DO UPDATE SET
             "pterodactyl_uuid" = EXCLUDED."pterodactyl_uuid",
             "pterodactyl_username" = EXCLUDED."pterodactyl_username",
             "pterodactyl_email" = EXCLUDED."pterodactyl_email",
             "linked_via" = 'claim_verified',
             "verified_at" = now(),
             "sync_status" = 'synced',
             "sync_error" = NULL,
             "updated_at" = now()`,
          [generateId(), ctx.user.id, claimed.id, claimed.uuid, claimed.username, claimed.email]
        )
        await client.query(
          `INSERT INTO "pterodactyl_sso_logs" ("id","user_id","pterodactyl_user_id","event","outcome","ip_address","user_agent")
           VALUES ($1,$2,$3,'link_claimed','ok',$4,$5)`,
          [generateId(), ctx.user.id, claimed.id, ip, ua]
        )
      })

      const sync = await syncCustomerPanelServers(ctx.user.id, "link", ctx.user.id)
      await recordAuditLog({
        actorUserId: ctx.user.id,
        eventType: "pterodactyl.account_linked",
        targetId: String(claimed.id),
        metadata: { ...sync },
      })
      res.json({ ok: true, account: claimed, sync })
    } catch (err) {
      const msg = (err as Error).message
      await pool.query(
        `INSERT INTO "pterodactyl_sso_logs" ("id","user_id","event","outcome","reason","ip_address","user_agent")
         VALUES ($1,$2,'link_denied','denied',$3,$4,$5)`,
        [generateId(), ctx.user.id, msg.slice(0, 160), ip, ua]
      )
      res.status(400).json({ error: msg })
    }
  }
)

pterodactylCustomerRouter.post(
  "/sync",
  requireAuth,
  requireOnboardingComplete,
  pgRateLimit({ name: "ptero_customer_sync", windowSeconds: 60, max: 6 }),
  async (req, res) => {
    try {
      const result = await syncCustomerPanelServers(req.authCtx!.user.id, "customer", req.authCtx!.user.id)
      res.json({ ok: true, ...result })
    } catch (err) {
      res.status(400).json({ error: (err as Error).message })
    }
  }
)

pterodactylCustomerRouter.post(
  "/import-request",
  requireAuth,
  requireOnboardingComplete,
  pgRateLimit({ name: "ptero_import_req", windowSeconds: 300, max: 5 }),
  async (req, res) => {
    const parsed = z
      .object({
        serverIdentifier: z.string().trim().max(64).optional(),
        panelEmail: z.string().trim().email().max(180).optional(),
        notes: z.string().trim().max(600).default(""),
      })
      .safeParse(req.body ?? {})
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid request." })
      return
    }
    const ctx = req.authCtx!
    const id = generateId()
    await getPool().query(
      `INSERT INTO "pterodactyl_link_requests" ("id","user_id","server_identifier","panel_email","notes")
       VALUES ($1,$2,$3,$4,$5)`,
      [id, ctx.user.id, parsed.data.serverIdentifier || null, parsed.data.panelEmail || ctx.user.email, parsed.data.notes]
    )
    res.status(201).json({ ok: true, id })
  }
)

// =========================================================
// OWNER ADMIN ROUTES (/api/admin/pterodactyl/*)
// =========================================================

pterodactylAdminRouter.use(requireOnboardingComplete, requireOwner)

pterodactylAdminRouter.get("/accounts", async (req, res) => {
  const q = String(req.query.q ?? "").trim().toLowerCase()
  const pool = getPool()
  const [linkedRes, unlinkedBillingRes] = await Promise.all([
    pool.query(
      `SELECT pa.*, u."name" AS billing_name, u."email" AS billing_email, u."emailVerified",
              (SELECT count(*)::int FROM "services" s WHERE s."user_id" = pa."user_id" AND s."pterodactyl_server_id" IS NOT NULL) AS server_count
       FROM "pterodactyl_accounts" pa
       JOIN "user" u ON u."id" = pa."user_id"
       ORDER BY pa."updated_at" DESC`
    ),
    pool.query(
      `SELECT u."id", u."name", u."email", u."emailVerified", u."createdAt"
       FROM "user" u
       LEFT JOIN "pterodactyl_accounts" pa ON pa."user_id" = u."id"
       WHERE pa."id" IS NULL
       ORDER BY u."createdAt" DESC
       LIMIT 200`
    ),
  ])

  let panelUsers: BridgeUserSummary[] = []
  let bridgeError: string | null = null
  try {
    const r = await callPteroBridge<{ total: number; users: BridgeUserSummary[] }>("users.list", { limit: 300 })
    panelUsers = r.users
  } catch (err) {
    bridgeError = (err as Error).message
  }

  const linkedPanelIds = new Set(linkedRes.rows.map((r) => Number(r.pterodactyl_user_id)))
  const unlinkedPanelUsers = panelUsers.filter((u) => !linkedPanelIds.has(u.id))

  const match = (s: string | null | undefined) => !q || String(s ?? "").toLowerCase().includes(q)
  res.json({
    linked: linkedRes.rows.filter((r) => match(r.billing_email) || match(r.billing_name) || match(r.pterodactyl_email) || match(r.pterodactyl_username)),
    unlinkedBilling: unlinkedBillingRes.rows.filter((r) => match(r.email) || match(r.name)),
    unlinkedPanel: unlinkedPanelUsers.filter((u) => match(u.email) || match(u.username)),
    bridgeError,
    summary: {
      linkedCount: linkedRes.rows.length,
      unlinkedBillingCount: unlinkedBillingRes.rows.length,
      unlinkedPanelCount: unlinkedPanelUsers.length,
    },
  })
})

pterodactylAdminRouter.post("/accounts/:userId/link", async (req, res) => {
  const parsed = z.object({ pterodactylUserId: z.number().int().positive() }).safeParse(req.body ?? {})
  if (!parsed.success) {
    res.status(400).json({ error: "Select a valid Pterodactyl account." })
    return
  }
  const pool = getPool()
  const targetUserId = req.params.userId
  const { rows: uRows } = await pool.query<{ id: string; email: string }>(`SELECT "id","email" FROM "user" WHERE "id" = $1 LIMIT 1`, [targetUserId])
  if (!uRows[0]) {
    res.status(404).json({ error: "Billing customer not found." })
    return
  }
  const found = await callPteroBridge<{ user: BridgeUserSummary | null }>("users.find", { id: parsed.data.pterodactylUserId })
  if (!found.user) {
    res.status(404).json({ error: "Pterodactyl user not found." })
    return
  }
  if (found.user.rootAdmin) {
    res.status(400).json({ error: "Administrator panel accounts cannot be linked to customers." })
    return
  }
  const conflict = await pool.query<{ user_id: string }>(
    `SELECT "user_id" FROM "pterodactyl_accounts" WHERE "pterodactyl_user_id" = $1 LIMIT 1`,
    [found.user.id]
  )
  if (conflict.rows[0] && conflict.rows[0].user_id !== targetUserId) {
    res.status(409).json({ error: "That panel account is already linked to another customer." })
    return
  }
  await pool.query(
    `INSERT INTO "pterodactyl_accounts" ("id","user_id","pterodactyl_user_id","pterodactyl_uuid","pterodactyl_username","pterodactyl_email","linked_via","verified_at","sync_status")
     VALUES ($1,$2,$3,$4,$5,$6,'owner_linked',now(),'synced')
     ON CONFLICT ("user_id") DO UPDATE SET
       "pterodactyl_user_id" = EXCLUDED."pterodactyl_user_id",
       "pterodactyl_uuid" = EXCLUDED."pterodactyl_uuid",
       "pterodactyl_username" = EXCLUDED."pterodactyl_username",
       "pterodactyl_email" = EXCLUDED."pterodactyl_email",
       "linked_via" = 'owner_linked',
       "verified_at" = now(),
       "sync_status" = 'synced',
       "sync_error" = NULL,
       "updated_at" = now()`,
    [generateId(), targetUserId, found.user.id, found.user.uuid, found.user.username, found.user.email]
  )
  await recordAuditLog({
    actorUserId: req.authCtx!.user.id,
    eventType: "owner.pterodactyl_account_linked",
    targetId: targetUserId,
    metadata: { pterodactylUserId: found.user.id, username: found.user.username },
  })
  res.json({ ok: true, panelUser: found.user })
})

pterodactylAdminRouter.get("/sync", async (_req, res) => {
  const pool = getPool()
  const [runsRes, statsRes] = await Promise.all([
    pool.query(`SELECT * FROM "pterodactyl_sync_runs" ORDER BY "started_at" DESC LIMIT 40`),
    pool.query(`
      SELECT
        (SELECT count(*)::int FROM "pterodactyl_servers_cache") AS cached_servers,
        (SELECT count(*)::int FROM "services" WHERE "pterodactyl_server_id" IS NOT NULL) AS linked_services,
        (SELECT count(*)::int FROM "pterodactyl_accounts") AS linked_accounts,
        (SELECT count(*)::int FROM "pterodactyl_link_requests" WHERE "status" = 'pending') AS pending_requests,
        (SELECT max("synced_at") FROM "pterodactyl_servers_cache") AS last_cache_sync
    `),
  ])
  res.json({ runs: runsRes.rows, stats: statsRes.rows[0] ?? {} })
})

pterodactylAdminRouter.post("/sync/run", async (req, res) => {
  try {
    const result = await syncAllPterodactylInventory(req.authCtx!.user.id, "manual")
    await recordAuditLog({
      actorUserId: req.authCtx!.user.id,
      eventType: "owner.pterodactyl_sync_run",
      metadata: result,
    })
    res.json({ ok: true, ...result })
  } catch (err) {
    res.status(503).json({ error: (err as Error).message })
  }
})

pterodactylAdminRouter.get("/unlinked", async (req, res) => {
  const q = String(req.query.q ?? "").trim().toLowerCase()
  const pool = getPool()
  const { rows } = await pool.query(
    `SELECT c.*,
            pa."user_id" AS matched_billing_user_id,
            bu."email" AS matched_billing_email,
            bu."name" AS matched_billing_name
     FROM "pterodactyl_servers_cache" c
     LEFT JOIN "services" s ON s."pterodactyl_server_id" = c."pterodactyl_server_id"
     LEFT JOIN "pterodactyl_accounts" pa ON pa."pterodactyl_user_id" = c."owner_pterodactyl_user_id"
     LEFT JOIN "user" bu ON bu."id" = pa."user_id"
     WHERE s."id" IS NULL
     ORDER BY c."pterodactyl_server_id" DESC`
  )
  const items = q
    ? rows.filter((r) =>
        [r.name, r.identifier, r.owner_username, r.owner_email, r.node_name, r.location_short]
          .some((v) => String(v ?? "").toLowerCase().includes(q))
      )
    : rows
  res.json({ items, total: items.length })
})

pterodactylAdminRouter.get("/imports", async (_req, res) => {
  const pool = getPool()
  const [reqRes, logsRes, servicesRes] = await Promise.all([
    pool.query(
      `SELECT r.*, u."name" AS customer_name, u."email" AS customer_email
       FROM "pterodactyl_link_requests" r
       JOIN "user" u ON u."id" = r."user_id"
       ORDER BY r."created_at" DESC LIMIT 100`
    ),
    pool.query(
      `SELECT l.*, u."email" AS user_email
       FROM "pterodactyl_sso_logs" l
       LEFT JOIN "user" u ON u."id" = l."user_id"
       ORDER BY l."created_at" DESC LIMIT 60`
    ),
    pool.query(
      `SELECT s."id", s."service_name", s."pterodactyl_server_identifier", s."billing_status",
              s."plan_id", s."renewal_price_paise", s."expires_at", s."location", u."email" AS customer_email
       FROM "services" s
       JOIN "user" u ON u."id" = s."user_id"
       WHERE s."pterodactyl_server_id" IS NOT NULL
       ORDER BY s."created_at" DESC LIMIT 100`
    ),
  ])
  res.json({ requests: reqRes.rows, ssoLogs: logsRes.rows, linkedServices: servicesRes.rows })
})

pterodactylAdminRouter.post("/imports/preview", async (req, res) => {
  const parsed = z.object({ serverIds: z.array(z.number().int().positive()).min(1).max(100) }).safeParse(req.body ?? {})
  if (!parsed.success) {
    res.status(400).json({ error: "Select at least one server to preview." })
    return
  }
  const pool = getPool()
  const { rows } = await pool.query(
    `SELECT c.*,
            s."id" AS existing_service_id,
            pa."user_id" AS billing_user_id,
            bu."email" AS billing_user_email
     FROM "pterodactyl_servers_cache" c
     LEFT JOIN "services" s ON s."pterodactyl_server_id" = c."pterodactyl_server_id"
     LEFT JOIN "pterodactyl_accounts" pa ON pa."pterodactyl_user_id" = c."owner_pterodactyl_user_id"
     LEFT JOIN "user" bu ON bu."id" = pa."user_id"
     WHERE c."pterodactyl_server_id" = ANY($1::int[])`,
    [parsed.data.serverIds]
  )
  const items = rows.map((r) => {
    const conflicts: string[] = []
    if (r.existing_service_id) conflicts.push("Already imported in Billing")
    if (r.owner_root_admin) conflicts.push("Owned by a Pterodactyl admin account")
    if (!r.billing_user_id) conflicts.push("Owner panel account is not linked to a verified billing customer")
    return {
      pterodactylServerId: r.pterodactyl_server_id,
      identifier: r.identifier,
      name: r.name,
      ownerUsername: r.owner_username,
      ownerEmail: r.owner_email,
      billingUserId: r.billing_user_id,
      billingUserEmail: r.billing_user_email,
      location: r.location_short,
      node: r.node_name,
      memoryMb: r.memory_mb,
      diskMb: r.disk_mb,
      conflicts,
      importable: conflicts.length === 0,
    }
  })
  res.json({ items })
})

pterodactylAdminRouter.post("/imports/commit", async (req, res) => {
  const parsed = z.object({ serverIds: z.array(z.number().int().positive()).min(1).max(100) }).safeParse(req.body ?? {})
  if (!parsed.success) {
    res.status(400).json({ error: "Select at least one server to import." })
    return
  }
  const pool = getPool()
  let imported = 0
  const skipped: Array<{ serverId: number; reason: string }> = []

  for (const srvId of parsed.data.serverIds) {
    try {
      const det = await callPteroBridge<{ server: BridgeServerEnriched | null }>("servers.details", { serverId: srvId })
      if (!det.server) {
        skipped.push({ serverId: srvId, reason: "Server no longer exists on Pterodactyl." })
        continue
      }
      if (det.server.ownerRootAdmin) {
        skipped.push({ serverId: srvId, reason: "Administrator-owned server cannot be auto-imported." })
        continue
      }
      const { rows: paRows } = await pool.query<{ user_id: string }>(
        `SELECT "user_id" FROM "pterodactyl_accounts" WHERE "pterodactyl_user_id" = $1 LIMIT 1`,
        [det.server.ownerId]
      )
      if (!paRows[0]) {
        skipped.push({ serverId: srvId, reason: "Link the server owner's panel account first." })
        continue
      }
      await upsertServerCache(det.server)
      const resImport = await importServerForUser(paRows[0].user_id, det.server)
      if (resImport.created) imported++
      else skipped.push({ serverId: srvId, reason: "Already imported." })
    } catch (err) {
      skipped.push({ serverId: srvId, reason: (err as Error).message })
    }
  }

  await recordAuditLog({
    actorUserId: req.authCtx!.user.id,
    eventType: "owner.pterodactyl_bulk_import",
    metadata: { imported, skippedCount: skipped.length },
  })
  res.json({ ok: true, imported, skipped })
})

pterodactylAdminRouter.post("/servers/:serviceId/resend-access", async (req, res) => {
  try {
    const out = await enqueueServerDeliveryNotifications({
      serviceId: req.params.serviceId,
      eventType: "hosting.access_details_resent",
      idempotencySuffix: `${req.params.serviceId}:${Date.now()}`,
    })
    await recordAuditLog({
      actorUserId: req.authCtx!.user.id,
      eventType: "owner.server_access_resent",
      targetId: req.params.serviceId,
      metadata: { emailQueued: out.emailQueued, discordQueued: out.discordQueued },
    })
    res.json({ ok: true, emailQueued: out.emailQueued, discordQueued: out.discordQueued })
  } catch (err) {
    res.status(400).json({ error: (err as Error).message })
  }
})

pterodactylAdminRouter.post("/servers/:serviceId/refresh", async (req, res) => {
  const pool = getPool()
  const { rows } = await pool.query<{ id: string; pterodactyl_server_id: number | null; provisioning_status: string; delivery_ready_notified_at: Date | null }>(
    `SELECT "id","pterodactyl_server_id","provisioning_status","delivery_ready_notified_at" FROM "services" WHERE "id" = $1 LIMIT 1`,
    [req.params.serviceId]
  )
  const svc = rows[0]
  if (!svc?.pterodactyl_server_id) {
    res.status(404).json({ error: "Linked Pterodactyl server not found." })
    return
  }
  const det = await callPteroBridge<{ server: BridgeServerEnriched | null }>("servers.details", { serverId: svc.pterodactyl_server_id })
  if (!det.server) {
    res.status(404).json({ error: "Server was not found on Pterodactyl." })
    return
  }
  await upsertServerCache(det.server)
  await pool.query(
    `UPDATE "services"
     SET "service_name" = $2,
         "connection_address" = COALESCE($3, "connection_address"),
         "pterodactyl_node_id" = $4,
         "software_name" = COALESCE($5, "software_name"),
         "provisioning_status" = CASE WHEN $6 THEN 'failed' WHEN $7 THEN 'ready' ELSE 'installing' END,
         "runtime_status" = CASE WHEN $8 THEN 'suspended' ELSE "runtime_status" END,
         "last_synced_at" = now(),
         "updated_at" = now()
     WHERE "id" = $1`,
    [svc.id, det.server.name, det.server.connectionAddress, det.server.nodeId, det.server.eggName, det.server.installFailed, det.server.installed, det.server.suspended]
  )
  if (svc.provisioning_status === "installing" && det.server.installed && !svc.delivery_ready_notified_at) {
    await enqueueServerDeliveryNotifications({ serviceId: svc.id, eventType: "hosting.server_ready", idempotencySuffix: `ready:${svc.id}` })
    await pool.query(`UPDATE "services" SET "delivery_ready_notified_at" = now() WHERE "id" = $1`, [svc.id])
  }
  res.json({ ok: true, server: det.server })
})

pterodactylAdminRouter.post("/servers/:serviceId/assign-billing", async (req, res) => {
  const parsed = z
    .object({
      planId: z.string().min(1).max(120),
      billingCycle: z.enum(["weekly", "monthly", "yearly", "hourly"]).nullable().optional(),
      renewalPricePaise: z.number().int().min(0).max(50_000_000).nullable().optional(),
      expiresAt: z.string().nullable().optional(),
      isComplimentary: z.boolean().default(false),
    })
    .safeParse(req.body ?? {})
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid billing assignment." })
    return
  }
  const billingStatus = parsed.data.isComplimentary ? "complimentary" : "paid"
  await getPool().query(
    `UPDATE "services"
     SET "plan_id" = $2,
         "billing_cycle" = $3,
         "renewal_price_paise" = $4,
         "expires_at" = $5::timestamptz,
         "is_complimentary" = $6,
         "billing_status" = $7,
         "claimed_unbilled" = false,
         "updated_at" = now()
     WHERE "id" = $1`,
    [
      req.params.serviceId,
      parsed.data.planId,
      parsed.data.billingCycle ?? null,
      parsed.data.isComplimentary ? 0 : parsed.data.renewalPricePaise ?? null,
      parsed.data.expiresAt || null,
      parsed.data.isComplimentary,
      billingStatus,
    ]
  )
  await recordAuditLog({
    actorUserId: req.authCtx!.user.id,
    eventType: "owner.service_billing_assigned",
    targetId: req.params.serviceId,
    metadata: parsed.data,
  })
  res.json({ ok: true })
})

pterodactylAdminRouter.post("/link-requests/:id/review", async (req, res) => {
  const parsed = z
    .object({
      status: z.enum(["approved", "rejected", "resolved"]),
      reviewReason: z.string().trim().max(400).default(""),
    })
    .safeParse(req.body ?? {})
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid review action." })
    return
  }
  await getPool().query(
    `UPDATE "pterodactyl_link_requests"
     SET "status" = $2, "review_reason" = $3, "reviewed_by_user_id" = $4, "reviewed_at" = now(), "updated_at" = now()
     WHERE "id" = $1`,
    [req.params.id, parsed.data.status, parsed.data.reviewReason, req.authCtx!.user.id]
  )
  res.json({ ok: true })
})

pterodactylAdminRouter.get("/sso-logs", async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT l.*, u."email" AS user_email
     FROM "pterodactyl_sso_logs" l
     LEFT JOIN "user" u ON u."id" = l."user_id"
     ORDER BY l."created_at" DESC LIMIT 100`
  )
  res.json({ items: rows })
})
