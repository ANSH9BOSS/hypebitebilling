import { Activity, AlertTriangle, Check, GitBranch, Plus, RefreshCw, Search, Shield, Trash2 } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"

interface RbacRole {
  id: string
  slug: string
  name: string
  description: string
  is_system: boolean
  is_owner_equivalent: boolean
  permissions: string[]
}

interface RbacPerm {
  key: string
  category: string
  description: string
}

interface RbacStaff {
  id: string
  name: string
  email: string
  role: string
  suspended_at: string | null
  rbac_roles: string[]
}

export function AdminRbacView({
  onNotify,
}: {
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const [roles, setRoles] = React.useState<RbacRole[]>([])
  const [perms, setPerms] = React.useState<RbacPerm[]>([])
  const [staff, setStaff] = React.useState<RbacStaff[]>([])
  const [history, setHistory] = React.useState<Array<Record<string, unknown>>>([])
  const [loading, setLoading] = React.useState(true)
  const [staffQuery, setStaffQuery] = React.useState("")
  const [assignEmail, setAssignEmail] = React.useState("")
  const [assignRole, setAssignRole] = React.useState("support_agent")
  const [newRole, setNewRole] = React.useState({ slug: "", name: "", description: "" })

  const load = React.useCallback(async () => {
    setLoading(true)
    const res = await apiJson<{
      roles: RbacRole[]
      permissions: RbacPerm[]
      staff: RbacStaff[]
      history: Array<Record<string, unknown>>
    }>("/api/admin/rbac/overview")
    if (res.ok) {
      setRoles(res.data.roles ?? [])
      setPerms(res.data.permissions ?? [])
      setStaff(res.data.staff ?? [])
      setHistory(res.data.history ?? [])
    } else {
      onNotify(String((res.data as { error?: string })?.error ?? "Failed to load RBAC matrix."), true)
    }
    setLoading(false)
  }, [onNotify])

  React.useEffect(() => {
    void load()
  }, [load])

  const togglePermission = async (role: RbacRole, permKey: string) => {
    if (role.is_owner_equivalent) return
    const has = role.permissions.includes(permKey)
    const next = has ? role.permissions.filter((p) => p !== permKey) : [...role.permissions, permKey]
    const res = await apiJson(`/api/admin/rbac/roles/${encodeURIComponent(role.id)}/permissions`, {
      method: "PUT",
      body: JSON.stringify({ permissions: next }),
    })
    if (res.ok) {
      onNotify(`Updated permissions for ${role.name}.`)
      void load()
    } else {
      onNotify(String((res.data as { error?: string })?.error ?? "Could not update permissions (reauth may be required)."), true)
    }
  }

  const assign = async (e: React.FormEvent) => {
    e.preventDefault()
    const res = await apiJson("/api/admin/rbac/assign", {
      method: "POST",
      body: JSON.stringify({ email: assignEmail.trim(), roleSlug: assignRole }),
    })
    if (res.ok) {
      setAssignEmail("")
      onNotify("Staff role assigned.")
      void load()
    } else {
      onNotify(String((res.data as { error?: string })?.error ?? "Assignment failed."), true)
    }
  }

  const revoke = async (userId: string, roleSlug: string) => {
    const res = await apiJson("/api/admin/rbac/revoke", {
      method: "POST",
      body: JSON.stringify({ userId, roleSlug }),
    })
    if (res.ok) {
      onNotify("Role revoked and user sessions invalidated.")
      void load()
    } else {
      onNotify(String((res.data as { error?: string })?.error ?? "Revoke failed."), true)
    }
  }

  const createRole = async (e: React.FormEvent) => {
    e.preventDefault()
    const res = await apiJson("/api/admin/rbac/roles", {
      method: "POST",
      body: JSON.stringify({ ...newRole, permissions: [] }),
    })
    if (res.ok) {
      setNewRole({ slug: "", name: "", description: "" })
      onNotify("Custom role created.")
      void load()
    } else {
      onNotify(String((res.data as { error?: string })?.error ?? "Could not create role."), true)
    }
  }

  const filteredStaff = staff.filter((s) =>
    `${s.name} ${s.email} ${s.rbac_roles.join(" ")}`.toLowerCase().includes(staffQuery.trim().toLowerCase())
  )

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold text-foreground">
            <Shield className="size-5 text-silver" /> Role-Based Access Control (RBAC)
          </h1>
          <p className="text-xs text-muted-foreground">
            Deny-by-default granular permissions. Owner access is protected and legacy accounts never lose access.
          </p>
        </div>
        <button type="button" onClick={() => void load()} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-xs">
          <RefreshCw className="size-3.5" /> Refresh
        </button>
      </div>

      {loading ? (
        <div className="h-64 animate-pulse rounded-2xl border border-border bg-card" />
      ) : (
        <>
          {/* Permission Matrix */}
          <div className="overflow-x-auto rounded-2xl border border-border bg-card">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-surface-subtle text-[10px] uppercase tracking-wider text-muted-foreground">
                  <th className="sticky left-0 bg-surface-subtle px-4 py-3">Permission</th>
                  {roles.map((r) => (
                    <th key={r.id} className="px-2.5 py-3 text-center whitespace-nowrap">
                      {r.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {perms.map((p) => (
                  <tr key={p.key} className="hover:bg-accent/20">
                    <td className="sticky left-0 bg-card px-4 py-2">
                      <div className="font-mono text-[11px] font-medium text-foreground">{p.key}</div>
                      <div className="text-[10px] text-muted-foreground">{p.category}</div>
                    </td>
                    {roles.map((r) => {
                      const active = r.is_owner_equivalent || r.permissions.includes(p.key)
                      return (
                        <td key={r.id} className="px-2.5 py-2 text-center">
                          <button
                            type="button"
                            disabled={r.is_owner_equivalent}
                            onClick={() => void togglePermission(r, p.key)}
                            title={r.is_owner_equivalent ? "Owner holds all permissions" : `Toggle ${p.key} for ${r.name}`}
                            className={`inline-flex size-6 items-center justify-center rounded-md border transition-colors ${
                              active
                                ? "border-emerald-500/50 bg-emerald-500/20 text-emerald-400"
                                : "border-border bg-background text-transparent hover:border-silver/50"
                            } ${r.is_owner_equivalent ? "cursor-not-allowed opacity-80" : ""}`}
                          >
                            <Check className="size-3.5" />
                          </button>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Assign staff role */}
            <form onSubmit={assign} className="rounded-2xl border border-border bg-card p-5 space-y-3">
              <h2 className="text-sm font-semibold text-foreground">Assign Staff Role</h2>
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  required
                  type="email"
                  value={assignEmail}
                  onChange={(e) => setAssignEmail(e.target.value)}
                  placeholder="staff@hypebite.host"
                  className="h-9 rounded-lg border border-input bg-background px-3 text-xs"
                />
                <select
                  value={assignRole}
                  onChange={(e) => setAssignRole(e.target.value)}
                  className="h-9 rounded-lg border border-input bg-background px-3 text-xs"
                >
                  {roles.filter((r) => !r.is_owner_equivalent && r.slug !== "customer").map((r) => (
                    <option key={r.id} value={r.slug}>{r.name}</option>
                  ))}
                </select>
              </div>
              <button type="submit" className="h-9 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground">
                Assign role
              </button>
            </form>

            {/* Create custom role */}
            <form onSubmit={createRole} className="rounded-2xl border border-border bg-card p-5 space-y-3">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                <Plus className="size-4" /> Create Custom Role
              </h2>
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  required
                  pattern="[a-z0-9_]+"
                  value={newRole.slug}
                  onChange={(e) => setNewRole((p) => ({ ...p, slug: e.target.value.toLowerCase() }))}
                  placeholder="slug (e.g. billing_auditor)"
                  className="h-9 rounded-lg border border-input bg-background px-3 text-xs font-mono"
                />
                <input
                  required
                  value={newRole.name}
                  onChange={(e) => setNewRole((p) => ({ ...p, name: e.target.value }))}
                  placeholder="Display name"
                  className="h-9 rounded-lg border border-input bg-background px-3 text-xs"
                />
              </div>
              <button type="submit" className="h-9 rounded-lg border border-border bg-background px-4 text-xs font-semibold text-foreground hover:bg-muted">
                Create role
              </button>
            </form>
          </div>

          {/* Staff Table */}
          <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">Staff &amp; Effective Roles ({filteredStaff.length})</h2>
              <div className="relative w-56">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
                <input
                  value={staffQuery}
                  onChange={(e) => setStaffQuery(e.target.value)}
                  placeholder="Filter staff…"
                  className="h-8 w-full rounded-lg border border-input bg-background pl-8 pr-3 text-xs"
                />
              </div>
            </div>
            <div className="divide-y divide-border/60 text-xs">
              {filteredStaff.map((s) => (
                <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div>
                    <div className="font-medium text-foreground">{s.name || s.email}</div>
                    <div className="text-[11px] text-muted-foreground">{s.email}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {s.rbac_roles.map((slug) => (
                      <span key={slug} className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-0.5 font-mono text-[10px]">
                        {slug}
                        {slug !== "owner" && (
                          <button type="button" onClick={() => void revoke(s.id, slug)} title="Revoke role" className="text-destructive hover:opacity-75">
                            <Trash2 className="size-3" />
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* History */}
          <div className="rounded-2xl border border-border bg-card p-5 space-y-2">
            <h2 className="text-sm font-semibold text-foreground">Permission Change History</h2>
            {history.length === 0 ? (
              <p className="text-xs text-muted-foreground">No RBAC modifications recorded yet.</p>
            ) : (
              <div className="divide-y divide-border/50 text-xs">
                {history.slice(0, 15).map((h) => (
                  <div key={String(h.id)} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="font-mono text-[11px] text-foreground">{String(h.action)}</span>
                    <span className="text-muted-foreground">{String(h.actor_email ?? "system")}</span>
                    <span className="text-[11px] text-muted-foreground">{new Date(String(h.created_at)).toLocaleString("en-IN")}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}

export function AdminPerformanceView({
  onNotify,
}: {
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const [data, setData] = React.useState<Record<string, unknown> | null>(null)
  const [traces, setTraces] = React.useState<Array<Record<string, unknown>>>([])
  const [deployments, setDeployments] = React.useState<{ currentVersion: string; items: Array<Record<string, unknown>> } | null>(null)
  const [traceFilter, setTraceFilter] = React.useState("")
  const [loading, setLoading] = React.useState(true)

  const load = React.useCallback(async () => {
    setLoading(true)
    const [apmRes, trRes, depRes] = await Promise.all([
      apiJson<Record<string, unknown>>("/api/admin/apm"),
      apiJson<{ items: Array<Record<string, unknown>> }>(`/api/admin/traces${traceFilter.trim() ? `?traceId=${encodeURIComponent(traceFilter.trim())}` : ""}`),
      apiJson<{ currentVersion: string; items: Array<Record<string, unknown>> }>("/api/admin/deployments"),
    ])
    if (apmRes.ok) setData(apmRes.data)
    else onNotify("Could not load APM metrics.", true)
    if (trRes.ok) setTraces(trRes.data.items ?? [])
    if (depRes.ok) setDeployments(depRes.data)
    setLoading(false)
  }, [traceFilter, onNotify])

  React.useEffect(() => {
    void load()
  }, [load])

  const apm = (data?.apm ?? {}) as Record<string, unknown>
  const latency = (apm.latencyMs ?? {}) as Record<string, { count: number; p50: number; p90: number; p95: number; p99: number }>
  const runtime = (apm.runtime ?? {}) as Record<string, number>
  const cache = (data?.cache ?? {}) as Record<string, number | boolean | string>
  const alerts = (apm.alerts ?? []) as Array<{ level: string; metric: string; message: string }>
  const slowest = (apm.slowestEndpoints ?? []) as Array<Record<string, number | string>>
  const rateLimits = (data?.rateLimits ?? []) as Array<{ rule: string; hits: number; blocked: number; lastBlockedAt: string | null }>

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold text-foreground">
            <Activity className="size-5 text-silver" /> P95 Performance, Tracing &amp; Releases
          </h1>
          <p className="text-xs text-muted-foreground">
            Real-time measured latency histograms (zero fabricated data), Redis cache health, distributed traces, and release history.
          </p>
        </div>
        <button type="button" onClick={() => void load()} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-xs">
          <RefreshCw className="size-3.5" /> Refresh
        </button>
      </div>

      {alerts.length > 0 && (
        <div className="space-y-2">
          {alerts.map((a, i) => (
            <div key={i} className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
              <AlertTriangle className="size-4 shrink-0" />
              <span>{a.message}</span>
            </div>
          ))}
        </div>
      )}

      {loading && !data ? (
        <div className="h-56 animate-pulse rounded-2xl border border-border bg-card" />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: "Standard API P95", val: `${latency.api?.p95 ?? 0} ms`, sub: `P50 ${latency.api?.p50 ?? 0} · P99 ${latency.api?.p99 ?? 0} · Target <500ms` },
              { label: "Cached API P95", val: `${latency.cachedApi?.p95 ?? 0} ms`, sub: `Hit rate ${cache.hitRatePercent ?? 0}% · Target <150ms` },
              { label: "PostgreSQL P95", val: `${latency.db?.p95 ?? 0} ms`, sub: `Samples ${latency.db?.count ?? 0} · Target <100ms` },
              { label: "Error Rate / RPS", val: `${apm.errorRatePct ?? 0}%`, sub: `${apm.rps ?? 0} req/s · Lag ${runtime.eventLoopLagMs ?? 0} ms` },
            ].map((card) => (
              <div key={card.label} className="rounded-2xl border border-border bg-card p-4">
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{card.label}</p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-foreground">{card.val}</p>
                <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">{card.sub}</p>
              </div>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-3 text-xs">
            <div className="rounded-xl border border-border bg-card p-4">
              <p className="text-muted-foreground">Redis Cache</p>
              <p className="mt-1 font-semibold text-foreground">{cache.connected ? "Connected" : "Fallback mode"} · P95 {latency.redis?.p95 ?? 0} ms</p>
              <p className="text-[11px] text-muted-foreground">Hits {String(cache.hits ?? 0)} · Misses {String(cache.misses ?? 0)} · Stampedes coalesced {String(cache.stampedeCoalesced ?? 0)}</p>
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <p className="text-muted-foreground">Process Runtime</p>
              <p className="mt-1 font-semibold text-foreground">Heap {runtime.heapUsedMb ?? 0} MB · RSS {runtime.rssMb ?? 0} MB</p>
              <p className="text-[11px] text-muted-foreground">CPU load {runtime.cpuLoadPct ?? 0}% · System RAM {runtime.systemRamUsedPct ?? 0}%</p>
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <p className="text-muted-foreground">Active Release</p>
              <p className="mt-1 flex items-center gap-1.5 font-mono font-semibold text-foreground">
                <GitBranch className="size-3.5" /> {deployments?.currentVersion ?? "dev"}
              </p>
              <p className="text-[11px] text-muted-foreground">{deployments?.items.length ?? 0} tracked release(s)</p>
            </div>
          </div>

          {/* Slowest Endpoints */}
          <div className="overflow-x-auto rounded-2xl border border-border bg-card">
            <div className="border-b border-border px-4 py-3 text-sm font-semibold text-foreground">Slowest Endpoints (by P95)</div>
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead className="bg-surface-subtle text-[10px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5">Endpoint</th>
                  <th className="px-3 py-2.5 text-right">Count</th>
                  <th className="px-3 py-2.5 text-right">P50</th>
                  <th className="px-3 py-2.5 text-right">P95</th>
                  <th className="px-3 py-2.5 text-right">P99</th>
                  <th className="px-3 py-2.5 text-right">Errors</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50 tabular-nums">
                {slowest.length === 0 ? (
                  <tr><td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">No requests recorded in this process yet.</td></tr>
                ) : slowest.map((ep) => (
                  <tr key={String(ep.endpoint)}>
                    <td className="px-4 py-2 font-mono text-[11px] text-foreground">{String(ep.endpoint)}</td>
                    <td className="px-3 py-2 text-right">{ep.count}</td>
                    <td className="px-3 py-2 text-right">{ep.p50}ms</td>
                    <td className="px-3 py-2 text-right font-semibold">{ep.p95}ms</td>
                    <td className="px-3 py-2 text-right">{ep.p99}ms</td>
                    <td className="px-3 py-2 text-right">{ep.errors}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Rate Limit Abuse */}
          {rateLimits.length > 0 && (
            <div className="rounded-2xl border border-border bg-card p-4 space-y-2 text-xs">
              <h2 className="text-sm font-semibold text-foreground">Rate Limiter Activity</h2>
              <div className="grid gap-2 sm:grid-cols-3">
                {rateLimits.map((rl) => (
                  <div key={rl.rule} className="rounded-lg border border-border bg-background p-3">
                    <div className="font-mono text-[11px] text-foreground">{rl.rule}</div>
                    <div className="text-muted-foreground">Hits: {rl.hits} · Blocked (429): {rl.blocked}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Trace Explorer */}
          <div className="rounded-2xl border border-border bg-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">Distributed Request Traces</h2>
              <input
                value={traceFilter}
                onChange={(e) => setTraceFilter(e.target.value)}
                placeholder="Filter by traceId / correlationId…"
                className="h-8 w-64 rounded-lg border border-input bg-background px-3 text-xs font-mono"
              />
            </div>
            <div className="max-h-72 overflow-auto text-xs divide-y divide-border/50">
              {traces.slice(0, 30).map((t) => (
                <div key={String(t.spanId)} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="font-mono text-[11px] text-foreground">{String(t.kind)} · {String(t.name)}</span>
                  <span className="font-mono text-[10px] text-muted-foreground">{String(t.traceId).slice(0, 12)}…</span>
                  <span className={`font-mono tabular-nums ${t.status === "error" ? "text-destructive" : "text-emerald-400"}`}>{String(t.durationMs)}ms</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  )
}

export function AdminQueuesView({
  onNotify,
}: {
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const [data, setData] = React.useState<Record<string, unknown> | null>(null)
  const [loading, setLoading] = React.useState(true)

  const load = React.useCallback(async () => {
    setLoading(true)
    const res = await apiJson<Record<string, unknown>>("/api/admin/queues/overview")
    if (res.ok) setData(res.data)
    else onNotify("Failed to load queue overview.", true)
    setLoading(false)
  }, [onNotify])

  React.useEffect(() => {
    void load()
  }, [load])

  const retryJob = async (queue: "notifications" | "provisioning", id: string) => {
    const res = await apiJson(`/api/admin/queues/${queue}/${encodeURIComponent(id)}/retry`, { method: "POST" })
    if (res.ok) {
      onNotify("Job queued for retry.")
      void load()
    } else onNotify("Retry failed.", true)
  }

  const cancelJob = async (queue: "notifications" | "provisioning", id: string) => {
    const res = await apiJson(`/api/admin/queues/${queue}/${encodeURIComponent(id)}/cancel`, { method: "POST" })
    if (res.ok) {
      onNotify("Job cancelled.")
      void load()
    } else onNotify("Cancel failed.", true)
  }

  const resetBreaker = async (name: string) => {
    const res = await apiJson(`/api/admin/circuit-breakers/${encodeURIComponent(name)}/reset`, { method: "POST" })
    if (res.ok) {
      onNotify(`Circuit breaker "${name}" reset to closed.`)
      void load()
    } else onNotify("Could not reset circuit breaker.", true)
  }

  const queues = (data?.queues ?? {}) as Record<string, Record<string, number>>
  const breakers = (data?.circuitBreakers ?? []) as Array<{ name: string; state: string; recentFailures: number; totalRejected: number }>
  const dead = (data?.deadLetters ?? {}) as { notifications?: Array<Record<string, unknown>>; provisioning?: Array<Record<string, unknown>> }
  const locks = (data?.activeLocks ?? []) as Array<Record<string, unknown>>

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold text-foreground">
            <Activity className="size-5 text-silver" /> Background Queues &amp; Circuit Breakers
          </h1>
          <p className="text-xs text-muted-foreground">
            PostgreSQL transactional outbox queues, dead-letter recovery, distributed locks, and external dependency circuit breakers.
          </p>
        </div>
        <button type="button" onClick={() => void load()} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-xs">
          <RefreshCw className="size-3.5" /> Refresh
        </button>
      </div>

      {loading && !data ? (
        <div className="h-48 animate-pulse rounded-2xl border border-border bg-card" />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <div className="rounded-2xl border border-border bg-card p-4">
              <p className="text-muted-foreground">Notification Queue</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-foreground">
                Pending {queues.notifications?.pending ?? 0} · Sent {queues.notifications?.sent ?? 0}
              </p>
              <p className="text-[11px] text-muted-foreground">Failed {queues.notifications?.failed ?? 0} · Dead {queues.notifications?.dead_letter ?? 0}</p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-4">
              <p className="text-muted-foreground">Provisioning Queue</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-foreground">
                Pending {queues.provisioning?.pending ?? 0} · Active {queues.provisioning?.completed ?? 0}
              </p>
              <p className="text-[11px] text-muted-foreground">Failed {queues.provisioning?.failed ?? 0} · Dead {queues.provisioning?.dead_letter ?? 0}</p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-4">
              <p className="text-muted-foreground">Instance Mode</p>
              <p className="mt-1 font-mono text-sm font-semibold text-foreground">{String(data?.instanceId ?? "node").slice(0, 22)}</p>
              <p className="text-[11px] text-emerald-400">Stateless-ready</p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-4">
              <p className="text-muted-foreground">Active Distributed Locks</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-foreground">{locks.length}</p>
              <p className="text-[11px] text-muted-foreground">Single-leader cron protection</p>
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-card p-4 space-y-3">
            <h2 className="text-sm font-semibold text-foreground">Dependency Circuit Breakers</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 text-xs">
              {breakers.map((b) => (
                <div key={b.name} className="flex items-center justify-between gap-2 rounded-xl border border-border bg-background p-3">
                  <div>
                    <div className="font-mono font-semibold text-foreground">{b.name}</div>
                    <div className="text-[11px] text-muted-foreground">Failures: {b.recentFailures} · Rejected: {b.totalRejected}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      b.state === "closed" ? "bg-emerald-500/15 text-emerald-400" : b.state === "half_open" ? "bg-amber-500/15 text-amber-400" : "bg-destructive/15 text-destructive"
                    }`}>
                      {b.state}
                    </span>
                    {b.state !== "closed" && (
                      <button type="button" onClick={() => void resetBreaker(b.name)} className="rounded border border-border px-2 py-0.5 text-[10px]">
                        Reset
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-card p-4 space-y-3 text-xs">
            <h2 className="text-sm font-semibold text-foreground">Failed &amp; Dead-Letter Jobs</h2>
            {(dead.notifications?.length ?? 0) === 0 && (dead.provisioning?.length ?? 0) === 0 ? (
              <p className="text-muted-foreground">Zero failed or dead-letter jobs. All durable queues are clear.</p>
            ) : (
              <div className="divide-y divide-border/50">
                {(dead.provisioning ?? []).map((j) => (
                  <div key={String(j.id)} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <span className="font-mono text-[11px] text-foreground">provisioning · {String(j.plan_id ?? j.id)} ({String(j.status)})</span>
                    <div className="flex gap-1.5">
                      <button type="button" onClick={() => void retryJob("provisioning", String(j.id))} className="rounded border border-border px-2.5 py-1">Retry</button>
                      <button type="button" onClick={() => void cancelJob("provisioning", String(j.id))} className="rounded border border-destructive/40 px-2.5 py-1 text-destructive">Cancel</button>
                    </div>
                  </div>
                ))}
                {(dead.notifications ?? []).map((j) => (
                  <div key={String(j.id)} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <span className="font-mono text-[11px] text-foreground">notification · {String(j.event_type)} ({String(j.channel)})</span>
                    <div className="flex gap-1.5">
                      <button type="button" onClick={() => void retryJob("notifications", String(j.id))} className="rounded border border-border px-2.5 py-1">Retry</button>
                      <button type="button" onClick={() => void cancelJob("notifications", String(j.id))} className="rounded border border-destructive/40 px-2.5 py-1 text-destructive">Cancel</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
