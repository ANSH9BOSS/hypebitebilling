import { CatalogDirectory } from "./catalog-directory"
import { PlanList } from "./plan-list"
import { ArrowDown, ArrowUp, Download, RefreshCw, RotateCcw, Trash2 } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { CouponSelect } from "./selectors"

function inr(paise: unknown): string {
  const n = Number(paise)
  if (!Number.isFinite(n)) return "—"
  return `₹${(n / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
}

export function AdminHeroEditor({ onNotify }: { onNotify: (msg: string, err?: boolean) => void }) {
  const [versions, setVersions] = React.useState<Array<Record<string, unknown>>>([])
  const [headline, setHeadline] = React.useState("High-Performance Hosting Built for India")
  const [subcopy, setSubcopy] = React.useState("Low-latency Minecraft, game servers, Discord bots, and VPS infrastructure.")
  const [ctaLabel, setCtaLabel] = React.useState("Explore Minecraft plans")
  const [ctaHref, setCtaHref] = React.useState("/minecraft/budget")
  const [banner, setBanner] = React.useState("")
  const [previewDevice, setPreviewDevice] = React.useState<"desktop" | "tablet" | "mobile">("desktop")
  const [previewTheme, setPreviewTheme] = React.useState<"dark" | "light">("dark")

  const load = React.useCallback(async () => {
    const r = await apiJson<{ versions: Array<Record<string, unknown>> }>("/api/admin/website/hero")
    if (r.ok) {
      setVersions(r.data.versions ?? [])
      const pub = r.data.versions?.find((v) => v.status === "published") ?? r.data.versions?.[0]
      if (pub) {
        setHeadline(String(pub.hero_headline ?? headline))
        setSubcopy(String(pub.hero_subcopy ?? subcopy))
        setCtaLabel(String(pub.primary_cta_label ?? ctaLabel))
        setCtaHref(String(pub.primary_cta_href ?? ctaHref))
        setBanner(String(pub.homepage_banner_text ?? ""))
      }
    }
  }, [])

  React.useEffect(() => { void load() }, [load])

  const save = async (publishNow: boolean) => {
    const r = await apiJson("/api/admin/website/hero", {
      method: "POST",
      body: JSON.stringify({
        heroHeadline: headline,
        heroSubcopy: subcopy,
        primaryCtaLabel: ctaLabel,
        primaryCtaHref: ctaHref,
        homepageBannerText: banner,
        publishNow,
      }),
    })
    if (r.ok) { onNotify(publishNow ? "Hero published live (no rebuild required)." : "Hero draft saved."); void load() }
    else onNotify(String((r.data as { error?: string })?.error ?? "Save failed."), true)
  }

  const widthCls = previewDevice === "mobile" ? "max-w-[360px]" : previewDevice === "tablet" ? "max-w-[680px]" : "max-w-full"

  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-3 rounded-2xl border border-border bg-card p-5">
          <h2 className="text-sm font-semibold text-foreground">Hero Section Editor</h2>
          <input value={headline} onChange={(e) => setHeadline(e.target.value)} placeholder="Main heading" className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm" />
          <textarea rows={3} value={subcopy} onChange={(e) => setSubcopy(e.target.value)} placeholder="Supporting description" className="w-full rounded-xl border border-input bg-background p-3 text-sm" />
          <div className="grid gap-2 sm:grid-cols-2">
            <input value={ctaLabel} onChange={(e) => setCtaLabel(e.target.value)} placeholder="Primary button text" className="h-9 rounded-xl border border-input bg-background px-3 text-xs" />
            <input value={ctaHref} onChange={(e) => setCtaHref(e.target.value)} placeholder="Button URL (/minecraft/budget)" className="h-9 rounded-xl border border-input bg-background px-3 text-xs" />
          </div>
          <input value={banner} onChange={(e) => setBanner(e.target.value)} placeholder="Optional hero banner notice" className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs" />
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="button" onClick={() => void save(false)} className="h-9 rounded-xl border border-border bg-background px-4 text-xs font-medium">Save draft</button>
            <button type="button" onClick={() => void save(true)} className="h-9 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground">Publish live</button>
          </div>
        </div>

        <div className="space-y-3 rounded-2xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">Live Preview</h2>
            <div className="flex gap-1 text-[11px]">
              {(["desktop", "tablet", "mobile"] as const).map((d) => (
                <button key={d} type="button" onClick={() => setPreviewDevice(d)} className={`rounded border px-2 py-0.5 capitalize ${previewDevice === d ? "border-silver bg-accent" : "border-border"}`}>{d}</button>
              ))}
              <button type="button" onClick={() => setPreviewTheme((t) => (t === "dark" ? "light" : "dark"))} className="rounded border border-border px-2 py-0.5 capitalize">{previewTheme}</button>
            </div>
          </div>
          <div className={`mx-auto rounded-xl border p-8 text-center transition-all ${widthCls} ${previewTheme === "dark" ? "border-zinc-800 bg-zinc-950 text-zinc-100" : "border-zinc-300 bg-[#faf9f6] text-zinc-900"}`}>
            {banner && <p className="mb-3 inline-block rounded-full border border-current/20 px-3 py-0.5 text-[11px]">{banner}</p>}
            <h3 className="text-xl font-semibold tracking-tight sm:text-2xl">{headline}</h3>
            <p className="mx-auto mt-2 max-w-md text-xs opacity-75">{subcopy}</p>
            <span className={`mt-4 inline-flex rounded-lg px-4 py-2 text-xs font-semibold ${previewTheme === "dark" ? "bg-zinc-100 text-zinc-950" : "bg-zinc-900 text-white"}`}>{ctaLabel}</span>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-border bg-card p-5">
        <h3 className="mb-3 text-sm font-semibold text-foreground">Version History ({versions.length})</h3>
        <ul className="divide-y divide-border text-xs">
          {versions.map((v) => (
            <li key={String(v.id)} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <span><strong className="font-mono">v{String(v.version_number)}</strong> · {String(v.status)} · {String(v.hero_headline)}</span>
              {v.status !== "published" && (
                <button
                  type="button"
                  onClick={async () => {
                    const r = await apiJson(`/api/admin/website/hero/${encodeURIComponent(String(v.id))}/publish`, { method: "POST" })
                    if (r.ok) { onNotify(`Restored & published v${String(v.version_number)}.`); void load() }
                  }}
                  className="inline-flex items-center gap-1 rounded border border-border px-2.5 py-1 hover:border-silver/45"
                >
                  <RotateCcw className="size-3" /> Restore
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

export function AdminAnnouncementsManager({ onNotify }: { onNotify: (msg: string, err?: boolean) => void }) {
  const [items, setItems] = React.useState<Array<Record<string, unknown>>>([])
  const [title, setTitle] = React.useState("")
  const [summary, setSummary] = React.useState("")
  const [body, setBody] = React.useState("")
  const [category, setCategory] = React.useState("update")
  const [status, setStatus] = React.useState<"draft" | "published">("published")
  const [couponCode, setCouponCode] = React.useState("")
  const [ctaHref, setCtaHref] = React.useState("/minecraft/budget")

  const load = React.useCallback(async () => {
    const r = await apiJson<{ items: Array<Record<string, unknown>> }>("/api/admin/announcements")
    if (r.ok) setItems(r.data.items ?? [])
  }, [])
  React.useEffect(() => { void load() }, [load])

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          const r = await apiJson("/api/admin/announcements", {
            method: "POST",
            body: JSON.stringify({
              title, summary, body, category, status,
              couponCode: couponCode.trim() || null,
              ctaHref: ctaHref.trim() || null,
              displayPositions: ["homepage", "dashboard"],
              showCountdown: Boolean(couponCode.trim()),
            }),
          })
          if (r.ok) { setTitle(""); setSummary(""); setBody(""); setCouponCode(""); onNotify("Announcement saved."); void load() }
          else onNotify(String((r.data as { error?: string })?.error ?? "Failed."), true)
        }}
        className="space-y-3 rounded-2xl border border-border bg-card p-5"
      >
        <h2 className="text-sm font-semibold text-foreground">Create Announcement / Promotion</h2>
        <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs" />
        <input required value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Short description" className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs" />
        <textarea required rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Full announcement text" className="w-full rounded-xl border border-input bg-background p-3 text-xs" />
        <div className="grid gap-2 sm:grid-cols-2">
          <select value={category} onChange={(e) => setCategory(e.target.value)} className="h-9 rounded-xl border border-input bg-background px-2 text-xs">
            <option value="update">Update</option>
            <option value="offer">Offer</option>
            <option value="maintenance">Maintenance</option>
            <option value="incident">Incident</option>
          </select>
          <select value={status} onChange={(e) => setStatus(e.target.value as "draft" | "published")} className="h-9 rounded-xl border border-input bg-background px-2 text-xs">
            <option value="published">Published (Live)</option>
            <option value="draft">Draft</option>
          </select>
          <CouponSelect
            label="Linked public coupon (optional)"
            onlyPublic
            value={couponCode}
            onChange={(code) => setCouponCode(code)}
          />
          <label className="space-y-1 text-xs">
            <span className="block text-[11px] font-medium text-muted-foreground">Redeem URL</span>
            <input value={ctaHref} onChange={(e) => setCtaHref(e.target.value)} placeholder="/minecraft/budget" className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs" />
          </label>
        </div>
        <button type="submit" className="h-9 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground">Save announcement</button>
      </form>

      <div className="rounded-2xl border border-border bg-card p-5">
        <h2 className="mb-3 text-sm font-semibold text-foreground">All Announcements ({items.length})</h2>
        <ul className="divide-y divide-border text-xs">
          {items.map((a) => (
            <li key={String(a.id)} className="flex items-start justify-between gap-3 py-3">
              <div>
                <p className="font-semibold text-foreground">{String(a.title)}</p>
                <p className="text-muted-foreground">{String(a.category)} · {String(a.status)}{a.coupon_code ? ` · ${String(a.coupon_code)}` : ""}</p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await apiJson(`/api/admin/announcements/${encodeURIComponent(String(a.id))}`, { method: "DELETE" })
                  onNotify("Announcement deleted."); void load()
                }}
                aria-label="Delete announcement"
                className="rounded border border-destructive/35 p-1.5 text-destructive"
              >
                <Trash2 className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

export function AdminSectionManager({ onNotify }: { onNotify: (msg: string, err?: boolean) => void }) {
  const [sections, setSections] = React.useState<Array<Record<string, unknown>>>([])
  const load = React.useCallback(async () => {
    const r = await apiJson<{ items: Array<Record<string, unknown>> }>("/api/admin/website/sections")
    if (r.ok) setSections(r.data.items ?? [])
  }, [])
  React.useEffect(() => { void load() }, [load])

  const saveAll = async (next: Array<Record<string, unknown>>) => {
    setSections(next)
    const r = await apiJson("/api/admin/website/sections", {
      method: "PUT",
      body: JSON.stringify({
        sections: next.map((s, idx) => ({
          sectionKey: String(s.section_key),
          title: String(s.title),
          enabled: Boolean(s.enabled),
          sortOrder: idx + 1,
          layout: String(s.layout ?? "default"),
        })),
      }),
    })
    if (r.ok) onNotify("Homepage sections updated.")
    else onNotify("Failed to update sections.", true)
  }

  return (
    <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">Homepage Section Manager</h2>
        <button type="button" onClick={async () => { await apiJson("/api/admin/website/sections/reset-default", { method: "POST" }); onNotify("Restored default layout."); void load() }} className="h-8 rounded-lg border border-border px-3 text-xs">Restore Default Layout</button>
      </div>
      <ul className="divide-y divide-border text-xs">
        {sections.map((s, i) => (
          <li key={String(s.section_key)} className="flex items-center justify-between gap-3 py-2.5">
            <label className="flex items-center gap-2.5 font-medium text-foreground">
              <input type="checkbox" checked={Boolean(s.enabled)} onChange={(e) => {
                const copy = [...sections]; copy[i] = { ...s, enabled: e.target.checked }; void saveAll(copy)
              }} />
              <span>{String(s.title)}</span>
              <span className="font-mono text-[10px] text-muted-foreground">{String(s.section_key)}</span>
            </label>
            <div className="flex gap-1">
              <button type="button" disabled={i === 0} onClick={() => { const c = [...sections]; [c[i - 1], c[i]] = [c[i], c[i - 1]]; void saveAll(c) }} className="rounded border border-border p-1 disabled:opacity-40"><ArrowUp className="size-3.5" /></button>
              <button type="button" disabled={i === sections.length - 1} onClick={() => { const c = [...sections]; [c[i + 1], c[i]] = [c[i], c[i + 1]]; void saveAll(c) }} className="rounded border border-border p-1 disabled:opacity-40"><ArrowDown className="size-3.5" /></button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function AdminProductsManager({
  pathname, data, reload: load, onNotify,
}: {
  pathname: string
  data: Record<string, unknown>
  reload: () => Promise<void>
  onNotify: (msg: string, err?: boolean) => void
}) {
  const plans = (data.items ?? []) as Array<Record<string, unknown>>
  const history = plans.filter(row => ["plan","category","bulk_pricing","catalog","addon"].includes(String(row.entity_type)))
  const [bulkMode, setBulkMode] = React.useState<"percent_inc" | "per_gb_monthly_paise">("per_gb_monthly_paise")
  const [bulkValue, setBulkValue] = React.useState("40")
  const [bulkTier, setBulkTier] = React.useState("budget")
  const [bulkPreview, setBulkPreview] = React.useState<Array<Record<string, unknown>> | null>(null)

  const [busy, setBusy] = React.useState(false)
  const isPricing = pathname.endsWith("/pricing")
  const isHistory = pathname.endsWith("/history")
  if (pathname.endsWith("/categories") || pathname.endsWith("/addons")) {
    return <CatalogDirectory addons={pathname.endsWith("/addons")} data={data} reload={load}/>
  }
  if (!isPricing && !isHistory && !pathname.endsWith("/import")) {
    return <PlanList plans={plans} overview={pathname === "/admin/products"} reload={load}/>
  }
  async function updatePrices(preview: boolean) {
    setBusy(true)
    try {
      const value = bulkMode === "percent_inc" ? Number(bulkValue) : Math.round(Number(bulkValue)*100)
      const result = await apiJson<{changes: Array<Record<string, unknown>>}>("/api/admin/pricing/bulk", {
        method: "POST", body: JSON.stringify({ productKind:"minecraft", tier:bulkTier, mode:bulkMode, value, preview })
      })
      if (!result.ok) return onNotify("Could not update prices. Check the amount and try again.", true)
      setBulkPreview(preview ? result.data.changes : null)
      if (!preview) onNotify("Monthly prices updated.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-5">
      {pathname.endsWith("/import") &&
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-5">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Import catalog · {plans.length} existing plans</h2>
          <p className="text-xs text-muted-foreground">Add missing official plans and keep your existing prices.</p>
        </div>
        <button
          type="button"
          onClick={async () => {
            const r = await apiJson<{ summary?: Record<string, number> }>("/api/admin/catalog/import", { method: "POST", body: JSON.stringify({ overwrite: false }) })
            if (r.ok) { onNotify(`Imported official catalog (${r.data.summary?.totalInsertedOrPresent ?? 0} entries ready).`); void load() }
            else onNotify("Import failed.", true)
          }}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground"
        >
          <Download className="size-3.5" /> Import Official Catalog
        </button>
      </div>

      }
      {isPricing &&
        <div className="space-y-4 rounded-2xl border border-border bg-card p-5">
          <h2 className="text-lg font-semibold">Minecraft monthly pricing</h2>
          <fieldset disabled={busy} onChange={() => setBulkPreview(null)} className="grid gap-4 text-sm sm:grid-cols-3">
            <label>Tier<select value={bulkTier} onChange={e=>setBulkTier(e.target.value)} className="mt-1 block w-full rounded-lg border border-input bg-background p-2">
              <option value="budget">Budget</option><option value="standard">Standard</option><option value="premium">Premium</option>
            </select></label>
            <label>Adjustment<select value={bulkMode} onChange={e=>setBulkMode(e.target.value as typeof bulkMode)} className="mt-1 block w-full rounded-lg border border-input bg-background p-2">
              <option value="per_gb_monthly_paise">Set monthly rate per GB</option><option value="percent_inc">Increase by percentage</option>
            </select></label>
            <label>{bulkMode==="percent_inc"?"Increase (%)":"Rate (₹/GB)"}<input type="number" min="0.01" step=".01" value={bulkValue} onChange={e=>setBulkValue(e.target.value)} className="mt-1 block w-full rounded-lg border border-input bg-background p-2"/></label>
          </fieldset>
          <div className="flex gap-3 text-sm">
            <button disabled={busy || !(Number(bulkValue)>0)} onClick={()=>void updatePrices(true)} className="rounded-lg border border-border px-4 py-2">Preview changes</button>
            <button disabled={busy || !bulkPreview?.length} onClick={()=>void updatePrices(false)} className="rounded-lg bg-primary px-4 py-2 text-primary-foreground disabled:opacity-40">Apply prices</button>
          </div>
          {bulkPreview && (
            <ul className="max-h-36 overflow-y-auto divide-y divide-border text-[11px] font-mono">
              {bulkPreview.map((c) => (
                <li key={String(c.planId)} className="flex justify-between py-1">
                  <span>{String(c.name)}</span>
                  <span>{inr(c.previousPaise)} → {inr(c.newPaise)} ({String(c.deltaPercent)}%)</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      }
      {isHistory &&
      <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
        <h2 className="text-lg font-semibold">Catalog history</h2>
        {!history.length && <p>No catalog changes in recent activity.</p>}
        <ul className="divide-y divide-border text-sm">
          {history.map((h) => (
            <li key={String(h.id)} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div>
                <p className="capitalize">{String(h.entity_type).replaceAll("_"," ")} · {String(h.action)} · {String(h.affected_count)} affected</p>
                <p className="text-xs text-muted-foreground">{String(h.actor_email ?? "System")} · {new Date(String(h.created_at)).toLocaleString("en-IN")}</p>
              </div>
              {Boolean(h.previous_json) && ["plan","bulk_pricing"].includes(String(h.entity_type)) && (
                <button type="button" onClick={async () => {
                  if (!window.confirm("Restore the previous monthly prices and any saved plan name and status?")) return
                  const r = await apiJson(`/api/admin/catalog/history/${encodeURIComponent(String(h.id))}/rollback`, { method: "POST" })
                  if (r.ok) { onNotify("Rolled back catalog change."); void load() } else onNotify("Could not restore this change.", true)
                }} className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[11px]">
                  <RefreshCw className="size-3" /> Rollback
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
    }</div>
  )
}
