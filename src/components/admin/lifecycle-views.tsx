import { Clock, Lock, Pause, Play, RefreshCw, Search, ShieldAlert, Unlock, Wallet } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"

function inr(paise: unknown): string {
  const n = Number(paise ?? 0)
  return `₹${(n / 100).toLocaleString("en-IN", { minimumFractionDigits: n % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`
}

function fmtIst(val: unknown): string {
  if (!val) return "—"
  try {
    return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(String(val)))
  } catch {
    return String(val)
  }
}

function pill(status: unknown): string {
  const s = String(status ?? "").toLowerCase()
  if (["active", "paid", "completed", "ok", "healthy"].includes(s)) return "border-success/35 bg-success/10 text-success"
  if (["pending", "awaiting_payment", "expiring_soon", "grace_period", "unbilled", "queued"].includes(s)) return "border-warning/35 bg-warning/10 text-warning"
  return "border-destructive/35 bg-destructive/10 text-destructive"
}

export function AdminWalletView({ onNotify }: { onNotify: (msg: string, isErr?: boolean) => void }) {
  const [q, setQ] = React.useState("")
  const [customers, setCustomers] = React.useState<Array<Record<string, unknown>>>([])
  const [txs, setTxs] = React.useState<Array<Record<string, unknown>>>([])
  const [minInr, setMinInr] = React.useState("50")
  const [maxInr, setMaxInr] = React.useState("50000")
  const [target, setTarget] = React.useState<Record<string, unknown> | null>(null)
  const [direction, setDirection] = React.useState<"credit" | "debit">("credit")
  const [kind, setKind] = React.useState<"credit" | "promo_credit" | "refund" | "adjustment">("promo_credit")
  const [amountInr, setAmountInr] = React.useState("100")
  const [reason, setReason] = React.useState("")

  const load = React.useCallback(async () => {
    const r = await apiJson<{
      settings: { minDepositPaise: number; maxDepositPaise: number }
      customers: Array<Record<string, unknown>>
      transactions: Array<Record<string, unknown>>
    }>(`/api/admin/wallet?q=${encodeURIComponent(q)}`)
    if (r.ok) {
      setCustomers(r.data.customers ?? [])
      setTxs(r.data.transactions ?? [])
      setMinInr(String(Math.round(r.data.settings.minDepositPaise / 100)))
      setMaxInr(String(Math.round(r.data.settings.maxDepositPaise / 100)))
    }
  }, [q])

  React.useEffect(() => { void load() }, [load])

  const saveLimits = async (e: React.FormEvent) => {
    e.preventDefault()
    const r = await apiJson("/api/admin/wallet/settings", {
      method: "PUT",
      body: JSON.stringify({
        minDepositPaise: Math.round(Number(minInr) * 100),
        maxDepositPaise: Math.round(Number(maxInr) * 100),
      }),
    })
    if (r.ok) onNotify("Deposit limits saved.")
    else onNotify(String((r.data as { error?: string })?.error ?? "Failed to save limits."), true)
  }

  const submitAdjust = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!target) return
    const r = await apiJson(`/api/admin/wallet/${encodeURIComponent(String(target.id))}/adjust`, {
      method: "POST",
      body: JSON.stringify({
        direction,
        kind: direction === "credit" ? kind : "adjustment",
        amountPaise: Math.round(Number(amountInr) * 100),
        reason,
      }),
    })
    if (r.ok) {
      onNotify(`Wallet ${direction} recorded.`)
      setTarget(null)
      setReason("")
      await load()
    } else {
      onNotify(String((r.data as { error?: string })?.error ?? "Adjustment failed."), true)
    }
  }

  const toggleFreeze = async (user: Record<string, unknown>) => {
    const freeze = !user.frozen
    const r = await apiJson(`/api/admin/wallet/${encodeURIComponent(String(user.id))}/freeze`, {
      method: "POST",
      body: JSON.stringify({ frozen: freeze, reason: freeze ? "Owner administrative freeze" : "Owner unfroze wallet" }),
    })
    if (r.ok) {
      onNotify(freeze ? "Wallet frozen." : "Wallet unfrozen.")
      await load()
    } else onNotify("Action failed.", true)
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-foreground flex items-center gap-2"><Wallet className="size-4" /> Wallet Management</h1>
          <p className="text-xs text-muted-foreground">Manage customer INR balances, promo credits, freezes, deposit limits, and audit ledger.</p>
        </div>
        <div className="flex gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search customers…" className="h-9 rounded-xl border border-input bg-card pl-8 pr-3 text-xs" />
          </div>
          <button type="button" onClick={() => void load()} className="inline-flex h-9 items-center gap-1 rounded-xl border border-border bg-card px-3 text-xs"><RefreshCw className="size-3.5" /> Refresh</button>
        </div>
      </div>

      <form onSubmit={saveLimits} className="flex flex-wrap items-end gap-3 rounded-2xl border border-border bg-card p-4 text-xs">
        <div>
          <label className="block text-[10px] uppercase tracking-wider text-muted-foreground">Min Deposit (₹)</label>
          <input type="number" value={minInr} onChange={(e) => setMinInr(e.target.value)} className="mt-1 h-9 w-32 rounded-xl border border-input bg-background px-3 text-xs" />
        </div>
        <div>
          <label className="block text-[10px] uppercase tracking-wider text-muted-foreground">Max Deposit (₹)</label>
          <input type="number" value={maxInr} onChange={(e) => setMaxInr(e.target.value)} className="mt-1 h-9 w-36 rounded-xl border border-input bg-background px-3 text-xs" />
        </div>
        <button type="submit" className="h-9 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground">Save Deposit Limits</button>
      </form>

      {target && (
        <form onSubmit={submitAdjust} className="rounded-2xl border border-silver/40 bg-card p-5 space-y-3 text-xs">
          <h2 className="text-sm font-semibold text-foreground">Adjust Wallet — {String(target.email)}</h2>
          <div className="grid gap-3 md:grid-cols-4">
            <select value={direction} onChange={(e) => setDirection(e.target.value as "credit" | "debit")} className="h-9 rounded-xl border border-input bg-background px-3">
              <option value="credit">Add Credit</option>
              <option value="debit">Deduct Funds</option>
            </select>
            <select value={kind} disabled={direction === "debit"} onChange={(e) => setKind(e.target.value as typeof kind)} className="h-9 rounded-xl border border-input bg-background px-3 disabled:opacity-50">
              <option value="promo_credit">Promotional Credit</option>
              <option value="refund">Refund Credit</option>
              <option value="credit">Manual Credit</option>
              <option value="adjustment">Adjustment</option>
            </select>
            <input type="number" step="0.01" min="0.01" value={amountInr} onChange={(e) => setAmountInr(e.target.value)} placeholder="Amount (₹)" required className="h-9 rounded-xl border border-input bg-background px-3" />
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Mandatory reason…" required minLength={4} className="h-9 rounded-xl border border-input bg-background px-3" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setTarget(null)} className="h-8 rounded-lg border border-border px-3">Cancel</button>
            <button type="submit" className="h-8 rounded-lg bg-primary px-4 font-semibold text-primary-foreground">Record Ledger Entry</button>
          </div>
        </form>
      )}

      <div className="rounded-2xl border border-border bg-card p-5 overflow-x-auto">
        <table className="w-full min-w-[680px] text-left text-xs">
          <thead>
            <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
              <th className="py-2 pr-3">Customer</th><th className="py-2 pr-3">Balance</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {customers.map((c) => (
              <tr key={String(c.id)}>
                <td className="py-2.5 pr-3"><p className="font-medium text-foreground">{String(c.name || "Customer")}</p><p className="text-[11px] text-muted-foreground">{String(c.email)}</p></td>
                <td className="py-2.5 pr-3 font-mono font-semibold">{inr(c.balance_paise)}</td>
                <td className="py-2.5 pr-3"><span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase ${c.frozen ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-success/35 bg-success/10 text-success"}`}>{c.frozen ? "Frozen" : "Active"}</span></td>
                <td className="py-2.5 pr-3 flex flex-wrap gap-1.5">
                  <button type="button" onClick={() => setTarget(c)} className="rounded-lg border border-border px-2.5 py-1 text-[11px]">Adjust</button>
                  <button type="button" onClick={() => void toggleFreeze(c)} className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px]">
                    {c.frozen ? <><Unlock className="size-3" /> Unfreeze</> : <><Lock className="size-3" /> Freeze</>}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
        <h2 className="text-sm font-semibold text-foreground">Recent Wallet Ledger ({txs.length})</h2>
        {txs.length === 0 ? <p className="py-4 text-xs text-muted-foreground">No wallet transactions recorded yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead><tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground"><th className="py-2 pr-3">Time</th><th className="py-2 pr-3">Customer</th><th className="py-2 pr-3">Kind</th><th className="py-2 pr-3">Description</th><th className="py-2 pr-3 text-right">Amount</th><th className="py-2 pr-3">Actor</th></tr></thead>
              <tbody className="divide-y divide-border">
                {txs.map((t) => {
                  const amt = Number(t.amount_paise)
                  return (
                    <tr key={String(t.id)}>
                      <td className="py-2 pr-3 text-[11px] text-muted-foreground">{fmtIst(t.created_at)}</td>
                      <td className="py-2 pr-3">{String(t.customer_email)}</td>
                      <td className="py-2 pr-3 font-mono text-[10px] uppercase">{String(t.kind)}</td>
                      <td className="py-2 pr-3">{String(t.description)}</td>
                      <td className={`py-2 pr-3 text-right font-mono font-semibold ${amt >= 0 ? "text-success" : "text-destructive"}`}>{amt >= 0 ? "+" : "-"}{inr(Math.abs(amt))}</td>
                      <td className="py-2 pr-3 text-[11px] text-muted-foreground">{String(t.actor_email ?? "system")}</td>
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

export function AdminLifecycleSectionView({
  mode,
  onNotify,
}: {
  mode: "subscriptions" | "renewals" | "expiring" | "suspended" | "hourly" | "jobs"
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const [data, setData] = React.useState<Record<string, unknown> | null>(null)
  const [extendId, setExtendId] = React.useState<string | null>(null)
  const [extendHours, setExtendHours] = React.useState("24")
  const [extendReason, setExtendReason] = React.useState("")

  const load = React.useCallback(async () => {
    const r = await apiJson<Record<string, unknown>>("/api/admin/lifecycle/overview")
    if (r.ok) setData(r.data)
  }, [])

  React.useEffect(() => { void load() }, [load])

  const togglePause = async () => {
    const paused = Boolean((data?.settings as { automationPaused?: boolean })?.automationPaused)
    const r = await apiJson("/api/admin/lifecycle/pause", { method: "PUT", body: JSON.stringify({ paused: !paused }) })
    if (r.ok) { onNotify(!paused ? "Automation paused." : "Automation resumed."); await load() }
  }

  const extendService = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!extendId) return
    const r = await apiJson(`/api/admin/lifecycle/services/${encodeURIComponent(extendId)}/extend`, {
      method: "POST",
      body: JSON.stringify({ hours: Number(extendHours), reason: extendReason }),
    })
    if (r.ok) { onNotify("Expiration extended."); setExtendId(null); setExtendReason(""); await load() }
    else onNotify("Could not extend service.", true)
  }

  const retryJob = async (id: string) => {
    const r = await apiJson(`/api/admin/automation-center/jobs/${encodeURIComponent(id)}/retry`, { method: "POST" })
    if (r.ok) { onNotify("Job re-queued."); await load() }
  }

  if (!data) return <div className="h-48 animate-pulse rounded-2xl border border-border bg-card" />
  const m = (data.metrics as Record<string, number>) ?? {}
  const paused = Boolean((data.settings as { automationPaused?: boolean })?.automationPaused)
  const titles = {
    subscriptions: "Active Subscriptions",
    renewals: "Renewal Invoices & History",
    expiring: "Expiring Services",
    suspended: "Suspended Services & Retention",
    hourly: "Hourly Testing Lab Monitor",
    jobs: "Background Jobs & Worker Health",
  }

  const rows =
    mode === "subscriptions" ? ((data.subscriptions as Array<Record<string, unknown>>) ?? [])
    : mode === "renewals" ? ((data.renewals as Array<Record<string, unknown>>) ?? [])
    : mode === "expiring" ? ((data.expiring as Array<Record<string, unknown>>) ?? [])
    : mode === "suspended" ? ((data.suspended as Array<Record<string, unknown>>) ?? [])
    : mode === "hourly" ? ((data.hourlyLabs as Array<Record<string, unknown>>) ?? [])
    : ((data.jobs as Array<Record<string, unknown>>) ?? [])

  const workers = (data.workers as Array<Record<string, unknown>>) ?? []

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-foreground">{titles[mode]}</h1>
          <p className="text-xs text-muted-foreground">Live lifecycle telemetry (Asia/Kolkata display, UTC authoritative).</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => void togglePause()} className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold ${paused ? "border-warning/40 bg-warning/10 text-warning" : "border-border bg-card text-foreground"}`}>
            {paused ? <><Play className="size-3.5" /> Resume Automation</> : <><Pause className="size-3.5" /> Pause Automation</>}
          </button>
          <button type="button" onClick={() => void load()} className="inline-flex h-9 items-center gap-1 rounded-xl border border-border bg-card px-3 text-xs"><RefreshCw className="size-3.5" /> Refresh</button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ["Monthly Recurring Revenue", inr(m.mrrPaise)],
          ["Outstanding Renewals", inr(m.outstandingPaise)],
          ["Successful / Failed Renewals", `${m.successfulRenewals ?? 0} / ${m.failedRenewals ?? 0}`],
          ["Active / Expiring / Suspended", `${m.activeSubscriptions ?? 0} / ${m.expiringCount ?? 0} / ${m.suspendedCount ?? 0}`],
        ].map(([label, val]) => (
          <div key={String(label)} className="rounded-2xl border border-border bg-card p-4">
            <p className="text-[11px] text-muted-foreground">{String(label)}</p>
            <p className="mt-1 text-xl font-semibold text-foreground">{String(val)}</p>
          </div>
        ))}
      </div>

      {paused && (
        <div className="flex items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 px-4 py-2.5 text-xs text-warning">
          <ShieldAlert className="size-4" /> Automation is currently paused. Renewals and auto-suspensions will not run until resumed.
        </div>
      )}

      {extendId && (
        <form onSubmit={extendService} className="rounded-2xl border border-silver/40 bg-card p-4 flex flex-wrap items-end gap-3 text-xs">
          <div><label className="block text-[10px] uppercase text-muted-foreground">Extend Hours</label><input type="number" min="1" max="8760" value={extendHours} onChange={(e) => setExtendHours(e.target.value)} className="mt-1 h-9 w-28 rounded-xl border border-input bg-background px-3" /></div>
          <div className="flex-1 min-w-[200px]"><label className="block text-[10px] uppercase text-muted-foreground">Mandatory Reason</label><input required minLength={3} value={extendReason} onChange={(e) => setExtendReason(e.target.value)} placeholder="Customer courtesy extension…" className="mt-1 h-9 w-full rounded-xl border border-input bg-background px-3" /></div>
          <button type="button" onClick={() => setExtendId(null)} className="h-9 rounded-xl border border-border px-3">Cancel</button>
          <button type="submit" className="h-9 rounded-xl bg-primary px-4 font-semibold text-primary-foreground">Apply Extension</button>
        </form>
      )}

      {mode === "jobs" && workers.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {workers.map((w) => (
            <div key={String(w.worker_name)} className="rounded-2xl border border-border bg-card p-4 text-xs">
              <div className="flex items-center justify-between gap-2">
                <strong className="font-mono">{String(w.worker_name)}</strong>
                <span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase ${w.last_error ? pill("failed") : pill("ok")}`}>{w.last_error ? "Error" : "Healthy"}</span>
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Last run: {fmtIst(w.last_run_at)}</p>
              <p className="text-[11px] text-muted-foreground">Processed: {String(w.items_processed_total ?? 0)}</p>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-2xl border border-border bg-card p-5 overflow-x-auto">
        {rows.length === 0 ? (
          <p className="py-8 text-center text-xs text-muted-foreground flex items-center justify-center gap-1.5"><Clock className="size-3.5" /> No records in this queue.</p>
        ) : (
          <table className="w-full min-w-[740px] text-left text-xs">
            <thead>
              <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                <th className="py-2 pr-3">{mode === "jobs" ? "Job" : mode === "renewals" ? "Invoice" : "Service"}</th>
                <th className="py-2 pr-3">{mode === "jobs" ? "Plan" : "Owner"}</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">{mode === "jobs" ? "Attempts" : mode === "renewals" ? "Amount / Due" : "Renewal / Expiry (IST)"}</th>
                <th className="py-2 pr-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => (
                <tr key={String(r.id)}>
                  <td className="py-2.5 pr-3 font-medium text-foreground">{String(r.service_name ?? r.invoice_number ?? r.external_id ?? r.id)}</td>
                  <td className="py-2.5 pr-3 text-muted-foreground">{String(r.owner_email ?? r.plan_id ?? "—")}</td>
                  <td className="py-2.5 pr-3"><span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase ${pill(r.status)}`}>{String(r.status)}</span></td>
                  <td className="py-2.5 pr-3 font-mono text-[11px]">
                    {mode === "jobs" ? String(r.attempts ?? 0) : mode === "renewals" ? `${inr(r.amount_due_paise)} · ${fmtIst(r.due_at)}` : fmtIst(r.expires_at ?? r.renewal_at)}
                  </td>
                  <td className="py-2.5 pr-3">
                    {mode === "jobs" && ["failed", "needs_capacity"].includes(String(r.status)) ? (
                      <button type="button" onClick={() => void retryJob(String(r.id))} className="rounded-lg border border-border px-2.5 py-1 text-[11px]">Retry</button>
                    ) : mode !== "renewals" && mode !== "jobs" ? (
                      <button type="button" onClick={() => setExtendId(String(r.id))} className="rounded-lg border border-border px-2.5 py-1 text-[11px]">Extend</button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
