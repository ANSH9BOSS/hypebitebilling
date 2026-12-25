import { Router, type Response } from "express"
import { z } from "zod"
import { getOfficialCatalogBundle } from "../catalog/authoritative.ts"
import { getCyclePricePaise } from "../../src/catalog/pricing.ts"
import { config } from "../config.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import { callPteroBridge, isBridgeConfigured } from "../lib/ptero-bridge.ts"
import {
  computeProratedUpgradePaise,
  createServerAllocation,
  createServerBackup,
  createServerDatabase,
  deleteServerDatabase,
  getPterodactylClientConfig,
  getServerBackupDownloadUrl,
  getServerResources,
  getServerWebsocketTicket,
  inviteServerSubuser,
  listServerAllocations,
  listServerBackups,
  listServerDatabases,
  listServerSubusers,
  reinstallServer,
  removeServerSubuser,
  renameServer,
  restoreServerBackup,
  sendServerCommand,
  sendServerPowerAction,
  updateServerStartupVar,
} from "../lib/pterodactyl-client.ts"
import { generateId, getClientIp, getUserAgent, recordAuditLog } from "../lib/security.ts"
import { requireAuth, requireOnboardingComplete, requireOwner, requireRecentAuth } from "../middleware/auth.ts"
import { parsePagination, pgRateLimit } from "../middleware/security.ts"

export const serviceMgmtRouter = Router()

const powerLimiter = pgRateLimit({ name: "svc_power", windowSeconds: 60, max: 20 })
const cmdLimiter = pgRateLimit({ name: "svc_cmd", windowSeconds: 60, max: 30 })

interface OwnedServiceRow {
  id: string
  user_id: string
  invoice_id: string | null
  product_kind: string
  plan_id: string
  service_name: string
  location: string
  status: string
  billing_status: string
  provisioning_status: string
  runtime_status: string
  suspension_reason_type: string
  billing_cycle: string | null
  renewal_at: Date | null
  renewal_price_paise: number | null
  auto_renew_enabled: boolean
  renewal_mode: string
  expires_at: Date | null
  scheduled_downgrade_plan_id: string | null
  scheduled_cancel_at: Date | null
  panel_url: string | null
  connection_address: string | null
  software_name: string | null
  software_version: string | null
  pterodactyl_server_id: number | null
  pterodactyl_server_identifier: string | null
  pterodactyl_node_id: number | null
  specs_json: Record<string, unknown>
  is_complimentary: boolean
  claimed_unbilled: boolean
  last_synced_at: Date | null
  sync_discrepancy: string | null
  created_at: Date
}

async function loadOwnedService(serviceId: string, userId: string): Promise<OwnedServiceRow | null> {
  const { rows } = await getPool().query<OwnedServiceRow>(
    `SELECT * FROM "services" WHERE "id" = $1 AND "user_id" = $2 LIMIT 1`,
    [serviceId, userId]
  )
  return rows[0] ?? null
}

async function logServiceActivity(serviceId: string, userId: string, actorId: string, action: string, summary: string) {
  await getPool().query(
    `INSERT INTO "service_activity_logs" ("id","service_id","user_id","actor_user_id","action","summary")
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [generateId(), serviceId, userId, actorId, action, summary.slice(0, 300)]
  )
}

function handlePteroError(err: unknown, res: Response): void {
  const e = err as { code?: string; status?: number; message?: string }
  if (e.code === "PTERO_CLIENT_NOT_CONFIGURED") {
    res.status(503).json({
      error: "Live Pterodactyl controls are temporarily unavailable. Please use Open Panel or try again shortly.",
      code: "PTERO_CLIENT_NOT_CONFIGURED",
    })
    return
  }
  res.status(502).json({ error: e.message || "Pterodactyl request failed.", code: "PTERO_ERROR" })
}

// ---------- CUSTOMER SERVER MANAGEMENT ROUTES ----------

// GET /api/services/:serviceId/overview
serviceMgmtRouter.get("/services/:serviceId/overview", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) {
    res.status(404).json({ error: "Service not found.", code: "NOT_FOUND" })
    return
  }

  let liveResources: Awaited<ReturnType<typeof getServerResources>> | null = null
  let liveUnavailableReason: string | null = null
  if (!svc.pterodactyl_server_identifier && !svc.pterodactyl_server_id) {
    liveUnavailableReason = "Server is not linked to Pterodactyl yet."
  } else if (isBridgeConfigured() && svc.pterodactyl_server_id) {
    try {
      liveResources = await callPteroBridge<Awaited<ReturnType<typeof getServerResources>>>("servers.resources", {
        serverId: svc.pterodactyl_server_id,
      })
    } catch {
      liveUnavailableReason = "Wings node did not respond to local bridge telemetry request."
    }
  } else if (!getPterodactylClientConfig().configured) {
    liveUnavailableReason = "Pterodactyl runtime client key is not configured on the VPS."
  } else if (svc.pterodactyl_server_identifier) {
    try {
      liveResources = await getServerResources(svc.pterodactyl_server_identifier)
    } catch {
      liveUnavailableReason = "Unable to reach Pterodactyl right now."
    }
  }

  const { rows: openInvoices } = await getPool().query(
    `SELECT "id","invoice_number","amount_due_paise","status","due_at"
     FROM "invoices" WHERE "user_id" = $1 AND ("service_id" = $2 OR "id" = $3) AND "status" = 'awaiting_payment'
     ORDER BY "created_at" DESC LIMIT 5`,
    [ctx.user.id, svc.id, svc.invoice_id]
  )

  res.json({
    service: {
      id: svc.id,
      name: svc.service_name,
      identifier: svc.pterodactyl_server_identifier,
      connectionAddress: svc.connection_address,
      softwareName: svc.software_name,
      softwareVersion: svc.software_version,
      location: svc.location,
      nodeId: svc.pterodactyl_node_id,
      panelUrl: svc.panel_url || (config.PTERODACTYL_PANEL_URL && svc.pterodactyl_server_identifier ? `${config.PTERODACTYL_PANEL_URL.replace(/\/+$/, "")}/server/${svc.pterodactyl_server_identifier}` : null),
      billingStatus: svc.billing_status,
      provisioningStatus: svc.provisioning_status,
      runtimeStatus: liveResources?.currentState ?? svc.runtime_status,
      suspensionReasonType: svc.suspension_reason_type,
      planId: svc.plan_id,
      productKind: svc.product_kind,
      billingCycle: svc.billing_cycle,
      renewalAt: svc.renewal_at,
      expiresAt: svc.expires_at,
      renewalPricePaise: svc.renewal_price_paise,
      autoRenewEnabled: svc.auto_renew_enabled,
      renewalMode: svc.renewal_mode,
      scheduledDowngradePlanId: svc.scheduled_downgrade_plan_id,
      scheduledCancelAt: svc.scheduled_cancel_at,
      specs: svc.specs_json,
      isComplimentary: svc.is_complimentary,
      claimedUnbilled: svc.claimed_unbilled,
      lastSyncedAt: svc.last_synced_at,
    },
    liveResources,
    liveUnavailableReason,
    openInvoices,
  })
})

// POST /api/services/:serviceId/power
serviceMgmtRouter.post("/services/:serviceId/power", powerLimiter, requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  const parsed = z.object({ signal: z.enum(["start", "stop", "restart", "kill"]) }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Invalid power signal." }); return }
  if (svc.runtime_status === "suspended" || svc.suspension_reason_type !== "none") {
    res.status(409).json({ error: "Suspended servers cannot accept power actions." })
    return
  }
  if (!svc.pterodactyl_server_identifier && !svc.pterodactyl_server_id) {
    res.status(409).json({ error: "Server is not provisioned on Pterodactyl yet." })
    return
  }
  try {
    if (isBridgeConfigured() && svc.pterodactyl_server_id && !getPterodactylClientConfig().configured) {
      await callPteroBridge("servers.power", { serverId: svc.pterodactyl_server_id, signal: parsed.data.signal })
    } else if (svc.pterodactyl_server_identifier) {
      await sendServerPowerAction(svc.pterodactyl_server_identifier, parsed.data.signal)
    }
    await logServiceActivity(svc.id, ctx.user.id, ctx.user.id, `power.${parsed.data.signal}`, `Sent ${parsed.data.signal} signal.`)
    res.json({ ok: true, signal: parsed.data.signal })
  } catch (err) {
    handlePteroError(err, res)
  }
})

// GET /api/services/:serviceId/console/ws — scoped short-lived WebSocket ticket strictly after ownership check
serviceMgmtRouter.get("/services/:serviceId/console/ws", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  if (!svc.pterodactyl_server_identifier && !svc.pterodactyl_server_id) {
    res.status(409).json({ error: "Server not linked to Pterodactyl." })
    return
  }
  try {
    if (isBridgeConfigured() && svc.pterodactyl_server_id) {
      const ws = await callPteroBridge<{ socket: string; token: string }>("servers.websocket", {
        serverId: svc.pterodactyl_server_id,
      })
      res.json({ socket: ws.socket, token: ws.token })
      return
    }
    const ws = await getServerWebsocketTicket(svc.pterodactyl_server_identifier!)
    res.json({ socket: ws.socket, token: ws.token })
  } catch (err) {
    handlePteroError(err, res)
  }
})

// POST /api/services/:serviceId/console/command
serviceMgmtRouter.post("/services/:serviceId/console/command", cmdLimiter, requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  const parsed = z.object({ command: z.string().trim().min(1).max(500) }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Enter a valid command." }); return }
  if (!svc.pterodactyl_server_identifier && !svc.pterodactyl_server_id) { res.status(409).json({ error: "Server not linked to Pterodactyl." }); return }
  try {
    if (isBridgeConfigured() && svc.pterodactyl_server_id && !getPterodactylClientConfig().configured) {
      await callPteroBridge("servers.command", { serverId: svc.pterodactyl_server_id, command: parsed.data.command })
    } else if (svc.pterodactyl_server_identifier) {
      await sendServerCommand(svc.pterodactyl_server_identifier, parsed.data.command)
    }
    await logServiceActivity(svc.id, ctx.user.id, ctx.user.id, "console.command", `Sent console command.`)
    res.json({ ok: true })
  } catch (err) {
    handlePteroError(err, res)
  }
})

// Backups
serviceMgmtRouter.get("/services/:serviceId/backups", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  if (!svc.pterodactyl_server_identifier || !getPterodactylClientConfig().configured) {
    res.json({ items: [], configured: false, limit: Number(svc.specs_json?.backups ?? 0) })
    return
  }
  try {
    const data = await listServerBackups(svc.pterodactyl_server_identifier)
    res.json({ items: data.data.map((d) => d.attributes), configured: true, limit: Number(svc.specs_json?.backups ?? 0) })
  } catch (err) {
    handlePteroError(err, res)
  }
})

serviceMgmtRouter.post("/services/:serviceId/backups", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  if (!svc.pterodactyl_server_identifier) { res.status(409).json({ error: "Server not provisioned yet." }); return }
  const parsed = z.object({ name: z.string().trim().max(120).optional() }).strict().safeParse(req.body ?? {})
  try {
    const out = await createServerBackup(svc.pterodactyl_server_identifier, parsed.success ? parsed.data.name : undefined)
    await logServiceActivity(svc.id, ctx.user.id, ctx.user.id, "backup.created", "Created a server backup.")
    res.status(201).json({ backup: out.attributes })
  } catch (err) {
    handlePteroError(err, res)
  }
})

serviceMgmtRouter.post("/services/:serviceId/backups/:backupId/restore", requireAuth, requireRecentAuth, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  const parsed = z.object({ confirm: z.literal(true), truncate: z.boolean().default(false) }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Explicit confirmation required before restoring a backup." }); return }
  if (!svc.pterodactyl_server_identifier) { res.status(409).json({ error: "Server not provisioned yet." }); return }
  try {
    await restoreServerBackup(svc.pterodactyl_server_identifier, String(req.params.backupId), parsed.data.truncate)
    await logServiceActivity(svc.id, ctx.user.id, ctx.user.id, "backup.restored", "Initiated backup restore.")
    res.json({ ok: true })
  } catch (err) {
    handlePteroError(err, res)
  }
})

serviceMgmtRouter.get("/services/:serviceId/backups/:backupId/download", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  if (!svc.pterodactyl_server_identifier) { res.status(409).json({ error: "Server not provisioned yet." }); return }
  try {
    const out = await getServerBackupDownloadUrl(svc.pterodactyl_server_identifier, String(req.params.backupId))
    res.json({ url: out.attributes.url })
  } catch (err) {
    handlePteroError(err, res)
  }
})

// Databases
serviceMgmtRouter.get("/services/:serviceId/databases", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  if (!svc.pterodactyl_server_identifier || !getPterodactylClientConfig().configured) {
    res.json({ items: [], configured: false, limit: Number(svc.specs_json?.databases ?? 0) })
    return
  }
  try {
    const data = await listServerDatabases(svc.pterodactyl_server_identifier)
    res.json({ items: data.data.map((d) => d.attributes), configured: true, limit: Number(svc.specs_json?.databases ?? 0) })
  } catch (err) {
    handlePteroError(err, res)
  }
})

serviceMgmtRouter.post("/services/:serviceId/databases", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  const parsed = z.object({ database: z.string().trim().min(2).max(48).regex(/^[A-Za-z0-9_]+$/), remote: z.string().trim().default("%") }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Invalid database name." }); return }
  if (!svc.pterodactyl_server_identifier) { res.status(409).json({ error: "Server not provisioned yet." }); return }
  try {
    const out = await createServerDatabase(svc.pterodactyl_server_identifier, parsed.data.database, parsed.data.remote)
    await logServiceActivity(svc.id, ctx.user.id, ctx.user.id, "database.created", `Created database ${parsed.data.database}.`)
    res.status(201).json({ database: out.attributes })
  } catch (err) {
    handlePteroError(err, res)
  }
})

serviceMgmtRouter.delete("/services/:serviceId/databases/:dbId", requireAuth, requireRecentAuth, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  if (!svc.pterodactyl_server_identifier) { res.status(409).json({ error: "Server not provisioned yet." }); return }
  try {
    await deleteServerDatabase(svc.pterodactyl_server_identifier, String(req.params.dbId))
    await logServiceActivity(svc.id, ctx.user.id, ctx.user.id, "database.deleted", "Deleted a database.")
    res.json({ ok: true })
  } catch (err) {
    handlePteroError(err, res)
  }
})

// Network / Allocations
serviceMgmtRouter.get("/services/:serviceId/network", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  if (!svc.pterodactyl_server_identifier || !getPterodactylClientConfig().configured) {
    res.json({ items: [], configured: false, connectionAddress: svc.connection_address })
    return
  }
  try {
    const data = await listServerAllocations(svc.pterodactyl_server_identifier)
    res.json({ items: data.data.map((d) => d.attributes), configured: true, connectionAddress: svc.connection_address })
  } catch (err) {
    handlePteroError(err, res)
  }
})

serviceMgmtRouter.post("/services/:serviceId/network", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  if (!svc.pterodactyl_server_identifier) { res.status(409).json({ error: "Server not provisioned yet." }); return }
  try {
    const out = await createServerAllocation(svc.pterodactyl_server_identifier)
    await logServiceActivity(svc.id, ctx.user.id, ctx.user.id, "network.port_added", "Added an additional allocation.")
    res.status(201).json({ allocation: out.attributes })
  } catch (err) {
    handlePteroError(err, res)
  }
})

// Subusers
serviceMgmtRouter.get("/services/:serviceId/subusers", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  if (!svc.pterodactyl_server_identifier || !getPterodactylClientConfig().configured) {
    res.json({ items: [], configured: false })
    return
  }
  try {
    const data = await listServerSubusers(svc.pterodactyl_server_identifier)
    res.json({ items: data.data.map((d) => d.attributes), configured: true })
  } catch (err) {
    handlePteroError(err, res)
  }
})

serviceMgmtRouter.post("/services/:serviceId/subusers", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  const parsed = z.object({ email: z.string().trim().email(), permissions: z.array(z.string().trim()).min(1) }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Enter valid email and permissions." }); return }
  if (!svc.pterodactyl_server_identifier) { res.status(409).json({ error: "Server not provisioned yet." }); return }
  try {
    const out = await inviteServerSubuser(svc.pterodactyl_server_identifier, parsed.data.email, parsed.data.permissions)
    await logServiceActivity(svc.id, ctx.user.id, ctx.user.id, "subuser.invited", `Invited subuser ${parsed.data.email}.`)
    res.status(201).json({ subuser: out.attributes })
  } catch (err) {
    handlePteroError(err, res)
  }
})

serviceMgmtRouter.delete("/services/:serviceId/subusers/:subuserId", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  if (!svc.pterodactyl_server_identifier) { res.status(409).json({ error: "Server not provisioned yet." }); return }
  try {
    await removeServerSubuser(svc.pterodactyl_server_identifier, String(req.params.subuserId))
    await logServiceActivity(svc.id, ctx.user.id, ctx.user.id, "subuser.removed", "Removed a subuser.")
    res.json({ ok: true })
  } catch (err) {
    handlePteroError(err, res)
  }
})

// Settings (rename / startup var / software metadata) & Reinstall
serviceMgmtRouter.patch("/services/:serviceId/settings", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  const parsed = z
    .object({
      name: z.string().trim().min(2).max(120).optional(),
      startupKey: z.string().trim().max(64).optional(),
      startupValue: z.string().trim().max(255).optional(),
    })
    .strict()
    .safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Invalid settings update." }); return }
  try {
    if (parsed.data.name) {
      if (svc.pterodactyl_server_identifier && getPterodactylClientConfig().configured) {
        await renameServer(svc.pterodactyl_server_identifier, parsed.data.name)
      }
      await getPool().query(`UPDATE "services" SET "service_name" = $2, "updated_at" = now() WHERE "id" = $1`, [svc.id, parsed.data.name])
      await logServiceActivity(svc.id, ctx.user.id, ctx.user.id, "settings.renamed", `Renamed server to ${parsed.data.name}.`)
    }
    if (parsed.data.startupKey && parsed.data.startupValue !== undefined && svc.pterodactyl_server_identifier) {
      await updateServerStartupVar(svc.pterodactyl_server_identifier, parsed.data.startupKey, parsed.data.startupValue)
      await logServiceActivity(svc.id, ctx.user.id, ctx.user.id, "settings.startup_updated", `Updated startup variable ${parsed.data.startupKey}.`)
    }
    res.json({ ok: true })
  } catch (err) {
    handlePteroError(err, res)
  }
})

serviceMgmtRouter.post("/services/:serviceId/reinstall", requireAuth, requireRecentAuth, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  const parsed = z.object({ confirm: z.literal(true) }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Confirm potential data loss before reinstalling." }); return }
  if (!svc.pterodactyl_server_identifier) { res.status(409).json({ error: "Server not linked to Pterodactyl." }); return }
  try {
    await reinstallServer(svc.pterodactyl_server_identifier)
    await getPool().query(`UPDATE "services" SET "provisioning_status" = 'installing', "updated_at" = now() WHERE "id" = $1`, [svc.id])
    await logServiceActivity(svc.id, ctx.user.id, ctx.user.id, "settings.reinstalled", "Triggered server reinstallation.")
    res.json({ ok: true, provisioningStatus: "installing" })
  } catch (err) {
    handlePteroError(err, res)
  }
})

// Plan changes (prorated upgrade OR scheduled downgrade)
serviceMgmtRouter.post("/services/:serviceId/plan-change", requireOnboardingComplete, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  const parsed = z
    .object({
      toPlanId: z.string().trim().min(2).max(120),
      cycle: z.enum(["weekly", "monthly", "yearly"]).default("monthly"),
      idempotencyKey: z.string().trim().min(6).max(120).optional(),
    })
    .strict()
    .safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Invalid plan change request." }); return }

  const bundle = getOfficialCatalogBundle()
  const target = bundle.minecraftPlans.find((p) => p.id === parsed.data.toPlanId)
  if (!target) {
    res.status(400).json({ error: "Target plan not eligible for automated plan changes." })
    return
  }
  const newPricePaise = getCyclePricePaise(target, parsed.data.cycle)
  const currentPricePaise = svc.renewal_price_paise ?? newPricePaise
  const isUpgrade = newPricePaise > currentPricePaise
  const idem = parsed.data.idempotencyKey ?? `pc-${svc.id}-${parsed.data.toPlanId}-${Math.floor(Date.now() / 60_000)}`

  if (isUpgrade) {
    const cycleMs = parsed.data.cycle === "weekly" ? 7 * 86400e3 : parsed.data.cycle === "yearly" ? 365 * 86400e3 : 30 * 86400e3
    const remainingMs = svc.renewal_at ? Math.max(0, new Date(svc.renewal_at).getTime() - Date.now()) : cycleMs
    const proratedPaise = computeProratedUpgradePaise({
      currentPricePaise,
      newPricePaise,
      remainingMs,
      totalCycleMs: cycleMs,
    })
    const { rows } = await getPool().query(
      `INSERT INTO "service_plan_changes" ("id","service_id","user_id","idempotency_key","kind","from_plan_id","to_plan_id","to_billing_cycle","prorated_paise","status")
       VALUES ($1,$2,$3,$4,'upgrade',$5,$6,$7,$8,'pending_payment')
       ON CONFLICT ("idempotency_key") DO UPDATE SET "idempotency_key" = EXCLUDED."idempotency_key"
       RETURNING *`,
      [generateId(), svc.id, ctx.user.id, idem, svc.plan_id, target.id, parsed.data.cycle, proratedPaise]
    )
    await logServiceActivity(svc.id, ctx.user.id, ctx.user.id, "plan.upgrade_requested", `Requested prorated upgrade to ${target.name}.`)
    res.status(201).json({ planChange: rows[0], proratedPaise })
    return
  }

  // Schedule downgrade for next billing cycle
  const effectiveAt = svc.renewal_at ?? new Date(Date.now() + 30 * 86400e3)
  const { rows } = await withTransaction(async (client) => {
    const r = await client.query(
      `INSERT INTO "service_plan_changes" ("id","service_id","user_id","idempotency_key","kind","from_plan_id","to_plan_id","to_billing_cycle","prorated_paise","status","effective_at")
       VALUES ($1,$2,$3,$4,'downgrade',$5,$6,$7,0,'scheduled',$8)
       ON CONFLICT ("idempotency_key") DO UPDATE SET "idempotency_key" = EXCLUDED."idempotency_key"
       RETURNING *`,
      [generateId(), svc.id, ctx.user.id, idem, svc.plan_id, target.id, parsed.data.cycle, effectiveAt]
    )
    await client.query(`UPDATE "services" SET "scheduled_downgrade_plan_id" = $2, "updated_at" = now() WHERE "id" = $1`, [svc.id, target.id])
    return r
  })
  await logServiceActivity(svc.id, ctx.user.id, ctx.user.id, "plan.downgrade_scheduled", `Scheduled downgrade to ${target.name}.`)
  res.json({ planChange: rows[0] })
})

// Cancellation scheduling
serviceMgmtRouter.post("/services/:serviceId/cancel", requireAuth, requireRecentAuth, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  const cancelAt = svc.renewal_at ?? new Date()
  await getPool().query(
    `UPDATE "services" SET "billing_status" = 'pending_cancellation', "scheduled_cancel_at" = $2, "auto_renew_enabled" = false, "updated_at" = now() WHERE "id" = $1`,
    [svc.id, cancelAt]
  )
  await logServiceActivity(svc.id, ctx.user.id, ctx.user.id, "billing.cancellation_scheduled", `Cancellation scheduled for ${cancelAt.toISOString().slice(0, 10)}.`)
  res.json({ ok: true, scheduledCancelAt: cancelAt })
})

// Location migration request
serviceMgmtRouter.post("/services/:serviceId/migrations", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  const parsed = z.object({ toLocation: z.enum(["Delhi", "Mumbai", "Noida"]), reason: z.string().trim().max(300).default("") }).strict().safeParse(req.body)
  if (!parsed.success || parsed.data.toLocation === svc.location) {
    res.status(400).json({ error: "Select a different destination location." })
    return
  }
  const { rows } = await getPool().query(
    `INSERT INTO "service_migration_requests" ("id","service_id","user_id","from_location","to_location","reason")
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [generateId(), svc.id, ctx.user.id, svc.location, parsed.data.toLocation, parsed.data.reason]
  )
  await logServiceActivity(svc.id, ctx.user.id, ctx.user.id, "migration.requested", `Requested migration from ${svc.location} to ${parsed.data.toLocation}.`)
  res.status(201).json({ migration: rows[0] })
})

// Service Billing & Activity tabs
serviceMgmtRouter.get("/services/:serviceId/billing", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  const [invoices, planChanges, migrations] = await Promise.all([
    getPool().query(`SELECT "id","invoice_number","amount_due_paise","status","status_label","due_at","created_at" FROM "invoices" WHERE "user_id" = $1 AND ("service_id" = $2 OR "id" = $3) ORDER BY "created_at" DESC LIMIT 20`, [ctx.user.id, svc.id, svc.invoice_id]),
    getPool().query(`SELECT * FROM "service_plan_changes" WHERE "service_id" = $1 ORDER BY "created_at" DESC LIMIT 15`, [svc.id]),
    getPool().query(`SELECT * FROM "service_migration_requests" WHERE "service_id" = $1 ORDER BY "created_at" DESC LIMIT 10`, [svc.id]),
  ])
  res.json({ invoices: invoices.rows, planChanges: planChanges.rows, migrations: migrations.rows })
})

serviceMgmtRouter.get("/services/:serviceId/activity", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const svc = await loadOwnedService(String(req.params.serviceId ?? ""), ctx.user.id)
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 20, 50)
  const [{ rows }, { rows: cnt }] = await Promise.all([
    getPool().query(`SELECT "id","action","summary","created_at" FROM "service_activity_logs" WHERE "service_id" = $1 ORDER BY "created_at" DESC LIMIT $2 OFFSET $3`, [svc.id, limit, offset]),
    getPool().query<{ total: string }>(`SELECT count(*)::text AS total FROM "service_activity_logs" WHERE "service_id" = $1`, [svc.id]),
  ])
  res.json({ items: rows, page, limit, total: Number(cnt[0]?.total ?? 0) })
})

// ---------- OWNER SERVER MANAGEMENT ENDPOINTS ----------

const ownerGuard = [requireOnboardingComplete, requireOwner] as const

serviceMgmtRouter.get("/owner/servers", ...ownerGuard, async (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim() : ""
  const params: unknown[] = []
  let where = ""
  if (q) {
    params.push(`%${q}%`)
    where = `WHERE s."service_name" ILIKE $1 OR u."email" ILIKE $1 OR COALESCE(s."pterodactyl_server_identifier",'') ILIKE $1`
  }
  const { rows } = await getPool().query(
    `SELECT s.*, u."email" AS owner_email FROM "services" s JOIN "user" u ON u."id" = s."user_id" ${where} ORDER BY s."created_at" DESC LIMIT 50`,
    params
  )
  res.json({ items: rows })
})

serviceMgmtRouter.post("/owner/servers/:id/suspend", ...ownerGuard, requireRecentAuth, async (req, res) => {
  const ctx = req.authCtx!
  const id = String(req.params.id ?? "")
  const parsed = z
    .object({
      reasonType: z.enum(["billing", "abuse", "owner_restriction"]).default("owner_restriction"),
      reason: z.string().trim().min(4).max(240),
    })
    .strict()
    .safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Reason type and reason required." }); return }
  const { rowCount } = await getPool().query(
    `UPDATE "services" SET "status" = 'suspended', "runtime_status" = 'suspended', "suspension_reason_type" = $2, "updated_at" = now() WHERE "id" = $1`,
    [id, parsed.data.reasonType]
  )
  if (!rowCount) { res.status(404).json({ error: "Service not found." }); return }
  await recordAuditLog({
    actorUserId: ctx.user.id,
    targetId: id,
    reason: parsed.data.reason,
    eventType: "owner.server_suspended",
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
    metadata: { reasonType: parsed.data.reasonType },
  })
  res.json({ ok: true, reasonType: parsed.data.reasonType })
})

serviceMgmtRouter.post("/owner/servers/:id/extend", ...ownerGuard, async (req, res) => {
  const ctx = req.authCtx!
  const id = String(req.params.id ?? "")
  const parsed = z.object({ days: z.number().int().min(1).max(365), reason: z.string().trim().min(3).max(200) }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Days (1-365) and reason required." }); return }
  const { rows } = await getPool().query(
    `UPDATE "services" SET "renewal_at" = COALESCE("renewal_at", now()) + ($2::int * interval '1 day'), "updated_at" = now() WHERE "id" = $1 RETURNING "id","renewal_at"`,
    [id, parsed.data.days]
  )
  if (!rows[0]) { res.status(404).json({ error: "Service not found." }); return }
  await recordAuditLog({ actorUserId: ctx.user.id, targetId: id, reason: parsed.data.reason, eventType: "owner.server_extended", metadata: { days: parsed.data.days } })
  res.json({ ok: true, service: rows[0] })
})

serviceMgmtRouter.get("/owner/reconciliation", ...ownerGuard, async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "service_reconciliation_issues" ORDER BY "detected_at" DESC LIMIT 50`)
  res.json({ items: rows })
})

serviceMgmtRouter.get("/owner/migrations", ...ownerGuard, async (_req, res) => {
  const { rows } = await getPool().query(`SELECT m.*, s."service_name" FROM "service_migration_requests" m JOIN "services" s ON s."id" = m."service_id" ORDER BY m."created_at" DESC LIMIT 50`)
  res.json({ items: rows })
})

serviceMgmtRouter.post("/owner/migrations/:id/review", ...ownerGuard, async (req, res) => {
  const ctx = req.authCtx!
  const id = String(req.params.id ?? "")
  const parsed = z.object({ decision: z.enum(["approved", "completed", "rejected"]), reason: z.string().trim().min(3).max(240) }).strict().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Decision and reason required." }); return }
  const { rows } = await getPool().query(
    `UPDATE "service_migration_requests" SET "status" = $2, "review_reason" = $3, "reviewed_by_user_id" = $4, "reviewed_at" = now() WHERE "id" = $1 RETURNING *`,
    [id, parsed.data.decision, parsed.data.reason, ctx.user.id]
  )
  if (!rows[0]) { res.status(404).json({ error: "Migration request not found." }); return }
  if (parsed.data.decision === "completed") {
    await getPool().query(`UPDATE "services" SET "location" = $2, "updated_at" = now() WHERE "id" = $1`, [rows[0].service_id, rows[0].to_location])
  }
  await recordAuditLog({ actorUserId: ctx.user.id, targetId: id, reason: parsed.data.reason, eventType: `owner.migration_${parsed.data.decision}` })
  res.json({ migration: rows[0] })
})

serviceMgmtRouter.get("/owner/maintenance", ...ownerGuard, async (_req, res) => {
  const { rows } = await getPool().query(`SELECT * FROM "maintenance_windows" ORDER BY "starts_at" DESC LIMIT 30`)
  res.json({ items: rows })
})

serviceMgmtRouter.post("/owner/maintenance", ...ownerGuard, async (req, res) => {
  const ctx = req.authCtx!
  const parsed = z
    .object({
      title: z.string().trim().min(4).max(160),
      description: z.string().trim().max(1000).default(""),
      location: z.enum(["all", "Delhi", "Mumbai", "Noida"]).default("all"),
      nodeId: z.number().int().positive().optional().nullable(),
      startsAt: z.string().datetime(),
      endsAt: z.string().datetime(),
    })
    .strict()
    .safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Valid maintenance window required." }); return }
  const d = parsed.data
  const { rows } = await getPool().query(
    `INSERT INTO "maintenance_windows" ("id","title","description","location","node_id","starts_at","ends_at","created_by_user_id")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [generateId(), d.title, d.description, d.location, d.nodeId ?? null, d.startsAt, d.endsAt, ctx.user.id]
  )
  await recordAuditLog({ actorUserId: ctx.user.id, targetId: rows[0].id, eventType: "owner.maintenance_scheduled" })
  res.status(201).json({ window: rows[0] })
})
