import { ArrowDown, ArrowUp, Download, RefreshCw, RotateCcw, Trash2 } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"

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
          <input value={couponCode} onChange={(e) => setCouponCode(e.target.value)} placeholder="Optional public coupon code" className="h-9 rounded-xl border border-input bg-background px-3 font-mono text-xs" />
          <input value={ctaHref} onChange={(e) => setCtaHref(e.target.value)} placeholder="Redeem URL (/minecraft/budget)" className="h-9 rounded-xl border border-input bg-background px-3 text-xs" />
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
  onNotify,
}: {
  pathname?: string
  data?: Record<string, unknown>
  reload?: () => Promise<void>
  onNotify: (msg: string, err?: boolean) => void
}) {
  const [plans, setPlans] = React.useState<Array<Record<string, unknown>>>([])
  const [history, setHistory] = React.useState<Array<Record<string, unknown>>>([])
  const [q, setQ] = React.useState("")
  const [bulkMode, setBulkMode] = React.useState<"percent_inc" | "per_gb_monthly_paise">("per_gb_monthly_paise")
  const [bulkValue, setBulkValue] = React.useState("4000")
  const [bulkTier, setBulkTier] = React.useState("budget")
  const [bulkPreview, setBulkPreview] = React.useState<Array<Record<string, unknown>> | null>(null)

  const [newPlanId, setNewPlanId] = React.useState("")
  const [newPlanName, setNewPlanName] = React.useState("")
  const [newPlanKind, setNewPlanKind] = React.useState("game")
  const [newPlanRam, setNewPlanRam] = React.useState("4")
  const [newPlanPriceInr, setNewPlanPriceInr] = React.useState("299")

  const load = React.useCallback(async () => {
    const [p, h] = await Promise.all([
      apiJson<{ items: Array<Record<string, unknown>> }>(`/api/admin/plans${q ? `?q=${encodeURIComponent(q)}` : ""}`),
      apiJson<{ items: Array<Record<string, unknown>> }>("/api/admin/catalog/history"),
    ])
    if (p.ok) setPlans(p.data.items ?? [])
    if (h.ok) setHistory(h.data.items ?? [])
  }, [q])
  React.useEffect(() => { void load() }, [load])

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-5">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Database-Backed Catalog ({plans.length} plans)</h2>
          <p className="text-xs text-muted-foreground">Authoritative PostgreSQL catalog — changes take effect without rebuilding.</p>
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

      <div className="grid gap-5 lg:grid-cols-2">
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            const r = await apiJson("/api/admin/plans", {
              method: "POST",
              body: JSON.stringify({
                planId: newPlanId,
                name: newPlanName,
                productKind: newPlanKind,
                ramGb: Number(newPlanRam),
                monthlyPaise: Math.round(Number(newPlanPriceInr) * 100),
                status: "published",
              }),
            })
            if (r.ok) { setNewPlanId(""); setNewPlanName(""); onNotify("Plan published."); void load() }
            else onNotify(String((r.data as { error?: string })?.error ?? "Plan save failed."), true)
          }}
          className="space-y-3 rounded-2xl border border-border bg-card p-5"
        >
          <h3 className="text-sm font-semibold text-foreground">Create / Update Plan</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            <input required value={newPlanId} onChange={(e) => setNewPlanId(e.target.value)} placeholder="plan-id (lowercase-hyphens)" className="h-9 rounded-xl border border-input bg-background px-3 font-mono text-xs" />
            <input required value={newPlanName} onChange={(e) => setNewPlanName(e.target.value)} placeholder="Plan Name" className="h-9 rounded-xl border border-input bg-background px-3 text-xs" />
            <select value={newPlanKind} onChange={(e) => setNewPlanKind(e.target.value)} className="h-9 rounded-xl border border-input bg-background px-2 text-xs">
              <option value="minecraft">Minecraft</option>
              <option value="game">Game</option>
              <option value="discord-bot">Discord Bot</option>
              <option value="hourly-lab">Hourly Lab</option>
            </select>
            <input required type="number" value={newPlanRam} onChange={(e) => setNewPlanRam(e.target.value)} placeholder="RAM GB" className="h-9 rounded-xl border border-input bg-background px-3 text-xs" />
            <input required type="number" value={newPlanPriceInr} onChange={(e) => setNewPlanPriceInr(e.target.value)} placeholder="Monthly INR (₹)" className="h-9 rounded-xl border border-input bg-background px-3 text-xs" />
          </div>
          <button type="submit" className="h-9 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground">Publish plan</button>
        </form>

        <div className="space-y-3 rounded-2xl border border-border bg-card p-5">
          <h3 className="text-sm font-semibold text-foreground">Bulk Pricing Editor (Preview → Apply)</h3>
          <div className="grid gap-2 sm:grid-cols-3">
            <input value={bulkTier} onChange={(e) => setBulkTier(e.target.value)} placeholder="Tier (budget)" className="h-9 rounded-xl border border-input bg-background px-3 text-xs" />
            <select value={bulkMode} onChange={(e) => setBulkMode(e.target.value as "percent_inc" | "per_gb_monthly_paise")} className="h-9 rounded-xl border border-input bg-background px-2 text-xs">
              <option value="per_gb_monthly_paise">₹/GB/mo (paise)</option>
              <option value="percent_inc">Increase %</option>
            </select>
            <input type="number" value={bulkValue} onChange={(e) => setBulkValue(e.target.value)} placeholder="Value" className="h-9 rounded-xl border border-input bg-background px-3 text-xs" />
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={async () => {
              const r = await apiJson<{ changes: Array<Record<string, unknown>> }>("/api/admin/pricing/bulk", { method: "POST", body: JSON.stringify({ productKind: "minecraft", tier: bulkTier, mode: bulkMode, value: Number(bulkValue), preview: true }) })
              if (r.ok) setBulkPreview(r.data.changes ?? [])
            }} className="h-9 rounded-xl border border-border bg-background px-3 text-xs font-medium">Preview diff</button>
            <button type="button" disabled={!bulkPreview} onClick={async () => {
              const r = await apiJson("/api/admin/pricing/bulk", { method: "POST", body: JSON.stringify({ productKind: "minecraft", tier: bulkTier, mode: bulkMode, value: Number(bulkValue), preview: false }) })
              if (r.ok) { setBulkPreview(null); onNotify("Bulk pricing applied (rollback snapshot saved)."); void load() }
            }} className="h-9 rounded-xl bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-40">Apply live</button>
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
      </div>

      <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-foreground">Catalog History &amp; Rollback</h3>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter plans…" className="h-8 rounded-lg border border-input bg-background px-2.5 text-xs" />
        </div>
        <ul className="divide-y divide-border text-xs">
          {history.slice(0, 10).map((h) => (
            <li key={String(h.id)} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="font-mono">{String(h.action)} · {String(h.entity_type)}:{String(h.entity_id)} ({String(h.affected_count)} rows)</span>
              {Boolean(h.previous_json) && (
                <button type="button" onClick={async () => {
                  const r = await apiJson(`/api/admin/catalog/history/${encodeURIComponent(String(h.id))}/rollback`, { method: "POST" })
                  if (r.ok) { onNotify("Rolled back catalog change."); void load() }
                }} className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[11px]">
                  <RefreshCw className="size-3" /> Rollback
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
