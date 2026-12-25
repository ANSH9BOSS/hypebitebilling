import { Activity, Beaker, CheckCircle2, Cpu, HardDrive, Plus, RefreshCw, Rocket, ShieldAlert } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"

function inr(paise: unknown): string {
  const n = Number(paise ?? 0)
  return `₹${(n / 100).toLocaleString("en-IN", { minimumFractionDigits: n % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`
}

export function AdminMonitoringView({ onNotify }: { onNotify: (m: string, isErr?: boolean) => void }) {
  const [data, setData] = React.useState<{
    settings: Record<string, unknown> | null
    latest: Record<string, unknown> | null
    incidents: Array<Record<string, unknown>>
    workers: Array<Record<string, unknown>>
    latestBackup: Record<string, unknown> | null
    openPaymentDiscrepancies: number
    discordBotConfigured: boolean
  } | null>(null)
  const [report, setReport] = React.useState<Record<string, unknown> | null>(null)
  const [period, setPeriod] = React.useState<"daily" | "weekly" | "monthly">("daily")

  const load = React.useCallback(async () => {
    const [m, r] = await Promise.all([
      apiJson<NonNullable<typeof data>>("/api/admin/monitoring"),
      apiJson<{ summary: Record<string, unknown> }>(`/api/admin/reports/summary?period=${period}`),
    ])
    if (m.ok) setData(m.data)
    if (r.ok) setReport(r.data.summary)
  }, [period])

  React.useEffect(() => { void load() }, [load])

  const updateIncident = async (id: string, status: "acknowledged" | "resolved") => {
    const r = await apiJson(`/api/admin/incidents/${encodeURIComponent(id)}/status`, { method: "POST", body: JSON.stringify({ status }) })
    if (r.ok) { onNotify(`Incident ${status}.`); void load() }
    else onNotify("Could not update incident.", true)
  }

  if (!data) return <div className="h-48 animate-pulse rounded-2xl border border-border bg-card" />

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Activity className="size-4 text-success" />
          Live telemetry · Discord Bot: <strong className="text-foreground">{data.discordBotConfigured ? "Connected" : "Offline"}</strong>
        </div>
        <button type="button" onClick={() => void load()} className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-background px-3 text-xs hover:border-silver/45">
          <RefreshCw className="size-3.5" /> Refresh
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-muted-foreground flex items-center gap-1"><Cpu className="size-3.5" /> CPU (load-norm)</p>
          <p className="mt-1 text-2xl font-semibold text-foreground">{data.latest ? `${data.latest.cpu_pct}%` : "—"}</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-muted-foreground">RAM Usage</p>
          <p className="mt-1 text-2xl font-semibold text-foreground">{data.latest ? `${data.latest.ram_pct}%` : "—"}</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-muted-foreground flex items-center gap-1"><HardDrive className="size-3.5" /> Disk Usage</p>
          <p className="mt-1 text-2xl font-semibold text-foreground">{data.latest ? `${data.latest.disk_pct}%` : "—"}</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-muted-foreground">Event-Loop Lag / PG Conns</p>
          <p className="mt-1 text-2xl font-semibold text-foreground">{data.latest ? `${data.latest.event_loop_lag_ms} ms` : "—"}</p>
          <p className="text-[11px] text-muted-foreground">PG active: {String(data.latest?.pg_active_conns ?? "—")}</p>
        </div>
      </div>

      {report && (
        <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-foreground">Verified Business Report</h3>
            <div className="flex gap-1.5 text-xs">
              {(["daily", "weekly", "monthly"] as const).map((p) => (
                <button key={p} type="button" onClick={() => setPeriod(p)} className={`rounded-lg border px-2.5 py-1 capitalize ${period === p ? "border-silver bg-accent text-foreground" : "border-border text-muted-foreground"}`}>{p}</button>
              ))}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5 text-xs">
            {[
              ["Revenue", inr(report.revenue_paise)],
              ["New Users", String(report.new_users)],
              ["Orders", String(report.new_orders)],
              ["Open Tickets", String(report.open_tickets)],
              ["Failed Provisioning", String(report.failed_provisioning)],
            ].map(([l, v]) => (
              <div key={l} className="rounded-xl border border-border bg-background p-3">
                <p className="text-muted-foreground">{l}</p>
                <p className="mt-1 text-lg font-semibold text-foreground">{v}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-border bg-card p-5 space-y-3 text-xs">
        <h3 className="text-sm font-semibold text-foreground flex items-center gap-2"><ShieldAlert className="size-4" /> Active & Recent Incidents ({data.incidents.length})</h3>
        {data.incidents.length === 0 ? (
          <p className="flex items-center gap-1.5 text-success"><CheckCircle2 className="size-4" /> Zero active or recorded incidents.</p>
        ) : data.incidents.map((i) => (
          <div key={String(i.id)} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background px-3.5 py-2.5">
            <div>
              <p className="font-semibold text-foreground">{String(i.title)}</p>
              <p className="text-[11px] text-muted-foreground">{String(i.service_name)} · {String(i.severity)} · {String(i.status)}</p>
            </div>
            {i.status !== "resolved" && (
              <div className="flex gap-1.5">
                {i.status === "open" && <button type="button" onClick={() => void updateIncident(String(i.id), "acknowledged")} className="rounded-lg border border-border px-2.5 py-1">Acknowledge</button>}
                <button type="button" onClick={() => void updateIncident(String(i.id), "resolved")} className="rounded-lg bg-primary px-2.5 py-1 text-primary-foreground">Resolve</button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

export function AdminBetaView({ onNotify }: { onNotify: (m: string, isErr?: boolean) => void }) {
  const [data, setData] = React.useState<{
    invites: Array<Record<string, unknown>>
    testers: Array<Record<string, unknown>>
    bugs: Array<Record<string, unknown>>
  } | null>(null)
  const [maxUses, setMaxUses] = React.useState(1)
  const [note, setNote] = React.useState("")

  const load = React.useCallback(async () => {
    const r = await apiJson<NonNullable<typeof data>>("/api/admin/beta")
    if (r.ok) setData(r.data)
  }, [])

  React.useEffect(() => { void load() }, [load])

  const createInvite = async (e: React.FormEvent) => {
    e.preventDefault()
    const r = await apiJson<{ code?: string }>("/api/admin/beta/invites", { method: "POST", body: JSON.stringify({ maxUses, note }) })
    if (r.ok) { onNotify(`Invite created: ${r.data.code}`); setNote(""); void load() }
    else onNotify("Could not create invite.", true)
  }

  if (!data) return <div className="h-48 animate-pulse rounded-2xl border border-border bg-card" />

  return (
    <div className="space-y-6 text-xs">
      <form onSubmit={(e) => void createInvite(e)} className="rounded-2xl border border-border bg-card p-5 flex flex-wrap items-end gap-3">
        <label className="space-y-1">
          <span className="text-muted-foreground">Max uses</span>
          <input type="number" min={1} max={1000} value={maxUses} onChange={(e) => setMaxUses(Number(e.target.value))} className="h-9 w-24 rounded-lg border border-input bg-background px-2.5" />
        </label>
        <label className="space-y-1 flex-1 min-w-[200px]">
          <span className="text-muted-foreground">Note</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Stage 1 internal testers" className="h-9 w-full rounded-lg border border-input bg-background px-3" />
        </label>
        <button type="submit" className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 font-semibold text-primary-foreground">
          <Plus className="size-3.5" /> Generate Invite
        </button>
      </form>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card p-5 space-y-2.5">
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-2"><Beaker className="size-4" /> Invite Codes ({data.invites.length})</h3>
          {data.invites.length === 0 ? <p className="text-muted-foreground">No invite codes yet.</p> : data.invites.map((inv) => (
            <div key={String(inv.id)} className="flex items-center justify-between rounded-xl border border-border bg-background px-3 py-2">
              <div>
                <p className="font-mono font-semibold text-foreground">{String(inv.code)}</p>
                <p className="text-[11px] text-muted-foreground">{String(inv.uses_count)}/{String(inv.max_uses)} used · {inv.revoked ? "Revoked" : "Active"}</p>
              </div>
              {!inv.revoked && <button type="button" onClick={() => void apiJson(`/api/admin/beta/invites/${encodeURIComponent(String(inv.id))}/revoke`, { method: "POST" }).then(() => void load())} className="rounded-lg border border-destructive/40 px-2.5 py-1 text-destructive">Revoke</button>}
            </div>
          ))}
        </div>

        <div className="rounded-2xl border border-border bg-card p-5 space-y-2.5">
          <h3 className="text-sm font-semibold text-foreground">Bug Reports ({data.bugs.length})</h3>
          {data.bugs.length === 0 ? <p className="text-muted-foreground">No bug reports submitted yet.</p> : data.bugs.map((b) => (
            <div key={String(b.id)} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background px-3 py-2">
              <div className="min-w-0">
                <p className="truncate font-semibold text-foreground">{String(b.title)}</p>
                <p className="text-[11px] text-muted-foreground">{String(b.email)} · {String(b.severity)}</p>
              </div>
              <select value={String(b.status)} onChange={(e) => void apiJson(`/api/admin/beta/bugs/${encodeURIComponent(String(b.id))}/status`, { method: "PUT", body: JSON.stringify({ status: e.target.value }) }).then(() => void load())} className="h-8 rounded-lg border border-input bg-card px-2 text-[11px]">
                {["submitted","under_review","confirmed","in_progress","fixed","awaiting_retest","resolved","duplicate","rejected"].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export function AdminLaunchControlView({ onNotify }: { onNotify: (m: string, isErr?: boolean) => void }) {
  const [data, setData] = React.useState<{
    settings: {
      private_beta_enabled: boolean
      public_registration_enabled: boolean
      checkout_enabled: boolean
      provisioning_paused: boolean
      launch_status: string
      launch_countdown_at: string | null
      beta_role_id: string
      beta_welcome_message: string
    } | null
    cashfreeMode: string
    cashfreeLiveLatch: boolean
    provisioningEnabled: boolean
    criticalIncidents: number
    lastDrTest: { status: string; duration_ms: number } | null
    failedProvisioningJobs: number
  } | null>(null)
  const [draft, setDraft] = React.useState<NonNullable<typeof data>["settings"]>(null)

  React.useEffect(() => {
    void apiJson<NonNullable<typeof data>>("/api/admin/launch").then((r) => {
      if (r.ok) { setData(r.data); setDraft(r.data.settings) }
    })
  }, [])

  const save = async () => {
    if (!draft) return
    const r = await apiJson<{ error?: string }>("/api/admin/launch/controls", { method: "PUT", body: JSON.stringify(draft) })
    if (r.ok) onNotify("Launch controls saved.")
    else onNotify(r.data?.error || "Recent re-auth required to modify launch controls.", true)
  }

  if (!data || !draft) return <div className="h-48 animate-pulse rounded-2xl border border-border bg-card" />

  return (
    <div className="space-y-6 text-xs">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-muted-foreground">Launch Status</p>
          <p className="mt-1 text-lg font-semibold uppercase text-foreground">{draft.launch_status.replaceAll("_", " ")}</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-muted-foreground">Cashfree Gateway</p>
          <p className="mt-1 text-lg font-semibold uppercase text-foreground">{data.cashfreeMode} {data.cashfreeLiveLatch ? "(LIVE)" : "(LOCKED)"}</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-muted-foreground">Critical Incidents</p>
          <p className={`mt-1 text-lg font-semibold ${data.criticalIncidents > 0 ? "text-destructive" : "text-success"}`}>{data.criticalIncidents}</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-muted-foreground">Last DR Restore Test</p>
          <p className="mt-1 text-lg font-semibold text-foreground">{data.lastDrTest ? `${data.lastDrTest.status} (${data.lastDrTest.duration_ms}ms)` : "None"}</p>
        </div>
      </div>

      <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
        <h3 className="text-sm font-semibold text-foreground flex items-center gap-2"><Rocket className="size-4" /> Launch Switches & Emergency Controls</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex items-center gap-2 rounded-xl border border-border bg-background p-3"><input type="checkbox" checked={draft.private_beta_enabled} onChange={(e) => setDraft({ ...draft, private_beta_enabled: e.target.checked })} /> Private Beta Mode (invite-only)</label>
          <label className="flex items-center gap-2 rounded-xl border border-border bg-background p-3"><input type="checkbox" checked={draft.public_registration_enabled} onChange={(e) => setDraft({ ...draft, public_registration_enabled: e.target.checked })} /> Public Registration Enabled</label>
          <label className="flex items-center gap-2 rounded-xl border border-border bg-background p-3"><input type="checkbox" checked={draft.checkout_enabled} onChange={(e) => setDraft({ ...draft, checkout_enabled: e.target.checked })} /> Checkout Enabled</label>
          <label className="flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3"><input type="checkbox" checked={draft.provisioning_paused} onChange={(e) => setDraft({ ...draft, provisioning_paused: e.target.checked })} /> Emergency Provisioning Pause</label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <select value={draft.launch_status} onChange={(e) => setDraft({ ...draft, launch_status: e.target.value })} className="h-9 rounded-lg border border-input bg-background px-3">
            {["pre_launch","private_beta","soft_launch","live","paused"].map((s) => <option key={s} value={s}>{s.replaceAll("_", " ")}</option>)}
          </select>
          <button type="button" onClick={() => void save()} className="inline-flex h-9 items-center rounded-xl bg-primary px-5 font-semibold text-primary-foreground">Save launch controls</button>
        </div>
      </div>
    </div>
  )
}
