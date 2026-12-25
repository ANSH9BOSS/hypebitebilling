import { BarChart3, BookOpen, Check, Download, Gift, Plus, RefreshCw, ShieldAlert, Wrench, X } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"

function inr(paise: unknown): string {
  const n = Number(paise ?? 0)
  return `₹${(n / 100).toLocaleString("en-IN", { minimumFractionDigits: n % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`
}

export function AdminAdvancedAnalyticsView({ onNotify }: { onNotify: (msg: string, isErr?: boolean) => void }) {
  const [days, setDays] = React.useState(30)
  const [data, setData] = React.useState<{
    financial: Record<string, number | boolean>
    customers: Record<string, number>
    hosting: { activeServices: number; suspendedServices: number; expiredServices: number; topPlans: Array<Record<string, unknown>>; byCategory: Array<Record<string, unknown>> }
  } | null>(null)
  const [expenses, setExpenses] = React.useState<Array<Record<string, unknown>>>([])
  const [expForm, setExpForm] = React.useState({ category: "Infrastructure", title: "", amountInr: "", recurring: true, billingCycle: "monthly" })

  const load = React.useCallback(async () => {
    const [aRes, eRes] = await Promise.all([
      apiJson<NonNullable<typeof data>>(`/api/admin/analytics/full?days=${days}`),
      apiJson<{ items: Array<Record<string, unknown>> }>("/api/admin/expenses"),
    ])
    if (aRes.ok) setData(aRes.data)
    if (eRes.ok) setExpenses(eRes.data.items ?? [])
  }, [days])

  React.useEffect(() => { void load() }, [load])

  const addExpense = async (e: React.FormEvent) => {
    e.preventDefault()
    const r = await apiJson("/api/admin/expenses", {
      method: "POST",
      body: JSON.stringify({
        category: expForm.category,
        title: expForm.title,
        amountPaise: Math.round(Number(expForm.amountInr) * 100),
        recurring: expForm.recurring,
        billingCycle: expForm.billingCycle,
      }),
    })
    if (r.ok) { onNotify("Expense recorded."); setExpForm((p) => ({ ...p, title: "", amountInr: "" })); await load() }
    else onNotify("Failed to add expense.", true)
  }

  if (!data) return <div className="h-48 animate-pulse rounded-2xl border border-border bg-card" />
  const f = data.financial
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold text-foreground flex items-center gap-2"><BarChart3 className="size-4" /> Advanced Analytics</h1>
          <p className="text-xs text-muted-foreground">Authoritative INR calculations directly from PostgreSQL invoices, services, and operating expenses.</p>
        </div>
        <div className="flex gap-2">
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="h-9 rounded-xl border border-input bg-card px-3 text-xs">
            <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={365}>Last 1 year</option>
          </select>
          <a href="/api/admin/analytics/export.csv" className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-xs"><Download className="size-3.5" /> CSV</a>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ["Gross Revenue", inr(f.grossRevenuePaise)],
          ["Net Revenue", inr(f.netRevenuePaise)],
          ["Operating Expenses", inr(f.expensesPaise)],
          ["Profit / Margin", `${inr(f.profitPaise)} (${f.profitMarginPct}%)`],
          ["MRR (actual)", inr(f.mrrPaise)],
          ["ARR (estimate)", inr(f.arrPaise)],
          ["ARPU", inr(f.arpuPaise)],
          ["Outstanding Invoices", inr(f.outstandingPaise)],
        ].map(([lbl, val]) => (
          <div key={String(lbl)} className="rounded-2xl border border-border bg-card p-4">
            <p className="text-[11px] text-muted-foreground">{String(lbl)}</p>
            <p className="mt-1 text-xl font-semibold text-foreground">{String(val)}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card p-5 space-y-2.5 text-xs">
          <h2 className="text-sm font-semibold">Revenue by Category</h2>
          {data.hosting.byCategory.length === 0 ? <p className="text-muted-foreground">No paid invoices yet.</p> : data.hosting.byCategory.map((c) => (
            <div key={String(c.category)} className="flex justify-between rounded-lg border border-border bg-background px-3 py-2">
              <span className="uppercase">{String(c.category)} ({String(c.sales)})</span>
              <span className="font-mono font-semibold">{inr(c.revenue_paise)}</span>
            </div>
          ))}
        </div>
        <div className="rounded-2xl border border-border bg-card p-5 space-y-2.5 text-xs">
          <h2 className="text-sm font-semibold">Customers &amp; Hosting</h2>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-lg border border-border bg-background p-3"><p className="text-muted-foreground">Total Customers</p><p className="text-lg font-semibold">{data.customers.total}</p></div>
            <div className="rounded-lg border border-border bg-background p-3"><p className="text-muted-foreground">New ({days}d)</p><p className="text-lg font-semibold">{data.customers.newInPeriod}</p></div>
            <div className="rounded-lg border border-border bg-background p-3"><p className="text-muted-foreground">Returning</p><p className="text-lg font-semibold">{data.customers.returning}</p></div>
            <div className="rounded-lg border border-border bg-background p-3"><p className="text-muted-foreground">Active / Susp</p><p className="text-lg font-semibold">{data.hosting.activeServices} / {data.hosting.suspendedServices}</p></div>
          </div>
        </div>
      </div>

      <form onSubmit={addExpense} className="rounded-2xl border border-border bg-card p-5 space-y-3 text-xs">
        <h2 className="text-sm font-semibold flex items-center gap-2"><Plus className="size-4" /> Record Operating Expense</h2>
        <div className="grid gap-3 md:grid-cols-5">
          <input value={expForm.category} onChange={(e) => setExpForm((p) => ({ ...p, category: e.target.value }))} placeholder="Category" className="h-9 rounded-xl border border-input bg-background px-3" />
          <input required value={expForm.title} onChange={(e) => setExpForm((p) => ({ ...p, title: e.target.value }))} placeholder="Description (e.g. Delhi node)" className="h-9 rounded-xl border border-input bg-background px-3 md:col-span-2" />
          <input required type="number" step="0.01" min="0" value={expForm.amountInr} onChange={(e) => setExpForm((p) => ({ ...p, amountInr: e.target.value }))} placeholder="Amount (₹)" className="h-9 rounded-xl border border-input bg-background px-3" />
          <button type="submit" className="h-9 rounded-xl bg-primary font-semibold text-primary-foreground">Add Expense</button>
        </div>
        {expenses.length > 0 && (
          <div className="border-t border-border pt-3 space-y-1.5">
            {expenses.slice(0, 8).map((ex) => (
              <div key={String(ex.id)} className="flex justify-between">
                <span>{String(ex.category)} — {String(ex.title)}</span>
                <span className="font-mono">{inr(ex.amount_paise)}</span>
              </div>
            ))}
          </div>
        )}
      </form>
    </div>
  )
}

export function AdminMaintenanceView({ onNotify }: { onNotify: (msg: string, isErr?: boolean) => void }) {
  const [state, setState] = React.useState({ globalEnabled: false, title: "Scheduled Maintenance", message: "HypeBite is performing brief maintenance.", staffBypassEnabled: true })
  const [windows, setWindows] = React.useState<Array<Record<string, unknown>>>([])

  const load = React.useCallback(async () => {
    const r = await apiJson<{ state: Record<string, unknown> | null; windows: Array<Record<string, unknown>> }>("/api/admin/maintenance")
    if (r.ok) {
      if (r.data.state) {
        setState({
          globalEnabled: Boolean(r.data.state.global_enabled),
          title: String(r.data.state.title ?? "Scheduled Maintenance"),
          message: String(r.data.state.message ?? ""),
          staffBypassEnabled: r.data.state.staff_bypass_enabled !== false,
        })
      }
      setWindows(r.data.windows ?? [])
    }
  }, [])

  React.useEffect(() => { void load() }, [load])

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    const r = await apiJson("/api/admin/maintenance/state", { method: "PUT", body: JSON.stringify(state) })
    if (r.ok) { onNotify("Maintenance settings updated."); await load() }
    else onNotify("Failed to update maintenance settings.", true)
  }

  return (
    <div className="space-y-5">
      <h1 className="text-lg font-semibold text-foreground flex items-center gap-2"><Wrench className="size-4" /> Maintenance Mode</h1>
      <form onSubmit={save} className="rounded-2xl border border-border bg-card p-5 space-y-3 text-xs">
        <label className="flex items-center gap-2 font-semibold text-foreground">
          <input type="checkbox" checked={state.globalEnabled} onChange={(e) => setState((p) => ({ ...p, globalEnabled: e.target.checked }))} />
          Enable Global Maintenance Banner (webhooks, renewals, and background workers continue safely)
        </label>
        <input value={state.title} onChange={(e) => setState((p) => ({ ...p, title: e.target.value }))} className="h-9 w-full rounded-xl border border-input bg-background px-3" />
        <textarea value={state.message} onChange={(e) => setState((p) => ({ ...p, message: e.target.value }))} rows={3} className="w-full rounded-xl border border-input bg-background p-3" />
        <button type="submit" className="h-9 rounded-xl bg-primary px-4 font-semibold text-primary-foreground">Save Maintenance Mode</button>
      </form>
      <div className="rounded-2xl border border-border bg-card p-5 text-xs space-y-2">
        <h2 className="text-sm font-semibold">Scheduled Windows ({windows.length})</h2>
        {windows.length === 0 ? <p className="text-muted-foreground">No scheduled maintenance windows.</p> : windows.map((w) => (
          <div key={String(w.id)} className="flex justify-between rounded-lg border border-border bg-background px-3 py-2">
            <span>{String(w.title)} ({String(w.location)})</span><span className="uppercase font-mono text-[10px]">{String(w.status)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function AdminSlaView({ onNotify }: { onNotify: (msg: string, isErr?: boolean) => void }) {
  const [settings, setSettings] = React.useState<{ auto_payout_enabled: boolean; target_uptime_pct: number; max_credit_pct: number; compensation_method: string } | null>(null)
  const [claims, setClaims] = React.useState<Array<Record<string, unknown>>>([])

  const load = React.useCallback(async () => {
    const r = await apiJson<{ settings: typeof settings; claims: Array<Record<string, unknown>> }>("/api/admin/sla")
    if (r.ok) { setSettings(r.data.settings); setClaims(r.data.claims ?? []) }
  }, [])

  React.useEffect(() => { void load() }, [load])

  const actClaim = async (id: string, act: "approve" | "reject") => {
    const r = await apiJson(`/api/admin/sla/claims/${encodeURIComponent(id)}/${act}`, { method: "POST" })
    if (r.ok) { onNotify(`Claim ${act}d.`); await load() }
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold text-foreground flex items-center gap-2"><ShieldAlert className="size-4" /> SLA Compensation</h1>
        <button type="button" onClick={() => void load()} className="inline-flex h-9 items-center gap-1 rounded-xl border border-border bg-card px-3 text-xs"><RefreshCw className="size-3.5" /> Refresh</button>
      </div>
      <div className="rounded-2xl border border-warning/40 bg-warning/5 p-4 text-xs text-warning">
        Automatic SLA payouts are <strong>{settings?.auto_payout_enabled ? "ENABLED" : "OFF (approval required)"}</strong>. Proposed tiers: 99.9%+ = 0%, 99%–99.9% = 5%, 98%–99% = 10%, 95%–98% = 20%, &lt;95% = 30%.
      </div>
      <div className="rounded-2xl border border-border bg-card p-5 text-xs space-y-2">
        <h2 className="text-sm font-semibold">Compensation Claims ({claims.length})</h2>
        {claims.length === 0 ? <p className="text-muted-foreground">No SLA compensation claims pending.</p> : claims.map((c) => (
          <div key={String(c.id)} className="flex flex-wrap justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2">
            <span>{String(c.service_name)} · {String(c.uptime_pct)}% uptime · {inr(c.credit_paise)}</span>
            <div className="flex gap-1.5">
              <button type="button" onClick={() => void actClaim(String(c.id), "approve")} className="rounded border border-success/40 px-2 py-0.5 text-success"><Check className="inline size-3" /> Approve</button>
              <button type="button" onClick={() => void actClaim(String(c.id), "reject")} className="rounded border border-destructive/40 px-2 py-0.5 text-destructive"><X className="inline size-3" /> Reject</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function AdminKbView({ onNotify }: { onNotify: (msg: string, isErr?: boolean) => void }) {
  const [articles, setArticles] = React.useState<Array<Record<string, unknown>>>([])
  const [cats, setCats] = React.useState<Array<Record<string, unknown>>>([])
  const [form, setForm] = React.useState({ slug: "", categorySlug: "getting-started", title: "", summary: "", contentMd: "" })

  const load = React.useCallback(async () => {
    const r = await apiJson<{ categories: Array<Record<string, unknown>>; articles: Array<Record<string, unknown>> }>("/api/admin/kb")
    if (r.ok) { setCats(r.data.categories ?? []); setArticles(r.data.articles ?? []) }
  }, [])

  React.useEffect(() => { void load() }, [load])

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    const r = await apiJson("/api/admin/kb/articles", { method: "POST", body: JSON.stringify({ ...form, status: "published" }) })
    if (r.ok) { onNotify("Article published."); setForm({ slug: "", categorySlug: "getting-started", title: "", summary: "", contentMd: "" }); await load() }
    else onNotify(String((r.data as { error?: string })?.error ?? "Could not publish article."), true)
  }

  return (
    <div className="space-y-5">
      <h1 className="text-lg font-semibold text-foreground flex items-center gap-2"><BookOpen className="size-4" /> Knowledge Base ({articles.length} articles)</h1>
      <form onSubmit={save} className="rounded-2xl border border-border bg-card p-5 space-y-3 text-xs">
        <div className="grid gap-3 md:grid-cols-3">
          <input required placeholder="Slug (e.g. setup-paper)" value={form.slug} onChange={(e) => setForm((p) => ({ ...p, slug: e.target.value }))} className="h-9 rounded-xl border border-input bg-background px-3" />
          <input required placeholder="Article Title" value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} className="h-9 rounded-xl border border-input bg-background px-3" />
          <select value={form.categorySlug} onChange={(e) => setForm((p) => ({ ...p, categorySlug: e.target.value }))} className="h-9 rounded-xl border border-input bg-background px-3">
            {cats.map((c) => <option key={String(c.slug)} value={String(c.slug)}>{String(c.name)}</option>)}
          </select>
        </div>
        <input placeholder="Short summary" value={form.summary} onChange={(e) => setForm((p) => ({ ...p, summary: e.target.value }))} className="h-9 w-full rounded-xl border border-input bg-background px-3" />
        <textarea required rows={4} placeholder="Markdown article body…" value={form.contentMd} onChange={(e) => setForm((p) => ({ ...p, contentMd: e.target.value }))} className="w-full rounded-xl border border-input bg-background p-3" />
        <button type="submit" className="h-9 rounded-xl bg-primary px-4 font-semibold text-primary-foreground">Publish Article</button>
      </form>
      <div className="rounded-2xl border border-border bg-card p-5 space-y-2 text-xs">
        {articles.map((a) => (
          <div key={String(a.id)} className="flex justify-between rounded-lg border border-border bg-background px-3 py-2">
            <span><strong>{String(a.title)}</strong> <span className="text-muted-foreground">({String(a.category_slug)})</span></span>
            <span className="font-mono text-muted-foreground">{String(a.views)} views · {String(a.status)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function AdminReferralsView({ onNotify }: { onNotify: (msg: string, isErr?: boolean) => void }) {
  const [data, setData] = React.useState<{ settings: Record<string, unknown> | null; topAffiliates: Array<Record<string, unknown>>; commissions: Array<Record<string, unknown>>; totals: { revenuePaise: number; costPaise: number } } | null>(null)

  const load = React.useCallback(async () => {
    const r = await apiJson<NonNullable<typeof data>>("/api/admin/referrals")
    if (r.ok) setData(r.data)
  }, [])

  React.useEffect(() => { void load() }, [load])

  const act = async (id: string, action: "approve" | "reject") => {
    const r = await apiJson(`/api/admin/referrals/commissions/${encodeURIComponent(id)}/${action}`, { method: "POST" })
    if (r.ok) { onNotify(`Commission ${action}d.`); await load() }
  }

  if (!data) return <div className="h-48 animate-pulse rounded-2xl border border-border bg-card" />
  return (
    <div className="space-y-5">
      <h1 className="text-lg font-semibold text-foreground flex items-center gap-2"><Gift className="size-4" /> Referral Management</h1>
      <div className="rounded-2xl border border-warning/40 bg-warning/5 p-4 text-xs text-warning">
        Referral rewards are currently <strong>{data.settings?.enabled && data.settings?.rewards_approved ? "ACTIVE" : "DISABLED (awaiting Owner approval)"}</strong>.
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card p-4"><p className="text-[11px] text-muted-foreground">Referral Revenue</p><p className="mt-1 text-xl font-semibold">{inr(data.totals.revenuePaise)}</p></div>
        <div className="rounded-2xl border border-border bg-card p-4"><p className="text-[11px] text-muted-foreground">Acquisition Cost</p><p className="mt-1 text-xl font-semibold">{inr(data.totals.costPaise)}</p></div>
      </div>
      <div className="rounded-2xl border border-border bg-card p-5 space-y-2 text-xs">
        <h2 className="text-sm font-semibold">Commissions ({data.commissions.length})</h2>
        {data.commissions.length === 0 ? <p className="text-muted-foreground">No referral commissions recorded yet.</p> : data.commissions.map((c) => (
          <div key={String(c.id)} className="flex flex-wrap justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2">
            <span>{String(c.referrer_email)} ← {String(c.referred_email)} · {inr(c.commission_paise)} ({String(c.status)})</span>
            {c.status === "pending" && (
              <div className="flex gap-1.5">
                <button type="button" onClick={() => void act(String(c.id), "approve")} className="rounded border border-success/40 px-2 py-0.5 text-success">Approve</button>
                <button type="button" onClick={() => void act(String(c.id), "reject")} className="rounded border border-destructive/40 px-2 py-0.5 text-destructive">Reject</button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
