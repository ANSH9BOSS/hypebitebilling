import { getAutomationSettings, recordWorkerHeartbeat } from "../lib/automation.ts"
import { mappingLocationSQL } from "../lib/mapping-selection.ts"
import { config } from "../config.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import {
  callPteroBridge,
  isBridgeConfigured,
  selectBestEligibleNode,
  type BridgeLocation,
  type BridgeNest,
  type BridgeNode,
  type BridgeServer,
} from "../lib/ptero-bridge.ts"
import { generateId, recordAuditLog } from "../lib/security.ts"
import { enqueueServerDeliveryNotifications } from "../lib/server-delivery.ts"

export interface InfraSyncResult {
  syncedAt: string
  locationsCount: number
  nodesCount: number
  nestsCount: number
  eggsCount: number
  freeAllocations: number
}

/**
 * Discovers live Pterodactyl locations, nodes, nests, and eggs over the private
 * local Unix-socket bridge and persists read-only snapshots into PostgreSQL.
 */
export async function syncPterodactylInfrastructure(): Promise<InfraSyncResult> {
  if (!isBridgeConfigured()) {
    throw new Error("Local Pterodactyl bridge is not connected on this host.")
  }

  const [locRes, nodeRes, nestRes] = await Promise.all([
    callPteroBridge<{ locations: BridgeLocation[] }>("locations.list"),
    callPteroBridge<{ nodes: BridgeNode[] }>("nodes.list"),
    callPteroBridge<{ nests: BridgeNest[] }>("nests.list"),
  ])

  const locations = locRes.locations ?? []
  const nodes = nodeRes.nodes ?? []
  const nests = nestRes.nests ?? []
  let eggsCount = 0

  await withTransaction(async (client) => {
    for (const l of locations) {
      await client.query(
        `INSERT INTO "pterodactyl_locations_cache" ("id","short","long","node_count","synced_at")
         VALUES ($1,$2,$3,$4,now())
         ON CONFLICT ("id") DO UPDATE SET
           "short"=EXCLUDED."short","long"=EXCLUDED."long","node_count"=EXCLUDED."node_count","synced_at"=now()`,
        [l.id, l.short, l.long, l.nodeCount]
      )
    }

    for (const n of nodes) {
      await client.query(
        `INSERT INTO "pterodactyl_nodes_cache" (
           "id","name","location_id","fqdn","maintenance_mode",
           "memory_mb","memory_overallocate_pct","effective_max_memory_mb",
           "disk_mb","disk_overallocate_pct","effective_max_disk_mb",
           "allocated_memory_mb","allocated_disk_mb","free_memory_mb","free_disk_mb",
           "server_count","free_allocations","total_allocations","synced_at"
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,now())
         ON CONFLICT ("id") DO UPDATE SET
           "name"=EXCLUDED."name","location_id"=EXCLUDED."location_id","fqdn"=EXCLUDED."fqdn",
           "maintenance_mode"=EXCLUDED."maintenance_mode","memory_mb"=EXCLUDED."memory_mb",
           "memory_overallocate_pct"=EXCLUDED."memory_overallocate_pct",
           "effective_max_memory_mb"=EXCLUDED."effective_max_memory_mb",
           "disk_mb"=EXCLUDED."disk_mb","disk_overallocate_pct"=EXCLUDED."disk_overallocate_pct",
           "effective_max_disk_mb"=EXCLUDED."effective_max_disk_mb",
           "allocated_memory_mb"=EXCLUDED."allocated_memory_mb","allocated_disk_mb"=EXCLUDED."allocated_disk_mb",
           "free_memory_mb"=EXCLUDED."free_memory_mb","free_disk_mb"=EXCLUDED."free_disk_mb",
           "server_count"=EXCLUDED."server_count","free_allocations"=EXCLUDED."free_allocations",
           "total_allocations"=EXCLUDED."total_allocations","synced_at"=now()`,
        [
          n.id, n.name, n.locationId, n.fqdn, n.maintenanceMode,
          n.memoryMb, n.memoryOverallocatePct, n.effectiveMaxMemoryMb,
          n.diskMb, n.diskOverallocatePct, n.effectiveMaxDiskMb,
          n.allocatedMemoryMb, n.allocatedDiskMb, n.freeMemoryMb, n.freeDiskMb,
          n.serverCount, n.freeAllocations, n.totalAllocations,
        ]
      )
    }

    for (const nest of nests) {
      for (const egg of nest.eggs) {
        eggsCount += 1
        await client.query(
          `INSERT INTO "pterodactyl_eggs_cache" (
             "id","nest_id","nest_name","name","docker_image","docker_images_json","startup","synced_at"
           ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,now())
           ON CONFLICT ("id") DO UPDATE SET
             "nest_id"=EXCLUDED."nest_id","nest_name"=EXCLUDED."nest_name","name"=EXCLUDED."name",
             "docker_image"=EXCLUDED."docker_image","docker_images_json"=EXCLUDED."docker_images_json",
             "startup"=EXCLUDED."startup","synced_at"=now()`,
          [egg.id, egg.nestId, nest.name, egg.name, egg.dockerImage, JSON.stringify(egg.dockerImages ?? {}), egg.startup]
        )
      }
    }
  })

  const freeAllocations = nodes.reduce((acc, n) => acc + n.freeAllocations, 0)
  return {
    syncedAt: new Date().toISOString(),
    locationsCount: locations.length,
    nodesCount: nodes.length,
    nestsCount: nests.length,
    eggsCount,
    freeAllocations,
  }
}

interface JobRow {
  id: string
  invoice_id: string | null
  service_id: string | null
  user_id: string
  kind: string
  environment: string
  external_id: string
  plan_id: string
  mapping_id: string | null
  location: string
  attempts: number
  max_attempts: number
  pterodactyl_server_id: number | null
}

/**
 * Processes pending PRODUCTION provisioning/suspend/unsuspend jobs via the local bridge.
 * Strictly refuses to provision sandbox jobs.
 */
export async function runProvisioningWorkerSweep(): Promise<{ processed: number }> {
  const startedAt = Date.now()
  if (!config.PROVISIONING_ENABLED || !isBridgeConfigured()) {
    await recordWorkerHeartbeat("provisioning", {
      ok: true,
      durationMs: Date.now() - startedAt,
      processed: 0,
      meta: { enabled: config.PROVISIONING_ENABLED, bridgeConnected: isBridgeConfigured() },
    })
    return { processed: 0 }
  }

  const pool = getPool()
  const settings = await getAutomationSettings(pool)

  // Crash / VPS restart recovery: reclaim any stale 'processing' jobs older than 5 minutes
  await pool
    .query(
      `UPDATE "provisioning_jobs"
       SET "status" = 'pending',
           "last_error" = 'Recovered after worker restart.',
           "next_retry_at" = now(),
           "updated_at" = now()
       WHERE "status" = 'processing' AND "updated_at" < now() - interval '5 minutes'`
    )
    .catch(() => undefined)

  const { rows: jobs } = await withTransaction(async (client) => {
    const claimed = await client.query<JobRow>(
      `UPDATE "provisioning_jobs"
       SET "status" = 'processing', "attempts" = "attempts" + 1, "updated_at" = now()
       WHERE "id" IN (
         SELECT "id" FROM "provisioning_jobs"
         WHERE "status" = 'pending'
           AND "environment" = 'production'
           AND ("next_retry_at" IS NULL OR "next_retry_at" <= now())
           AND "attempts" < "max_attempts"
         ORDER BY "created_at" ASC
         LIMIT 5
         FOR UPDATE SKIP LOCKED
       )
       RETURNING *`
    )
    return claimed
  })

  let processed = 0
  for (const job of jobs) {
    processed += 1
    try {
      if (job.kind === "suspend" && job.pterodactyl_server_id) {
        await callPteroBridge("servers.suspend", { serverId: job.pterodactyl_server_id })
        await pool.query(`UPDATE "provisioning_jobs" SET "status" = 'completed', "updated_at" = now() WHERE "id" = $1`, [job.id])
        continue
      }
      if (job.kind === "unsuspend" && job.pterodactyl_server_id) {
        await callPteroBridge("servers.unsuspend", { serverId: job.pterodactyl_server_id })
        await pool.query(`UPDATE "provisioning_jobs" SET "status" = 'completed', "updated_at" = now() WHERE "id" = $1`, [job.id])
        continue
      }
      if (job.kind !== "provision" && job.kind !== "grant") {
        await pool.query(`UPDATE "provisioning_jobs" SET "status" = 'failed', "last_error" = 'Unsupported job kind', "updated_at" = now() WHERE "id" = $1`, [job.id])
        continue
      }

      // 1. Resolve plan mapping
      const { rows: mapRows } = await pool.query<{
        id: string
        nest_id: number
        egg_id: number
        docker_image: string
        startup: string
        environment_json: Record<string, string>
        eligible_node_ids: number[]
        location_nodes: number[] | null
        min_ram_reserve_mb: number
        min_disk_reserve_mb: number
        max_servers_per_node: number | null
        eligible_location_ids: Record<string, number>
        allocation_strategy: "least_allocated" | "most_free_ram" | "round_robin"
        cpu_percent: number
        memory_mb: number
        disk_mb: number
        backups: number
        databases: number
        extra_ports: number
        is_available: boolean
      }>(
        `SELECT m.*, (SELECT l.eligible_node_ids FROM billing_locations l
             WHERE l.slug=ANY(m.eligible_location_slugs) AND l.enabled AND NOT l.maintenance_mode
               AND (lower(l.name)=lower($2) OR lower(l.slug)=lower($2)) LIMIT 1) AS location_nodes
           FROM pterodactyl_plan_mappings m WHERE plan_id=$1 AND is_available AND enabled
           AND ($3::text IS NULL OR id=$3) AND ${mappingLocationSQL}
           ORDER BY updated_at DESC,id DESC LIMIT 1`,
        [job.plan_id,job.location,job.mapping_id]
      )
      const mapping = mapRows[0]
      if (!mapping) {
        await pool.query(
          `UPDATE "provisioning_jobs" SET "status" = 'needs_capacity', "last_error" = 'No active Pterodactyl plan mapping found.', "updated_at" = now() WHERE "id" = $1`,
          [job.id]
        )
        continue
      }

      // 2. Check existing server by externalId (idempotent retry protection!)
      const existingSrv = await callPteroBridge<{ server: BridgeServer | null }>("servers.find", {
        externalId: job.external_id,
      })

      let srv = existingSrv.server
      if (!srv) {
        // 3. Resolve/create customer panel account
        const { rows: uRows } = await pool.query<{ id: string; email: string; name: string }>(
          `SELECT "id","email","name" FROM "user" WHERE "id" = $1 LIMIT 1`,
          [job.user_id]
        )
        const user = uRows[0]
        if (!user) throw new Error("Customer account not found.")
        const [firstName, ...restName] = (user.name || "HypeBite Customer").split(" ")
        const pteroUser = await callPteroBridge<{ id: number; uuid?: string; email: string; username: string }>(
          "users.findOrCreate",
          {
            externalId: user.id,
            email: user.email,
            username: user.email.split("@")[0] ?? `hb_${user.id.slice(0, 6)}`,
            firstName: firstName || "HypeBite",
            lastName: restName.join(" ") || "Customer",
          }
        )
        await pool.query(
          `INSERT INTO "pterodactyl_accounts" ("id","user_id","pterodactyl_user_id","pterodactyl_uuid","pterodactyl_username","pterodactyl_email","linked_via","verified_at")
           VALUES ($1,$2,$3,$4,$5,$6,'auto_provision',now())
           ON CONFLICT ("user_id") DO UPDATE SET
             "pterodactyl_uuid" = COALESCE(EXCLUDED."pterodactyl_uuid", "pterodactyl_accounts"."pterodactyl_uuid"),
             "pterodactyl_username" = EXCLUDED."pterodactyl_username",
             "pterodactyl_email" = EXCLUDED."pterodactyl_email",
             "updated_at" = now()`,
          [generateId(), user.id, pteroUser.id, pteroUser.uuid ?? null, pteroUser.username, pteroUser.email]
        )

        // 4. Intelligent capacity-checked node selection
        const { nodes } = await callPteroBridge<{ nodes: BridgeNode[] }>("nodes.list")
        const locId = mapping.eligible_location_ids?.[job.location]
        const requiredMemoryMb = Math.max(128, Number(mapping.memory_mb) || 2048)
        const candidates = nodes.filter(n =>
          (!mapping.location_nodes || mapping.location_nodes.includes(n.id)) &&
          (!mapping.max_servers_per_node || n.serverCount < mapping.max_servers_per_node))
        const selectedNode = selectBestEligibleNode(candidates, {
          eligibleNodeIds: mapping.eligible_node_ids,
          eligibleLocationIds: locId ? [locId] : undefined,
          requiredMemoryMb: requiredMemoryMb + mapping.min_ram_reserve_mb,
          requiredDiskMb: mapping.disk_mb + mapping.min_disk_reserve_mb,
          requiredAllocations: 1,
          strategy: mapping.allocation_strategy,
        })
        if (!selectedNode) {
          await pool.query(
            `UPDATE "provisioning_jobs" SET "status" = 'needs_capacity', "last_error" = 'No eligible node has free RAM, disk, and allocations.', "updated_at" = now() WHERE "id" = $1`,
            [job.id]
          )
          continue
        }

        // 5. Resolve customer-selected egg (strictly validated against mapping's customer-selectable eggs)
        let selectedEggId = Number(mapping.egg_id)
        let selectedDockerImage = mapping.docker_image || undefined
        let selectedStartup = mapping.startup || undefined
        let selectedEnv: Record<string, string> = mapping.environment_json ?? {}

        if (job.invoice_id) {
          const { rows: invSelRows } = await pool.query<{ selection_json: { eggId?: number } | null }>(
            `SELECT "selection_json" FROM "invoices" WHERE "id" = $1 LIMIT 1`,
            [job.invoice_id]
          )
          const chosenEggId = Number(invSelRows[0]?.selection_json?.eggId || 0)
          if (chosenEggId > 0) {
            const eggConfigs = Array.isArray((mapping as Record<string, unknown>).egg_configs_json)
              ? ((mapping as Record<string, unknown>).egg_configs_json as Record<string, unknown>[])
              : []
            const matchedCfg = eggConfigs.find(
              (c) => Number(c.eggId) === chosenEggId && c.enabled !== false && c.customerSelectable !== false && !c.ownerOnly
            )
            if (matchedCfg) {
              selectedEggId = chosenEggId
              if (typeof matchedCfg.dockerImage === "string" && matchedCfg.dockerImage.trim()) {
                selectedDockerImage = matchedCfg.dockerImage.trim()
              }
              if (typeof matchedCfg.startup === "string" && matchedCfg.startup.trim()) {
                selectedStartup = matchedCfg.startup.trim()
              }
              if (matchedCfg.environment && typeof matchedCfg.environment === "object") {
                selectedEnv = matchedCfg.environment as Record<string, string>
              }
            }
          }
        }

        // Fallback to cached egg docker_images_json / startup when mapping leaves docker_image blank
        // (modern Pterodactyl eggs store images in docker_images map rather than deprecated docker_image column)
        if (!selectedDockerImage || !selectedStartup) {
          const { rows: eggCacheRows } = await pool.query<{
            docker_image: string | null
            docker_images_json: Record<string, string> | string | null
            startup: string | null
          }>(
            `SELECT "docker_image","docker_images_json","startup" FROM "pterodactyl_eggs_cache" WHERE "id" = $1 LIMIT 1`,
            [selectedEggId]
          )
          const ec = eggCacheRows[0]
          if (ec) {
            if (!selectedDockerImage) {
              if (ec.docker_image && ec.docker_image.trim()) {
                selectedDockerImage = ec.docker_image.trim()
              } else {
                const rawMap =
                  typeof ec.docker_images_json === "string"
                    ? (JSON.parse(ec.docker_images_json) as Record<string, string>)
                    : ec.docker_images_json ?? {}
                const entries = Object.entries(rawMap).filter(
                  ([, v]) => typeof v === "string" && v.trim().length > 0
                )
                const preferred =
                  entries.find(([k]) => /java\s*21/i.test(k)) ??
                  entries.find(([k]) => /node\s*(22|20)/i.test(k)) ??
                  entries.find(([k]) => /python\s*3\.(12|11)/i.test(k)) ??
                  entries[entries.length - 1]
                if (preferred) selectedDockerImage = preferred[1].trim()
              }
            }
            if (!selectedStartup && ec.startup && ec.startup.trim()) {
              selectedStartup = ec.startup.trim()
            }
          }
        }

        // 6. Create server via native ServerCreationService
        const created = await callPteroBridge<{ server: BridgeServer }>("servers.create", {
          externalId: job.external_id,
          name: `${job.plan_id} — ${job.location}`,
          ownerId: pteroUser.id,
          nodeId: selectedNode.id,
          eggId: selectedEggId,
          memoryMb: requiredMemoryMb,
          diskMb: mapping.disk_mb,
          cpuPercent: mapping.cpu_percent,
          dockerImage: selectedDockerImage,
          startup: selectedStartup,
          environment: selectedEnv,
          databases: mapping.databases,
          backups: mapping.backups,
          allocationLimit: 1 + mapping.extra_ports,
        })
        srv = created.server
      }

      // 6. Persist linked service & enqueue branded notification (starts Hourly Lab countdown ONLY after activation!)
      let serviceId = job.service_id ?? generateId()
      const lifecycleState = srv.installed ? "active" : "installing"
      const invMetaRes = job.invoice_id
        ? await pool.query<{ product_kind: string; selection_json: Record<string, unknown> | null }>(
            `SELECT "product_kind","selection_json" FROM "invoices" WHERE "id" = $1 LIMIT 1`,
            [job.invoice_id]
          )
        : { rows: [] }
      const productKind = invMetaRes.rows[0]?.product_kind ?? "minecraft"
      const selJson = invMetaRes.rows[0]?.selection_json ?? {}
      const hourlyHours = productKind === "hourly-lab" ? Math.max(1, Math.min(24, Number(selJson.hours ?? 1))) : null
      const expiresAtSql = srv.installed && hourlyHours ? new Date(Date.now() + hourlyHours * 3600 * 1000) : null
      const activatedAtSql = srv.installed && hourlyHours ? new Date() : null
      const serviceSpecs = {
        memoryMb: Number(mapping.memory_mb) || undefined,
        diskMb: Number(mapping.disk_mb) || undefined,
        cpuPercent: Number(mapping.cpu_percent) || undefined,
        backups: Number(mapping.backups) || 0,
        databases: Number(mapping.databases) || 0,
        ports: 1 + (Number(mapping.extra_ports) || 0),
        billingCycle: typeof selJson.cycle === "string" ? selJson.cycle : productKind === "hourly-lab" ? "hourly" : undefined,
        eggName: typeof selJson.eggName === "string" ? selJson.eggName : undefined,
      }
      const panelBase = (config.PTERODACTYL_PANEL_URL || "https://panel.hypebite.host").replace(/\/+$/, "")

      const panelUrl = `${panelBase}/server/${encodeURIComponent(srv.identifier)}`
      // A retry must never see a completed job without its delivery messages.
      await withTransaction(async (client) => {
        // The owner wizard pre-creates a service. Checkout retries instead share an external ID.
        const saved = await client.query<{ id: string }>(
          `INSERT INTO "services" (
             "id","user_id","invoice_id","product_kind","plan_id","service_name","location",
             "status","billing_status","provisioning_status","runtime_status","lifecycle_state","suspension_reason_type",
             "external_id","pterodactyl_server_id","pterodactyl_server_identifier","pterodactyl_node_id",
             "connection_address","panel_url","expires_at","hourly_activated_at","specs_json"
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,'active','paid',$8,'offline',$9,'none',$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb)
           ON CONFLICT (${job.service_id ? '"id"' : '"external_id"'}) DO UPDATE SET
             "external_id"=EXCLUDED."external_id",
             "status"=CASE WHEN "services"."status"='provisioning' THEN 'active' ELSE "services"."status" END,
             "pterodactyl_node_id"=EXCLUDED."pterodactyl_node_id",
             "pterodactyl_server_id"=EXCLUDED."pterodactyl_server_id",
             "pterodactyl_server_identifier"=EXCLUDED."pterodactyl_server_identifier",
             "connection_address"=EXCLUDED."connection_address",
             "panel_url"=COALESCE(EXCLUDED."panel_url", "services"."panel_url"),
             "provisioning_status"=EXCLUDED."provisioning_status",
             "lifecycle_state"=EXCLUDED."lifecycle_state",
             "specs_json"=CASE WHEN "services"."specs_json" = '{}'::jsonb THEN EXCLUDED."specs_json" ELSE "services"."specs_json" END,
             "expires_at"=COALESCE("services"."expires_at", EXCLUDED."expires_at"),
             "hourly_activated_at"=COALESCE("services"."hourly_activated_at", EXCLUDED."hourly_activated_at"),
             "updated_at"=now()
           WHERE "services"."user_id"=EXCLUDED."user_id"
             AND ("services"."external_id" IS NULL OR "services"."external_id"=EXCLUDED."external_id")
             AND ("services"."pterodactyl_server_id" IS NULL OR "services"."pterodactyl_server_id"=EXCLUDED."pterodactyl_server_id")
           RETURNING "id"`,
          [
            serviceId,
            job.user_id,
            job.invoice_id,
            productKind,
            job.plan_id,
            srv.name,
            job.location,
            srv.installed ? "ready" : "installing",
            lifecycleState,
            job.external_id,
            srv.id,
            srv.identifier,
            srv.nodeId,
            srv.connectionAddress,
            panelUrl,
            expiresAtSql,
            activatedAtSql,
            JSON.stringify(serviceSpecs),
          ]
        )
        if (!saved.rows[0]) throw new Error("Service ownership or server mapping changed during provisioning.")
        serviceId = saved.rows[0].id
        await client.query(
          `UPDATE "provisioning_jobs"
           SET "service_id" = $7, "status" = 'completed', "install_status" = $2, "selected_node_id" = $3,
               "selected_allocation_id" = $4, "pterodactyl_server_id" = $5,
               "pterodactyl_server_identifier" = $6, "updated_at" = now()
           WHERE "id" = $1`,
          [job.id, srv.installed ? "ready" : "installing", srv.nodeId, srv.allocationId, srv.id, srv.identifier, serviceId]
        )

        const evt = srv.installed ? "hosting.server_ready" : "hosting.install_started"
        await enqueueServerDeliveryNotifications({
          serviceId,
          eventType: evt,
          idempotencySuffix: job.id,
          client,
          overrides: {
            serviceName: srv.name,
            connectionAddress: srv.connectionAddress,
            location: job.location,
            panelUrl,
            memoryMb: srv.memoryMb,
            cpuPercent: srv.cpuPercent,
            diskMb: srv.diskMb,
          },
        })
        await client.query(
          `UPDATE "services"
           SET ${srv.installed ? '"delivery_ready_notified_at" = now()' : '"delivery_install_notified_at" = now()'}
           WHERE "id" = $1`,
          [serviceId]
        )
      })
      await recordAuditLog({
        eventType: "provisioning.server_created",
        targetId: serviceId,
        metadata: { jobId: job.id, nodeId: srv.nodeId, serverId: srv.id },
      })
    } catch (err) {
      const msg = (err as Error).message.slice(0, 300)
      const maxAtt = settings.provisioningMaxAttempts || job.max_attempts
      const retryBackoffSec = Math.min(900, settings.provisioningBackoffBaseSec * Math.pow(2, job.attempts))
      const finalFail = job.attempts >= maxAtt
      await pool.query(
        `UPDATE "provisioning_jobs"
         SET "status" = $2, "last_error" = $3,
             "next_retry_at" = CASE WHEN $4 THEN NULL ELSE now() + ($5::int * interval '1 second') END,
             "updated_at" = now()
         WHERE "id" = $1`,
        [job.id, finalFail ? "failed" : "pending", msg, finalFail, retryBackoffSec]
      )
      if (finalFail && job.service_id) {
        await pool.query(
          `UPDATE "services" SET "provisioning_status" = 'failed', "lifecycle_state" = 'provisioning_failed', "updated_at" = now() WHERE "id" = $1`,
          [job.service_id]
        ).catch(() => undefined)
      }
    }
  }
  await recordWorkerHeartbeat("provisioning", {
    ok: true,
    durationMs: Date.now() - startedAt,
    processed,
    meta: { enabled: config.PROVISIONING_ENABLED, bridgeConnected: isBridgeConfigured() },
  })
  return { processed }
}

export function startProvisioningWorkerLoop(): () => void {
  let stopped = false
  let running = false

  const tick = async () => {
    if (stopped || running) return
    running = true
    try {
      await runProvisioningWorkerSweep()
    } catch (err) {
      console.error("[provisioning-worker] Sweep failed:", (err as Error).message)
    } finally {
      running = false
    }
  }

  const infraTick = async () => {
    if (stopped || !isBridgeConfigured()) return
    try {
      await syncPterodactylInfrastructure()
    } catch {
      // Quietly retry on next interval
    }
  }

  console.log(
    `[provisioning-worker] Initialized (bridge=${isBridgeConfigured() ? "connected" : "offline"}, provisioningEnabled=${config.PROVISIONING_ENABLED}).`
  )
  const initialInfra = setTimeout(() => void infraTick(), 8_000)
  const infraInterval = setInterval(() => void infraTick(), 5 * 60_000)
  const initialJob = setTimeout(() => void tick(), 12_000)
  const jobInterval = setInterval(() => void tick(), 15_000)

  return () => {
    stopped = true
    clearTimeout(initialInfra)
    clearInterval(infraInterval)
    clearTimeout(initialJob)
    clearInterval(jobInterval)
  }
}
