import { Check, ChevronDown, RefreshCw, Search, Sparkles, X } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"

export interface SelectOption<T = unknown> {
  value: string
  label: string
  sublabel?: string
  badge?: string
  disabled?: boolean
  group?: string
  meta?: T
}

export function SearchableSelect<T = unknown>({
  label,
  placeholder = "Search and select…",
  options,
  value,
  onChange,
  onSearchChange,
  onRefresh,
  recentKey,
  loading = false,
  disabled = false,
  allowClear = true,
  emptyText = "No matching options",
}: {
  label?: string
  placeholder?: string
  options: SelectOption<T>[]
  value: string
  onChange: (val: string, opt: SelectOption<T> | null) => void
  onSearchChange?: (q: string) => void
  onRefresh?: () => void
  recentKey?: string
  loading?: boolean
  disabled?: boolean
  allowClear?: boolean
  emptyText?: string
}) {
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [activeIdx, setActiveIdx] = React.useState(0)
  const boxRef = React.useRef<HTMLDivElement>(null)

  const recordRecent = (val: string) => {
    if (!recentKey || !val) return
    try {
      const k = `hb_sel_recent_${recentKey}`
      const prev = JSON.parse(window.localStorage.getItem(k) || "[]") as string[]
      const next = [val, ...prev.filter((x) => x !== val)].slice(0, 5)
      window.localStorage.setItem(k, JSON.stringify(next))
    } catch {}
  }

  const recentIds = React.useMemo(() => {
    if (!recentKey || !open) return [] as string[]
    try { return JSON.parse(window.localStorage.getItem(`hb_sel_recent_${recentKey}`) || "[]") as string[] } catch { return [] }
  }, [recentKey, open])

  const selected = options.find((o) => o.value === value) ?? null

  React.useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", onDoc)
    return () => document.removeEventListener("mousedown", onDoc)
  }, [])

  const filtered = React.useMemo(() => {
    const base = onSearchChange
      ? options
      : !query.trim()
        ? options
        : options.filter((o) =>
            `${o.label} ${o.sublabel ?? ""} ${o.badge ?? ""} ${o.group ?? ""} ${o.value}`
              .toLowerCase()
              .includes(query.trim().toLowerCase())
          )
    if (!query.trim() && recentIds.length > 0) {
      const rank = new Map(recentIds.map((id, i) => [id, i]))
      return [...base].sort((a, b) => (rank.get(a.value) ?? 99) - (rank.get(b.value) ?? 99))
    }
    return base
  }, [options, query, onSearchChange, recentIds])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!open && (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ")) {
      e.preventDefault()
      setOpen(true)
      return
    }
    if (!open) return
    if (e.key === "Escape") { e.preventDefault(); setOpen(false) }
    else if (e.key === "ArrowDown") { e.preventDefault(); setActiveIdx((i) => Math.min(filtered.length - 1, i + 1)) }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActiveIdx((i) => Math.max(0, i - 1)) }
    else if (e.key === "Enter" && filtered[activeIdx] && !filtered[activeIdx].disabled) {
      e.preventDefault()
      recordRecent(filtered[activeIdx].value)
      onChange(filtered[activeIdx].value, filtered[activeIdx])
      setOpen(false)
      setQuery("")
    }
  }

  return (
    <div ref={boxRef} className="relative space-y-1">
      {label && <label className="block text-[11px] font-medium text-muted-foreground">{label}</label>}
      <div className="relative flex items-center">
        <button
          type="button"
          disabled={disabled}
          onClick={() => setOpen((v) => !v)}
          onKeyDown={handleKeyDown}
          className={`flex min-h-9 w-full items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-left text-xs transition-colors ${
            disabled
              ? "cursor-not-allowed border-border/60 bg-surface-subtle text-muted-foreground opacity-60"
              : open
                ? "border-silver bg-background text-foreground ring-2 ring-silver/20"
                : "border-input bg-background text-foreground hover:border-silver/50"
          }`}
        >
          <span className="min-w-0 flex-1 truncate">
            {selected ? (
              <span className="flex items-center gap-2">
                <span className="font-medium text-foreground truncate">{selected.label}</span>
                {selected.badge && (
                  <span className="shrink-0 rounded border border-border bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] text-silver">
                    {selected.badge}
                  </span>
                )}
              </span>
            ) : (
              <span className="text-muted-foreground">{placeholder}</span>
            )}
          </span>
          <span className="flex items-center gap-1 shrink-0">
            {allowClear && selected && !disabled && (
              <span
                role="button"
                tabIndex={-1}
                onClick={(e) => { e.stopPropagation(); onChange("", null); setQuery("") }}
                aria-label="Clear selection"
                className="rounded p-0.5 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3" />
              </span>
            )}
            <ChevronDown className={`size-3.5 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
          </span>
        </button>
      </div>

      {open && (
        <div className="absolute left-0 right-0 z-50 mt-1 overflow-hidden rounded-xl border border-border bg-card shadow-2xl">
          <div className="flex items-center gap-2 border-b border-border bg-background/60 px-3 py-2">
            <Search className="size-3.5 shrink-0 text-muted-foreground" />
            <input
              autoFocus
              value={query}
              onKeyDown={handleKeyDown}
              onChange={(e) => {
                setQuery(e.target.value)
                setActiveIdx(0)
                onSearchChange?.(e.target.value)
              }}
              placeholder="Type to filter…"
              className="w-full bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
            />
            {onRefresh && (
              <button type="button" onClick={onRefresh} title="Refresh options" className="rounded p-0.5 text-muted-foreground hover:text-foreground">
                <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
              </button>
            )}
          </div>
          <ul className="max-h-64 overflow-y-auto p-1 text-xs">
            {loading ? (
              <li className="px-3 py-4 text-center text-muted-foreground animate-pulse">Loading options…</li>
            ) : filtered.length === 0 ? (
              <li className="px-3 py-4 text-center text-muted-foreground">{emptyText}</li>
            ) : (
              filtered.map((opt, idx) => {
                const isSel = opt.value === value
                return (
                  <li key={`${opt.value}-${idx}`}>
                    <button
                      type="button"
                      disabled={opt.disabled}
                      onMouseEnter={() => setActiveIdx(idx)}
                      onClick={() => {
                        recordRecent(opt.value)
                        onChange(opt.value, opt)
                        setOpen(false)
                        setQuery("")
                      }}
                      className={`flex w-full items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors ${
                        opt.disabled
                          ? "cursor-not-allowed opacity-45"
                          : idx === activeIdx
                            ? "bg-accent text-foreground"
                            : "hover:bg-surface-subtle"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium truncate">{opt.label}</span>
                          {opt.badge && (
                            <span className="shrink-0 rounded border border-border bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] text-silver">
                              {opt.badge}
                            </span>
                          )}
                        </div>
                        {opt.sublabel && (
                          <p className="mt-0.5 truncate text-[10px] text-muted-foreground">{opt.sublabel}</p>
                        )}
                      </div>
                      {isSel && <Check className="mt-0.5 size-3.5 shrink-0 text-success" />}
                    </button>
                  </li>
                )
              })
            )}
          </ul>
        </div>
      )}
    </div>
  )
}

export interface SelectorPlan {
  id: string
  productKind: string
  tier?: string | null
  gameSlug?: string
  gameName?: string
  name: string
  ramGb: number
  cpuPercent: number
  storageGb: number
  backups: number
  databases: number
  extraPorts: number
  weeklyPaise: number
  monthlyPaise: number
  yearlyPaise: number
  hourlyPaise?: number
  status: string
  mapping?: Record<string, unknown> | null
}

export interface SelectorCatalogData {
  categories: Array<{ id: string; name: string }>
  minecraftTiers: Array<{ id: string; name: string }>
  minecraftPlans: SelectorPlan[]
  games: Array<{ slug: string; name: string; category: string; startingPaise: number; plans: SelectorPlan[] }>
  discordBotPlans: SelectorPlan[]
  hourlyLabPresets: Array<{ id: string; tier: string; name: string; ramGb: number; hourlyPaise: number; total24hPaise: number }>
  hourlyLabSettings: Record<string, number>
  customPlans: SelectorPlan[]
  counts: Record<string, number>
}

export function useAdminSelectorCatalog() {
  const [catalog, setCatalog] = React.useState<SelectorCatalogData | null>(null)
  const [loading, setLoading] = React.useState(true)
  React.useEffect(() => {
    let active = true
    void apiJson<SelectorCatalogData>("/api/admin/selectors/catalog").then((r) => {
      if (active && r.ok) setCatalog(r.data)
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [])
  return { catalog, loading }
}

export function CustomerSelect({
  label = "Customer",
  value,
  onChange,
}: {
  label?: string
  value: string
  onChange: (userId: string, customer: Record<string, unknown> | null) => void
}) {
  const [items, setItems] = React.useState<Array<Record<string, unknown>>>([])
  const [loading, setLoading] = React.useState(false)
  const reqIdRef = React.useRef(0)

  const search = React.useCallback((q: string) => {
    const rid = ++reqIdRef.current
    setLoading(true)
    void apiJson<{ items: Array<Record<string, unknown>> }>(`/api/admin/selectors/customers?q=${encodeURIComponent(q)}&limit=30`).then((r) => {
      if (rid !== reqIdRef.current) return // Drop stale responses!
      if (r.ok) setItems(r.data.items ?? [])
      setLoading(false)
    })
  }, [])

  React.useEffect(() => { search("") }, [search])

  const timerRef = React.useRef<number | null>(null)
  const debouncedSearch = (q: string) => {
    if (timerRef.current) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => search(q), 200)
  }

  return (
    <SearchableSelect
      label={label}
      placeholder="Search by name, email, Discord, or customer code…"
      value={value}
      loading={loading}
      onSearchChange={debouncedSearch}
      onChange={(v, opt) => onChange(v, (opt?.meta as Record<string, unknown>) ?? null)}
      options={items.map((u) => ({
        value: String(u.id),
        label: String(u.name || u.email),
        badge: String(u.customer_code ?? u.role),
        sublabel: `${String(u.email)}${u.discord_username ? ` · @${String(u.discord_username)}` : ""} · ${String(u.active_services ?? 0)} active`,
        meta: u,
      }))}
    />
  )
}

export function LocationSelect({
  label = "Location",
  value,
  onChange,
}: {
  label?: string
  value: string
  onChange: (locId: string, loc: Record<string, unknown> | null) => void
}) {
  const [locs, setLocs] = React.useState<Array<Record<string, unknown>>>([])
  const [loading, setLoading] = React.useState(true)
  React.useEffect(() => {
    void apiJson<{ locations: Array<Record<string, unknown>> }>("/api/admin/selectors/infrastructure").then((r) => {
      if (r.ok) setLocs(r.data.locations ?? [])
      setLoading(false)
    })
  }, [])
  return (
    <SearchableSelect
      label={label}
      placeholder="Select location…"
      loading={loading}
      value={value}
      onChange={(v, opt) => onChange(v, (opt?.meta as Record<string, unknown>) ?? null)}
      options={locs.map((l) => ({
        value: String(l.id),
        label: `${String(l.flag_emoji ?? "")} ${String(l.name)}`,
        badge: l.enabled ? (l.maintenance_mode ? "MAINT" : String(l.status)) : "OFF",
        sublabel: `${String(l.slug)} · Ptero Loc #${String(l.ptero_location_id ?? "—")}`,
        meta: l,
      }))}
    />
  )
}

export function NodeSelect({
  label = "Node",
  locationId,
  value,
  onChange,
}: {
  label?: string
  locationId: string
  value: string
  onChange: (nodeId: string, node: Record<string, unknown> | null) => void
}) {
  const [nodes, setNodes] = React.useState<Array<Record<string, unknown>>>([])
  const [loading, setLoading] = React.useState(false)
  React.useEffect(() => {
    setLoading(true)
    const qs = locationId ? `?locationId=${encodeURIComponent(locationId)}` : ""
    void apiJson<{ nodes: Array<Record<string, unknown>> }>(`/api/admin/selectors/infrastructure${qs}`).then((r) => {
      if (r.ok) setNodes(r.data.nodes ?? [])
      setLoading(false)
    })
  }, [locationId])

  const opts: SelectOption<Record<string, unknown> | null>[] = [
    {
      value: "auto",
      label: "Automatic Node Selection",
      badge: "AUTO",
      sublabel: "Selects healthiest eligible node with most free RAM",
      meta: null,
    },
    ...nodes.map((n) => ({
      value: String(n.id),
      label: `${String(n.name)} (ID #${String(n.id)})`,
      badge: n.maintenance_mode ? "MAINT" : `${Math.round(Number(n.free_memory_mb ?? 0) / 1024)}G free`,
      sublabel: `${String(n.free_allocations ?? 0)}/${String(n.total_allocations ?? 0)} free allocs · ${String(n.server_count ?? 0)} servers`,
      disabled: Boolean(n.maintenance_mode),
      meta: n,
    })),
  ]

  return (
    <SearchableSelect
      label={label}
      loading={loading}
      allowClear={false}
      value={value || "auto"}
      onChange={(v, opt) => onChange(v, opt?.meta ?? null)}
      options={opts}
    />
  )
}

export function NestAndEggSelect({
  nestId,
  eggId,
  onNestChange,
  onEggChange,
}: {
  nestId: string
  eggId: string
  onNestChange: (id: string) => void
  onEggChange: (id: string, egg: Record<string, unknown> | null) => void
}) {
  const [nests, setNests] = React.useState<Array<{ id: number; name: string; eggCount: number }>>([])
  const [eggs, setEggs] = React.useState<Array<Record<string, unknown>>>([])
  React.useEffect(() => {
    const qs = nestId ? `?nestId=${encodeURIComponent(nestId)}` : ""
    void apiJson<{ nests: typeof nests; eggs: typeof eggs }>(`/api/admin/selectors/infrastructure${qs}`).then((r) => {
      if (r.ok) {
        setNests(r.data.nests ?? [])
        setEggs(r.data.eggs ?? [])
      }
    })
  }, [nestId])

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <SearchableSelect
        label="Nest"
        placeholder="Select nest…"
        value={nestId}
        onChange={(v) => { onNestChange(v); onEggChange("", null) }}
        options={nests.map((n) => ({
          value: String(n.id),
          label: n.name,
          badge: `${n.eggCount} eggs`,
          sublabel: `Nest ID #${n.id}`,
        }))}
      />
      <SearchableSelect
        label="Egg / Software"
        placeholder={nestId ? "Select egg…" : "Select a nest first"}
        value={eggId}
        disabled={!nestId}
        onChange={(v, opt) => onEggChange(v, (opt?.meta as Record<string, unknown>) ?? null)}
        options={eggs.map((e) => ({
          value: String(e.id),
          label: String(e.name),
          badge: `#${String(e.id)}`,
          sublabel: String(e.docker_image || e.nest_name || ""),
          meta: e,
        }))}
      />
    </div>
  )
}

export function DurationSelect({
  value,
  onChange,
  isHourly = false,
  allowNoExpiry = true,
}: {
  value: string
  onChange: (v: string) => void
  isHourly?: boolean
  allowNoExpiry?: boolean
}) {
  const opts: SelectOption[] = isHourly
    ? [
        { value: "h:1", label: "1 hour" },
        { value: "h:3", label: "3 hours" },
        { value: "h:6", label: "6 hours" },
        { value: "h:12", label: "12 hours" },
        { value: "h:24", label: "24 hours" },
      ]
    : [
        { value: "d:7", label: "7 days" },
        { value: "d:15", label: "15 days" },
        { value: "d:30", label: "30 days (1 month)" },
        { value: "d:90", label: "3 months (90 days)" },
        { value: "d:180", label: "6 months (180 days)" },
        { value: "d:365", label: "1 year (365 days)" },
        ...(allowNoExpiry ? [{ value: "d:0", label: "No expiration (authorized grant)", badge: "PERMANENT" }] : []),
      ]
  return <SearchableSelect label="Duration" allowClear={false} value={value} onChange={(v) => onChange(v)} options={opts} />
}

export function PlanCascadeSelector({
  category,
  tier,
  gameSlug,
  planId,
  cycle,
  onCategoryChange,
  onTierChange,
  onGameChange,
  onPlanChange,
  onCycleChange,
}: {
  category: string
  tier: string
  gameSlug: string
  planId: string
  cycle: "weekly" | "monthly" | "yearly"
  onCategoryChange: (c: string) => void
  onTierChange: (t: string) => void
  onGameChange: (g: string) => void
  onPlanChange: (id: string, plan: SelectorPlan | null) => void
  onCycleChange?: (c: "weekly" | "monthly" | "yearly") => void
}) {
  const { catalog, loading } = useAdminSelectorCatalog()

  const planOptions = React.useMemo((): SelectOption<SelectorPlan>[] => {
    if (!catalog) return []
    const priceFor = (p: SelectorPlan) =>
      cycle === "weekly" ? p.weeklyPaise : cycle === "yearly" ? p.yearlyPaise : p.monthlyPaise
    const fmt = (paise: number) => `₹${Math.round(paise / 100).toLocaleString("en-IN")}/${cycle === "weekly" ? "wk" : cycle === "yearly" ? "yr" : "mo"}`

    if (category === "minecraft") {
      return catalog.minecraftPlans
        .filter((p) => !tier || p.tier === tier)
        .map((p) => ({
          value: p.id,
          label: `${p.name} — ${p.ramGb} GB RAM`,
          badge: fmt(priceFor(p)),
          sublabel: `${p.tier?.toUpperCase()} · ${p.cpuPercent}% CPU · ${p.storageGb} GB NVMe · ${p.status}`,
          meta: p,
        }))
    }
    if (category === "game") {
      const g = catalog.games.find((x) => x.slug === gameSlug)
      const list = g ? g.plans : catalog.games.flatMap((x) => x.plans)
      return list.map((p) => ({
        value: p.id,
        label: `${p.gameName ? `${p.gameName} · ` : ""}${p.name} — ${p.ramGb} GB`,
        badge: fmt(priceFor(p)),
        sublabel: `${p.cpuPercent}% CPU · ${p.storageGb} GB NVMe · ${p.status}`,
        meta: p,
      }))
    }
    if (category === "discord-bot") {
      return catalog.discordBotPlans.map((p) => ({
        value: p.id,
        label: `${p.name} — ${p.ramGb} GB RAM`,
        badge: fmt(priceFor(p)),
        sublabel: `${p.cpuPercent}% CPU · ${p.storageGb} GB NVMe · ${p.status}`,
        meta: p,
      }))
    }
    if (category === "hourly-lab") {
      return catalog.hourlyLabPresets
        .filter((p) => !tier || p.tier === tier)
        .map((p) => ({
          value: p.id,
          label: `${p.name} — ${p.ramGb} GB (${p.tier})`,
          badge: `₹${Math.round(p.hourlyPaise / 100)}/hr`,
          sublabel: `24h max: ₹${Math.round(p.total24hPaise / 100)}`,
          meta: {
            id: p.id,
            productKind: "hourly-lab",
            tier: p.tier,
            name: p.name,
            ramGb: p.ramGb,
            cpuPercent: p.tier === "premium" ? 200 : p.tier === "standard" ? 150 : 100,
            storageGb: p.ramGb * 4,
            backups: 1,
            databases: 0,
            extraPorts: 1,
            weeklyPaise: 0,
            monthlyPaise: p.total24hPaise,
            yearlyPaise: 0,
            hourlyPaise: p.hourlyPaise,
            status: "published",
          },
        }))
    }
    return catalog.customPlans.map((p) => ({
      value: p.id,
      label: `${p.name} — ${p.ramGb} GB`,
      badge: fmt(priceFor(p)),
      sublabel: `${p.productKind} · ${p.status}`,
      meta: p,
    }))
  }, [catalog, category, tier, gameSlug, cycle])

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <SearchableSelect
          label="Hosting Category"
          loading={loading}
          allowClear={false}
          value={category}
          onChange={(v) => { onCategoryChange(v); onPlanChange("", null) }}
          options={(catalog?.categories ?? []).map((c) => ({ value: c.id, label: c.name }))}
        />
        {(category === "minecraft" || category === "hourly-lab") && (
          <SearchableSelect
            label="Hosting Tier"
            allowClear={false}
            value={tier}
            onChange={(v) => { onTierChange(v); onPlanChange("", null) }}
            options={(catalog?.minecraftTiers ?? []).map((t) => ({ value: t.id, label: t.name }))}
          />
        )}
        {category === "game" && (
          <SearchableSelect
            label={`Game (${catalog?.games.length ?? 0} games)`}
            placeholder="Search game (Rust, Palworld, FiveM…)"
            value={gameSlug}
            onChange={(v) => { onGameChange(v); onPlanChange("", null) }}
            options={(catalog?.games ?? []).map((g) => ({
              value: g.slug,
              label: g.name,
              badge: `${g.plans.length} plans`,
              sublabel: `${g.category} · from ₹${Math.round(g.startingPaise / 100)}/mo`,
            }))}
          />
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className={onCycleChange ? "sm:col-span-2" : "sm:col-span-3"}>
          <SearchableSelect
            label={`Select Plan (${planOptions.length} available)`}
            placeholder="Search plan by name or RAM…"
            loading={loading}
            value={planId}
            onChange={(v, opt) => onPlanChange(v, opt?.meta ?? null)}
            options={planOptions}
          />
        </div>
        {onCycleChange && category !== "hourly-lab" && (
          <SearchableSelect
            label="Billing Cycle"
            allowClear={false}
            value={cycle}
            onChange={(v) => onCycleChange(v as "weekly" | "monthly" | "yearly")}
            options={[
              { value: "weekly", label: "Weekly" },
              { value: "monthly", label: "Monthly" },
              { value: "yearly", label: "Yearly" },
            ]}
          />
        )}
      </div>
      {catalog && (
        <p className="inline-flex items-center gap-1.5 text-[10px] text-muted-foreground">
          <Sparkles className="size-3 text-silver" />
          Live DB catalog: {catalog.counts.minecraft} MC · {catalog.counts.games} games ({catalog.counts.gamePlans} plans) · {catalog.counts.discordBot} bot · {catalog.counts.hourlyLab} hourly presets
        </p>
      )}
    </div>
  )
}

export function MultiSelect({
  label,
  placeholder = "Select one or more…",
  options,
  values,
  onChange,
}: {
  label?: string
  placeholder?: string
  options: SelectOption[]
  values: string[]
  onChange: (next: string[]) => void
}) {
  const [open, setOpen] = React.useState(false)
  const [q, setQ] = React.useState("")
  const boxRef = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", onDoc)
    return () => document.removeEventListener("mousedown", onDoc)
  }, [])
  const filtered = options.filter((o) =>
    `${o.label} ${o.sublabel ?? ""} ${o.value}`.toLowerCase().includes(q.trim().toLowerCase())
  )
  const toggle = (val: string) =>
    onChange(values.includes(val) ? values.filter((x) => x !== val) : [...values, val])

  return (
    <div ref={boxRef} className="relative space-y-1">
      {label && <label className="block text-[11px] font-medium text-muted-foreground">{label}</label>}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-9 w-full flex-wrap items-center gap-1.5 rounded-xl border border-input bg-background px-2.5 py-1.5 text-left text-xs hover:border-silver/50"
      >
        {values.length === 0 ? (
          <span className="text-muted-foreground">{placeholder}</span>
        ) : (
          values.map((v) => {
            const o = options.find((x) => x.value === v)
            return (
              <span key={v} className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-subtle px-1.5 py-0.5 text-[11px]">
                {o?.label ?? v}
                <X
                  className="size-3 cursor-pointer text-muted-foreground hover:text-foreground"
                  onClick={(e) => { e.stopPropagation(); toggle(v) }}
                />
              </span>
            )
          })
        )}
        <ChevronDown className="ml-auto size-3.5 shrink-0 text-muted-foreground" />
      </button>
      {open && (
        <div className="absolute left-0 right-0 z-50 mt-1 overflow-hidden rounded-xl border border-border bg-card shadow-2xl">
          <div className="flex items-center gap-2 border-b border-border px-3 py-2">
            <Search className="size-3.5 text-muted-foreground" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter…" className="w-full bg-transparent text-xs outline-none" />
          </div>
          <ul className="max-h-56 overflow-y-auto p-1 text-xs">
            {filtered.map((o) => {
              const checked = values.includes(o.value)
              return (
                <li key={o.value}>
                  <button
                    type="button"
                    onClick={() => toggle(o.value)}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left ${checked ? "bg-accent text-foreground" : "hover:bg-surface-subtle"}`}
                  >
                    <span>{o.label}</span>
                    {checked && <Check className="size-3.5 text-success" />}
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}

export function BillingCycleSelect({
  value,
  onChange,
  includeHourly = false,
}: {
  value: string
  onChange: (v: string) => void
  includeHourly?: boolean
}) {
  return (
    <SearchableSelect
      label="Billing Cycle"
      allowClear={false}
      value={value}
      onChange={(v) => onChange(v)}
      options={[
        ...(includeHourly ? [{ value: "hourly", label: "Hourly" }] : []),
        { value: "weekly", label: "Weekly" },
        { value: "monthly", label: "Monthly" },
        { value: "yearly", label: "Yearly" },
      ]}
    />
  )
}

export function ProductSelect({
  value,
  onChange,
}: {
  value: string
  onChange: (v: string) => void
}) {
  const { catalog, loading } = useAdminSelectorCatalog()
  return (
    <SearchableSelect
      label="Product Category"
      recentKey="product"
      loading={loading}
      value={value}
      onChange={(v) => onChange(v)}
      options={(catalog?.categories ?? []).map((c) => ({ value: c.id, label: c.name }))}
    />
  )
}

export function GameSelect({
  value,
  onChange,
}: {
  value: string
  onChange: (slug: string) => void
}) {
  const { catalog, loading } = useAdminSelectorCatalog()
  return (
    <SearchableSelect
      label="Game"
      recentKey="game"
      loading={loading}
      placeholder="Search 15 games…"
      value={value}
      onChange={(v) => onChange(v)}
      options={(catalog?.games ?? []).map((g) => ({
        value: g.slug,
        label: g.name,
        badge: `${g.plans.length} plans`,
        sublabel: `${g.category} · from ₹${Math.round(g.startingPaise / 100)}/mo`,
      }))}
    />
  )
}

export function PlanSelect({
  value,
  onChange,
  category,
}: {
  value: string
  onChange: (planId: string, plan: SelectorPlan | null) => void
  category?: string
}) {
  const { catalog, loading } = useAdminSelectorCatalog()
  const all = React.useMemo(() => {
    if (!catalog) return []
    const items: SelectorPlan[] = [
      ...catalog.minecraftPlans,
      ...catalog.discordBotPlans,
      ...catalog.games.flatMap((g) => g.plans),
      ...catalog.customPlans,
    ]
    return category ? items.filter((p) => p.productKind === category) : items
  }, [catalog, category])
  return (
    <SearchableSelect
      label="Plan"
      recentKey="plan"
      loading={loading}
      placeholder="Search any plan by name, RAM, or game…"
      value={value}
      onChange={(v, opt) => onChange(v, (opt?.meta as SelectorPlan) ?? null)}
      options={all.map((p) => ({
        value: p.id,
        label: `${p.gameName ? `${p.gameName} · ` : ""}${p.name} — ${p.ramGb} GB`,
        badge: `₹${Math.round(p.monthlyPaise / 100)}/mo`,
        sublabel: `${p.productKind}${p.tier ? ` · ${p.tier}` : ""} · ${p.cpuPercent}% CPU · ${p.storageGb} GB`,
        meta: p,
      }))}
    />
  )
}

export function NestSelect({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const [nests, setNests] = React.useState<Array<{ id: number; name: string; eggCount: number }>>([])
  const load = React.useCallback(() => {
    void apiJson<{ nests: typeof nests }>("/api/admin/selectors/infrastructure").then((r) => r.ok && setNests(r.data.nests ?? []))
  }, [])
  React.useEffect(() => { load() }, [load])
  return (
    <SearchableSelect
      label="Nest"
      recentKey="nest"
      onRefresh={load}
      value={value}
      onChange={(v) => onChange(v)}
      options={nests.map((n) => ({ value: String(n.id), label: n.name, badge: `${n.eggCount} eggs`, sublabel: `ID #${n.id}` }))}
    />
  )
}

export function EggSelect({ nestId, value, onChange }: { nestId?: string; value: string; onChange: (id: string, egg: Record<string, unknown> | null) => void }) {
  const [eggs, setEggs] = React.useState<Array<Record<string, unknown>>>([])
  const load = React.useCallback(() => {
    const qs = nestId ? `?nestId=${encodeURIComponent(nestId)}` : ""
    void apiJson<{ eggs: typeof eggs }>(`/api/admin/selectors/infrastructure${qs}`).then((r) => r.ok && setEggs(r.data.eggs ?? []))
  }, [nestId])
  React.useEffect(() => { load() }, [load])
  return (
    <SearchableSelect
      label="Egg / Runtime"
      recentKey="egg"
      onRefresh={load}
      value={value}
      onChange={(v, opt) => onChange(v, (opt?.meta as Record<string, unknown>) ?? null)}
      options={eggs.map((e) => ({ value: String(e.id), label: String(e.name), badge: `#${String(e.id)}`, sublabel: String(e.docker_image || e.nest_name || ""), meta: e }))}
    />
  )
}

export function ServerSelect({ userId, value, onChange }: { userId?: string; value: string; onChange: (id: string) => void }) {
  const [items, setItems] = React.useState<Array<Record<string, unknown>>>([])
  const load = React.useCallback(() => {
    const qs = userId ? `?userId=${encodeURIComponent(userId)}` : ""
    void apiJson<{ items: typeof items }>(`/api/admin/selectors/servers${qs}`).then((r) => r.ok && setItems(r.data.items ?? []))
  }, [userId])
  React.useEffect(() => { load() }, [load])
  return (
    <SearchableSelect
      label="Server / Service"
      onRefresh={load}
      value={value}
      onChange={(v) => onChange(v)}
      options={items.map((s) => ({
        value: String(s.id),
        label: String(s.service_name || s.plan_id),
        badge: String(s.status),
        sublabel: `${String(s.location)} · ${String(s.plan_id)}`,
      }))}
    />
  )
}

export function InvoiceSelect({ userId, value, onChange }: { userId?: string; value: string; onChange: (id: string) => void }) {
  const [items, setItems] = React.useState<Array<Record<string, unknown>>>([])
  const load = React.useCallback(() => {
    const qs = userId ? `?userId=${encodeURIComponent(userId)}` : ""
    void apiJson<{ items: typeof items }>(`/api/admin/selectors/invoices${qs}`).then((r) => r.ok && setItems(r.data.items ?? []))
  }, [userId])
  React.useEffect(() => { load() }, [load])
  return (
    <SearchableSelect
      label="Invoice"
      onRefresh={load}
      value={value}
      onChange={(v) => onChange(v)}
      options={items.map((i) => ({
        value: String(i.id),
        label: String(i.invoice_number),
        badge: `₹${Math.round(Number(i.amount_due_paise ?? 0) / 100)}`,
        sublabel: `${String(i.plan_name ?? "")} · ${String(i.status)}`,
      }))}
    />
  )
}

export function CouponSelect({
  label = "Coupon",
  onlyPublic = false,
  value,
  onChange,
}: {
  label?: string
  onlyPublic?: boolean
  value: string
  onChange: (code: string, coupon: Record<string, unknown> | null) => void
}) {
  const [items, setItems] = React.useState<Array<Record<string, unknown>>>([])
  const [loading, setLoading] = React.useState(true)
  const load = React.useCallback(() => {
    setLoading(true)
    void apiJson<{ items: typeof items }>("/api/admin/selectors/coupons").then((r) => {
      if (r.ok) {
        const list = (r.data.items ?? []).filter((c) => (!onlyPublic || c.is_public))
        setItems(list)
      }
      setLoading(false)
    })
  }, [onlyPublic])
  React.useEffect(() => { load() }, [load])
  return (
    <SearchableSelect
      label={label}
      loading={loading}
      onRefresh={load}
      placeholder="Search coupons…"
      emptyText="No matching coupons found"
      value={value}
      onChange={(v, opt) => onChange(v, (opt?.meta as Record<string, unknown>) ?? null)}
      options={items.map((c) => ({
        value: String(c.code),
        label: String(c.code),
        badge: c.discount_type === "fixed_inr" ? `₹${Math.round(Number(c.discount_value) / 100)} OFF` : `${String(c.discount_value)}% OFF`,
        sublabel: `${c.active ? "Active" : "Inactive"} · ${c.is_public ? "Public" : "Private"} · Used ${String(c.used_count ?? 0)}`,
        meta: c,
      }))}
    />
  )
}
