import { useState } from "react"

type RecordRow = Record<string, unknown>

function label(key: string) {
  const words = key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_.-]/g, " ").replace(/ paise$/i, "")
  return words.charAt(0).toUpperCase() + words.slice(1)
}

function display(key: string, value: unknown) {
  if (value == null || value === "") return "—"
  if (typeof value === "boolean") return value ? "Yes" : "No"
  if (/paise$/i.test(key) && Number.isFinite(Number(value))) {
    return (Number(value) / 100).toLocaleString("en-IN", { style: "currency", currency: "INR" })
  }
  if (typeof value === "string" && /^\d{4}-\d\d-\d\dT/.test(value) && !isNaN(Date.parse(value))) {
    return new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })
  }
  return /status|event_type|product_kind|billing_cycle|action/.test(key) ? label(String(value)) : String(value)
}

function fields(row: RecordRow) {
  return Object.entries(row).filter(([key]) => !/password|secret|token|authorization|cookie|hash|payload|api_?key|raw_body|socket|session_id/i.test(key))
}

function List({ rows }: { rows: RecordRow[] }) {
  const [query, setQuery] = useState("")
  const keys = [...new Set(rows.flatMap(row => fields(row).filter(([,v]) => typeof v !== "object").map(([k]) => k)))]
  const columns = keys.filter(k => !/(^id$|_id$|Id$)/.test(k)).slice(0, 6)
  const matches = rows.filter(row => keys.some(k => display(k, row[k]).toLowerCase().includes(query.trim().toLowerCase())) || !query)
  return <div className="min-w-0 space-y-3">
    {rows.length > 5 && <input type="search" aria-label="Filter records" placeholder="Filter records…" className="rounded-lg border border-input bg-background px-3 py-2 text-sm" value={query} onChange={e => setQuery(e.target.value)} />}
    {!matches.length ? <p className="py-5 text-sm text-muted-foreground">{rows.length ? "No matching records." : "No records yet."}</p> :
      <div className="overflow-x-auto"><table className="w-full text-left text-sm">
        <thead className="text-xs text-muted-foreground"><tr>{columns.map(k => <th className="p-3" key={k}>{label(k)}</th>)}<th>Details</th></tr></thead>
        <tbody>{matches.map((row,i) => <tr key={String(row.id ?? i)} className="border-t border-border align-top">
          {columns.map(k => <td key={k} className="max-w-72 break-words p-3">{display(k,row[k])}</td>)}
          <td className="py-3"><details><summary className="cursor-pointer">View</summary><div className="mt-3 w-72"><AdminRecords value={row}/></div></details></td>
        </tr>)}</tbody>
      </table></div>}
  </div>
}

export function AdminRecords({ value }: { value: unknown }) {
  if (Array.isArray(value)) return <List rows={value.map(item => item && typeof item === "object" ? item : {value:item})}/>
  if (!value || typeof value !== "object") return <p className="text-sm text-muted-foreground">{value == null ? "No details available." : display("", value)}</p>
  const entries = fields(value as RecordRow)
  const details = entries.filter(([,v]) => v !== null && typeof v === "object")
  const summary = entries.filter(([,v]) => v !== null && typeof v !== "object")
  if (!details.length && !summary.length) return <p className="text-muted-foreground">No saved details yet.</p>
  return <div className="min-w-0 space-y-5">
    {summary.length > 0 && <dl className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr))]">
      {summary.map(([k,v]) => <div key={k} className="rounded-lg bg-surface-subtle p-3">
        <dt className="mb-1 text-xs text-muted-foreground">{label(k)}</dt>
        <dd className="break-words text-sm font-medium">{display(k,v)}</dd>
      </div>)}
    </dl>}
    {details.map(([k,v]) => <section key={k} className="min-w-0 space-y-3">
      {k !== "items" && <h3 className="text-sm font-semibold">{label(k)}</h3>}
      <AdminRecords value={v}/>
    </section>)}
  </div>
}
