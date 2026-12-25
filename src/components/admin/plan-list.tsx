import { useState } from "react"
import { apiJson } from "../../lib/auth-client"
import { RouteLink } from "../../router"

type Plan = Record<string, unknown>
const field = "mt-1 block w-full rounded-lg border border-input bg-background px-3 py-2"
const button = "rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
const kinds: Record<string,string> = {minecraft:"Minecraft", "discord-bot":"Discord bots", "hourly-lab":"Hourly Lab", game:"Game servers", vps:"VPS", vds:"VDS"}
const amounts = {
  weekly_paise:"Weekly (₹)", monthly_paise:"Monthly (₹)", yearly_paise:"Yearly (₹)", hourly_rate_per_gb_paise:"Hourly per GB (₹)"
}
const specs = { ram_gb:"RAM (GB)", cpu_percent:"CPU (%)", storage_gb:"Storage (GB)", backups:"Backups", databases:"Databases", ports:"Ports" }

function price(plan: Plan) {
  const hourly = plan.hourly_rate_per_gb_paise
  const amount = hourly ?? plan.monthly_paise
  if (amount == null) return plan.pricing_model === "inquiry" ? "On request" : "—"
  const formatted = "₹" + (Number(amount)/100).toLocaleString("en-IN")
  if (plan.pricing_model === "inquiry") return "From " + formatted
  return formatted + (hourly != null ? "/GB/hour" : "/month")
}

function PlanEditor({ plan, close, reload }: { plan: Plan; close: ()=>void; reload: ()=>Promise<void> }) {
  const [kind, setKind] = useState(String(plan.product_kind ?? "minecraft"))
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    function number(key: string) {
      const value = form.get(key)
      return value ? Number(value) : null
    }
    function paise(key: string) {
      const value = number(key)
      return value == null ? null : Math.round(value * 100)
    }
    const body = {
      planId: plan.plan_id ?? kind + "-" + crypto.randomUUID(),
      productKind: kind, name: form.get("name"), description: form.get("description"),
      categoryId: plan.category_id ?? "cat-" + (kind === "game" ? "games" : kind),
      tier: form.get("tier") || plan.tier || null, status: form.get("status"),
      ramGb: number("ram_gb"), cpuPercent: number("cpu_percent"), storageGb: number("storage_gb"),
      backups: number("backups") ?? 0, databases: number("databases") ?? 0, ports: number("ports") ?? 1,
      weeklyPaise: paise("weekly_paise"), monthlyPaise: paise("monthly_paise"),
      yearlyPaise: paise("yearly_paise"), hourlyRatePerGbPaise: paise("hourly_rate_per_gb_paise"),
      pricingModel: plan.pricing_model ?? (kind === "hourly-lab" ? "per_gb_hour" : ["vps","vds"].includes(kind) ? "inquiry" : "fixed"),
      badge: plan.badge ?? null, featured: Boolean(plan.featured), recommended: Boolean(plan.recommended)
    }
    setSaving(true)
    try {
      const res = await apiJson<{error?:string}>("/api/admin/plans", {method:"POST", body:JSON.stringify(body)})
      if (!res.ok) return setError(res.data?.error || "Could not save this plan.")
      await reload()
      close()
    } catch {
      setError("Unable to confirm the update. Refresh to check the plan.")
    } finally { setSaving(false) }
  }
  return <form onSubmit={save} className="space-y-5 rounded-xl border border-border p-5 text-sm">
    <h2 className="text-lg font-semibold">{String(plan.name ?? "New plan")}</h2>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <label>Plan name<input required minLength={2} name="name" defaultValue={String(plan.name ?? "")} className={field}/></label>
      <label>Product<select className={field} disabled={!!plan.plan_id} value={kind} onChange={e=>setKind(e.target.value)}>
        {Object.entries(kinds).map(([id,name])=><option key={id} value={id}>{name}</option>)}
      </select></label>
      {["minecraft","hourly-lab"].includes(kind) && <label>Tier<select name="tier" required defaultValue={String(plan.tier ?? "")} className={field}>
        <option value="">Choose tier</option><option value="budget">Budget</option><option value="standard">Standard</option><option value="premium">Premium</option>
      </select></label>}
      <label>Visibility<select className={field} name="status" defaultValue={String(plan.status ?? "draft")}>
        <option value="draft">Draft</option><option value="published">Published</option><option value="archived">Archived</option>
      </select></label>
      <label className="sm:col-span-2">Description<input className={field} name="description" defaultValue={String(plan.description ?? "")}/></label>
      {Object.entries(specs).map(([key,title])=><label key={key}>{title}<input className={field} type="number" min={key==="ports"?1:0} step={key.endsWith("_gb")?"any":1} name={key} defaultValue={String(plan[key] ?? (key==="ports"?1:""))}/></label>)}
      {Object.entries(amounts).map(([key,title])=><label key={key}>{title}<input className={field} type="number" min="0" step=".01" name={key} defaultValue={plan[key]==null?"":Number(plan[key])/100}/></label>)}
    </div>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <button className={button} disabled={saving}>{saving?"Saving…":"Save plan"}</button>
    <button type="button" className="ml-5" onClick={close}>Cancel</button>
  </form>
}

export function PlanList({plans, overview, reload}: {plans:Plan[]; overview:boolean; reload:()=>Promise<void>}) {
  const [kind,setKind] = useState(() => new URLSearchParams(globalThis.location?.search).get("kind") ?? "")
  const [query,setQuery] = useState("")
  const [editing,setEditing] = useState<Plan|null>(null)
  const filtered = plans.filter(p=>(!kind || p.product_kind===kind) && [p.name,p.tier,p.subcategory,p.ram_gb].join(" ").toLowerCase().includes(query.trim().toLowerCase()))
  if (editing) return <PlanEditor plan={editing} reload={reload} close={()=>setEditing(null)}/>
  if (overview) return <section className="space-y-4">
    <h1 className="text-xl font-semibold">Products</h1>
    {Object.entries(kinds).map(([id,name])=>{
      const group = plans.filter(p=>p.product_kind===id)
      return <div key={id} className="flex items-center justify-between rounded-xl border border-border bg-card p-4">
        <div><h2 className="font-semibold">{name}</h2><p className="text-sm text-muted-foreground">{group.length} plans · {group.filter(p=>p.status==="published").length} published</p></div>
        <RouteLink className="text-sm underline" to={"/admin/products/plans?kind="+id}>View plans</RouteLink>
      </div>
    })}
  </section>
  return <section className="space-y-4 rounded-xl border border-border bg-card p-5">
    <header className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-lg font-semibold">Plans · {filtered.length}</h1>
      <button className={button} onClick={()=>setEditing({product_kind:kind||"minecraft"})}>New plan</button></header>
    <div className="flex flex-wrap gap-3 text-sm">
      <select className="rounded-lg border border-input bg-background p-2" aria-label="Product" value={kind} onChange={e=>setKind(e.target.value)}>
        <option value="">All products</option>{Object.entries(kinds).map(([id,name])=><option key={id} value={id}>{name}</option>)}
      </select>
      <input className="rounded-lg border border-input bg-background p-2" type="search" aria-label="Search plans" placeholder="Search by name, tier or RAM" value={query} onChange={e=>setQuery(e.target.value)}/>
    </div>
    {!filtered.length && <p>No plans match this selection.</p>}
    {filtered.map(p=><button key={String(p.plan_id)} className="grid w-full items-center gap-2 border-t border-border py-3 text-left text-sm hover:bg-accent sm:grid-cols-[2fr_1fr_1fr_auto]" onClick={()=>setEditing(p)}>
      <span className="font-medium">{String(p.name)}<small className="block text-muted-foreground">{kinds[String(p.product_kind)]}</small></span>
      <span>{p.ram_gb ? Number(p.ram_gb)+" GB RAM":"—"}</span><span>{price(p)}</span><span className="capitalize">{String(p.status)} · Edit</span>
    </button>)}
  </section>
}
