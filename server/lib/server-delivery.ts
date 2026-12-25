import type { PoolClient } from "pg"
import { config } from "../config.ts"
import { getPool } from "../db/pool.ts"
import { enqueueNotification } from "../notifications/outbox.ts"

export interface ServerDeliveryInput {
  serviceId: string
  eventType: "hosting.install_started" | "hosting.server_ready" | "hosting.access_details_resent"
  idempotencySuffix: string
  client?: PoolClient
  overrides?: {
    serviceName?: string
    planName?: string
    connectionAddress?: string | null
    location?: string | null
    panelUrl?: string | null
    panelUsername?: string | null
    panelEmail?: string | null
    softwareName?: string | null
    softwareVersion?: string | null
    memoryMb?: number | null
    cpuPercent?: number | null
    diskMb?: number | null
  }
}

function panelBaseUrl(): string {
  return (config.PTERODACTYL_PANEL_URL || "https://panel.hypebite.host").replace(/\/+$/, "")
}

function appBaseUrl(): string {
  return (config.canonicalAppUrl || "https://billing.hypebite.host").replace(/\/+$/, "")
}

function formatResourcesSummary(specs: Record<string, unknown>, overrides?: ServerDeliveryInput["overrides"]): {
  ramText?: string
  cpuText?: string
  storageText?: string
} {
  const memMb = Number(overrides?.memoryMb ?? specs.memoryMb ?? specs.memory_mb ?? (specs.ramGb ? Number(specs.ramGb) * 1024 : 0))
  const diskMb = Number(overrides?.diskMb ?? specs.diskMb ?? specs.disk_mb ?? (specs.storageGb ? Number(specs.storageGb) * 1024 : 0))
  const cpuPct = Number(overrides?.cpuPercent ?? specs.cpuPercent ?? specs.cpu_percent ?? 0)

  const ramText =
    Number.isFinite(memMb) && memMb > 0
      ? memMb >= 1024
        ? `${Number((memMb / 1024).toFixed(memMb % 1024 === 0 ? 0 : 1))} GB RAM`
        : `${Math.round(memMb)} MB RAM`
      : undefined
  const storageText =
    Number.isFinite(diskMb) && diskMb > 0
      ? diskMb >= 1024
        ? `${Number((diskMb / 1024).toFixed(diskMb % 1024 === 0 ? 0 : 1))} GB NVMe`
        : `${Math.round(diskMb)} MB Storage`
      : undefined
  const cpuText =
    Number.isFinite(cpuPct) && cpuPct > 0
      ? `${cpuPct}% CPU (${Number((cpuPct / 100).toFixed(cpuPct % 100 === 0 ? 0 : 1))} vCore)`
      : undefined

  return { ramText, cpuText, storageText }
}

/**
 * Loads authoritative service, customer, plan, and Pterodactyl account details
 * and enqueues both email (if verified) and Discord DM (with email fallback).
 * Never includes plaintext passwords or secret tokens.
 */
export async function enqueueServerDeliveryNotifications(input: ServerDeliveryInput): Promise<{
  emailQueued: boolean
  discordQueued: boolean
  payload: Record<string, unknown>
}> {
  const db = input.client ?? getPool()
  const { rows } = await db.query<{
    id: string
    user_id: string
    plan_id: string
    service_name: string
    location: string
    panel_url: string | null
    connection_address: string | null
    software_name: string | null
    software_version: string | null
    pterodactyl_server_identifier: string | null
    specs_json: Record<string, unknown> | null
    created_at: Date
    hourly_activated_at: Date | null
    expires_at: Date | null
    renewal_at: Date | null
    customer_name: string | null
    email: string
    emailVerified: boolean
    discord_user_id: string | null
    pterodactyl_username: string | null
    pterodactyl_email: string | null
    plan_name: string | null
  }>(
    `SELECT
       s."id", s."user_id", s."plan_id", s."service_name", s."location",
       s."panel_url", s."connection_address", s."software_name", s."software_version",
       s."pterodactyl_server_identifier", s."specs_json",
       s."created_at", s."hourly_activated_at", s."expires_at", s."renewal_at",
       u."name" AS customer_name, u."email", u."emailVerified",
       dp."discord_user_id",
       pa."pterodactyl_username", pa."pterodactyl_email",
       cp."name" AS plan_name
     FROM "services" s
     JOIN "user" u ON u."id" = s."user_id"
     LEFT JOIN "discord_profiles" dp ON dp."user_id" = s."user_id"
     LEFT JOIN "pterodactyl_accounts" pa ON pa."user_id" = s."user_id"
     LEFT JOIN "catalog_plans" cp ON cp."plan_id" = s."plan_id"
     WHERE s."id" = $1
     LIMIT 1`,
    [input.serviceId]
  )
  const svc = rows[0]
  if (!svc) {
    throw new Error(`Service ${input.serviceId} not found for delivery notification.`)
  }

  const pBase = panelBaseUrl()
  const aBase = appBaseUrl()
  const specs = svc.specs_json ?? {}
  const resources = formatResourcesSummary(specs, input.overrides)
  const panelUrl =
    input.overrides?.panelUrl ??
    svc.panel_url ??
    (svc.pterodactyl_server_identifier ? `${pBase}/server/${encodeURIComponent(svc.pterodactyl_server_identifier)}` : pBase)

  const softwareName =
    input.overrides?.softwareName ??
    svc.software_name ??
    (typeof specs.softwareName === "string" ? specs.softwareName : undefined) ??
    (typeof specs.eggName === "string" ? specs.eggName : undefined)
  const softwareVersion =
    input.overrides?.softwareVersion ??
    svc.software_version ??
    (typeof specs.softwareVersion === "string" ? specs.softwareVersion : undefined)
  const softwareLabel = softwareName
    ? softwareVersion
      ? `${softwareName} (${softwareVersion})`
      : softwareName
    : undefined

  const address = input.overrides?.connectionAddress ?? svc.connection_address ?? undefined
  const location = input.overrides?.location ?? svc.location
  const planName = input.overrides?.planName ?? svc.plan_name ?? svc.plan_id
  const serviceName = input.overrides?.serviceName ?? svc.service_name
  const activatedAt = (svc.hourly_activated_at ?? svc.created_at).toISOString()
  const expiresAt = (svc.expires_at ?? svc.renewal_at)?.toISOString()

  const payload: Record<string, unknown> = {
    customerName: svc.customer_name || undefined,
    serviceId: svc.id,
    serviceName,
    planName,
    ramText: resources.ramText,
    cpuText: resources.cpuText,
    storageText: resources.storageText,
    connectionAddress: address,
    location,
    software: softwareLabel,
    activatedAt,
    expiresAt,
    panelUsername: input.overrides?.panelUsername ?? svc.pterodactyl_username ?? undefined,
    panelEmail: input.overrides?.panelEmail ?? svc.pterodactyl_email ?? undefined,
    serviceUrl: panelUrl,
    resetPasswordUrl: `${pBase}/auth/password`,
    manageUrl: `${aBase}/dashboard/services/${encodeURIComponent(svc.id)}`,
    renewUrl: `${aBase}/dashboard/services/${encodeURIComponent(svc.id)}/billing`,
    supportUrl: `${aBase}/dashboard/support`,
    occurredAt: new Date().toISOString(),
  }

  let emailQueued = false
  let discordQueued = false

  if (svc.email && (svc.emailVerified || input.eventType === "hosting.access_details_resent")) {
    await enqueueNotification(
      {
        idempotencyKey: `hosting:${input.eventType}:email:${input.idempotencySuffix}`,
        domain: "hosting",
        eventType: input.eventType,
        channel: "email",
        recipientUserId: svc.user_id,
        recipientAddress: svc.email,
        payload,
      },
      input.client
    )
    emailQueued = true
  }

  if (svc.discord_user_id) {
    await enqueueNotification(
      {
        idempotencyKey: `hosting:${input.eventType}:discord:${input.idempotencySuffix}`,
        domain: "hosting",
        eventType: input.eventType,
        channel: "discord_dm",
        recipientUserId: svc.user_id,
        recipientAddress: svc.discord_user_id,
        fallbackEmail: svc.emailVerified ? svc.email : null,
        payload,
      },
      input.client
    )
    discordQueued = true
  }

  return { emailQueued, discordQueued, payload }
}
