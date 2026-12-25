import { config } from "../config.ts"
import {
  callPteroBridge,
  isBridgeConfigured,
  type BridgeEggDetail,
  type BridgeLocation,
  type BridgeNode,
  type BridgeServer,
} from "./ptero-bridge.ts"

export interface PterodactylConfig {
  panelUrl: string
  appKey: string
  bridgeConfigured: boolean
  configured: boolean
}

export function getPterodactylConfig(): PterodactylConfig {
  const panelUrl = (config.PTERODACTYL_PANEL_URL ?? "").trim().replace(/\/+$/, "")
  const appKey = (config.PTERODACTYL_APP_KEY ?? "").trim()
  const bridgeConfigured = isBridgeConfigured()
  return {
    panelUrl,
    appKey,
    bridgeConfigured,
    configured: bridgeConfigured || Boolean(panelUrl && appKey),
  }
}

async function pteroFetch<T>(
  path: string,
  options: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown; timeoutMs?: number } = {}
): Promise<T> {
  const cfg = getPterodactylConfig()
  if (!cfg.configured) {
    throw new Error("Pterodactyl Application API is not configured on the server.")
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15_000)
  try {
    const res = await fetch(`${cfg.panelUrl}/api/application${path}`, {
      method: options.method ?? "GET",
      headers: {
        Authorization: `Bearer ${cfg.appKey}`,
        Accept: "application/json",
        ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    })

    if (!res.ok) {
      const txt = await res.text().catch(() => "")
      const err = new Error(`Pterodactyl API ${res.status}: ${txt.slice(0, 200)}`) as Error & { status?: number }
      err.status = res.status
      throw err
    }
    if (res.status === 204) return undefined as T
    return (await res.json()) as T
  } finally {
    clearTimeout(timer)
  }
}

export interface PteroLocationSummary {
  id: number
  short: string
  long: string
}

export interface PteroNodeSummary {
  id: number
  name: string
  locationId: number
  maintenanceMode: boolean
  memoryMb: number
  memoryOverallocatePct: number
  diskMb: number
  diskOverallocatePct: number
  allocatedMemoryMb: number
  allocatedDiskMb: number
  freeAllocations: number
  totalAllocations: number
}

export interface PteroEggSummary {
  id: number
  nestId: number
  name: string
  dockerImage: string
  startup: string
}

export async function listPterodactylLocations(): Promise<PteroLocationSummary[]> {
  if (isBridgeConfigured()) {
    const res = await callPteroBridge<{ locations: BridgeLocation[] }>("locations.list")
    return res.locations.map((l) => ({ id: l.id, short: l.short, long: l.long }))
  }
  const data = await pteroFetch<{ data: Array<{ attributes: { id: number; short: string; long: string } }> }>(
    "/locations?per_page=100"
  )
  return data.data.map((d) => ({ id: d.attributes.id, short: d.attributes.short, long: d.attributes.long }))
}

export async function listPterodactylNodes(): Promise<PteroNodeSummary[]> {
  if (isBridgeConfigured()) {
    const res = await callPteroBridge<{ nodes: BridgeNode[] }>("nodes.list")
    return res.nodes.map((n) => ({
      id: n.id,
      name: n.name,
      locationId: n.locationId,
      maintenanceMode: n.maintenanceMode,
      memoryMb: n.memoryMb,
      memoryOverallocatePct: n.memoryOverallocatePct,
      diskMb: n.diskMb,
      diskOverallocatePct: n.diskOverallocatePct,
      allocatedMemoryMb: n.allocatedMemoryMb,
      allocatedDiskMb: n.allocatedDiskMb,
      freeAllocations: n.freeAllocations,
      totalAllocations: n.totalAllocations,
    }))
  }
  const data = await pteroFetch<{
    data: Array<{
      attributes: {
        id: number
        name: string
        location_id: number
        maintenance_mode: boolean
        memory: number
        memory_overallocate: number
        disk: number
        disk_overallocate: number
        allocated_resources?: { memory?: number; disk?: number }
      }
    }>
  }>("/nodes?per_page=100")

  const out: PteroNodeSummary[] = []
  for (const n of data.data) {
    const a = n.attributes
    const allocs = await pteroFetch<{ data: Array<{ attributes: { assigned: boolean } }> }>(
      `/nodes/${a.id}/allocations?per_page=100`
    )
    const free = allocs.data.filter((x) => !x.attributes.assigned).length
    out.push({
      id: a.id,
      name: a.name,
      locationId: a.location_id,
      maintenanceMode: a.maintenance_mode,
      memoryMb: a.memory,
      memoryOverallocatePct: a.memory_overallocate,
      diskMb: a.disk,
      diskOverallocatePct: a.disk_overallocate,
      allocatedMemoryMb: a.allocated_resources?.memory ?? 0,
      allocatedDiskMb: a.allocated_resources?.disk ?? 0,
      freeAllocations: free,
      totalAllocations: allocs.data.length,
    })
  }
  return out
}

export async function verifyEggBelongsToNest(nestId: number, eggId: number): Promise<PteroEggSummary> {
  if (isBridgeConfigured()) {
    const { egg } = await callPteroBridge<{ egg: BridgeEggDetail }>("eggs.get", { nestId, eggId })
    return {
      id: egg.id,
      nestId: egg.nestId,
      name: egg.name,
      dockerImage: egg.dockerImage,
      startup: egg.startup,
    }
  }
  const data = await pteroFetch<{
    attributes: { id: number; nest: number; name: string; docker_image: string; startup: string }
  }>(`/nests/${nestId}/eggs/${eggId}`)
  const a = data.attributes
  if (a.nest !== nestId) {
    throw new Error(`Egg ${eggId} does not belong to nest ${nestId}.`)
  }
  return { id: a.id, nestId: a.nest, name: a.name, dockerImage: a.docker_image, startup: a.startup }
}

export function nodeHasCapacity(
  node: PteroNodeSummary,
  requiredMemoryMb: number,
  requiredDiskMb: number,
  requiredAllocations = 1
): boolean {
  if (node.maintenanceMode) return false
  if (node.freeAllocations < requiredAllocations) return false
  const maxMem = node.memoryMb * (1 + Math.max(0, node.memoryOverallocatePct) / 100)
  const maxDisk = node.diskMb * (1 + Math.max(0, node.diskOverallocatePct) / 100)
  return node.allocatedMemoryMb + requiredMemoryMb <= maxMem && node.allocatedDiskMb + requiredDiskMb <= maxDisk
}

export async function findOrCreatePanelUser(input: {
  externalId: string
  email: string
  username: string
  firstName: string
  lastName: string
}): Promise<{ id: number; email: string; username: string; created: boolean }> {
  if (isBridgeConfigured()) {
    return callPteroBridge<{ id: number; email: string; username: string; created: boolean }>(
      "users.findOrCreate",
      input
    )
  }
  const cleanUser = input.username.replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 32) || `hb_${input.externalId.slice(0, 8)}`
  // 1. Check by external_id first
  try {
    const existing = await pteroFetch<{ attributes: { id: number; email: string; username: string } }>(
      `/users/external/${encodeURIComponent(input.externalId)}`
    )
    return { ...existing.attributes, created: false }
  } catch (e) {
    if ((e as { status?: number }).status !== 404) throw e
  }

  // 2. Check by email
  const byEmail = await pteroFetch<{ data: Array<{ attributes: { id: number; email: string; username: string } }> }>(
    `/users?filter[email]=${encodeURIComponent(input.email)}`
  )
  if (byEmail.data[0]) {
    return { ...byEmail.data[0].attributes, created: false }
  }

  // 3. Create without passing a password (Pterodactyl sends its own password setup link; we never email/DM passwords)
  const created = await pteroFetch<{ attributes: { id: number; email: string; username: string } }>("/users", {
    method: "POST",
    body: {
      external_id: input.externalId,
      email: input.email,
      username: cleanUser,
      first_name: input.firstName.slice(0, 40) || "HypeBite",
      last_name: input.lastName.slice(0, 40) || "Customer",
    },
  })
  return { ...created.attributes, created: true }
}

export async function findPanelServerByExternalId(
  externalId: string
): Promise<{ id: number; identifier: string; node: number; suspended: boolean } | null> {
  if (isBridgeConfigured()) {
    const { server } = await callPteroBridge<{ server: BridgeServer | null }>("servers.find", { externalId })
    if (!server) return null
    return { id: server.id, identifier: server.identifier, node: server.nodeId, suspended: server.suspended }
  }
  try {
    const data = await pteroFetch<{
      attributes: { id: number; identifier: string; node: number; suspended: boolean }
    }>(`/servers/external/${encodeURIComponent(externalId)}`)
    return data.attributes
  } catch (e) {
    if ((e as { status?: number }).status === 404) return null
    throw e
  }
}

export async function suspendPanelServer(serverId: number): Promise<void> {
  if (isBridgeConfigured()) {
    await callPteroBridge("servers.suspend", { serverId })
    return
  }
  await pteroFetch<void>(`/servers/${serverId}/suspend`, { method: "POST" })
}

export async function unsuspendPanelServer(serverId: number): Promise<void> {
  if (isBridgeConfigured()) {
    await callPteroBridge("servers.unsuspend", { serverId })
    return
  }
  await pteroFetch<void>(`/servers/${serverId}/unsuspend`, { method: "POST" })
}
