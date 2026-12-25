import fs from "node:fs"
import os from "node:os"
import { monitorEventLoopDelay } from "node:perf_hooks"
import { getPool } from "../db/pool.ts"
import { recordWorkerHeartbeat } from "../lib/automation.ts"
import { generateId } from "../lib/security.ts"

const loopHistogram = monitorEventLoopDelay({ resolution: 20 })
loopHistogram.enable()

function getDiskUsagePct(): number {
  try {
    const st = fs.statfsSync("/")
    const total = Number(st.bsize) * Number(st.blocks)
    const free = Number(st.bsize) * Number(st.bavail)
    return total > 0 ? Math.round(((total - free) / total) * 10000) / 100 : 0
  } catch {
    return 0
  }
}

export async function runMonitoringSnapshot(): Promise<void> {
  const startedAt = Date.now()
  const pool = getPool()

  const totalMem = os.totalmem()
  const freeMem = os.freemem()
  const ramPct = totalMem > 0 ? Math.round(((totalMem - freeMem) / totalMem) * 10000) / 100 : 0
  const load1m = Math.round((os.loadavg()[0] ?? 0) * 100) / 100
  const cpus = Math.max(1, os.cpus().length)
  const cpuPct = Math.min(100, Math.round((load1m / cpus) * 10000) / 100)
  const diskPct = getDiskUsagePct()
  const eventLoopLagMs = Math.round((loopHistogram.mean / 1e6) * 100) / 100
  loopHistogram.reset()

  const [pgRes, settingsRes, backupRes] = await Promise.all([
    pool.query<{ active: number }>(`SELECT count(*)::int AS active FROM pg_stat_activity WHERE datname = current_database()`),
    pool.query<{ cpu_warn_pct: number; ram_warn_pct: number; disk_warn_pct: number; disk_crit_pct: number }>(
      `SELECT "cpu_warn_pct","ram_warn_pct","disk_warn_pct","disk_crit_pct" FROM "monitoring_settings" WHERE "id" = 'default' LIMIT 1`
    ),
    pool.query<{ completed_at: Date | null }>(
      `SELECT "completed_at" FROM "backup_runs" WHERE "status" IN ('verified','success') AND "tier" IN ('6h','daily','weekly','monthly','manual') ORDER BY "completed_at" DESC LIMIT 1`
    ),
  ])

  const pgActiveConns = Number(pgRes.rows[0]?.active ?? 0)
  const thresholds = settingsRes.rows[0] ?? { cpu_warn_pct: 85, ram_warn_pct: 85, disk_warn_pct: 80, disk_crit_pct: 95 }
  const backupAgeHrs = backupRes.rows[0]?.completed_at
    ? (Date.now() - new Date(backupRes.rows[0].completed_at).getTime()) / 3_600_000
    : null

  const services = {
    database: "healthy",
    worker: "healthy",
    backup: backupAgeHrs !== null && backupAgeHrs <= 8 ? "healthy" : "warning",
  }

  await pool.query(
    `INSERT INTO "monitoring_snapshots" ("id","cpu_pct","ram_pct","disk_pct","load_1m","pg_active_conns","event_loop_lag_ms","uptime_sec","services_json")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
    [generateId(), cpuPct, ramPct, diskPct, load1m, pgActiveConns, eventLoopLagMs, Math.floor(process.uptime()), JSON.stringify(services)]
  )

  // Auto-open/resolve threshold incidents (deduplicated)
  const checks: Array<{ key: string; service: string; severity: "warning" | "critical"; triggered: boolean; title: string; summary: string }> = [
    {
      key: "sys:cpu_high",
      service: "Billing VPS CPU",
      severity: "warning",
      triggered: cpuPct >= thresholds.cpu_warn_pct,
      title: `Sustained CPU above ${thresholds.cpu_warn_pct}%`,
      summary: `Measured load-normalized CPU utilization: ${cpuPct}%`,
    },
    {
      key: "sys:ram_high",
      service: "Billing VPS RAM",
      severity: "warning",
      triggered: ramPct >= thresholds.ram_warn_pct,
      title: `RAM utilization above ${thresholds.ram_warn_pct}%`,
      summary: `Current RAM usage: ${ramPct}%`,
    },
    {
      key: "sys:disk_high",
      service: "Billing VPS Disk",
      severity: diskPct >= thresholds.disk_crit_pct ? "critical" : "warning",
      triggered: diskPct >= thresholds.disk_warn_pct,
      title: diskPct >= thresholds.disk_crit_pct ? `CRITICAL Disk usage (${diskPct}%)` : `Disk usage warning (${diskPct}%)`,
      summary: `Root filesystem is ${diskPct}% full.`,
    },
  ]

  for (const c of checks) {
    if (c.triggered) {
      await pool.query(
        `INSERT INTO "incidents" ("id","service_name","severity","status","title","summary","affected_services","dedup_key","public_visible")
         VALUES ($1,$2,$3,'open',$4,$5,ARRAY['billing'],$6,false)
         ON CONFLICT ("dedup_key") DO UPDATE SET
           "severity"=EXCLUDED."severity","title"=EXCLUDED."title","summary"=EXCLUDED."summary",
           "status"=CASE WHEN "incidents"."status"='resolved' THEN 'open' ELSE "incidents"."status" END,
           "resolved_at"=CASE WHEN "incidents"."status"='resolved' THEN NULL ELSE "incidents"."resolved_at" END,
           "updated_at"=now()`,
        [generateId(), c.service, c.severity, c.title, c.summary, c.key]
      )
    } else {
      await pool.query(
        `UPDATE "incidents" SET "status"='resolved',"severity"='resolved',"resolved_at"=now(),"updated_at"=now()
         WHERE "dedup_key"=$1 AND "status" IN ('open','acknowledged')`,
        [c.key]
      )
    }
  }

  // Retain 7 days of monitoring snapshots to avoid table bloat
  await pool.query(`DELETE FROM "monitoring_snapshots" WHERE "recorded_at" < now() - interval '7 days'`).catch(() => undefined)

  await recordWorkerHeartbeat("monitoring_collector", {
    ok: true,
    durationMs: Date.now() - startedAt,
    processed: 1,
    meta: { cpuPct, ramPct, diskPct, eventLoopLagMs, pgActiveConns },
  })
}

export function startMonitoringCollectorLoop(): () => void {
  let stopped = false
  let running = false
  const tick = async () => {
    if (stopped || running) return
    running = true
    try {
      await runMonitoringSnapshot()
    } catch (err) {
      console.error("[monitoring-collector] Failed:", (err as Error).message)
    } finally {
      running = false
    }
  }
  const initial = setTimeout(() => void tick(), 10_000)
  const interval = setInterval(() => void tick(), 60_000)
  return () => {
    stopped = true
    clearTimeout(initial)
    clearInterval(interval)
  }
}
