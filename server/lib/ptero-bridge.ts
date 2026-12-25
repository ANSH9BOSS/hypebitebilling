import fs from "node:fs"
import net from "node:net"
import { config } from "../config.ts"

export interface BridgeNode {
  id: number
  uuid: string
  name: string
  locationId: number
  fqdn: string
  scheme: string
  maintenanceMode: boolean
  memoryMb: number
  memoryOverallocatePct: number
  effectiveMaxMemoryMb: number
  diskMb: number
  diskOverallocatePct: number
  effectiveMaxDiskMb: number
  allocatedMemoryMb: number
  allocatedDiskMb: number
  freeMemoryMb: number
  freeDiskMb: number
  serverCount: number
  freeAllocations: number
  totalAllocations: number
}

export interface BridgeLocation {
  id: number
  short: string
  long: string
  nodeCount: number
}

export interface BridgeEggSummary {
  id: number
  nestId: number
  name: string
  dockerImage: string
  dockerImages: Record<string, string> | string[]
  startup: string
}

export interface BridgeNest {
  id: number
  name: string
  description: string
  eggs: BridgeEggSummary[]
}

export interface BridgeEggDetail extends BridgeEggSummary {
  description: string
  variables: Array<{
    name: string
    envVariable: string
    defaultValue: string
    rules: string
    userEditable: boolean
  }>
}

export interface BridgeServer {
  id: number
  uuid: string
  identifier: string
  externalId: string | null
  name: string
  ownerId: number
  nodeId: number
  nestId: number
  eggId: number
  allocationId: number
  connectionAddress: string | null
  status: string | null
  suspended: boolean
  memoryMb: number
  diskMb: number
  cpuPercent: number
  databaseLimit: number
  backupLimit: number
  allocationLimit: number
  installed: boolean
  installFailed: boolean
}

export interface BridgeServerEnriched extends BridgeServer {
  ownerUsername: string | null
  ownerEmail: string | null
  ownerUuid: string | null
  ownerRootAdmin: boolean
  nodeName: string | null
  locationId: number | null
  locationShort: string | null
  nestName: string | null
  eggName: string | null
}

export interface BridgeUserSummary {
  id: number
  uuid: string
  username: string
  email: string
  externalId: string | null
  rootAdmin: boolean
  twoFactorEnabled: boolean
  serverCount?: number
}

export function isBridgeConfigured(): boolean {
  const sock = (config.PTERO_BRIDGE_SOCKET ?? "").trim()
  const tokFile = (config.PTERO_BRIDGE_TOKEN_FILE ?? "").trim()
  if (!sock || !tokFile) return false
  return fs.existsSync(sock) && fs.existsSync(tokFile)
}

function readBridgeToken(): string {
  const tokFile = (config.PTERO_BRIDGE_TOKEN_FILE ?? "").trim()
  if (!tokFile || !fs.existsSync(tokFile)) {
    throw new Error("Local Pterodactyl bridge token file is not accessible.")
  }
  return fs.readFileSync(tokFile, "utf8").trim()
}

export async function callPteroBridge<T>(
  action: string,
  params: Record<string, unknown> = {},
  timeoutMs = 20_000
): Promise<T> {
  const sock = (config.PTERO_BRIDGE_SOCKET ?? "").trim()
  if (!sock || !fs.existsSync(sock)) {
    const err = new Error("Local Pterodactyl bridge socket is unavailable.") as Error & { code?: string }
    err.code = "PTERO_BRIDGE_UNAVAILABLE"
    throw err
  }
  const token = readBridgeToken()

  return new Promise<T>((resolve, reject) => {
    const client = net.createConnection({ path: sock })
    let buffer = ""
    let settled = false
    const finish = (err: Error | null, value?: T) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      client.destroy()
      if (err) reject(err)
      else resolve(value as T)
    }

    const timer = setTimeout(() => finish(new Error(`Bridge call '${action}' timed out.`)), timeoutMs)
    client.on("error", (err) => finish(err))
    client.on("connect", () => {
      client.write(JSON.stringify({ token, action, params }) + "\n")
    })
    client.on("data", (chunk) => {
      buffer += chunk.toString("utf8")
      const idx = buffer.indexOf("\n")
      if (idx !== -1) {
        const line = buffer.slice(0, idx)
        try {
          const parsed = JSON.parse(line) as { ok: boolean; data?: T; error?: string }
          if (!parsed.ok) finish(new Error(parsed.error || `Bridge action '${action}' failed.`))
          else finish(null, parsed.data as T)
        } catch {
          finish(new Error("Invalid JSON response from local Pterodactyl bridge."))
        }
      }
    })
    client.on("end", () => {
      if (!settled) finish(new Error("Bridge closed connection before replying."))
    })
  })
}

export function selectBestEligibleNode(
  nodes: BridgeNode[],
  opts: {
    eligibleNodeIds?: number[]
    eligibleLocationIds?: number[]
    requiredMemoryMb: number
    requiredDiskMb: number
    requiredAllocations?: number
    strategy?: "least_allocated" | "most_free_ram" | "round_robin"
    roundRobinIndex?: number
  }
): BridgeNode | null {
  const reqAllocs = Math.max(1, opts.requiredAllocations ?? 1)
  const eligible = nodes.filter((n) => {
    if (n.maintenanceMode) return false
    if (opts.eligibleNodeIds?.length && !opts.eligibleNodeIds.includes(n.id)) return false
    if (opts.eligibleLocationIds?.length && !opts.eligibleLocationIds.includes(n.locationId)) return false
    if (n.freeAllocations < reqAllocs) return false
    if (n.freeMemoryMb < opts.requiredMemoryMb) return false
    if (n.freeDiskMb < opts.requiredDiskMb) return false
    return true
  })
  if (eligible.length === 0) return null

  const strategy = opts.strategy ?? "most_free_ram"
  if (strategy === "round_robin") {
    const idx = Math.abs(opts.roundRobinIndex ?? 0) % eligible.length
    return eligible[idx]
  }
  if (strategy === "least_allocated") {
    return [...eligible].sort((a, b) => a.allocatedMemoryMb - b.allocatedMemoryMb)[0]
  }
  return [...eligible].sort((a, b) => b.freeMemoryMb - a.freeMemoryMb)[0]
}
