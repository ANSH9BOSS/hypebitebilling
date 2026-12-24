import { describe, expect, it } from "vitest"
import { selectBestEligibleNode, type BridgeNode } from "../server/lib/ptero-bridge.ts"
import { getCashfreeBaseUrl } from "../server/lib/cashfree.ts"

const sampleNodes: BridgeNode[] = [
  {
    id: 1,
    uuid: "n1",
    name: "node-1",
    locationId: 1,
    fqdn: "n1.hypebite.host",
    scheme: "https",
    maintenanceMode: false,
    memoryMb: 64000,
    memoryOverallocatePct: 100,
    effectiveMaxMemoryMb: 128000,
    diskMb: 200000,
    diskOverallocatePct: 100,
    effectiveMaxDiskMb: 400000,
    allocatedMemoryMb: 100000,
    allocatedDiskMb: 200000,
    freeMemoryMb: 28000,
    freeDiskMb: 200000,
    serverCount: 20,
    freeAllocations: 5,
    totalAllocations: 25,
  },
  {
    id: 2,
    uuid: "n2",
    name: "node-ryzen",
    locationId: 1,
    fqdn: "n2.hypebite.host",
    scheme: "https",
    maintenanceMode: false,
    memoryMb: 128000,
    memoryOverallocatePct: 100,
    effectiveMaxMemoryMb: 256000,
    diskMb: 400000,
    diskOverallocatePct: 100,
    effectiveMaxDiskMb: 800000,
    allocatedMemoryMb: 32000,
    allocatedDiskMb: 50000,
    freeMemoryMb: 224000,
    freeDiskMb: 750000,
    serverCount: 5,
    freeAllocations: 40,
    totalAllocations: 45,
  },
  {
    id: 3,
    uuid: "n3",
    name: "node-maint",
    locationId: 1,
    fqdn: "n3.hypebite.host",
    scheme: "https",
    maintenanceMode: true,
    memoryMb: 256000,
    memoryOverallocatePct: 100,
    effectiveMaxMemoryMb: 512000,
    diskMb: 500000,
    diskOverallocatePct: 100,
    effectiveMaxDiskMb: 1000000,
    allocatedMemoryMb: 0,
    allocatedDiskMb: 0,
    freeMemoryMb: 512000,
    freeDiskMb: 1000000,
    serverCount: 0,
    freeAllocations: 50,
    totalAllocations: 50,
  },
]

describe("Local Pterodactyl bridge node selection", () => {
  it("skips nodes in maintenance mode and selects node with most free RAM", () => {
    const pick = selectBestEligibleNode(sampleNodes, {
      requiredMemoryMb: 4096,
      requiredDiskMb: 10240,
      strategy: "most_free_ram",
    })
    expect(pick?.id).toBe(2)
  })

  it("respects least_allocated strategy and eligibleNodeIds filter", () => {
    const only1 = selectBestEligibleNode(sampleNodes, {
      eligibleNodeIds: [1],
      requiredMemoryMb: 4096,
      requiredDiskMb: 10240,
      strategy: "least_allocated",
    })
    expect(only1?.id).toBe(1)
  })

  it("returns null when no eligible node satisfies capacity", () => {
    const none = selectBestEligibleNode(sampleNodes, {
      requiredMemoryMb: 999999,
      requiredDiskMb: 10240,
    })
    expect(none).toBeNull()
  })

  it("uses strict Cashfree sandbox vs production API hosts", () => {
    expect(getCashfreeBaseUrl("sandbox")).toBe("https://sandbox.cashfree.com/pg")
    expect(getCashfreeBaseUrl("production")).toBe("https://api.cashfree.com/pg")
  })
})
