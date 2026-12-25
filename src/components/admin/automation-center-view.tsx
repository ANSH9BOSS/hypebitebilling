import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Zap,
} from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"

interface AutomationSettings {
  renewalInvoiceLeadDays: number
  renewalReminderDays: number[]
  renewalGraceHours: number
  renewalRetryHours: number
  renewalMaxRetries: number
  autoSuspendEnabled: boolean
  dataRetentionDays: number
  provisioningMaxAttempts: number
  provisioningBackoffBaseSec: number
  checkoutCapacityReserveMinutes: number
  capacityLowThresholdPct: number
  hourlyReminderMinutes: number[]
  hourlyDataRetentionHours: number
  hourlyAutoSuspendEnabled: boolean
  maintenanceAutoPauseSales: boolean
}

interface WorkerRow {
  name: string
  lastRunAt: string
  lastOkAt: string | null
  lastError: string | null
  itemsProcessedTotal: number
  lastDurationMs: number | null
  ageSeconds: number
  healthy: boolean
}

interface JobRow {
  id: string
  external_id?: string
  kind?: string
  plan_id?: string
  location?: string
  status: string
  attempts: number
  last_error?: string | null
  errorExplanation?: string | null
  updated_at?: string
}

interface ReconIssue {
  id: string
  issue_type: string
  severity: string
  summary: string
  service_name?: string | null
  location?: string | null
  created_at: string
}

interface NotifFail {
  id: string
  domain: string
  event_type: string
  channel: string
  status: string
  attempts: number
  last_error?: string | null
}

interface HourlyRow {
  id: string
  service_name: string
  location: string
  lifecycleLabel: string
  lifecycleState: string
  expires_at?: string | null
}

interface AutomationCenterPayload {
  settings: AutomationSettings
  safetyLatches: {
    provisioningEnabled: boolean
    cashfreeEnv: string
    cashfreeLiveEnabled: boolean
    cashfreeAutoDebit: boolean
  }
  jobCounts: Record<string, number>
  jobs: JobRow[]
  workers: WorkerRow[]
  reconciliationIssues: ReconIssue[]
  notificationFailures: NotifFail[]
  hourlyLabs: HourlyRow[]
}

function statusBadge(s: string) {
  const k = s.toLowerCase()
  if (["completed", "active", "healthy", "resolved"].includes(k)) return "border-success/40 bg-success/10 text-success"
  if (["pending", "processing", "installing", "expiring_soon", "grace_period", "queued"].includes(k)) return "border-warning/40 bg-warning/10 text-warning"
  return "border-destructive/40 bg-destructive/10 text-destructive"
}

export function AdminAutomationCenterView({
  onNotify,
}: {
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const [tab, setTab] = React.useState<"overview" | "jobs" | "reconcile" | "settings">("overview")
  const [jobFilter, setJobFilter] = React.useState<"all" | "running" | "pending" | "failed" | "completed">("all")
  const [payload, setPayload] = React.useState<AutomationCenterPayload | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [sweeping, setSweeping] = React.useState<string | null>(null)
  const [saving, setSaving] = React.useState(false)

  const [draft, setDraft] = React.useState<AutomationSettings | null>(null)
  const [renewalDaysText, setRenewalDaysText] = React.useState("7, 3, 1")
  const [hourlyMinsText, setHourlyMinsText] = React.useState("60, 15")
  const [invoiceTtl, setInvoiceTtl] = React.useState("10")

  const load = React.useCallback(async () => {
    const [acRes, autoRes] = await Promise.all([
      apiJson<AutomationCenterPayload>("/api/admin/automation-center"),
      apiJson<{ invoiceExpirationTtlMinutes?: number }>("/api/admin/automation"),
    ])
    setLoading(false)
    if (acRes.ok) {
      setPayload(acRes.data)
      setDraft(acRes.data.settings)
      setRenewalDaysText((acRes.data.settings.renewalReminderDays ?? []).join(", "))
      setHourlyMinsText((acRes.data.settings.hourlyReminderMinutes ?? []).join(", "))
    } else {
      onNotify("Could not load Automation Center.", true)
    }
    if (autoRes.ok && autoRes.data.invoiceExpirationTtlMinutes != null) {
      setInvoiceTtl(String(autoRes.data.invoiceExpirationTtlMinutes))
    }
  }, [onNotify])

  React.useEffect(() => {
    void load()
  }, [load])

  const runSweep = async (kind: "sync" | "renewal" | "provisioning") => {
    setSweeping(kind)
    const r = await apiJson("/api/admin/automation-center/run-sweep", {
      method: "POST",
      body: JSON.stringify({ kind }),
    })
    setSweeping(null)
    if (r.ok) {
      onNotify(`${kind} sweep finished.`)
      await load()
    } else {
      onNotify("Sweep failed.", true)
    }
  }

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!draft) return
    setSaving(true)
    const parseNums = (raw: string) =>
      raw
        .split(",")
        .map((x) => Number(x.trim()))
        .filter((n) => Number.isInteger(n) && n >= 0)

    const [r1, r2] = await Promise.all([
      apiJson("/api/admin/automation-center/settings", {
        method: "PUT",
        body: JSON.stringify({
          ...draft,
          renewalReminderDays: parseNums(renewalDaysText),
          hourlyReminderMinutes: parseNums(hourlyMinsText).filter((n) => n > 0),
        }),
      }),
      apiJson("/api/owner/settings/invoice-expiration", {
        method: "PUT",
        body: JSON.stringify({ ttlMinutes: Number(invoiceTtl) }),
      }),
    ])
    setSaving(false)
    if (r1.ok && r2.ok) {
      onNotify("Automation settings saved live.")
      await load()
    } else {
      onNotify("Failed to save some automation settings.", true)
    }
  }

  if (loading && !payload) {
    return (
      <div className="rounded-2xl border border-border bg-card p-10 text-center text-xs text-muted-foreground">
        Loading Automation Center...
      </div>
    )
  }

  const data = payload
  const counts = data?.jobCounts ?? {}
  const jobs = (data?.jobs ?? []).filter((j) => {
    if (jobFilter === "running") return j.status === "processing"
    if (jobFilter === "pending") return j.status === "pending"
    if (jobFilter === "failed") return j.status === "failed" || j.status === "needs_capacity"
    if (jobFilter === "completed") return j.status === "completed"
    return true
  })

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">Automation Center</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            Monitor background workers, retry failed provisioning, reconcile issues, and tune renewal &amp; Hourly Lab rules live.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void runSweep("renewal")}
            disabled={sweeping !== null}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-xs font-medium hover:bg-accent disabled:opacity-50"
          >
            <Zap className="size-3.5" /> {sweeping === "renewal" ? "Running..." : "Run Renewal Sweep"}
          </button>
          <button
            type="button"
            onClick={() => void runSweep("sync")}
            disabled={sweeping !== null}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-xs font-medium hover:bg-accent disabled:opacity-50"
          >
            <RefreshCw className={`size-3.5 ${sweeping === "sync" ? "animate-spin" : ""}`} /> Run Sync Sweep
          </button>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-xs font-medium hover:bg-accent"
          >
            <RefreshCw className="size-3.5" /> Refresh
          </button>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-border pb-3">
        {(
          [
            ["overview", "Overview & Workers", Activity],
            ["jobs", `Jobs (${(counts.pending ?? 0) + (counts.failed ?? 0) + (counts.needs_capacity ?? 0)})`, Server],
            ["reconcile", `Issues (${(data?.reconciliationIssues.length ?? 0) + (data?.notificationFailures.length ?? 0)})`, AlertTriangle],
            ["settings", "Settings", SlidersHorizontal],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-medium transition-colors ${
              tab === key
                ? "border-silver bg-accent text-foreground"
                : "border-transparent text-muted-foreground hover:bg-accent/50 hover:text-foreground"
            }`}
          >
            <Icon className="size-3.5" /> {label}
          </button>
        ))}
      </div>

      {tab === "overview" && data && (
        <div className="space-y-5">
          {/* Safety latches */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            {[
              ["Provisioning Latch", data.safetyLatches.provisioningEnabled ? "ENABLED" : "SAFE / OFF"],
              ["Cashfree Mode", `${data.safetyLatches.cashfreeEnv.toUpperCase()} ${data.safetyLatches.cashfreeLiveEnabled ? "(LIVE)" : "(SAFE)"}`],
              ["Auto-Debit Mandates", data.safetyLatches.cashfreeAutoDebit ? "ON" : "OFF"],
              ["Renewal Grace Window", `${data.settings.renewalGraceHours}h`],
            ].map(([label, value]) => (
              <div key={label} className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card p-4">
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <ShieldCheck className="size-3.5 text-silver" /> {label}
                </span>
                <span className="font-mono font-semibold text-foreground">{value}</span>
              </div>
            ))}
          </div>

          {/* Job KPI row */}
          <div className="grid gap-3 sm:grid-cols-5 text-xs">
            {[
              ["Running", counts.processing ?? 0, "text-warning"],
              ["Pending", counts.pending ?? 0, "text-foreground"],
              ["Needs Capacity", counts.needs_capacity ?? 0, "text-warning"],
              ["Failed", counts.failed ?? 0, "text-destructive"],
              ["Completed", counts.completed ?? 0, "text-success"],
            ].map(([label, value, color]) => (
              <div key={String(label)} className="rounded-xl border border-border bg-card p-4">
                <div className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</div>
                <div className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${color}`}>{value}</div>
              </div>
            ))}
          </div>

          {/* Background Worker Health */}
          <div className="rounded-2xl border border-border bg-card p-5">
            <h2 className="text-sm font-semibold text-foreground">Background Worker Health</h2>
            <p className="mt-1 text-xs text-muted-foreground">Live heartbeats reported directly by each worker sweep.</p>
            {data.workers.length === 0 ? (
              <p className="py-6 text-xs text-muted-foreground">No worker heartbeats recorded yet — click Refresh or Run Sync Sweep.</p>
            ) : (
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {data.workers.map((w) => (
                  <div key={w.name} className="rounded-xl border border-border bg-surface-subtle p-4 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-foreground">{w.name}</span>
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${statusBadge(w.healthy ? "healthy" : "failed")}`}>
                        {w.healthy ? "Healthy" : "Attention"}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center gap-1.5 text-muted-foreground">
                      <Clock className="size-3" /> Last run {w.ageSeconds}s ago
                      {w.lastDurationMs != null ? ` · ${w.lastDurationMs}ms` : ""}
                    </div>
                    <div className="mt-1 text-muted-foreground">Processed total: {w.itemsProcessedTotal}</div>
                    {w.lastError && <div className="mt-2 text-destructive">{w.lastError}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Active Hourly Labs */}
          <div className="rounded-2xl border border-border bg-card p-5">
            <h2 className="text-sm font-semibold text-foreground">Hourly Testing Lab Sessions ({data.hourlyLabs.length})</h2>
            {data.hourlyLabs.length === 0 ? (
              <p className="py-4 text-xs text-muted-foreground">No active or recent Hourly Lab sessions.</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[540px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                      <th className="py-2 pr-3">Service</th>
                      <th className="py-2 pr-3">Location</th>
                      <th className="py-2 pr-3">Lifecycle</th>
                      <th className="py-2">Expires</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {data.hourlyLabs.map((h) => (
                      <tr key={h.id}>
                        <td className="py-2 pr-3 font-medium text-foreground">{h.service_name}</td>
                        <td className="py-2 pr-3">{h.location}</td>
                        <td className="py-2 pr-3">
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] ${statusBadge(h.lifecycleState)}`}>
                            {h.lifecycleLabel}
                          </span>
                        </td>
                        <td className="py-2 font-mono text-muted-foreground">
                          {h.expires_at ? new Date(h.expires_at).toLocaleString() : "Awaiting activation"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "jobs" && (
        <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {(["all", "running", "pending", "failed", "completed"] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setJobFilter(f)}
                className={`rounded-lg border px-3 py-1.5 text-xs capitalize ${
                  jobFilter === f ? "border-silver bg-accent text-foreground" : "border-border text-muted-foreground"
                }`}
              >
                {f}
              </button>
            ))}
          </div>
          {jobs.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">No jobs in this filter.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                    <th className="py-2 pr-3">Job</th>
                    <th className="py-2 pr-3">Type</th>
                    <th className="py-2 pr-3">Plan / Location</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Attempts</th>
                    <th className="py-2 pr-3">Details</th>
                    <th className="py-2">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {jobs.map((j) => (
                    <tr key={j.id}>
                      <td className="py-2.5 pr-3 font-mono">{j.external_id ?? j.id.slice(0, 10)}</td>
                      <td className="py-2.5 pr-3 capitalize">{j.kind ?? "provision"}</td>
                      <td className="py-2.5 pr-3">{j.plan_id ?? "—"} · {j.location ?? "—"}</td>
                      <td className="py-2.5 pr-3">
                        <span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase ${statusBadge(j.status)}`}>
                          {j.status.replaceAll("_", " ")}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 font-mono">{j.attempts}</td>
                      <td className="py-2.5 pr-3 max-w-[260px] text-muted-foreground">{j.errorExplanation ?? "—"}</td>
                      <td className="py-2.5">
                        {["failed", "needs_capacity", "processing"].includes(j.status) && (
                          <button
                            type="button"
                            onClick={async () => {
                              const r = await apiJson(`/api/admin/automation-center/jobs/${encodeURIComponent(j.id)}/retry`, { method: "POST" })
                              if (r.ok) { onNotify("Job re-queued safely."); await load() }
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px] hover:bg-accent"
                          >
                            <RotateCcw className="size-3" /> Retry
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === "reconcile" && data && (
        <div className="space-y-5">
          <div className="rounded-2xl border border-border bg-card p-5">
            <h2 className="text-sm font-semibold text-foreground">Open Reconciliation Issues ({data.reconciliationIssues.length})</h2>
            <p className="mt-1 text-xs text-muted-foreground">Missing servers, orphaned services, failed installs, and sync mismatches.</p>
            {data.reconciliationIssues.length === 0 ? (
              <p className="py-6 text-xs text-muted-foreground">All clear — no open reconciliation issues.</p>
            ) : (
              <div className="mt-3 space-y-2.5">
                {data.reconciliationIssues.map((iss) => (
                  <div key={iss.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-subtle p-3.5 text-xs">
                    <div className="min-w-0">
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase ${statusBadge(iss.severity === "critical" ? "failed" : "pending")}`}>
                        {iss.issue_type.replaceAll("_", " ")}
                      </span>
                      <p className="mt-1.5 font-medium text-foreground">{iss.summary}</p>
                      {iss.service_name && <p className="text-muted-foreground">{iss.service_name} · {iss.location}</p>}
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const r = await apiJson(`/api/admin/automation-center/reconcile/${encodeURIComponent(iss.id)}/resolve`, { method: "POST" })
                        if (r.ok) { onNotify("Issue resolved."); await load() }
                      }}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-3 text-xs hover:bg-accent"
                    >
                      <CheckCircle2 className="size-3.5" /> Resolve
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-border bg-card p-5">
            <h2 className="text-sm font-semibold text-foreground">Failed Notifications ({data.notificationFailures.length})</h2>
            {data.notificationFailures.length === 0 ? (
              <p className="py-6 text-xs text-muted-foreground">No failed or dead-letter notification jobs.</p>
            ) : (
              <div className="mt-3 space-y-2">
                {data.notificationFailures.map((n) => (
                  <div key={n.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-subtle p-3 text-xs">
                    <div className="min-w-0">
                      <span className="font-mono font-semibold text-foreground">{n.event_type}</span>
                      <span className="ml-2 text-muted-foreground">({n.channel})</span>
                      {n.last_error && <p className="mt-1 text-destructive">{n.last_error}</p>}
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const r = await apiJson(`/api/admin/automation-center/notifications/${encodeURIComponent(n.id)}/retry`, { method: "POST" })
                        if (r.ok) { onNotify("Notification re-queued."); await load() }
                      }}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-3 text-xs hover:bg-accent"
                    >
                      <RotateCcw className="size-3" /> Retry
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "settings" && draft && (
        <form onSubmit={(e) => void saveSettings(e)} className="rounded-2xl border border-border bg-card p-6 space-y-6 text-xs">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Owner Automation Configuration</h2>
            <p className="mt-1 text-muted-foreground">Changes take effect on the very next worker sweep — no restart or code edit required.</p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <label className="space-y-1.5">
              <span className="text-muted-foreground">Renewal invoice lead (days)</span>
              <input type="number" min={1} max={30} value={draft.renewalInvoiceLeadDays} onChange={(e) => setDraft({ ...draft, renewalInvoiceLeadDays: Number(e.target.value) })} className="h-9 w-full rounded-xl border border-input bg-background px-3 font-mono" />
            </label>
            <label className="space-y-1.5">
              <span className="text-muted-foreground">Renewal reminder days (comma-sep)</span>
              <input type="text" value={renewalDaysText} onChange={(e) => setRenewalDaysText(e.target.value)} className="h-9 w-full rounded-xl border border-input bg-background px-3 font-mono" />
            </label>
            <label className="space-y-1.5">
              <span className="text-muted-foreground">Grace period before suspend (hours)</span>
              <input type="number" min={0} max={720} value={draft.renewalGraceHours} onChange={(e) => setDraft({ ...draft, renewalGraceHours: Number(e.target.value) })} className="h-9 w-full rounded-xl border border-input bg-background px-3 font-mono" />
            </label>
            <label className="space-y-1.5">
              <span className="text-muted-foreground">Renewal retry interval (hours)</span>
              <input type="number" min={1} max={168} value={draft.renewalRetryHours} onChange={(e) => setDraft({ ...draft, renewalRetryHours: Number(e.target.value) })} className="h-9 w-full rounded-xl border border-input bg-background px-3 font-mono" />
            </label>
            <label className="space-y-1.5">
              <span className="text-muted-foreground">Max renewal retries</span>
              <input type="number" min={0} max={10} value={draft.renewalMaxRetries} onChange={(e) => setDraft({ ...draft, renewalMaxRetries: Number(e.target.value) })} className="h-9 w-full rounded-xl border border-input bg-background px-3 font-mono" />
            </label>
            <label className="space-y-1.5">
              <span className="text-muted-foreground">Suspended data retention (days)</span>
              <input type="number" min={1} max={365} value={draft.dataRetentionDays} onChange={(e) => setDraft({ ...draft, dataRetentionDays: Number(e.target.value) })} className="h-9 w-full rounded-xl border border-input bg-background px-3 font-mono" />
            </label>
            <label className="space-y-1.5">
              <span className="text-muted-foreground">Provisioning max attempts</span>
              <input type="number" min={1} max={15} value={draft.provisioningMaxAttempts} onChange={(e) => setDraft({ ...draft, provisioningMaxAttempts: Number(e.target.value) })} className="h-9 w-full rounded-xl border border-input bg-background px-3 font-mono" />
            </label>
            <label className="space-y-1.5">
              <span className="text-muted-foreground">Provisioning backoff base (sec)</span>
              <input type="number" min={10} max={600} value={draft.provisioningBackoffBaseSec} onChange={(e) => setDraft({ ...draft, provisioningBackoffBaseSec: Number(e.target.value) })} className="h-9 w-full rounded-xl border border-input bg-background px-3 font-mono" />
            </label>
            <label className="space-y-1.5">
              <span className="text-muted-foreground">Checkout capacity reserve (min)</span>
              <input type="number" min={0} max={60} value={draft.checkoutCapacityReserveMinutes} onChange={(e) => setDraft({ ...draft, checkoutCapacityReserveMinutes: Number(e.target.value) })} className="h-9 w-full rounded-xl border border-input bg-background px-3 font-mono" />
            </label>
            <label className="space-y-1.5">
              <span className="text-muted-foreground">Low capacity threshold (%)</span>
              <input type="number" min={50} max={99} value={draft.capacityLowThresholdPct} onChange={(e) => setDraft({ ...draft, capacityLowThresholdPct: Number(e.target.value) })} className="h-9 w-full rounded-xl border border-input bg-background px-3 font-mono" />
            </label>
            <label className="space-y-1.5">
              <span className="text-muted-foreground">Hourly reminder marks (min)</span>
              <input type="text" value={hourlyMinsText} onChange={(e) => setHourlyMinsText(e.target.value)} className="h-9 w-full rounded-xl border border-input bg-background px-3 font-mono" />
            </label>
            <label className="space-y-1.5">
              <span className="text-muted-foreground">Hourly data retention (hours)</span>
              <input type="number" min={1} max={720} value={draft.hourlyDataRetentionHours} onChange={(e) => setDraft({ ...draft, hourlyDataRetentionHours: Number(e.target.value) })} className="h-9 w-full rounded-xl border border-input bg-background px-3 font-mono" />
            </label>
            <label className="space-y-1.5">
              <span className="text-muted-foreground">Pending invoice TTL (min, 0=off)</span>
              <input type="number" min={0} max={10080} value={invoiceTtl} onChange={(e) => setInvoiceTtl(e.target.value)} className="h-9 w-full rounded-xl border border-input bg-background px-3 font-mono" />
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-3 border-t border-border pt-4">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input type="checkbox" checked={draft.autoSuspendEnabled} onChange={(e) => setDraft({ ...draft, autoSuspendEnabled: e.target.checked })} className="size-4 accent-foreground" />
              <span>Auto-suspend overdue services</span>
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input type="checkbox" checked={draft.hourlyAutoSuspendEnabled} onChange={(e) => setDraft({ ...draft, hourlyAutoSuspendEnabled: e.target.checked })} className="size-4 accent-foreground" />
              <span>Auto-suspend expired Hourly Labs</span>
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input type="checkbox" checked={draft.maintenanceAutoPauseSales} onChange={(e) => setDraft({ ...draft, maintenanceAutoPauseSales: e.target.checked })} className="size-4 accent-foreground" />
              <span>Pause sales during maintenance</span>
            </label>
          </div>

          <div className="flex justify-end">
            <button type="submit" disabled={saving} className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-5 font-semibold text-primary-foreground disabled:opacity-50">
              <Save className="size-4" /> {saving ? "Saving..." : "Save Automation Settings"}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
