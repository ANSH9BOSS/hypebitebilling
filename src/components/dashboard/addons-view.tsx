import { Cpu, Database, HardDrive, Network, Package, RefreshCw, Shield, Sparkles } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { RouteLink } from "../../router"
import { DashboardShell, type DashboardShellUser } from "./dashboard-shell"

interface AddonItem {
  id: string
  slug: string
  name: string
  description: string
  icon: string
  addon_type: string
  price_paise: number
  billing_cycle: string
  renewal_behavior: string
  min_qty: number
  max_qty: number
  stock_limit: number | null
  sold_count: number
  eligible_categories: string[]
  eligible_locations: string[]
}

function inr(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`
}

function AddonIcon({ type }: { type: string }) {
  const t = type.toLowerCase()
  if (t.includes("ram") || t.includes("mem")) return <Sparkles className="size-4 text-silver" />
  if (t.includes("cpu")) return <Cpu className="size-4 text-silver" />
  if (t.includes("disk") || t.includes("storage") || t.includes("nvme")) return <HardDrive className="size-4 text-silver" />
  if (t.includes("db") || t.includes("database")) return <Database className="size-4 text-silver" />
  if (t.includes("backup")) return <Shield className="size-4 text-silver" />
  if (t.includes("port") || t.includes("ip")) return <Network className="size-4 text-silver" />
  return <Package className="size-4 text-silver" />
}

export function AddonsMarketplaceView({
  pathname,
  user,
  onSignOut,
}: {
  pathname: string
  user: DashboardShellUser | null
  onSignOut: () => void
}) {
  const [addons, setAddons] = React.useState<AddonItem[]>([])
  const [services, setServices] = React.useState<Array<{ id: string; service_name: string; location: string }>>([])
  const [selectedServiceId, setSelectedServiceId] = React.useState("")
  const [qtyById, setQtyById] = React.useState<Record<string, number>>({})
  const [loading, setLoading] = React.useState(true)
  const [busyId, setBusyId] = React.useState<string | null>(null)
  const [notice, setNotice] = React.useState<{ text: string; err?: boolean } | null>(null)

  const load = React.useCallback(async () => {
    setLoading(true)
    const [aRes, sRes] = await Promise.all([
      apiJson<{ items: AddonItem[] }>("/api/addons"),
      user ? apiJson<{ items: Array<{ id: string; service_name: string; location: string }> }>("/api/services?limit=50") : Promise.resolve({ ok: false, data: { items: [] } }),
    ])
    if (aRes.ok) setAddons(aRes.data.items ?? [])
    if (sRes.ok) {
      const svcs = (sRes as { data: { items: Array<{ id: string; service_name: string; location: string }> } }).data.items ?? []
      setServices(svcs)
      if (!selectedServiceId && svcs[0]) setSelectedServiceId(svcs[0].id)
    }
    setLoading(false)
  }, [user, selectedServiceId])

  React.useEffect(() => {
    void load()
  }, [load])

  const purchase = async (addon: AddonItem, payWithWallet: boolean) => {
    if (!selectedServiceId) {
      setNotice({ text: "Select a server to attach this add-on to.", err: true })
      return
    }
    setBusyId(addon.id)
    setNotice(null)
    const qty = Math.max(addon.min_qty || 1, Math.min(addon.max_qty || 10, qtyById[addon.id] ?? addon.min_qty ?? 1))
    const r = await apiJson<{ ok?: boolean; paidWithWallet?: boolean; invoiceId?: string; invoiceNumber?: string; error?: string }>(
      `/api/services/${encodeURIComponent(selectedServiceId)}/addons/purchase`,
      { method: "POST", body: JSON.stringify({ addonId: addon.id, qty, payWithWallet }) }
    )
    setBusyId(null)
    if (!r.ok) {
      setNotice({ text: r.data?.error || "Could not purchase add-on.", err: true })
      return
    }
    if (r.data.paidWithWallet) {
      setNotice({ text: `Add-on applied using your wallet (${r.data.invoiceNumber}).` })
    } else if (r.data.invoiceId) {
      window.location.assign(`/invoices/${encodeURIComponent(r.data.invoiceId)}`)
    }
  }

  return (
    <DashboardShell
      pathname={pathname}
      user={user}
      title="Resource Add-ons"
      subtitle="Attach extra RAM, CPU, NVMe storage, databases, backups, or dedicated ports to any active server."
      onSignOut={onSignOut}
      actions={
        <button type="button" onClick={() => void load()} className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-3.5 text-sm font-medium">
          <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      }
    >
      <div className="space-y-5">
        {notice && (
          <div className={`rounded-xl border px-4 py-3 text-xs ${notice.err ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-success/40 bg-success/10 text-success"}`}>
            {notice.text}
          </div>
        )}

        {services.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-4 text-xs">
            <label className="font-medium text-muted-foreground">Target Server:</label>
            <select
              value={selectedServiceId}
              onChange={(e) => setSelectedServiceId(e.target.value)}
              className="h-9 min-w-[240px] rounded-xl border border-input bg-background px-3 text-xs text-foreground"
            >
              {services.map((s) => (
                <option key={s.id} value={s.id}>{s.service_name} ({s.location})</option>
              ))}
            </select>
          </div>
        )}

        {loading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => <div key={i} className="h-44 animate-pulse rounded-2xl border border-border bg-card" />)}
          </div>
        ) : addons.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card p-10 text-center space-y-2">
            <Package className="mx-auto size-8 text-silver/80" />
            <h2 className="text-base font-semibold text-foreground">No add-ons published yet</h2>
            <p className="text-xs text-muted-foreground">Compatible RAM, CPU, storage, database, and backup add-ons appear here once enabled by HypeBite.</p>
            <RouteLink to="/dashboard/services" className="mt-2 inline-flex h-9 items-center rounded-xl border border-border px-4 text-xs font-medium">
              Back to Services
            </RouteLink>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {addons.map((a) => {
              const qty = qtyById[a.id] ?? a.min_qty ?? 1
              return (
                <div key={a.id} className="flex flex-col justify-between rounded-2xl border border-border bg-card p-5 space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex size-9 items-center justify-center rounded-xl border border-border bg-surface-subtle">
                        <AddonIcon type={a.addon_type} />
                      </div>
                      <span className="rounded-full border border-border px-2.5 py-0.5 text-[10px] uppercase text-muted-foreground">
                        {a.renewal_behavior === "recurring" ? `/${a.billing_cycle}` : "One-time"}
                      </span>
                    </div>
                    <h3 className="text-sm font-semibold text-foreground">{a.name}</h3>
                    <p className="text-xs text-muted-foreground">{a.description || "Resource expansion add-on."}</p>
                  </div>
                  <div className="space-y-3 border-t border-border pt-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-lg font-semibold text-foreground">{inr(a.price_paise * qty)}</span>
                      <div className="flex items-center gap-1.5">
                        <span className="text-muted-foreground">Qty</span>
                        <input
                          type="number"
                          min={a.min_qty || 1}
                          max={a.max_qty || 10}
                          value={qty}
                          onChange={(e) => setQtyById((p) => ({ ...p, [a.id]: Math.max(a.min_qty || 1, Number(e.target.value) || 1) }))}
                          className="h-8 w-16 rounded-lg border border-input bg-background px-2 text-center text-xs"
                        />
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busyId === a.id || !user || services.length === 0}
                        onClick={() => void purchase(a, true)}
                        className="h-9 flex-1 rounded-xl border border-border bg-background text-xs font-medium text-foreground disabled:opacity-50"
                      >
                        Pay Wallet
                      </button>
                      <button
                        type="button"
                        disabled={busyId === a.id || !user || services.length === 0}
                        onClick={() => void purchase(a, false)}
                        className="h-9 flex-1 rounded-xl bg-primary text-xs font-semibold text-primary-foreground disabled:opacity-50"
                      >
                        Checkout
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </DashboardShell>
  )
}
