import { config } from "../config.ts"

export function getPterodactylClientConfig(): { panelUrl: string; clientKey: string; configured: boolean } {
  const panelUrl = (config.PTERODACTYL_PANEL_URL ?? "").trim().replace(/\/+$/, "")
  const clientKey = (config.PTERODACTYL_CLIENT_KEY ?? "").trim()
  return { panelUrl, clientKey, configured: Boolean(panelUrl && clientKey) }
}

async function clientFetch<T>(
  path: string,
  options: { method?: "GET" | "POST" | "PUT" | "DELETE"; body?: unknown; timeoutMs?: number } = {}
): Promise<T> {
  const cfg = getPterodactylClientConfig()
  if (!cfg.configured) {
    const err = new Error("Pterodactyl runtime client API is not configured on the server.") as Error & {
      code?: string
      status?: number
    }
    err.code = "PTERO_CLIENT_NOT_CONFIGURED"
    err.status = 503
    throw err
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 12_000)
  try {
    const res = await fetch(`${cfg.panelUrl}/api/client${path}`, {
      method: options.method ?? "GET",
      headers: {
        Authorization: `Bearer ${cfg.clientKey}`,
        Accept: "application/json",
        ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    })
    if (!res.ok) {
      const err = new Error(`Pterodactyl client API error (${res.status})`) as Error & { status?: number; code?: string }
      err.status = res.status
      err.code = "PTERO_CLIENT_ERROR"
      throw err
    }
    if (res.status === 204) return undefined as T
    return (await res.json()) as T
  } finally {
    clearTimeout(timer)
  }
}

export async function getServerResources(identifier: string): Promise<{
  currentState: string
  isSuspended: boolean
  cpuAbsolute: number
  memoryBytes: number
  diskBytes: number
  networkRxBytes: number
  networkTxBytes: number
  uptimeMs: number
}> {
  const res = await clientFetch<{
    attributes: {
      current_state: string
      is_suspended: boolean
      resources: {
        memory_bytes: number
        cpu_absolute: number
        disk_bytes: number
        network_rx_bytes: number
        network_tx_bytes: number
        uptime: number
      }
    }
  }>(`/servers/${encodeURIComponent(identifier)}/resources`)
  const a = res.attributes
  return {
    currentState: a.current_state,
    isSuspended: a.is_suspended,
    cpuAbsolute: a.resources.cpu_absolute,
    memoryBytes: a.resources.memory_bytes,
    diskBytes: a.resources.disk_bytes,
    networkRxBytes: a.resources.network_rx_bytes,
    networkTxBytes: a.resources.network_tx_bytes,
    uptimeMs: a.resources.uptime,
  }
}

export async function sendServerPowerAction(
  identifier: string,
  signal: "start" | "stop" | "restart" | "kill"
): Promise<void> {
  await clientFetch<void>(`/servers/${encodeURIComponent(identifier)}/power`, {
    method: "POST",
    body: { signal },
  })
}

export async function getServerWebsocketTicket(identifier: string): Promise<{ token: string; socket: string }> {
  const res = await clientFetch<{ data: { token: string; socket: string } }>(
    `/servers/${encodeURIComponent(identifier)}/websocket`
  )
  return res.data
}

export async function sendServerCommand(identifier: string, command: string): Promise<void> {
  await clientFetch<void>(`/servers/${encodeURIComponent(identifier)}/command`, {
    method: "POST",
    body: { command },
  })
}

export async function listServerBackups(identifier: string) {
  return clientFetch<{ data: Array<{ attributes: Record<string, unknown> }> }>(
    `/servers/${encodeURIComponent(identifier)}/backups`
  )
}

export async function createServerBackup(identifier: string, name?: string) {
  return clientFetch<{ attributes: Record<string, unknown> }>(
    `/servers/${encodeURIComponent(identifier)}/backups`,
    { method: "POST", body: name ? { name } : {} }
  )
}

export async function restoreServerBackup(identifier: string, backupUuid: string, truncate = false) {
  await clientFetch<void>(
    `/servers/${encodeURIComponent(identifier)}/backups/${encodeURIComponent(backupUuid)}/restore`,
    { method: "POST", body: { truncate } }
  )
}

export async function getServerBackupDownloadUrl(identifier: string, backupUuid: string) {
  return clientFetch<{ attributes: { url: string } }>(
    `/servers/${encodeURIComponent(identifier)}/backups/${encodeURIComponent(backupUuid)}/download`
  )
}

export async function listServerDatabases(identifier: string) {
  return clientFetch<{ data: Array<{ attributes: Record<string, unknown> }> }>(
    `/servers/${encodeURIComponent(identifier)}/databases`
  )
}

export async function createServerDatabase(identifier: string, database: string, remote = "%") {
  return clientFetch<{ attributes: Record<string, unknown> }>(
    `/servers/${encodeURIComponent(identifier)}/databases`,
    { method: "POST", body: { database, remote } }
  )
}

export async function deleteServerDatabase(identifier: string, dbId: string) {
  await clientFetch<void>(
    `/servers/${encodeURIComponent(identifier)}/databases/${encodeURIComponent(dbId)}`,
    { method: "DELETE" }
  )
}

export async function listServerAllocations(identifier: string) {
  return clientFetch<{ data: Array<{ attributes: Record<string, unknown> }> }>(
    `/servers/${encodeURIComponent(identifier)}/network/allocations`
  )
}

export async function createServerAllocation(identifier: string) {
  return clientFetch<{ attributes: Record<string, unknown> }>(
    `/servers/${encodeURIComponent(identifier)}/network/allocations`,
    { method: "POST" }
  )
}

export async function listServerSubusers(identifier: string) {
  return clientFetch<{ data: Array<{ attributes: Record<string, unknown> }> }>(
    `/servers/${encodeURIComponent(identifier)}/users`
  )
}

export async function inviteServerSubuser(identifier: string, email: string, permissions: string[]) {
  return clientFetch<{ attributes: Record<string, unknown> }>(
    `/servers/${encodeURIComponent(identifier)}/users`,
    { method: "POST", body: { email, permissions } }
  )
}

export async function removeServerSubuser(identifier: string, subuserUuid: string) {
  await clientFetch<void>(
    `/servers/${encodeURIComponent(identifier)}/users/${encodeURIComponent(subuserUuid)}`,
    { method: "DELETE" }
  )
}

export async function renameServer(identifier: string, name: string) {
  await clientFetch<void>(`/servers/${encodeURIComponent(identifier)}/settings/rename`, {
    method: "POST",
    body: { name },
  })
}

export async function reinstallServer(identifier: string) {
  await clientFetch<void>(`/servers/${encodeURIComponent(identifier)}/settings/reinstall`, {
    method: "POST",
  })
}

export async function updateServerStartupVar(identifier: string, key: string, value: string) {
  return clientFetch<{ attributes: Record<string, unknown> }>(
    `/servers/${encodeURIComponent(identifier)}/startup/variable`,
    { method: "PUT", body: { key, value } }
  )
}

/**
 * Authoritative integer-paise proration calculator for mid-cycle plan upgrades.
 * Never returns negative values (downgrades are scheduled for next cycle instead).
 */
export function computeProratedUpgradePaise(params: {
  currentPricePaise: number
  newPricePaise: number
  remainingMs: number
  totalCycleMs: number
}): number {
  if (params.newPricePaise <= params.currentPricePaise) return 0
  if (params.totalCycleMs <= 0 || params.remainingMs <= 0) {
    return params.newPricePaise - params.currentPricePaise
  }
  const ratio = Math.min(1, Math.max(0, params.remainingMs / params.totalCycleMs))
  const diff = params.newPricePaise - params.currentPricePaise
  return Math.max(100, Math.round(diff * ratio))
}

/**
 * Security invariant: NEVER auto-reactivate servers suspended for abuse or Owner restriction.
 */
export function canAutoReactivateOnPayment(suspensionReasonType: string | null | undefined): boolean {
  return suspensionReasonType !== "abuse" && suspensionReasonType !== "owner_restriction"
}
