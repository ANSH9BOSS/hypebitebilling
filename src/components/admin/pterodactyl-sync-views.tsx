import { CheckCircle2, Mail, RefreshCw, Search, Server, ShieldAlert, Upload } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { PlanSelect, SearchableSelect } from "./selectors"

function fmtDate(val: unknown): string {
  if (!val) return "—"
  try {
    return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(String(val)))
  } catch {
    return String(val)
  }
}

function pill(status: unknown): string {
  const s = String(status ?? "").toLowerCase()
  if (["synced", "completed", "approved", "resolved", "ok", "paid", "active"].includes(s)) {
    return "border-success/35 bg-success/10 text-success"
  }
  if (["running", "partial", "pending", "unbilled", "installing"].includes(s)) {
    return "border-warning/35 bg-warning/10 text-warning"
  }
  return "border-destructive/35 bg-destructive/10 text-destructive"
}

export function AdminPterodactylAccountsView({
  onNotify,
}: {
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const [q, setQ] = React.useState("")
  const [loading, setLoading] = React.useState(true)
  const [linked, setLinked] = React.useState<Array<Record<string, unknown>>>([])
  const [unlinkedBilling, setUnlinkedBilling] = React.useState<Array<Record<string, unknown>>>([])
  const [unlinkedPanel, setUnlinkedPanel] = React.useState<Array<Record<string, unknown>>>([])
  const [selectedBilling, setSelectedBilling] = React.useState("")
  const [selectedPanel, setSelectedPanel] = React.useState("")
  const [summary, setSummary] = React.useState<Record<string, number>>({})
  const [busy, setBusy] = React.useState(false)

  const load = React.useCallback(async () => {
    setLoading(true)
    const r = await apiJson<Record<string, unknown>>(`/api/admin/pterodactyl/accounts?q=${encodeURIComponent(q)}`)
    if (r.ok) {
      setLinked((r.data.linked as Array<Record<string, unknown>>) ?? [])
      setUnlinkedBilling((r.data.unlinkedBilling as Array<Record<string, unknown>>) ?? [])
      setUnlinkedPanel((r.data.unlinkedPanel as Array<Record<string, unknown>>) ?? [])
      setSummary((r.data.summary as Record<string, number>) ?? {})
    } else {
      onNotify(String((r.data as { error?: string })?.error ?? "Failed to load Pterodactyl accounts."), true)
    }
    setLoading(false)
  }, [q, onNotify])

  React.useEffect(() => {
    void load()
  }, [load])

  const linkAccount = async () => {
    if (!selectedBilling || !selectedPanel) return
    setBusy(true)
    const r = await apiJson(`/api/admin/pterodactyl/accounts/${encodeURIComponent(selectedBilling)}/link`, {
      method: "POST",
      body: JSON.stringify({ pterodactylUserId: Number(selectedPanel) }),
    })
    setBusy(false)
    if (!r.ok) {
      onNotify(String((r.data as { error?: string })?.error ?? "Could not link accounts."), true)
      return
    }
    setSelectedBilling("")
    setSelectedPanel("")
    onNotify("Pterodactyl account linked.")
    await load()
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-foreground">Pterodactyl Accounts</h1>
          <p className="text-xs text-muted-foreground">Linked customers, unlinked billing accounts, and panel users.</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search email or username…"
              className="h-9 rounded-xl border border-input bg-card pl-8 pr-3 text-xs"
            />
          </div>
          <button type="button" onClick={() => void load()} className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-xs">
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-[11px] text-muted-foreground">Linked Accounts</p>
          <p className="mt-1 text-xl font-semibold text-foreground">{summary.linkedCount ?? 0}</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-[11px] text-muted-foreground">Unlinked Billing Customers</p>
          <p className="mt-1 text-xl font-semibold text-foreground">{summary.unlinkedBillingCount ?? 0}</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-[11px] text-muted-foreground">Unlinked Panel Users</p>
          <p className="mt-1 text-xl font-semibold text-foreground">{summary.unlinkedPanelCount ?? 0}</p>
        </div>
      </div>

      <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
        <h2 className="text-sm font-semibold text-foreground">Manually Link Verified Customer</h2>
        <div className="grid gap-3 md:grid-cols-3">
          <SearchableSelect
            label="Billing customer"
            value={selectedBilling}
            onChange={setSelectedBilling}
            placeholder="Select billing customer…"
            options={unlinkedBilling.map((u) => ({
              value: String(u.id),
              label: `${String(u.name || "Customer")} (${String(u.email)})`,
              sublabel: u.emailVerified ? "Email verified" : "Email unverified",
            }))}
          />
          <SearchableSelect
            label="Pterodactyl account"
            value={selectedPanel}
            onChange={setSelectedPanel}
            placeholder="Select panel user…"
            options={unlinkedPanel
              .filter((p) => !p.rootAdmin)
              .map((p) => ({
                value: String(p.id),
                label: `${String(p.username)} (${String(p.email)})`,
                sublabel: `${Number(p.serverCount ?? 0)} server(s)`,
              }))}
          />
          <div className="flex items-end">
            <button
              type="button"
              disabled={!selectedBilling || !selectedPanel || busy}
              onClick={() => void linkAccount()}
              className="h-10 w-full rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-50"
            >
              {busy ? "Linking…" : "Link Accounts"}
            </button>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
        <h2 className="text-sm font-semibold text-foreground">Linked Accounts ({linked.length})</h2>
        {linked.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted-foreground">No linked Pterodactyl accounts found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead>
                <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                  <th className="py-2 pr-3">Billing Customer</th>
                  <th className="py-2 pr-3">Panel Account</th>
                  <th className="py-2 pr-3">Method</th>
                  <th className="py-2 pr-3">Servers</th>
                  <th className="py-2 pr-3">Sync Status</th>
                  <th className="py-2 pr-3">Last Sync</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {linked.map((r) => (
                  <tr key={String(r.id)}>
                    <td className="py-2.5 pr-3">
                      <p className="font-medium text-foreground">{String(r.billing_name || "Customer")}</p>
                      <p className="text-[11px] text-muted-foreground">{String(r.billing_email)}</p>
                    </td>
                    <td className="py-2.5 pr-3">
                      <p className="font-medium text-foreground">{String(r.pterodactyl_username)}</p>
                      <p className="text-[11px] text-muted-foreground">{String(r.pterodactyl_email)}</p>
                    </td>
                    <td className="py-2.5 pr-3 text-[11px] text-muted-foreground">{String(r.linked_via)}</td>
                    <td className="py-2.5 pr-3 font-mono">{String(r.server_count ?? 0)}</td>
                    <td className="py-2.5 pr-3">
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase ${pill(r.sync_status)}`}>
                        {String(r.sync_status)}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-[11px] text-muted-foreground">{fmtDate(r.last_synced_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

export function AdminPterodactylSyncView({
  onNotify,
}: {
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const [runs, setRuns] = React.useState<Array<Record<string, unknown>>>([])
  const [stats, setStats] = React.useState<Record<string, unknown>>({})
  const [busy, setBusy] = React.useState(false)

  const load = React.useCallback(async () => {
    const r = await apiJson<{ runs: Array<Record<string, unknown>>; stats: Record<string, unknown> }>("/api/admin/pterodactyl/sync")
    if (r.ok) {
      setRuns(r.data.runs ?? [])
      setStats(r.data.stats ?? {})
    }
  }, [])

  React.useEffect(() => {
    void load()
  }, [load])

  const trigger = async () => {
    setBusy(true)
    const r = await apiJson<{ ok: boolean; serversSeen?: number; readyNotificationsSent?: number; error?: string }>(
      "/api/admin/pterodactyl/sync/run",
      { method: "POST" }
    )
    setBusy(false)
    if (!r.ok) {
      onNotify(r.data?.error || "Sync failed.", true)
      return
    }
    onNotify(`Sync complete: ${r.data.serversSeen ?? 0} server(s) scanned, ${r.data.readyNotificationsSent ?? 0} ready notification(s) sent.`)
    await load()
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-foreground">Pterodactyl Sync Center</h1>
          <p className="text-xs text-muted-foreground">Synchronizes accounts, servers, specs, install state, and delivery alerts.</p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void trigger()}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground"
        >
          <RefreshCw className={`size-3.5 ${busy ? "animate-spin" : ""}`} />
          {busy ? "Syncing…" : "Run Full Sync Now"}
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        {[
          ["Cached Panel Servers", stats.cached_servers ?? 0],
          ["Linked Billing Services", stats.linked_services ?? 0],
          ["Linked Accounts", stats.linked_accounts ?? 0],
          ["Pending Requests", stats.pending_requests ?? 0],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-2xl border border-border bg-card p-4">
            <p className="text-[11px] text-muted-foreground">{String(label)}</p>
            <p className="mt-1 text-xl font-semibold text-foreground">{String(value)}</p>
          </div>
        ))}
      </div>

      <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
        <h2 className="text-sm font-semibold text-foreground">Sync History ({runs.length})</h2>
        {runs.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted-foreground">No sync runs yet. Click Run Full Sync Now to populate inventory.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead>
                <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                  <th className="py-2 pr-3">Started</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Scanned</th>
                  <th className="py-2 pr-3">Updated</th>
                  <th className="py-2 pr-3">Imported</th>
                  <th className="py-2 pr-3">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {runs.map((r) => (
                  <tr key={String(r.id)}>
                    <td className="py-2.5 pr-3 text-[11px] text-muted-foreground">{fmtDate(r.started_at)}</td>
                    <td className="py-2.5 pr-3 uppercase font-mono text-[10px]">{String(r.kind)}</td>
                    <td className="py-2.5 pr-3">
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase ${pill(r.status)}`}>{String(r.status)}</span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono">{String(r.servers_seen ?? 0)}</td>
                    <td className="py-2.5 pr-3 font-mono">{String(r.servers_updated ?? 0)}</td>
                    <td className="py-2.5 pr-3 font-mono">{String(r.servers_imported ?? 0)}</td>
                    <td className="py-2.5 pr-3 text-[11px] text-muted-foreground">{String(r.summary ?? "—")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

export function AdminPterodactylUnlinkedView({
  onNotify,
}: {
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const [items, setItems] = React.useState<Array<Record<string, unknown>>>([])
  const [selected, setSelected] = React.useState<number[]>([])
  const [preview, setPreview] = React.useState<Array<Record<string, unknown>> | null>(null)
  const [q, setQ] = React.useState("")
  const [busy, setBusy] = React.useState(false)

  const load = React.useCallback(async () => {
    const r = await apiJson<{ items: Array<Record<string, unknown>> }>(`/api/admin/pterodactyl/unlinked?q=${encodeURIComponent(q)}`)
    if (r.ok) setItems(r.data.items ?? [])
  }, [q])

  React.useEffect(() => {
    void load()
  }, [load])

  const runPreview = async () => {
    if (selected.length === 0) return
    setBusy(true)
    const r = await apiJson<{ items: Array<Record<string, unknown>> }>("/api/admin/pterodactyl/imports/preview", {
      method: "POST",
      body: JSON.stringify({ serverIds: selected }),
    })
    setBusy(false)
    if (r.ok) setPreview(r.data.items ?? [])
    else onNotify("Could not preview import.", true)
  }

  const commitImport = async () => {
    if (!preview) return
    const importableIds = preview.filter((p) => p.importable).map((p) => Number(p.pterodactylServerId))
    if (importableIds.length === 0) {
      onNotify("Resolve conflicts before importing.", true)
      return
    }
    setBusy(true)
    const r = await apiJson<{ ok: boolean; imported?: number; skipped?: Array<{ reason: string }> }>("/api/admin/pterodactyl/imports/commit", {
      method: "POST",
      body: JSON.stringify({ serverIds: importableIds }),
    })
    setBusy(false)
    if (r.ok) {
      onNotify(`Imported ${r.data.imported ?? 0} server(s) as unbilled.`)
      setPreview(null)
      setSelected([])
      await load()
    } else {
      onNotify("Bulk import failed.", true)
    }
  }

  const toggle = (id: number) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-foreground">Unlinked Panel Servers ({items.length})</h1>
          <p className="text-xs text-muted-foreground">Servers on panel.hypebite.host not yet attached to Billing. Imported servers stay unbilled until you assign a plan.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter servers…" className="h-9 rounded-xl border border-input bg-card px-3 text-xs" />
          <button
            type="button"
            disabled={selected.length === 0 || busy}
            onClick={() => void runPreview()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
          >
            <Upload className="size-3.5" /> Preview Import ({selected.length})
          </button>
        </div>
      </div>

      {preview && (
        <div className="rounded-2xl border border-warning/40 bg-warning/5 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">Import Preview & Conflict Check</h2>
            <div className="flex gap-2">
              <button type="button" onClick={() => setPreview(null)} className="h-8 rounded-lg border border-border px-3 text-xs">Cancel</button>
              <button type="button" disabled={busy} onClick={() => void commitImport()} className="h-8 rounded-lg bg-primary px-3.5 text-xs font-semibold text-primary-foreground">
                Import Eligible ({preview.filter((p) => p.importable).length})
              </button>
            </div>
          </div>
          <div className="space-y-2 text-xs">
            {preview.map((p) => {
              const conflicts = (p.conflicts as string[]) ?? []
              return (
                <div key={String(p.pterodactylServerId)} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5">
                  <div>
                    <p className="font-semibold text-foreground">{String(p.name)} ({String(p.identifier)})</p>
                    <p className="text-[11px] text-muted-foreground">{String(p.ownerEmail ?? p.ownerUsername)} · {String(p.location ?? "—")}</p>
                  </div>
                  {p.importable ? (
                    <span className="inline-flex items-center gap-1 text-success"><CheckCircle2 className="size-3.5" /> Ready</span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-destructive"><ShieldAlert className="size-3.5" /> {conflicts.join(" · ")}</span>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-border bg-card p-5">
        {items.length === 0 ? (
          <p className="py-8 text-center text-xs text-muted-foreground">No unlinked servers cached yet. Run a sync from Pterodactyl Sync Center first.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead>
                <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                  <th className="py-2 pr-2 w-8"></th>
                  <th className="py-2 pr-3">Server</th>
                  <th className="py-2 pr-3">Panel Owner</th>
                  <th className="py-2 pr-3">Linked Billing Match</th>
                  <th className="py-2 pr-3">Resources</th>
                  <th className="py-2 pr-3">Location / Node</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((s) => {
                  const id = Number(s.pterodactyl_server_id)
                  return (
                    <tr key={id}>
                      <td className="py-2.5 pr-2">
                        <input type="checkbox" checked={selected.includes(id)} onChange={() => toggle(id)} />
                      </td>
                      <td className="py-2.5 pr-3">
                        <p className="font-medium text-foreground">{String(s.name)}</p>
                        <p className="font-mono text-[10px] text-muted-foreground">{String(s.identifier)} · {String(s.egg_name ?? "—")}</p>
                      </td>
                      <td className="py-2.5 pr-3">
                        <p>{String(s.owner_username ?? "—")}</p>
                        <p className="text-[11px] text-muted-foreground">{String(s.owner_email ?? "—")}</p>
                      </td>
                      <td className="py-2.5 pr-3 text-[11px]">
                        {s.matched_billing_user_id ? (
                          <span className="text-success">{String(s.matched_billing_email)}</span>
                        ) : s.owner_root_admin ? (
                          <span className="text-warning">Admin account</span>
                        ) : (
                          <span className="text-muted-foreground">Not linked</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[11px]">
                        {Math.round(Number(s.memory_mb) / 1024 * 10) / 10}G · {String(s.cpu_percent)}% · {Math.round(Number(s.disk_mb) / 1024)}G
                      </td>
                      <td className="py-2.5 pr-3 text-[11px] text-muted-foreground">{String(s.location_short ?? "—")} / {String(s.node_name ?? "—")}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

export function AdminPterodactylImportsView({
  onNotify,
}: {
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const [requests, setRequests] = React.useState<Array<Record<string, unknown>>>([])
  const [linkedServices, setLinkedServices] = React.useState<Array<Record<string, unknown>>>([])
  const [ssoLogs, setSsoLogs] = React.useState<Array<Record<string, unknown>>>([])
  const [assignSvcId, setAssignSvcId] = React.useState<string | null>(null)
  const [assignPlanId, setAssignPlanId] = React.useState("")
  const [assignCycle, setAssignCycle] = React.useState("monthly")
  const [assignPriceInr, setAssignPriceInr] = React.useState("")
  const [assignComp, setAssignComp] = React.useState(false)

  const load = React.useCallback(async () => {
    const r = await apiJson<{
      requests: Array<Record<string, unknown>>
      linkedServices: Array<Record<string, unknown>>
      ssoLogs: Array<Record<string, unknown>>
    }>("/api/admin/pterodactyl/imports")
    if (r.ok) {
      setRequests(r.data.requests ?? [])
      setLinkedServices(r.data.linkedServices ?? [])
      setSsoLogs(r.data.ssoLogs ?? [])
    }
  }, [])

  React.useEffect(() => {
    void load()
  }, [load])

  const reviewRequest = async (id: string, status: "approved" | "rejected" | "resolved") => {
    const r = await apiJson(`/api/admin/pterodactyl/link-requests/${encodeURIComponent(id)}/review`, {
      method: "POST",
      body: JSON.stringify({ status }),
    })
    if (r.ok) {
      onNotify(`Request marked ${status}.`)
      await load()
    }
  }

  const resendAccess = async (serviceId: string) => {
    const r = await apiJson<{ ok: boolean; emailQueued?: boolean; discordQueued?: boolean }>(
      `/api/admin/pterodactyl/servers/${encodeURIComponent(serviceId)}/resend-access`,
      { method: "POST" }
    )
    if (r.ok) {
      onNotify(`Server access details queued (email: ${r.data.emailQueued ? "yes" : "no"}, Discord: ${r.data.discordQueued ? "yes" : "no"}).`)
    } else {
      onNotify("Failed to resend access details.", true)
    }
  }

  const saveBilling = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!assignSvcId || !assignPlanId) return
    const r = await apiJson(`/api/admin/pterodactyl/servers/${encodeURIComponent(assignSvcId)}/assign-billing`, {
      method: "POST",
      body: JSON.stringify({
        planId: assignPlanId,
        billingCycle: assignCycle,
        renewalPricePaise: assignComp ? 0 : Math.round(Number(assignPriceInr || 0) * 100),
        isComplimentary: assignComp,
      }),
    })
    if (r.ok) {
      onNotify("Billing assignment updated.")
      setAssignSvcId(null)
      setAssignPlanId("")
      setAssignPriceInr("")
      await load()
    } else {
      onNotify("Failed to update billing assignment.", true)
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold text-foreground">Imports, Link Requests & SSO Audit</h1>
        <p className="text-xs text-muted-foreground">Review customer import requests, assign plans to imported servers, resend access details, and audit SSO events.</p>
      </div>

      {assignSvcId && (
        <form onSubmit={saveBilling} className="rounded-2xl border border-silver/40 bg-card p-5 space-y-3 text-xs">
          <h2 className="text-sm font-semibold text-foreground">Assign Server to Billing Plan</h2>
          <div className="grid gap-3 md:grid-cols-4">
            <PlanSelect value={assignPlanId} onChange={(p) => setAssignPlanId(p)} />
            <select value={assignCycle} onChange={(e) => setAssignCycle(e.target.value)} className="h-10 rounded-xl border border-input bg-background px-3 text-xs">
              <option value="monthly">Monthly</option>
              <option value="weekly">Weekly</option>
              <option value="yearly">Yearly</option>
              <option value="hourly">Hourly</option>
            </select>
            <input
              type="number"
              step="0.01"
              disabled={assignComp}
              value={assignPriceInr}
              onChange={(e) => setAssignPriceInr(e.target.value)}
              placeholder="Renewal price (₹)"
              className="h-10 rounded-xl border border-input bg-background px-3 text-xs disabled:opacity-50"
            />
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" checked={assignComp} onChange={(e) => setAssignComp(e.target.checked)} />
              Complimentary
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAssignSvcId(null)} className="h-9 rounded-xl border border-border px-3 text-xs">Cancel</button>
            <button type="submit" className="h-9 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground">Save Assignment</button>
          </div>
        </form>
      )}

      <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
        <h2 className="text-sm font-semibold text-foreground">Customer Import Requests ({requests.length})</h2>
        {requests.length === 0 ? (
          <p className="py-4 text-xs text-muted-foreground">No pending import requests.</p>
        ) : (
          <div className="space-y-2 text-xs">
            {requests.map((r) => (
              <div key={String(r.id)} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background p-3">
                <div>
                  <p className="font-medium text-foreground">{String(r.customer_email)} — {String(r.server_identifier ?? "Server import")}</p>
                  <p className="text-[11px] text-muted-foreground">{String(r.notes || "No notes")} · {fmtDate(r.created_at)}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase ${pill(r.status)}`}>{String(r.status)}</span>
                  {r.status === "pending" && (
                    <>
                      <button type="button" onClick={() => void reviewRequest(String(r.id), "approved")} className="rounded-lg border border-success/40 px-2.5 py-1 text-[11px] text-success">Approve</button>
                      <button type="button" onClick={() => void reviewRequest(String(r.id), "rejected")} className="rounded-lg border border-destructive/40 px-2.5 py-1 text-[11px] text-destructive">Reject</button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
        <h2 className="text-sm font-semibold text-foreground flex items-center gap-2"><Server className="size-4" /> Linked Panel Servers ({linkedServices.length})</h2>
        {linkedServices.length === 0 ? (
          <p className="py-4 text-xs text-muted-foreground">No linked servers yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead>
                <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                  <th className="py-2 pr-3">Server</th>
                  <th className="py-2 pr-3">Customer</th>
                  <th className="py-2 pr-3">Billing</th>
                  <th className="py-2 pr-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {linkedServices.map((s) => (
                  <tr key={String(s.id)}>
                    <td className="py-2.5 pr-3 font-medium">{String(s.service_name)} <span className="font-mono text-[10px] text-muted-foreground">({String(s.pterodactyl_server_identifier)})</span></td>
                    <td className="py-2.5 pr-3 text-muted-foreground">{String(s.customer_email)}</td>
                    <td className="py-2.5 pr-3"><span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase ${pill(s.billing_status)}`}>{String(s.billing_status)}</span></td>
                    <td className="py-2.5 pr-3 flex flex-wrap gap-1.5">
                      <button type="button" onClick={() => setAssignSvcId(String(s.id))} className="rounded-lg border border-border px-2.5 py-1 text-[11px]">Assign Billing</button>
                      <button type="button" onClick={() => void resendAccess(String(s.id))} className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px]">
                        <Mail className="size-3" /> Resend Access
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
        <h2 className="text-sm font-semibold text-foreground">Recent SSO & Link Events ({ssoLogs.length})</h2>
        {ssoLogs.length === 0 ? (
          <p className="py-4 text-xs text-muted-foreground">No SSO events recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead>
                <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                  <th className="py-2 pr-3">Time</th>
                  <th className="py-2 pr-3">User</th>
                  <th className="py-2 pr-3">Event</th>
                  <th className="py-2 pr-3">Outcome</th>
                  <th className="py-2 pr-3">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {ssoLogs.map((l) => (
                  <tr key={String(l.id)}>
                    <td className="py-2 pr-3 text-[11px] text-muted-foreground">{fmtDate(l.created_at)}</td>
                    <td className="py-2 pr-3 text-[11px]">{String(l.user_email ?? "—")}</td>
                    <td className="py-2 pr-3 font-mono text-[10px]">{String(l.event)}</td>
                    <td className="py-2 pr-3"><span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase ${pill(l.outcome)}`}>{String(l.outcome)}</span></td>
                    <td className="py-2 pr-3 text-[11px] text-muted-foreground">{String(l.server_identifier ?? l.reason ?? "—")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
