import {
  CheckCircle2,
  Download,
  Mail,
  MessageSquare,
  Plus,
  RefreshCw,
  Rocket,
  Save,
  ShieldCheck,
  Tag,
} from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { RouteLink } from "../../router"
import { MultiSelect, NestAndEggSelect, PlanSelect, type SelectorPlan } from "./selectors"

function inr(paise: unknown): string {
  const n = Number(paise)
  if (!Number.isFinite(n)) return "₹0"
  return `₹${(n / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
}
function fmtDate(val: unknown): string {
  if (!val) return "—"
  try { return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(String(val))) } catch { return String(val) }
}
function badge(status: unknown): string {
  const s = String(status ?? "").toLowerCase()
  if (["active", "paid", "success", "ready", "sent", "completed"].includes(s)) return "border-success/35 bg-success/10 text-success"
  if (["pending", "awaiting_payment", "queued", "provisioning", "installing", "reconciling"].includes(s)) return "border-warning/35 bg-warning/10 text-warning"
  return "border-destructive/35 bg-destructive/10 text-destructive"
}

export function AdminCouponsView({
  data,
  reload,
  onNotify,
}: {
  data: Record<string, unknown>
  reload: () => Promise<void>
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const items = (data.items as Array<Record<string, unknown>>) ?? []
  const [code, setCode] = React.useState("")
  const [discountType, setDiscountType] = React.useState<"percent" | "fixed_inr">("percent")
  const [discountValue, setDiscountValue] = React.useState("10")
  const [applyMode, setApplyMode] = React.useState<"first_invoice_only" | "recurring">("first_invoice_only")
  const [minOrderInr, setMinOrderInr] = React.useState("0")
  const [globalLimit, setGlobalLimit] = React.useState("")
  const [products, setProducts] = React.useState<string[]>([])
  const [cycles, setCycles] = React.useState<string[]>([])
  const [busy, setBusy] = React.useState(false)

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    const valNum = discountType === "fixed_inr" ? Math.round(Number(discountValue) * 100) : Math.round(Number(discountValue))
    const r = await apiJson("/api/owner/coupons", {
      method: "POST",
      body: JSON.stringify({
        code: code.trim().toUpperCase(),
        discountType,
        discountValue: valNum,
        minOrderPaise: Math.max(0, Math.round(Number(minOrderInr || 0) * 100)),
        allowedProductKinds: products,
        allowedCycles: cycles,
        applyMode,
        globalLimit: globalLimit ? Number(globalLimit) : null,
      }),
    })
    setBusy(false)
    if (!r.ok) { onNotify(String((r.data as { error?: string })?.error ?? "Could not create coupon."), true); return }
    setCode(""); setGlobalLimit(""); onNotify("Coupon created live.")
    await reload()
  }

  const toggle = async (id: string, active: boolean) => {
    const r = await apiJson(`/api/owner/coupons/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ active }),
    })
    if (r.ok) { onNotify(active ? "Coupon activated." : "Coupon paused."); await reload() }
    else onNotify(String((r.data as { error?: string })?.error ?? "Toggle failed."), true)
  }

  return (
    <div className="space-y-5">
      <form onSubmit={(e) => void create(e)} className="rounded-2xl border border-border bg-card p-5 space-y-4">
        <h2 className="text-sm font-semibold text-foreground inline-flex items-center gap-2"><Tag className="size-4 text-silver" /> Create Coupon</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
          <input required pattern="[A-Za-z0-9_-]+" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Code (e.g. LAUNCH20)" className="h-9 rounded-xl border border-input bg-background px-3 font-mono" />
          <select value={discountType} onChange={(e) => setDiscountType(e.target.value as typeof discountType)} className="h-9 rounded-xl border border-input bg-background px-3">
            <option value="percent">Percentage (%)</option>
            <option value="fixed_inr">Fixed amount (₹)</option>
          </select>
          <input required type="number" min={1} value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} placeholder={discountType === "percent" ? "Percent (1-100)" : "Amount (₹)"} className="h-9 rounded-xl border border-input bg-background px-3" />
          <select value={applyMode} onChange={(e) => setApplyMode(e.target.value as typeof applyMode)} className="h-9 rounded-xl border border-input bg-background px-3">
            <option value="first_invoice_only">First invoice only</option>
            <option value="recurring">Recurring</option>
          </select>
          <input type="number" min={0} value={minOrderInr} onChange={(e) => setMinOrderInr(e.target.value)} placeholder="Min order (₹)" className="h-9 rounded-xl border border-input bg-background px-3" />
          <input type="number" min={1} value={globalLimit} onChange={(e) => setGlobalLimit(e.target.value)} placeholder="Global limit (optional)" className="h-9 rounded-xl border border-input bg-background px-3" />
          <MultiSelect
            placeholder="All products"
            values={products}
            onChange={setProducts}
            options={[
              { value: "minecraft", label: "Minecraft Hosting" },
              { value: "hourly-lab", label: "Hourly Lab" },
              { value: "discord-bot", label: "Discord Bot" },
              { value: "game", label: "Game Hosting" },
            ]}
          />
          <MultiSelect
            placeholder="All cycles"
            values={cycles}
            onChange={setCycles}
            options={[
              { value: "weekly", label: "Weekly" },
              { value: "monthly", label: "Monthly" },
              { value: "yearly", label: "Yearly" },
            ]}
          />
        </div>
        <button type="submit" disabled={busy} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-50">
          <Plus className="size-3.5" /> Create coupon
        </button>
      </form>

      <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
        <h2 className="text-sm font-semibold text-foreground">All Coupons ({items.length})</h2>
        {items.length === 0 ? <p className="py-6 text-center text-xs text-muted-foreground">No coupons created yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead>
                <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                  <th className="py-2 pr-3">Code</th><th className="py-2 pr-3">Discount</th><th className="py-2 pr-3">Mode</th><th className="py-2 pr-3">Usage</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((c) => (
                  <tr key={String(c.id)} className="hover:bg-surface-subtle/60">
                    <td className="py-2.5 pr-3 font-mono font-semibold text-foreground">{String(c.code)}</td>
                    <td className="py-2.5 pr-3">{c.discount_type === "fixed_inr" ? inr(c.discount_value) : `${String(c.discount_value)}%`}</td>
                    <td className="py-2.5 pr-3 text-muted-foreground">{String(c.apply_mode ?? "first_invoice_only").replaceAll("_", " ")}</td>
                    <td className="py-2.5 pr-3 font-mono">{String(c.used_count ?? 0)} / {c.global_limit ? String(c.global_limit) : "∞"}</td>
                    <td className="py-2.5 pr-3"><span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${c.active ? "border-success/35 bg-success/10 text-success" : "border-border text-muted-foreground"}`}>{c.active ? "Active" : "Paused"}</span></td>
                    <td className="py-2.5 pr-3">
                      <button type="button" onClick={() => void toggle(String(c.id), !c.active)} className="rounded-lg border border-border px-2.5 py-1 text-[11px] hover:border-silver/45">
                        {c.active ? "Pause" : "Activate"}
                      </button>
                    </td>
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

export function AdminMappingsView({
  data,
  reload,
  onNotify,
}: {
  data: Record<string, unknown>
  reload: () => Promise<void>
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const items = (data.items as Array<Record<string, unknown>>) ?? []
  const [planId, setPlanId] = React.useState("")
  const [plan, setPlan] = React.useState<SelectorPlan | null>(null)
  const [nestId, setNestId] = React.useState("")
  const [eggId, setEggId] = React.useState("")
  const [nodeIds, setNodeIds] = React.useState<string[]>([])
  const [allNodes, setAllNodes] = React.useState<Array<Record<string, unknown>>>([])
  const [softwareKey, setSoftwareKey] = React.useState("paper")
  const [busy, setBusy] = React.useState(false)

  React.useEffect(() => {
    void apiJson<{ nodes: Array<Record<string, unknown>> }>("/api/admin/selectors/infrastructure").then((r) => {
      if (r.ok) setAllNodes(r.data.nodes ?? [])
    })
  }, [])

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!planId || !nestId || !eggId || nodeIds.length === 0) {
      onNotify("Select a plan, nest, egg, and at least one eligible node.", true)
      return
    }
    setBusy(true)
    const r = await apiJson("/api/owner/infrastructure/mappings", {
      method: "PUT",
      body: JSON.stringify({
        planId,
        softwareKey: softwareKey.trim() || "paper",
        nestId: Number(nestId),
        eggId: Number(eggId),
        eligibleNodeIds: nodeIds.map(Number),
        memoryMb: Math.round((plan?.ramGb ?? 2) * 1024),
        cpuPercent: plan?.cpuPercent ?? 100,
        diskMb: Math.round((plan?.storageGb ?? 10) * 1024),
        backups: plan?.backups ?? 2,
        databases: plan?.databases ?? 1,
        extraPorts: plan?.extraPorts ?? 1,
      }),
    })
    setBusy(false)
    if (!r.ok) { onNotify(String((r.data as { error?: string })?.error ?? "Mapping save failed."), true); return }
    onNotify(`Saved mapping for ${plan?.name ?? planId}.`)
    await reload()
  }

  return (
    <div className="space-y-5">
      <form onSubmit={(e) => void save(e)} className="rounded-2xl border border-border bg-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">Map Plan to Pterodactyl Nest / Egg / Nodes</h2>
          <button type="button" onClick={async () => { const r = await apiJson("/api/owner/infrastructure/sync", { method: "POST", body: "{}" }); if (r.ok) { onNotify("Synced live infrastructure."); await reload() } }} className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-3 text-xs"><RefreshCw className="size-3.5" /> Sync Infra</button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <PlanSelect value={planId} onChange={(id, p) => { setPlanId(id); setPlan(p) }} />
          <label className="space-y-1 text-xs">
            <span className="block text-[11px] font-medium text-muted-foreground">Software key</span>
            <input value={softwareKey} onChange={(e) => setSoftwareKey(e.target.value)} placeholder="paper / purpur / node" className="h-9 w-full rounded-xl border border-input bg-background px-3 font-mono text-xs" />
          </label>
        </div>
        <NestAndEggSelect nestId={nestId} eggId={eggId} onNestChange={setNestId} onEggChange={(id) => setEggId(id)} />
        <MultiSelect
          label="Eligible Pterodactyl Nodes"
          placeholder="Select one or more nodes…"
          values={nodeIds}
          onChange={setNodeIds}
          options={allNodes.map((n) => ({
            value: String(n.id),
            label: `${String(n.name)} (#${String(n.id)}) · ${Math.round(Number(n.free_memory_mb ?? 0) / 1024)}G free`,
          }))}
        />
        <button type="submit" disabled={busy} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-50">
          <Save className="size-3.5" /> Save Mapping
        </button>
      </form>

      <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
        <h2 className="text-sm font-semibold text-foreground">Saved Plan Mappings ({items.length})</h2>
        {items.length === 0 ? <p className="py-6 text-center text-xs text-muted-foreground">No mappings configured yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead>
                <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                  <th className="py-2 pr-3">Plan</th><th className="py-2 pr-3">Software</th><th className="py-2 pr-3">Nest / Egg</th><th className="py-2 pr-3">Nodes</th><th className="py-2 pr-3">RAM / Disk</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((m) => (
                  <tr key={String(m.id)}>
                    <td className="py-2.5 pr-3 font-mono font-medium">{String(m.plan_id)}</td>
                    <td className="py-2.5 pr-3">{String(m.software_key)}</td>
                    <td className="py-2.5 pr-3 font-mono">#{String(m.nest_id)} / #{String(m.egg_id)} ({String(m.egg_name || "")})</td>
                    <td className="py-2.5 pr-3 font-mono">{Array.isArray(m.eligible_node_ids) ? m.eligible_node_ids.join(", ") : "—"}</td>
                    <td className="py-2.5 pr-3 font-mono">{Math.round(Number(m.memory_mb ?? 0) / 1024)}G / {Math.round(Number(m.disk_mb ?? 0) / 1024)}G</td>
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

export function AdminServersView({
  data,
  reload,
  onNotify,
}: {
  data: Record<string, unknown>
  reload: () => Promise<void>
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const items = (data.items as Array<Record<string, unknown>>) ?? []
  const [q, setQ] = React.useState("")
  const filtered = items.filter((s) => !q.trim() || `${s.service_name} ${s.owner_email} ${s.plan_id} ${s.location}`.toLowerCase().includes(q.toLowerCase()))

  const toggle = async (id: string, act: "suspend" | "restore") => {
    const r = await apiJson(`/api/owner/services/${encodeURIComponent(id)}/${act}`, { method: "POST", body: JSON.stringify({ reason: `Admin ${act}` }) })
    if (r.ok) { onNotify(`Service ${act}ed.`); await reload() }
    else onNotify(String((r.data as { error?: string })?.error ?? "Action failed."), true)
  }

  return (
    <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-base font-semibold text-foreground">All Services ({filtered.length})</h1>
        <div className="flex flex-wrap gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search service, owner, plan…" className="h-9 rounded-xl border border-input bg-background px-3 text-xs" />
          <RouteLink to="/admin/servers/create" className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground">
            <Rocket className="size-3.5" /> Create Server
          </RouteLink>
        </div>
      </div>
      {filtered.length === 0 ? <p className="py-8 text-center text-xs text-muted-foreground">No services yet.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-left text-xs">
            <thead>
              <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                <th className="py-2 pr-3">Service</th><th className="py-2 pr-3">Owner</th><th className="py-2 pr-3">Plan / Location</th><th className="py-2 pr-3">Billing</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map((s) => (
                <tr key={String(s.id)}>
                  <td className="py-2.5 pr-3 font-semibold text-foreground">{String(s.service_name)}</td>
                  <td className="py-2.5 pr-3 text-muted-foreground">{String(s.owner_email)}</td>
                  <td className="py-2.5 pr-3 font-mono">{String(s.plan_id)} · {String(s.location)}</td>
                  <td className="py-2.5 pr-3"><span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase ${badge(s.billing_status)}`}>{String(s.billing_status ?? "—")}</span></td>
                  <td className="py-2.5 pr-3"><span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase ${badge(s.status)}`}>{String(s.status)}</span></td>
                  <td className="py-2.5 pr-3">
                    {s.status === "suspended" ? (
                      <button type="button" onClick={() => void toggle(String(s.id), "restore")} className="rounded-lg border border-success/40 px-2.5 py-1 text-[11px] text-success">Restore</button>
                    ) : (
                      <button type="button" onClick={() => void toggle(String(s.id), "suspend")} className="rounded-lg border border-destructive/40 px-2.5 py-1 text-[11px] text-destructive">Suspend</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

export function AdminProvisioningView({
  data,
  reload,
  onNotify,
}: {
  data: Record<string, unknown>
  reload: () => Promise<void>
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const items = (data.items as Array<Record<string, unknown>>) ?? []
  return (
    <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-base font-semibold text-foreground">Provisioning Queue ({items.length})</h1>
          <p className="text-xs text-muted-foreground">Auto-provisioning latch: <strong className="font-mono uppercase">{data.provisioningEnabled ? "ENABLED" : "SAFE / OFF"}</strong></p>
        </div>
        <button type="button" onClick={() => void reload()} className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-3 text-xs"><RefreshCw className="size-3.5" /> Refresh</button>
      </div>
      {items.length === 0 ? <p className="py-8 text-center text-xs text-muted-foreground">No provisioning jobs queued.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead>
              <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                <th className="py-2 pr-3">Job</th><th className="py-2 pr-3">Plan / Location</th><th className="py-2 pr-3">Env</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Attempts</th><th className="py-2 pr-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map((j) => (
                <tr key={String(j.id)}>
                  <td className="py-2.5 pr-3 font-mono">{String(j.external_id ?? j.id)}</td>
                  <td className="py-2.5 pr-3">{String(j.plan_id)} · {String(j.location)}</td>
                  <td className="py-2.5 pr-3 uppercase font-mono text-[10px]">{String(j.environment ?? "production")}</td>
                  <td className="py-2.5 pr-3"><span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase ${badge(j.status)}`}>{String(j.status)}</span></td>
                  <td className="py-2.5 pr-3 font-mono">{String(j.attempts ?? 0)}</td>
                  <td className="py-2.5 pr-3">
                    {["failed", "needs_capacity"].includes(String(j.status)) && (
                      <button type="button" onClick={async () => { const r = await apiJson(`/api/owner/provisioning/jobs/${encodeURIComponent(String(j.id))}/retry`, { method: "POST" }); if (r.ok) { onNotify("Job re-queued."); await reload() } }} className="rounded-lg border border-border px-2.5 py-1 text-[11px]">Retry</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

export function AdminPaymentsView({
  data,
  reload,
  onNotify,
}: {
  data: Record<string, unknown>
  reload: () => Promise<void>
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const orders = (data.orders as Array<Record<string, unknown>>) ?? (data.paymentOrders as Array<Record<string, unknown>>) ?? []
  const payments = (data.payments as Array<Record<string, unknown>>) ?? []
  const mode = String(data.mode ?? data.environment ?? "sandbox")
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold text-foreground">Payment Center</h1>
          <p className="text-xs text-muted-foreground">Cashfree mode: <strong className="font-mono uppercase">{mode}</strong></p>
        </div>
        <div className="flex gap-2">
          <a href="/api/owner/payment-center/export.csv" className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-xs font-medium"><Download className="size-3.5" /> Export CSV</a>
          <button type="button" onClick={() => void reload()} className="inline-flex h-9 items-center gap-1 rounded-xl border border-border bg-card px-3 text-xs"><RefreshCw className="size-3.5" /> Refresh</button>
        </div>
      </div>

      <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
        <h2 className="text-sm font-semibold text-foreground">Payment Orders ({orders.length})</h2>
        {orders.length === 0 ? <p className="py-6 text-center text-xs text-muted-foreground">No Cashfree orders recorded yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead>
                <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                  <th className="py-2 pr-3">Order ID</th><th className="py-2 pr-3">Amount</th><th className="py-2 pr-3">Env</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Created</th><th className="py-2 pr-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {orders.map((o) => (
                  <tr key={String(o.id ?? o.order_id)}>
                    <td className="py-2.5 pr-3 font-mono">{String(o.order_id ?? o.id)}</td>
                    <td className="py-2.5 pr-3 font-mono">{inr(o.amount_paise)}</td>
                    <td className="py-2.5 pr-3 font-mono uppercase text-[10px]">{String(o.environment ?? mode)}</td>
                    <td className="py-2.5 pr-3"><span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase ${badge(o.status)}`}>{String(o.status)}</span></td>
                    <td className="py-2.5 pr-3 text-muted-foreground">{fmtDate(o.created_at)}</td>
                    <td className="py-2.5 pr-3">
                      <button type="button" onClick={async () => {
                        const r = await apiJson(`/api/owner/payment-center/orders/${encodeURIComponent(String(o.order_id ?? o.id))}/reconcile`, { method: "POST" })
                        if (r.ok) { onNotify("Reconciled against Cashfree."); await reload() }
                        else onNotify(String((r.data as { error?: string })?.error ?? "Reconcile failed."), true)
                      }} className="rounded-lg border border-border px-2.5 py-1 text-[11px]">Recheck</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
        <h2 className="text-sm font-semibold text-foreground">Verified Transactions ({payments.length})</h2>
        {payments.length === 0 ? <p className="py-6 text-center text-xs text-muted-foreground">No payments settled yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead>
                <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                  <th className="py-2 pr-3">Payment ID</th><th className="py-2 pr-3">Amount</th><th className="py-2 pr-3">Method</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Paid</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {payments.map((p) => (
                  <tr key={String(p.id)}>
                    <td className="py-2.5 pr-3 font-mono">{String(p.provider_payment_id ?? p.id)}</td>
                    <td className="py-2.5 pr-3 font-mono">{inr(p.amount_paise)}</td>
                    <td className="py-2.5 pr-3">{String(p.payment_method ?? "—")}</td>
                    <td className="py-2.5 pr-3"><span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase ${badge(p.status)}`}>{String(p.status)}</span></td>
                    <td className="py-2.5 pr-3 text-muted-foreground">{fmtDate(p.paid_at ?? p.created_at)}</td>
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

export function AdminInvoicesView({ data, title }: { data: Record<string, unknown>; title: string }) {
  const items = (data.items as Array<Record<string, unknown>>) ?? []
  const [st, setSt] = React.useState("")
  const [q, setQ] = React.useState("")
  const filtered = items.filter((i) => (!st || i.status === st) && (!q.trim() || `${i.invoice_number} ${i.customer_email} ${i.plan_name}`.toLowerCase().includes(q.toLowerCase())))
  return (
    <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-base font-semibold text-foreground">{title} ({filtered.length})</h1>
        <div className="flex flex-wrap gap-2 text-xs">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search invoice, email, plan…" className="h-9 rounded-xl border border-input bg-background px-3" />
          <select value={st} onChange={(e) => setSt(e.target.value)} className="h-9 rounded-xl border border-input bg-background px-3">
            <option value="">All statuses</option>
            {["awaiting_payment", "paid", "expired", "cancelled", "refunded"].map((s) => <option key={s} value={s}>{s.replaceAll("_", " ")}</option>)}
          </select>
        </div>
      </div>
      {filtered.length === 0 ? <p className="py-8 text-center text-xs text-muted-foreground">No matching invoices.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-left text-xs">
            <thead>
              <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                <th className="py-2 pr-3">Invoice</th><th className="py-2 pr-3">Customer</th><th className="py-2 pr-3">Plan</th><th className="py-2 pr-3">Amount</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map((inv) => (
                <tr key={String(inv.id)}>
                  <td className="py-2.5 pr-3 font-mono font-semibold">{String(inv.invoice_number)}</td>
                  <td className="py-2.5 pr-3"><RouteLink to={`/admin/customers/${encodeURIComponent(String(inv.user_id))}`} className="hover:underline">{String(inv.customer_email)}</RouteLink></td>
                  <td className="py-2.5 pr-3">{String(inv.plan_name)}</td>
                  <td className="py-2.5 pr-3 font-mono">{inr(inv.amount_due_paise)}</td>
                  <td className="py-2.5 pr-3"><span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase ${badge(inv.status)}`}>{String(inv.status).replaceAll("_", " ")}</span></td>
                  <td className="py-2.5 pr-3 text-muted-foreground">{fmtDate(inv.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

export function AdminIntegrationsView({
  data,
  ownerEmail,
  onNotify,
}: {
  data: Record<string, unknown>
  ownerEmail: string
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const [testEmail, setTestEmail] = React.useState(ownerEmail)
  const deliveries = (data.deliveries as Array<Record<string, unknown>>) ?? []
  return (
    <div className="space-y-5">
      <div className="grid gap-4 md:grid-cols-2">
        <form onSubmit={async (e) => {
          e.preventDefault()
          const r = await apiJson("/api/owner/integrations/test-email", { method: "POST", body: JSON.stringify({ to: testEmail }) })
          if (r.ok) onNotify("Test email queued through notification outbox.")
          else onNotify(String((r.data as { error?: string })?.error ?? "Email test failed."), true)
        }} className="rounded-2xl border border-border bg-card p-5 space-y-3 text-xs">
          <h2 className="text-sm font-semibold inline-flex items-center gap-2"><Mail className="size-4 text-silver" /> Test Transactional Email</h2>
          <input required type="email" value={testEmail} onChange={(e) => setTestEmail(e.target.value)} className="h-9 w-full rounded-xl border border-input bg-background px-3" />
          <button type="submit" className="h-9 rounded-xl bg-primary px-4 font-semibold text-primary-foreground">Send test email</button>
        </form>

        <div className="rounded-2xl border border-border bg-card p-5 space-y-3 text-xs">
          <h2 className="text-sm font-semibold inline-flex items-center gap-2"><MessageSquare className="size-4 text-silver" /> Test Discord DM</h2>
          <p className="text-muted-foreground">Sends a live welcome/test DM to your linked Owner Discord account via the notification worker.</p>
          <button type="button" onClick={async () => {
            const r = await apiJson("/api/owner/integrations/test-discord", { method: "POST" })
            if (r.ok) onNotify("Test Discord DM queued.")
            else onNotify(String((r.data as { error?: string })?.error ?? "Discord test failed."), true)
          }} className="h-9 rounded-xl bg-primary px-4 font-semibold text-primary-foreground">Send test Discord DM</button>
        </div>
      </div>

      {deliveries.length > 0 && (
        <div className="rounded-2xl border border-border bg-card p-5 space-y-3 text-xs">
          <h2 className="text-sm font-semibold">Recent Deliveries ({deliveries.length})</h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left">
              <thead><tr className="border-b border-border text-[10px] uppercase text-muted-foreground"><th className="py-2 pr-3">Event</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Attempts</th><th className="py-2 pr-3">Error</th><th className="py-2 pr-3">Time</th></tr></thead>
              <tbody className="divide-y divide-border">
                {deliveries.map((d) => (
                  <tr key={String(d.id)}>
                    <td className="py-2 pr-3 font-mono">{String(d.event_type)}</td>
                    <td className="py-2 pr-3"><span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase ${badge(d.status)}`}>{String(d.status)}</span></td>
                    <td className="py-2 pr-3 font-mono">{String(d.attempts ?? 0)}</td>
                    <td className="py-2 pr-3 text-muted-foreground truncate max-w-[200px]">{String(d.last_error ?? "—")}</td>
                    <td className="py-2 pr-3 text-muted-foreground">{fmtDate(d.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}

export function AdminAutomationView({
  data,
  reload,
  onNotify,
}: {
  data: Record<string, unknown>
  reload: () => Promise<void>
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const [ttl, setTtl] = React.useState(String(data.invoiceExpirationTtlMinutes ?? 10))
  React.useEffect(() => { setTtl(String(data.invoiceExpirationTtlMinutes ?? 10)) }, [data.invoiceExpirationTtlMinutes])

  return (
    <div className="space-y-5 max-w-2xl">
      <div className="grid gap-3 sm:grid-cols-2 text-xs">
        {[
          ["Provisioning Latch", data.provisioningEnabled ? "ENABLED" : "SAFE / OFF"],
          ["Cashfree Live Latch", data.cashfreeLiveLatch ? "LIVE" : "SANDBOX / SAFE"],
          ["Auto-Debit", data.cashfreeAutoDebit ? "ON" : "OFF"],
          ["Renewal Grace Hours", `${String(data.renewalGraceHours ?? 24)}h`],
        ].map(([k, v]) => (
          <div key={k} className="flex items-center justify-between rounded-xl border border-border bg-card p-4">
            <span className="text-muted-foreground inline-flex items-center gap-1.5"><ShieldCheck className="size-3.5 text-silver" /> {k}</span>
            <span className="font-mono font-semibold text-foreground">{v}</span>
          </div>
        ))}
      </div>
      <form onSubmit={async (e) => {
        e.preventDefault()
        const r = await apiJson("/api/owner/settings/invoice-expiration", { method: "PUT", body: JSON.stringify({ ttlMinutes: Number(ttl) }) })
        if (r.ok) { onNotify("Pending invoice expiration TTL updated live."); await reload() }
        else onNotify(String((r.data as { error?: string })?.error ?? "Update failed."), true)
      }} className="rounded-2xl border border-border bg-card p-5 space-y-3 text-xs">
        <h2 className="text-sm font-semibold">Pending Checkout Invoice Expiration</h2>
        <p className="text-muted-foreground">Expired unpaid checkout invoices are preserved (never deleted) and excluded from active lists. Set 0 to disable.</p>
        <div className="flex gap-2">
          <input type="number" min={0} max={10080} value={ttl} onChange={(e) => setTtl(e.target.value)} className="h-9 w-36 rounded-xl border border-input bg-background px-3 font-mono" />
          <span className="self-center text-muted-foreground">minutes</span>
          <button type="submit" className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 font-semibold text-primary-foreground"><CheckCircle2 className="size-3.5" /> Save TTL</button>
        </div>
      </form>
    </div>
  )
}

export function AdminWebsiteSettingsEditor({
  settingKey,
  data,
  reload,
  onNotify,
}: {
  settingKey: "seo" | "social" | "maintenance"
  data: Record<string, unknown>
  reload: () => Promise<void>
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const settingsArr = (data.settings as Array<{ key: string; value_json: Record<string, unknown> }>) ?? []
  const current = settingsArr.find((s) => s.key === settingKey)?.value_json ?? {}
  const [form, setForm] = React.useState<Record<string, unknown>>(current)
  React.useEffect(() => { setForm(current) }, [settingKey, data])

  return (
    <form onSubmit={async (e) => {
      e.preventDefault()
      const r = await apiJson(`/api/admin/website/${settingKey}`, { method: "PUT", body: JSON.stringify(form) })
      if (r.ok) { onNotify(`Saved ${settingKey} settings live.`); await reload() }
      else onNotify(String((r.data as { error?: string })?.error ?? "Save failed."), true)
    }} className="rounded-2xl border border-border bg-card p-5 space-y-4 max-w-2xl text-xs">
      <h1 className="text-base font-semibold capitalize">{settingKey} Settings</h1>
      {Object.entries(form).map(([k, v]) => (
        typeof v === "boolean" ? (
          <label key={k} className="flex items-center justify-between rounded-xl border border-border bg-surface-subtle px-3 py-2.5">
            <span className="capitalize">{k.replaceAll("_", " ")}</span>
            <input type="checkbox" checked={v} onChange={(e) => setForm((p) => ({ ...p, [k]: e.target.checked }))} className="size-4 accent-foreground" />
          </label>
        ) : (
          <label key={k} className="block space-y-1">
            <span className="text-muted-foreground capitalize">{k.replaceAll("_", " ")}</span>
            <input value={String(v ?? "")} onChange={(e) => setForm((p) => ({ ...p, [k]: e.target.value }))} className="h-9 w-full rounded-xl border border-input bg-background px-3" />
          </label>
        )
      ))}
      <button type="submit" className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 font-semibold text-primary-foreground"><Save className="size-3.5" /> Save live</button>
    </form>
  )
}
