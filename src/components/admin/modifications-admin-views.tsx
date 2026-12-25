import { Check, Package, Plus, RefreshCw, Save, X } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { MultiSelect, useAdminSelectorCatalog } from "./selectors"

function inr(paise: unknown): string {
  const n = Number(paise ?? 0)
  return `₹${(n / 100).toLocaleString("en-IN", { minimumFractionDigits: n % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`
}

export function AdminModificationsView({
  mode,
  onNotify,
}: {
  mode: "upgrades" | "downgrades" | "migrations" | "history" | "addons"
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const { catalog } = useAdminSelectorCatalog()
  const planOptions = React.useMemo(() => {
    if (!catalog) return []
    return [
      ...catalog.minecraftPlans,
      ...catalog.discordBotPlans,
      ...catalog.games.flatMap((g) => g.plans),
      ...catalog.customPlans,
    ].map((p) => ({ value: p.id, label: `${p.name} (${p.ramGb} GB)` }))
  }, [catalog])
  const [data, setData] = React.useState<{
    settings: Record<string, unknown>
    revenue: { upgradePaise: number; addonPaise: number }
    changes: Array<Record<string, unknown>>
    migrations: Array<Record<string, unknown>>
    addons: Array<Record<string, unknown>>
  } | null>(null)

  const [addonForm, setAddonForm] = React.useState({
    slug: "",
    name: "",
    description: "",
    addonType: "ram",
    priceInr: "50",
    billingCycle: "monthly",
    renewalBehavior: "recurring",
    minQty: "1",
    maxQty: "10",
    eligibleCategories: [] as string[],
    eligiblePlans: [] as string[],
    eligibleLocations: [] as string[],
    memoryMb: "1024",
    diskMb: "0",
    cpuPercent: "0",
    databases: "0",
    backups: "0",
    ports: "0",
  })

  const load = React.useCallback(async () => {
    const r = await apiJson<typeof data>("/api/admin/modifications/overview")
    if (r.ok) setData(r.data)
  }, [])

  React.useEffect(() => { void load() }, [load])

  const saveAddon = async (e: React.FormEvent) => {
    e.preventDefault()
    const r = await apiJson("/api/admin/modifications/addons", {
      method: "POST",
      body: JSON.stringify({
        slug: addonForm.slug.trim().toLowerCase(),
        name: addonForm.name.trim(),
        description: addonForm.description.trim(),
        addonType: addonForm.addonType,
        pricePaise: Math.round(Number(addonForm.priceInr) * 100),
        billingCycle: addonForm.billingCycle,
        renewalBehavior: addonForm.renewalBehavior,
        minQty: Number(addonForm.minQty) || 1,
        maxQty: Number(addonForm.maxQty) || 10,
        eligibleCategories: addonForm.eligibleCategories,
        eligiblePlans: addonForm.eligiblePlans,
        eligibleLocations: addonForm.eligibleLocations,
        resourceDeltaJson: {
          ...(Number(addonForm.memoryMb) ? { memoryMb: Number(addonForm.memoryMb) } : {}),
          ...(Number(addonForm.diskMb) ? { diskMb: Number(addonForm.diskMb) } : {}),
          ...(Number(addonForm.cpuPercent) ? { cpuPercent: Number(addonForm.cpuPercent) } : {}),
          ...(Number(addonForm.databases) ? { databases: Number(addonForm.databases) } : {}),
          ...(Number(addonForm.backups) ? { backups: Number(addonForm.backups) } : {}),
          ...(Number(addonForm.ports) ? { ports: Number(addonForm.ports) } : {}),
        },
        enabled: true,
      }),
    })
    if (r.ok) {
      onNotify("Add-on saved to marketplace.")
      setAddonForm((p) => ({ ...p, slug: "", name: "", description: "" }))
      await load()
    } else {
      onNotify(String((r.data as { error?: string })?.error ?? "Could not save add-on."), true)
    }
  }

  const reviewMigration = async (id: string, status: "approved" | "completed" | "rejected") => {
    const r = await apiJson(`/api/admin/modifications/migrations/${encodeURIComponent(id)}/review`, {
      method: "POST",
      body: JSON.stringify({ status }),
    })
    if (r.ok) { onNotify(`Migration marked ${status}.`); await load() }
  }

  const retryChange = async (id: string) => {
    const r = await apiJson(`/api/admin/modifications/changes/${encodeURIComponent(id)}/retry`, { method: "POST" })
    if (r.ok) { onNotify("Modification retried."); await load() }
    else onNotify(String((r.data as { error?: string })?.error ?? "Retry failed."), true)
  }

  if (!data) return <div className="h-44 animate-pulse rounded-2xl border border-border bg-card" />

  const titles = {
    upgrades: "Server Upgrades",
    downgrades: "Scheduled Downgrades",
    migrations: "Location Migrations",
    history: "Modification History",
    addons: "Resource Add-ons Marketplace",
  }

  const changes =
    mode === "upgrades" ? data.changes.filter((c) => c.kind === "upgrade")
    : mode === "downgrades" ? data.changes.filter((c) => c.kind === "downgrade")
    : data.changes

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold text-foreground">{titles[mode]}</h1>
          <p className="text-xs text-muted-foreground">Live server modifications, proration revenue, and add-on configuration.</p>
        </div>
        <button type="button" onClick={() => void load()} className="inline-flex h-9 items-center gap-1 rounded-xl border border-border bg-card px-3 text-xs"><RefreshCw className="size-3.5" /> Refresh</button>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-border bg-card p-4"><p className="text-[11px] text-muted-foreground">Upgrade Revenue</p><p className="mt-1 text-xl font-semibold">{inr(data.revenue.upgradePaise)}</p></div>
        <div className="rounded-2xl border border-border bg-card p-4"><p className="text-[11px] text-muted-foreground">Add-on Revenue</p><p className="mt-1 text-xl font-semibold">{inr(data.revenue.addonPaise)}</p></div>
        <div className="rounded-2xl border border-border bg-card p-4"><p className="text-[11px] text-muted-foreground">Pending Migrations</p><p className="mt-1 text-xl font-semibold">{data.migrations.filter((m) => m.status === "pending_review").length}</p></div>
      </div>

      {mode === "addons" && (
        <>
          <form onSubmit={saveAddon} className="rounded-2xl border border-border bg-card p-5 space-y-4 text-xs">
            <h2 className="text-sm font-semibold text-foreground flex items-center gap-2"><Plus className="size-4" /> Create / Update Resource Add-on</h2>
            <div className="grid gap-3 md:grid-cols-4">
              <input required placeholder="Slug (e.g. extra-2gb-ram)" value={addonForm.slug} onChange={(e) => setAddonForm((p) => ({ ...p, slug: e.target.value }))} className="h-9 rounded-xl border border-input bg-background px-3" />
              <input required placeholder="Display Name" value={addonForm.name} onChange={(e) => setAddonForm((p) => ({ ...p, name: e.target.value }))} className="h-9 rounded-xl border border-input bg-background px-3" />
              <input required type="number" step="0.01" placeholder="Price (₹)" value={addonForm.priceInr} onChange={(e) => setAddonForm((p) => ({ ...p, priceInr: e.target.value }))} className="h-9 rounded-xl border border-input bg-background px-3" />
              <select value={addonForm.addonType} onChange={(e) => setAddonForm((p) => ({ ...p, addonType: e.target.value }))} className="h-9 rounded-xl border border-input bg-background px-3">
                <option value="ram">Extra RAM</option><option value="cpu">Extra CPU</option><option value="disk">Extra NVMe Storage</option><option value="database">Extra Databases</option><option value="backup">Extra Backups</option><option value="port">Extra Ports</option><option value="dedicated_ip">Dedicated IP</option>
              </select>
            </div>
            <input placeholder="Customer-facing description" value={addonForm.description} onChange={(e) => setAddonForm((p) => ({ ...p, description: e.target.value }))} className="h-9 w-full rounded-xl border border-input bg-background px-3" />
            <div className="grid gap-3 md:grid-cols-3">
              <MultiSelect label="Eligible Categories" values={addonForm.eligibleCategories} onChange={(vals) => setAddonForm((p) => ({ ...p, eligibleCategories: vals }))} options={["minecraft", "discord-bot", "games", "hourly-lab"].map((c) => ({ value: c, label: c }))} />
              <MultiSelect label="Eligible Locations" values={addonForm.eligibleLocations} onChange={(vals) => setAddonForm((p) => ({ ...p, eligibleLocations: vals }))} options={["Delhi", "Mumbai", "Noida"].map((c) => ({ value: c, label: c }))} />
              <MultiSelect label="Eligible Plans (empty = all)" values={addonForm.eligiblePlans} onChange={(vals) => setAddonForm((p) => ({ ...p, eligiblePlans: vals }))} options={planOptions} />
            </div>
            <div className="grid gap-3 sm:grid-cols-6">
              <div><label className="text-[10px] text-muted-foreground">RAM MB</label><input type="number" value={addonForm.memoryMb} onChange={(e) => setAddonForm((p) => ({ ...p, memoryMb: e.target.value }))} className="mt-1 h-8 w-full rounded-lg border border-input bg-background px-2" /></div>
              <div><label className="text-[10px] text-muted-foreground">Disk MB</label><input type="number" value={addonForm.diskMb} onChange={(e) => setAddonForm((p) => ({ ...p, diskMb: e.target.value }))} className="mt-1 h-8 w-full rounded-lg border border-input bg-background px-2" /></div>
              <div><label className="text-[10px] text-muted-foreground">CPU %</label><input type="number" value={addonForm.cpuPercent} onChange={(e) => setAddonForm((p) => ({ ...p, cpuPercent: e.target.value }))} className="mt-1 h-8 w-full rounded-lg border border-input bg-background px-2" /></div>
              <div><label className="text-[10px] text-muted-foreground">DBs</label><input type="number" value={addonForm.databases} onChange={(e) => setAddonForm((p) => ({ ...p, databases: e.target.value }))} className="mt-1 h-8 w-full rounded-lg border border-input bg-background px-2" /></div>
              <div><label className="text-[10px] text-muted-foreground">Backups</label><input type="number" value={addonForm.backups} onChange={(e) => setAddonForm((p) => ({ ...p, backups: e.target.value }))} className="mt-1 h-8 w-full rounded-lg border border-input bg-background px-2" /></div>
              <div><label className="text-[10px] text-muted-foreground">Ports</label><input type="number" value={addonForm.ports} onChange={(e) => setAddonForm((p) => ({ ...p, ports: e.target.value }))} className="mt-1 h-8 w-full rounded-lg border border-input bg-background px-2" /></div>
            </div>
            <button type="submit" className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 font-semibold text-primary-foreground"><Save className="size-3.5" /> Save Add-on</button>
          </form>

          <div className="rounded-2xl border border-border bg-card p-5 space-y-2.5 text-xs">
            <h2 className="text-sm font-semibold text-foreground flex items-center gap-2"><Package className="size-4" /> Existing Add-ons ({data.addons.length})</h2>
            {data.addons.length === 0 ? <p className="py-4 text-muted-foreground">No add-ons configured yet.</p> : data.addons.map((a) => (
              <div key={String(a.id)} className="flex flex-wrap justify-between gap-2 rounded-xl border border-border bg-background px-3.5 py-2.5">
                <span><strong className="text-foreground">{String(a.name)}</strong> <span className="text-muted-foreground">({String(a.addon_type)})</span></span>
                <span className="font-mono">{inr(a.price_paise)} / {String(a.billing_cycle)} · {a.enabled ? "Active" : "Disabled"}</span>
              </div>
            ))}
          </div>
        </>
      )}

      {mode === "migrations" && (
        <div className="rounded-2xl border border-border bg-card p-5 space-y-2.5 text-xs">
          {data.migrations.length === 0 ? <p className="py-6 text-center text-muted-foreground">No migration requests yet.</p> : data.migrations.map((m) => (
            <div key={String(m.id)} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background px-4 py-3">
              <div>
                <p className="font-semibold text-foreground">{String(m.service_name)} · {String(m.from_location)} → {String(m.to_location)}</p>
                <p className="text-[11px] text-muted-foreground">{String(m.owner_email)} · {String(m.status)}</p>
              </div>
              <div className="flex gap-1.5">
                <button type="button" onClick={() => void reviewMigration(String(m.id), "approved")} className="rounded-lg border border-success/40 px-2.5 py-1 text-[11px] text-success"><Check className="inline size-3" /> Approve</button>
                <button type="button" onClick={() => void reviewMigration(String(m.id), "completed")} className="rounded-lg border border-border px-2.5 py-1 text-[11px]">Complete</button>
                <button type="button" onClick={() => void reviewMigration(String(m.id), "rejected")} className="rounded-lg border border-destructive/40 px-2.5 py-1 text-[11px] text-destructive"><X className="inline size-3" /> Reject</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {(mode === "upgrades" || mode === "downgrades" || mode === "history") && (
        <div className="rounded-2xl border border-border bg-card p-5 overflow-x-auto text-xs">
          {changes.length === 0 ? <p className="py-6 text-center text-muted-foreground">No modification records yet.</p> : (
            <table className="w-full min-w-[700px] text-left">
              <thead><tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground"><th className="py-2 pr-3">Service</th><th className="py-2 pr-3">Owner</th><th className="py-2 pr-3">Type</th><th className="py-2 pr-3">Change</th><th className="py-2 pr-3">Amount</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Action</th></tr></thead>
              <tbody className="divide-y divide-border">
                {changes.map((c) => (
                  <tr key={String(c.id)}>
                    <td className="py-2.5 pr-3 font-medium">{String(c.service_name)}</td>
                    <td className="py-2.5 pr-3 text-muted-foreground">{String(c.owner_email)}</td>
                    <td className="py-2.5 pr-3 uppercase font-mono text-[10px]">{String(c.kind)}</td>
                    <td className="py-2.5 pr-3 font-mono text-[11px]">{String(c.from_plan_id)} → {String(c.to_plan_id)}</td>
                    <td className="py-2.5 pr-3 font-mono">{inr(c.prorated_paise)}</td>
                    <td className="py-2.5 pr-3 uppercase text-[10px]">{String(c.status)}</td>
                    <td className="py-2.5 pr-3">
                      {["reconciling", "failed"].includes(String(c.status)) && (
                        <button type="button" onClick={() => void retryChange(String(c.id))} className="rounded-lg border border-border px-2.5 py-1 text-[11px]">Retry</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  )
}
