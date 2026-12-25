import { useState, type FormEvent } from "react"
import { apiJson } from "../../lib/auth-client"
import { AdminRecords } from "./admin-records"

type Row = Record<string, unknown>
const input = "mt-1 block w-full rounded-lg border border-input bg-background p-2.5 text-sm"

export function CatalogDirectory({ addons, data, reload }: {
  addons: boolean
  data: Row
  reload: () => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const resource = addons ? "add-on" : "category"
  const rows = (data.items as Row[] ?? []).map(row => addons
    ? { name: row.name, type: row.addon_type, pricePaise: row.price_paise, billingCycle: row.billing_cycle, maximumQuantity: row.max_qty, description: row.description }
    : { name: row.name, page: row.route_path, position: row.sort_order, description: row.description })
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    const form = new FormData(event.currentTarget)
    const name = String(form.get("name")).trim()
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
    const body = { name, slug, description: form.get("description"), ...(addons ? {
      pricePaise: Math.round(Number(form.get("price")) * 100),
      billingCycle: form.get("cycle"), maxQty: Number(form.get("quantity")), addonType: form.get("type")
    } : { routePath: form.get("route"), sortOrder: Number(form.get("position")) }) }
    setSaving(true)
    setError("")
    try {
      const result = await apiJson<{error?:string}>(addons ? "/api/admin/addons" : "/api/admin/categories", {
        method: "POST", body: JSON.stringify(body)
      })
      if (!result.ok) {
        setError(result.data?.error || "Could not save. Check the name and try again.")
        return
      }
      setOpen(false)
      await reload()
    } catch {
      setError("Connection lost. Refresh to check whether the change was saved.")
    } finally {
      setSaving(false)
    }
  }
  return <section className="space-y-5 rounded-2xl border border-border bg-card p-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-lg font-semibold">{addons ? "Add-ons" : "Categories"} · {rows.length}</h1>
      <button className="rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground" onClick={() => {setOpen(!open); setError("")}}>{open ? "Cancel" : "New " + resource}</button>
    </header>
    {open && <form onSubmit={save} className="grid gap-4 rounded-xl border border-border p-4 text-sm sm:grid-cols-2">
      <label>Name<input required minLength={2} maxLength={60} className={input} name="name"/></label>
      <label>Description<input maxLength={300} className={input} name="description"/></label>
      {addons ? <>
        <label>Price (₹)<input className={input} required name="price" type="number" min="0" step="0.01"/></label>
        <label>Billing cycle<select className={input} name="cycle">{["monthly","weekly","yearly"].map(c => <option key={c}>{c}</option>)}</select></label>
        <label>Type<select className={input} name="type">{["ram","cpu","storage","backups","ports","custom"].map(c => <option key={c}>{c}</option>)}</select></label>
        <label>Maximum quantity<input className={input} required type="number" min="1" max="100" defaultValue={5} name="quantity"/></label>
      </> : <>
        <label>Storefront path<input className={input} required name="route" pattern="/[a-zA-Z0-9_/\-]*" placeholder="/games"/></label>
        <label>Display position<input required type="number" name="position" className={input} defaultValue={rows.length+1}/></label>
      </>}
      {error && <p role="alert" className="text-destructive sm:col-span-2">{error}</p>}
      <button disabled={saving} className="justify-self-start rounded-lg bg-primary px-4 py-2 text-primary-foreground">{saving ? "Saving…" : "Save " + resource}</button>
    </form>}
    <AdminRecords value={rows}/>
  </section>
}
