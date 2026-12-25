import {
  AlertTriangle,
  CheckCircle2,
  Database,
  HardDrive,
  Play,
  RefreshCw,
  ShieldCheck,
  Timer,
} from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"

function fmtBytes(bytes: unknown): string {
  const n = Number(bytes ?? 0)
  if (!n || n <= 0) return "0 B"
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function fmtInr(paise: unknown): string {
  const n = Number(paise ?? 0)
  return `₹${(n / 100).toLocaleString("en-IN", { minimumFractionDigits: n % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`
}

function fmtDate(iso: unknown): string {
  if (!iso) return "—"
  try {
    return new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Kolkata",
    }).format(new Date(String(iso)))
  } catch {
    return String(iso)
  }
}

export function AdminBackupsView({
  onNotify,
}: {
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const [data, setData] = React.useState<{
    health: string
    lastSuccessfulBackup: Record<string, unknown> | null
    nextScheduledAt: string
    totalBackupBytes: number
    disk: { totalBytes: number; freeBytes: number; usedPct: number }
    discordWebhookConfigured: boolean
    settings: {
      keep_6h_hours: number
      keep_daily_days: number
      keep_weekly_weeks: number
      keep_monthly_months: number
      low_disk_threshold_pct: number
      missed_backup_alert_hours: number
      offsite_enabled: boolean
      offsite_remote: string
      auto_weekly_dr_test: boolean
      estimated_rto_seconds: number
      discord_alerts_enabled: boolean
    }
    runs: Array<Record<string, unknown>>
    recoveryTests: Array<Record<string, unknown>>
    failedLogs: Array<Record<string, unknown>>
  } | null>(null)
  const [draft, setDraft] = React.useState<NonNullable<typeof data>["settings"] | null>(null)
  const [busy, setBusy] = React.useState(false)

  const load = React.useCallback(async () => {
    const r = await apiJson<NonNullable<typeof data>>("/api/admin/backups/full")
    if (r.ok) {
      setData(r.data)
      setDraft(r.data.settings)
    } else {
      onNotify("Could not load backup status.", true)
    }
  }, [onNotify])

  React.useEffect(() => { void load() }, [load])

  const triggerBackup = async () => {
    setBusy(true)
    const r = await apiJson<{ ok?: boolean; message?: string; error?: string }>("/api/admin/backups/run", { method: "POST" })
    setBusy(false)
    if (r.ok) { onNotify(r.data.message || "Backup queued."); void load() }
    else onNotify(r.data?.error || "Could not queue backup (recent re-auth required).", true)
  }

  const triggerDrTest = async () => {
    setBusy(true)
    const r = await apiJson<{ ok?: boolean; message?: string; error?: string }>("/api/admin/backups/dr-test", { method: "POST" })
    setBusy(false)
    if (r.ok) { onNotify(r.data.message || "Isolated DR restore test queued."); void load() }
    else onNotify(r.data?.error || "Could not queue DR test (recent re-auth required).", true)
  }

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!draft) return
    setBusy(true)
    const r = await apiJson("/api/admin/backups/settings", { method: "PUT", body: JSON.stringify(draft) })
    setBusy(false)
    if (r.ok) { onNotify("Backup retention settings saved."); void load() }
    else onNotify("Failed to save backup settings.", true)
  }

  if (!data || !draft) return <div className="h-48 animate-pulse rounded-2xl border border-border bg-card" />

  const healthTone =
    data.health === "healthy" ? "border-success/40 bg-success/10 text-success" :
    data.health === "missing" || data.health === "stale" ? "border-warning/40 bg-warning/10 text-warning" :
    "border-destructive/40 bg-destructive/10 text-destructive"

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-wider ${healthTone}`}>
            {data.health === "healthy" ? <ShieldCheck className="size-3.5" /> : <AlertTriangle className="size-3.5" />}
            {data.health.replaceAll("_", " ")}
          </span>
          <span className="text-xs text-muted-foreground">
            AES-256-CBC PBKDF2 encrypted · SHA-256 verified · secrets isolated
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void load()} className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-background px-3 text-xs font-medium hover:border-silver/45">
            <RefreshCw className="size-3.5" /> Refresh
          </button>
          <button type="button" disabled={busy} onClick={() => void triggerDrTest()} className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-silver/40 bg-background px-3.5 text-xs font-medium hover:bg-accent disabled:opacity-50">
            <ShieldCheck className="size-3.5" /> Run DR Test
          </button>
          <button type="button" disabled={busy} onClick={() => void triggerBackup()} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-50">
            <Play className="size-3.5" /> Run Manual Backup
          </button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-[11px] text-muted-foreground flex items-center gap-1"><Database className="size-3.5" /> Last Verified Backup</p>
          <p className="mt-1 text-sm font-semibold text-foreground">{fmtDate(data.lastSuccessfulBackup?.completed_at)}</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">{fmtBytes(data.lastSuccessfulBackup?.size_bytes)}</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-[11px] text-muted-foreground flex items-center gap-1"><Timer className="size-3.5" /> Next Scheduled (6h UTC)</p>
          <p className="mt-1 text-sm font-semibold text-foreground">{fmtDate(data.nextScheduledAt)}</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">Est. RTO: ~{Math.round(data.settings.estimated_rto_seconds / 60)} min</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-[11px] text-muted-foreground flex items-center gap-1"><HardDrive className="size-3.5" /> Disk Usage</p>
          <p className="mt-1 text-sm font-semibold text-foreground">{data.disk.usedPct}% used</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">{fmtBytes(data.disk.freeBytes)} free · Backups: {fmtBytes(data.totalBackupBytes)}</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-[11px] text-muted-foreground">Off-site & Alerts</p>
          <p className="mt-1 text-sm font-semibold text-foreground">{data.settings.offsite_enabled ? "Off-site ON" : "Local only"}</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Discord alerts: {data.discordWebhookConfigured ? "Configured" : "Not set in .env"}
          </p>
        </div>
      </div>

      <form onSubmit={(e) => void saveSettings(e)} className="rounded-2xl border border-border bg-card p-5 space-y-4">
        <h3 className="text-sm font-semibold text-foreground">Retention & Off-site Policy</h3>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
          <label className="space-y-1">
            <span className="text-muted-foreground">6h backups (hours)</span>
            <input type="number" min={6} max={720} value={draft.keep_6h_hours} onChange={(e) => setDraft({ ...draft, keep_6h_hours: Number(e.target.value) })} className="h-9 w-full rounded-lg border border-input bg-background px-3" />
          </label>
          <label className="space-y-1">
            <span className="text-muted-foreground">Daily backups (days)</span>
            <input type="number" min={1} max={365} value={draft.keep_daily_days} onChange={(e) => setDraft({ ...draft, keep_daily_days: Number(e.target.value) })} className="h-9 w-full rounded-lg border border-input bg-background px-3" />
          </label>
          <label className="space-y-1">
            <span className="text-muted-foreground">Weekly backups (weeks)</span>
            <input type="number" min={1} max={104} value={draft.keep_weekly_weeks} onChange={(e) => setDraft({ ...draft, keep_weekly_weeks: Number(e.target.value) })} className="h-9 w-full rounded-lg border border-input bg-background px-3" />
          </label>
          <label className="space-y-1">
            <span className="text-muted-foreground">Monthly backups (months)</span>
            <input type="number" min={1} max={60} value={draft.keep_monthly_months} onChange={(e) => setDraft({ ...draft, keep_monthly_months: Number(e.target.value) })} className="h-9 w-full rounded-lg border border-input bg-background px-3" />
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-3 text-xs">
          <label className="space-y-1 sm:col-span-2">
            <span className="text-muted-foreground">Off-site rclone remote (e.g. s3:hypebite-backups)</span>
            <input value={draft.offsite_remote} onChange={(e) => setDraft({ ...draft, offsite_remote: e.target.value })} placeholder="Disabled until configured via rclone" className="h-9 w-full rounded-lg border border-input bg-background px-3 font-mono" />
          </label>
          <label className="space-y-1">
            <span className="text-muted-foreground">Low disk alert (%)</span>
            <input type="number" min={50} max={98} value={draft.low_disk_threshold_pct} onChange={(e) => setDraft({ ...draft, low_disk_threshold_pct: Number(e.target.value) })} className="h-9 w-full rounded-lg border border-input bg-background px-3" />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-5 text-xs">
          <label className="flex items-center gap-2"><input type="checkbox" checked={draft.offsite_enabled} onChange={(e) => setDraft({ ...draft, offsite_enabled: e.target.checked })} /> Enable off-site upload</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={draft.auto_weekly_dr_test} onChange={(e) => setDraft({ ...draft, auto_weekly_dr_test: e.target.checked })} /> Auto weekly DR test</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={draft.discord_alerts_enabled} onChange={(e) => setDraft({ ...draft, discord_alerts_enabled: e.target.checked })} /> Discord admin alerts</label>
          <button type="submit" disabled={busy} className="ml-auto inline-flex h-9 items-center rounded-xl bg-primary px-4 font-semibold text-primary-foreground disabled:opacity-50">Save policy</button>
        </div>
      </form>

      <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
        <h3 className="text-sm font-semibold text-foreground">Isolated Disaster Recovery Test History ({data.recoveryTests.length})</h3>
        {data.recoveryTests.length === 0 ? (
          <p className="text-xs text-muted-foreground">No recovery tests recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                <tr><th className="py-2 pr-3">Date</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Backup</th><th className="py-2 pr-3">Duration</th><th className="py-2 pr-3">Wallet Ledger</th><th className="py-2">FK Errors</th></tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {data.recoveryTests.map((t) => (
                  <tr key={String(t.id)}>
                    <td className="py-2.5 pr-3">{fmtDate(t.started_at)}</td>
                    <td className={`py-2.5 pr-3 font-semibold ${t.status === "passed" ? "text-success" : t.status === "failed" ? "text-destructive" : "text-warning"}`}>{String(t.status)}</td>
                    <td className="py-2.5 pr-3 font-mono text-[11px]">{String(t.backup_filename ?? "—")}</td>
                    <td className="py-2.5 pr-3 font-mono">{t.duration_ms ? `${t.duration_ms} ms` : "—"}</td>
                    <td className="py-2.5 pr-3">{t.wallet_balance_matches_ledger === true ? "Exact match" : t.wallet_balance_matches_ledger === false ? "Mismatch" : "—"}</td>
                    <td className="py-2.5 font-mono">{t.fk_violations_count != null ? String(t.fk_violations_count) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
        <h3 className="text-sm font-semibold text-foreground">Backup History ({data.runs.length})</h3>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead className="border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr><th className="py-2 pr-3">Started</th><th className="py-2 pr-3">Tier</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Filename</th><th className="py-2 pr-3">Size</th><th className="py-2 pr-3">Off-site</th><th className="py-2">SHA-256</th></tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {data.runs.map((r) => (
                <tr key={String(r.id)}>
                  <td className="py-2 pr-3 whitespace-nowrap">{fmtDate(r.started_at)}</td>
                  <td className="py-2 pr-3 uppercase font-semibold text-[10px]">{String(r.tier)}</td>
                  <td className={`py-2 pr-3 font-semibold ${r.status === "verified" ? "text-success" : r.status === "failed" || r.status === "corrupted" ? "text-destructive" : "text-muted-foreground"}`}>{String(r.status)}</td>
                  <td className="py-2 pr-3 font-mono text-[11px]">{String(r.filename ?? "pending")}</td>
                  <td className="py-2 pr-3 font-mono whitespace-nowrap">{fmtBytes(r.size_bytes)}</td>
                  <td className="py-2 pr-3">{String(r.offsite_status)}</td>
                  <td className="py-2 font-mono text-[10px] text-muted-foreground">{r.sha256 ? `${String(r.sha256).slice(0, 12)}…` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <p className="text-[11px] text-muted-foreground">
        Note: Customer game-server container files live on Pterodactyl Wings nodes and require separate node/volume backups. Secrets archives are stored separately root-only and are never downloadable from this dashboard.
      </p>
    </div>
  )
}

export function AdminReconciliationPanel({
  onNotify,
}: {
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const [data, setData] = React.useState<{
    successRatePct: number
    gatewayBreakdown: Array<{ provider: string; success_count: number; failed_count: number; revenue_paise: string }>
    runs: Array<Record<string, unknown>>
    discrepancies: Array<Record<string, unknown>>
    disputes: Array<Record<string, unknown>>
  } | null>(null)
  const [busy, setBusy] = React.useState(false)

  const load = React.useCallback(async () => {
    const r = await apiJson<NonNullable<typeof data>>("/api/admin/payments/reconciliation")
    if (r.ok) setData(r.data)
  }, [])

  React.useEffect(() => { void load() }, [load])

  const runNow = async () => {
    setBusy(true)
    const r = await apiJson<{ ok?: boolean; summary?: { checkedOrders: number; resolvedOrders: number; discrepanciesFound: number } }>("/api/admin/payments/reconcile/run", { method: "POST" })
    setBusy(false)
    if (r.ok && r.data.summary) {
      onNotify(`Reconciled ${r.data.summary.checkedOrders} orders · ${r.data.summary.resolvedOrders} resolved · ${r.data.summary.discrepanciesFound} flagged.`)
      void load()
    } else onNotify("Reconciliation run failed.", true)
  }

  if (!data) return null

  return (
    <div className="mt-6 space-y-4">
      <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Automated Reconciliation & Wallet Ledger Audit</h3>
            <p className="text-xs text-muted-foreground">Payment success rate: <strong className="text-foreground">{data.successRatePct}%</strong></p>
          </div>
          <button type="button" disabled={busy} onClick={() => void runNow()} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-50">
            <RefreshCw className={`size-3.5 ${busy ? "animate-spin" : ""}`} /> Run Reconciliation Now
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-3 text-xs">
          {data.gatewayBreakdown.map((g) => (
            <div key={g.provider} className="rounded-xl border border-border bg-background p-3">
              <p className="uppercase font-semibold text-[10px] tracking-wider text-muted-foreground">{g.provider}</p>
              <p className="mt-1 text-base font-semibold text-foreground tabular-nums">{fmtInr(g.revenue_paise)}</p>
              <p className="text-[11px] text-muted-foreground">{g.success_count} paid · {g.failed_count} failed</p>
            </div>
          ))}
        </div>

        {data.discrepancies.length === 0 ? (
          <div className="flex items-center gap-2 rounded-xl border border-success/30 bg-success/10 px-3.5 py-2.5 text-xs text-success">
            <CheckCircle2 className="size-4" /> Zero open payment or wallet-ledger discrepancies detected.
          </div>
        ) : (
          <div className="space-y-2 text-xs">
            {data.discrepancies.map((d) => (
              <div key={String(d.id)} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/35 bg-warning/10 px-3.5 py-2.5">
                <div>
                  <span className="font-semibold uppercase text-[10px] text-warning">{String(d.kind)}</span>
                  <p className="text-foreground">{String(d.details)}</p>
                </div>
                <span className="font-mono text-[10px] text-muted-foreground">{String(d.status)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
