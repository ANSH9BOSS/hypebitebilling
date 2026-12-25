import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Download,
  MapPin,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Server,
  ShieldAlert,
  Trash2,
} from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { RouteLink } from "../../router"

const MATRIX_SCOPES = [
  { scopeType: "product", scopeKey: "minecraft", label: "Minecraft Hosting" },
  { scopeType: "tier", scopeKey: "budget", label: "Minecraft Budget" },
  { scopeType: "tier", scopeKey: "standard", label: "Minecraft Standard" },
  { scopeType: "tier", scopeKey: "premium", label: "Minecraft Premium" },
  { scopeType: "product", scopeKey: "discord-bot", label: "Discord Bot Hosting" },
  { scopeType: "product", scopeKey: "hourly-lab", label: "Hourly Testing Lab" },
  { scopeType: "product", scopeKey: "game", label: "Game Hosting" },
] as const

const LOCATION_STATUSES = [
  "AVAILABLE",
  "LIMITED_CAPACITY",
  "OUT_OF_STOCK",
  "MAINTENANCE",
  "TEMPORARILY_DISABLED",
  "OFFLINE",
  "HIDDEN",
  "COMING_SOON",
  "STATUS_UNKNOWN",
] as const

const LOG_CATEGORIES = [
  "all",
  "authentication",
  "registrations",
  "security",
  "customers",
  "owners",
  "payments",
  "invoices",
  "coupons",
  "servers",
  "pterodactyl",
  "provisioning",
  "locations",
  "discord",
  "email",
  "tickets",
  "api",
  "webhooks",
  "automation",
  "database",
  "errors",
  "system",
] as const

const TOGGLE_FIELDS: Array<{ field: string; payloadKey: string; label: string }> = [
  { field: "enabled", payloadKey: "enabled", label: "Master enabled" },
  { field: "visible", payloadKey: "visible", label: "Display on website" },
  { field: "accept_new_orders", payloadKey: "acceptNewOrders", label: "Accept new orders" },
  { field: "maintenance_mode", payloadKey: "maintenanceMode", label: "Maintenance mode" },
  { field: "allow_renewals", payloadKey: "allowRenewals", label: "Allow renewals" },
  { field: "allow_upgrades", payloadKey: "allowUpgrades", label: "Allow upgrades" },
  { field: "allow_migrations", payloadKey: "allowMigrations", label: "Allow migrations" },
  { field: "allow_hourly_lab", payloadKey: "allowHourlyLab", label: "Allow Hourly Lab" },
  { field: "allow_grants", payloadKey: "allowGrants", label: "Allow grants" },
  { field: "auto_provision", payloadKey: "autoProvision", label: "Auto provision" },
  { field: "show_when_unavailable", payloadKey: "showWhenUnavailable", label: "Show unavailable" },
  { field: "auto_disable_full", payloadKey: "autoDisableFull", label: "Auto disable when full" },
  { field: "auto_restore_capacity", payloadKey: "autoRestoreCapacity", label: "Auto restore on capacity" },
]

function fmtDate(val: unknown): string {
  if (!val) return "—"
  try {
    return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(
      new Date(String(val))
    )
  } catch {
    return String(val)
  }
}

function sevBadge(sev: unknown): string {
  const s = String(sev ?? "INFO").toUpperCase()
  if (s === "CRITICAL" || s === "ERROR") return "border-destructive/40 bg-destructive/10 text-destructive"
  if (s === "WARNING") return "border-warning/40 bg-warning/10 text-warning"
  return "border-border bg-surface-subtle text-muted-foreground"
}

function statusBadge(status: unknown): string {
  const s = String(status ?? "STATUS_UNKNOWN").toUpperCase()
  if (s === "AVAILABLE") return "border-success/35 bg-success/10 text-success"
  if (s === "MAINTENANCE" || s === "LIMITED_CAPACITY" || s === "COMING_SOON") {
    return "border-warning/35 bg-warning/10 text-warning"
  }
  return "border-destructive/35 bg-destructive/10 text-destructive"
}

interface LocationRow {
  id: string
  slug: string
  name: string
  country: string
  flag_emoji: string
  state: string
  city: string
  datacenter: string
  ptero_location_id: number | null
  eligible_node_ids: number[]
  status: string
  public_message: string
  price_adjust_type: "none" | "fixed_paise" | "percent"
  price_adjust_value: number
  last_synced_at: string | null
  stats?: {
    totalNodes: number
    healthyNodes: number
    maintenanceNodes: number
    activeServers: number
    freeMemoryMb: number
    freeDiskMb: number
    freeAllocations: number
    totalAllocations: number
    reservedMemoryMb: number
  }
  [key: string]: unknown
}

export function AdminLocationsManager({
  pathname,
  onNotify,
}: {
  pathname: string
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const [locations, setLocations] = React.useState<LocationRow[]>([])
  const [rulesMap, setRulesMap] = React.useState<Record<string, Record<string, boolean>>>({})
  const [loading, setLoading] = React.useState(true)
  const [syncing, setSyncing] = React.useState(false)
  const [selectedLocId, setSelectedLocId] = React.useState<string | null>(null)
  const [msgDraft, setMsgDraft] = React.useState<Record<string, string>>({})
  const [createForm, setCreateForm] = React.useState({
    slug: "",
    name: "",
    country: "India",
    countryCode: "IN",
    flagEmoji: "🇮🇳",
    state: "",
    city: "",
    datacenter: "",
    priceAdjustType: "none" as "none" | "fixed_paise" | "percent",
    priceAdjustValue: 0,
    publicMessage: "",
  })

  const detailMatch = pathname.match(/^\/admin\/locations\/([^/]+)/)
  const subKey = detailMatch ? decodeURIComponent(detailMatch[1]) : null
  const isCreate = subKey === "create"
  const isMaintenance = subKey === "maintenance"
  const isCapacity = subKey === "capacity"

  const load = React.useCallback(async () => {
    setLoading(true)
    const r = await apiJson<{ items: LocationRow[]; allNodes: Array<Record<string, unknown>> }>(
      "/api/admin/locations"
    )
    if (!r.ok) {
      onNotify(String((r.data as { error?: string })?.error ?? "Failed to load locations."), true)
      setLoading(false)
      return
    }
    const items = r.data.items ?? []
    setLocations(items)
    const drafts: Record<string, string> = {}
    for (const l of items) drafts[l.id] = l.public_message ?? ""
    setMsgDraft(drafts)

    // Load matrix rules per location
    const map: Record<string, Record<string, boolean>> = {}
    await Promise.all(
      items.map(async (l) => {
        const det = await apiJson<{
          productRules: Array<{ scope_type: string; scope_key: string; enabled: boolean }>
        }>(`/api/admin/locations/${encodeURIComponent(l.id)}`)
        if (det.ok) {
          const rec: Record<string, boolean> = {}
          for (const rule of det.data.productRules ?? []) {
            rec[`${rule.scope_type}:${rule.scope_key}`] = rule.enabled
          }
          map[l.id] = rec
        }
      })
    )
    setRulesMap(map)
    if (subKey && !isCreate && !isMaintenance && !isCapacity) {
      setSelectedLocId(subKey)
    } else if (!selectedLocId && items[0]) {
      setSelectedLocId(items[0].id)
    }
    setLoading(false)
  }, [subKey, isCreate, isMaintenance, isCapacity, onNotify])

  React.useEffect(() => {
    void load()
  }, [load])

  const updateAvailability = async (locId: string, patch: Record<string, unknown>, msg = "Location updated.") => {
    const r = await apiJson(`/api/admin/locations/${encodeURIComponent(locId)}/availability`, {
      method: "PUT",
      body: JSON.stringify(patch),
    })
    if (!r.ok) {
      onNotify(String((r.data as { error?: string })?.error ?? "Update failed."), true)
      return
    }
    onNotify(msg)
    await load()
  }

  const toggleMatrixCell = async (locId: string, scopeType: string, scopeKey: string, currentVal: boolean) => {
    const r = await apiJson(`/api/admin/locations/${encodeURIComponent(locId)}/products`, {
      method: "PUT",
      body: JSON.stringify({
        rules: [{ scopeType, scopeKey, enabled: !currentVal }],
      }),
    })
    if (!r.ok) {
      onNotify(String((r.data as { error?: string })?.error ?? "Matrix update failed."), true)
      return
    }
    setRulesMap((prev) => ({
      ...prev,
      [locId]: { ...(prev[locId] ?? {}), [`${scopeType}:${scopeKey}`]: !currentVal },
    }))
    onNotify(`Updated ${scopeKey} availability.`)
  }

  const syncNodes = async () => {
    setSyncing(true)
    const r = await apiJson<{ summary?: { nodes?: number; eggs?: number } }>("/api/admin/locations/sync", {
      method: "POST",
      body: JSON.stringify({}),
    })
    setSyncing(false)
    if (!r.ok) {
      onNotify(String((r.data as { error?: string })?.error ?? "Node sync failed."), true)
      return
    }
    onNotify("Synced Pterodactyl locations and node capacity.")
    await load()
  }

  const createLocation = async (e: React.FormEvent) => {
    e.preventDefault()
    const r = await apiJson("/api/admin/locations", {
      method: "POST",
      body: JSON.stringify({
        ...createForm,
        priceAdjustValue: Number(createForm.priceAdjustValue) || 0,
      }),
    })
    if (!r.ok) {
      onNotify(String((r.data as { error?: string })?.error ?? "Could not create location."), true)
      return
    }
    onNotify(`Created location ${createForm.name}.`)
    setCreateForm({
      slug: "",
      name: "",
      country: "India",
      countryCode: "IN",
      flagEmoji: "🇮🇳",
      state: "",
      city: "",
      datacenter: "",
      priceAdjustType: "none",
      priceAdjustValue: 0,
      publicMessage: "",
    })
    await load()
  }

  const totalHealthyNodes = locations.reduce((a, l) => a + (l.stats?.healthyNodes ?? 0), 0)
  const totalFreeAllocs = locations.reduce((a, l) => a + (l.stats?.freeAllocations ?? 0), 0)
  const totalReservedMb = locations.reduce((a, l) => a + (l.stats?.reservedMemoryMb ?? 0), 0)
  const activeDetailLoc =
    subKey && !isCreate && !isMaintenance && !isCapacity
      ? locations.find((l) => l.id === subKey || l.slug === subKey) ?? null
      : null

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            Location &amp; Infrastructure Management
          </h1>
          <p className="text-xs text-muted-foreground">
            Dynamic checkout locations, product availability matrix, maintenance controls, and live Pterodactyl capacity.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <RouteLink
            to="/admin/locations"
            className="inline-flex h-9 items-center rounded-xl border border-border bg-card px-3 text-xs font-medium hover:border-silver/45"
          >
            Overview
          </RouteLink>
          <RouteLink
            to="/admin/locations/maintenance"
            className="inline-flex h-9 items-center rounded-xl border border-border bg-card px-3 text-xs font-medium hover:border-silver/45"
          >
            Maintenance
          </RouteLink>
          <RouteLink
            to="/admin/locations/capacity"
            className="inline-flex h-9 items-center rounded-xl border border-border bg-card px-3 text-xs font-medium hover:border-silver/45"
          >
            Capacity
          </RouteLink>
          <RouteLink
            to="/admin/locations/create"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-xs font-medium hover:border-silver/45"
          >
            <Plus className="size-3.5" /> Add Location
          </RouteLink>
          <button
            type="button"
            disabled={syncing}
            onClick={() => void syncNodes()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-50"
          >
            <RefreshCw className={`size-3.5 ${syncing ? "animate-spin" : ""}`} /> Sync Nodes
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ["Configured Locations", String(locations.length)],
          ["Healthy Nodes", String(totalHealthyNodes)],
          ["Free Allocations", String(totalFreeAllocs)],
          ["Reserved RAM", `${(totalReservedMb / 1024).toFixed(1)} GB`],
        ].map(([label, value]) => (
          <div key={label} className="rounded-2xl border border-border bg-card p-4">
            <p className="text-[11px] font-medium text-muted-foreground">{label}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-foreground">{value}</p>
          </div>
        ))}
      </div>

      {isCreate && (
        <form
          onSubmit={(e) => void createLocation(e)}
          className="rounded-2xl border border-border bg-card p-5 space-y-4"
        >
          <h2 className="text-sm font-semibold text-foreground">Create New Hosting Location</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <input required value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} placeholder="Display name (e.g. Singapore)" className="h-9 rounded-xl border border-input bg-background px-3 text-xs" />
            <input required pattern="[a-z0-9-]+" value={createForm.slug} onChange={(e) => setCreateForm({ ...createForm, slug: e.target.value.toLowerCase() })} placeholder="Slug (e.g. singapore)" className="h-9 rounded-xl border border-input bg-background px-3 text-xs font-mono" />
            <input value={createForm.flagEmoji} onChange={(e) => setCreateForm({ ...createForm, flagEmoji: e.target.value })} placeholder="Flag emoji (🇸🇬)" className="h-9 rounded-xl border border-input bg-background px-3 text-xs" />
            <input value={createForm.country} onChange={(e) => setCreateForm({ ...createForm, country: e.target.value })} placeholder="Country" className="h-9 rounded-xl border border-input bg-background px-3 text-xs" />
            <input value={createForm.city} onChange={(e) => setCreateForm({ ...createForm, city: e.target.value })} placeholder="City" className="h-9 rounded-xl border border-input bg-background px-3 text-xs" />
            <input value={createForm.datacenter} onChange={(e) => setCreateForm({ ...createForm, datacenter: e.target.value })} placeholder="Datacenter name" className="h-9 rounded-xl border border-input bg-background px-3 text-xs" />
            <select value={createForm.priceAdjustType} onChange={(e) => setCreateForm({ ...createForm, priceAdjustType: e.target.value as "none" | "fixed_paise" | "percent" })} className="h-9 rounded-xl border border-input bg-background px-3 text-xs">
              <option value="none">No price adjustment</option>
              <option value="fixed_paise">Fixed adjustment (paise)</option>
              <option value="percent">Percent adjustment (%)</option>
            </select>
            <input type="number" value={createForm.priceAdjustValue} onChange={(e) => setCreateForm({ ...createForm, priceAdjustValue: Number(e.target.value) })} placeholder="Adjustment value (e.g. 2000 = ₹20)" className="h-9 rounded-xl border border-input bg-background px-3 text-xs" />
            <input value={createForm.publicMessage} onChange={(e) => setCreateForm({ ...createForm, publicMessage: e.target.value })} placeholder="Optional public status message" className="h-9 rounded-xl border border-input bg-background px-3 text-xs" />
          </div>
          <div className="flex gap-2">
            <button type="submit" className="h-9 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground">Create location</button>
            <RouteLink to="/admin/locations" className="inline-flex h-9 items-center rounded-xl border border-border px-4 text-xs">Cancel</RouteLink>
          </div>
        </form>
      )}

      {loading ? (
        <div className="grid gap-4 lg:grid-cols-3">
          {[0, 1, 2].map((i) => <div key={i} className="h-56 animate-pulse rounded-2xl border border-border bg-card" />)}
        </div>
      ) : activeDetailLoc ? (
        <div className="rounded-2xl border border-border bg-card p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-2xl">{activeDetailLoc.flag_emoji}</span>
              <div>
                <h2 className="text-lg font-semibold text-foreground">{activeDetailLoc.name}</h2>
                <p className="text-xs text-muted-foreground">{activeDetailLoc.city}, {activeDetailLoc.country} · {activeDetailLoc.datacenter || "HypeBite DC"}</p>
              </div>
            </div>
            <RouteLink to="/admin/locations" className="rounded-lg border border-border px-3 py-1.5 text-xs">All locations</RouteLink>
          </div>

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {TOGGLE_FIELDS.map((t) => {
              const checked = Boolean(activeDetailLoc[t.field])
              return (
                <label key={t.field} className="flex cursor-pointer items-center justify-between rounded-xl border border-border bg-surface-subtle px-3 py-2 text-xs">
                  <span className="text-foreground">{t.label}</span>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => void updateAvailability(activeDetailLoc.id, { [t.payloadKey]: !checked })}
                    className="size-4 accent-foreground"
                  />
                </label>
              )
            })}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-[11px] font-medium text-muted-foreground">Public status state</label>
              <select
                value={activeDetailLoc.status}
                onChange={(e) => void updateAvailability(activeDetailLoc.id, { status: e.target.value })}
                className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs"
              >
                {LOCATION_STATUSES.map((s) => <option key={s} value={s}>{s.replaceAll("_", " ")}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] font-medium text-muted-foreground">Custom public message</label>
              <div className="flex gap-2">
                <input
                  value={msgDraft[activeDetailLoc.id] ?? ""}
                  onChange={(e) => setMsgDraft((p) => ({ ...p, [activeDetailLoc.id]: e.target.value }))}
                  placeholder="Shown in checkout when unavailable"
                  className="h-9 flex-1 rounded-xl border border-input bg-background px-3 text-xs"
                />
                <button
                  type="button"
                  onClick={() => void updateAvailability(activeDetailLoc.id, { publicMessage: msgDraft[activeDetailLoc.id] ?? "" }, "Status message saved.")}
                  className="h-9 rounded-xl bg-primary px-3 text-xs font-semibold text-primary-foreground"
                >
                  Save
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          {locations.map((loc) => (
            <div key={loc.id} className="flex flex-col justify-between rounded-2xl border border-border bg-card p-5 space-y-4">
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="text-xl" aria-hidden="true">{loc.flag_emoji}</span>
                    <div>
                      <RouteLink to={`/admin/locations/${encodeURIComponent(loc.id)}`} className="text-sm font-semibold text-foreground hover:underline">
                        {loc.name}
                      </RouteLink>
                      <p className="text-[11px] text-muted-foreground">{loc.datacenter || loc.city || loc.country}</p>
                    </div>
                  </div>
                  <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${statusBadge(loc.enabled ? (loc.maintenance_mode ? "MAINTENANCE" : loc.status) : "TEMPORARILY_DISABLED")}`}>
                    {loc.enabled ? (loc.maintenance_mode ? "MAINTENANCE" : loc.status.replaceAll("_", " ")) : "DISABLED"}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 rounded-xl border border-border bg-surface-subtle p-3 text-center text-[11px]">
                  <div>
                    <p className="text-muted-foreground">Nodes</p>
                    <p className="font-mono font-semibold text-foreground">{loc.stats?.healthyNodes ?? 0}/{loc.stats?.totalNodes ?? 0}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Servers</p>
                    <p className="font-mono font-semibold text-foreground">{loc.stats?.activeServers ?? 0}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Free Allocs</p>
                    <p className="font-mono font-semibold text-foreground">{loc.stats?.freeAllocations ?? 0}</p>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1"><Server className="size-3" /> Free RAM: {Math.round((loc.stats?.freeMemoryMb ?? 0) / 1024)} GB</span>
                  <span className="inline-flex items-center gap-1"><MapPin className="size-3" /> Sync: {loc.last_synced_at ? fmtDate(loc.last_synced_at) : "Pending"}</span>
                </div>

                <div className="space-y-1.5 border-t border-border pt-3 text-xs">
                  {([
                    ["enabled", "enabled", "Master Enabled"],
                    ["accept_new_orders", "acceptNewOrders", "Accept New Orders"],
                    ["maintenance_mode", "maintenanceMode", "Maintenance Mode"],
                  ] as const).map(([field, payloadKey, lbl]) => (
                    <label key={field} className="flex cursor-pointer items-center justify-between">
                      <span className="text-muted-foreground">{lbl}</span>
                      <input
                        type="checkbox"
                        checked={Boolean(loc[field])}
                        onChange={() => void updateAvailability(loc.id, { [payloadKey]: !loc[field] }, `${loc.name}: ${lbl} updated.`)}
                        className="size-4 accent-foreground"
                      />
                    </label>
                  ))}
                </div>

                <div className="flex gap-1.5">
                  <input
                    value={msgDraft[loc.id] ?? ""}
                    onChange={(e) => setMsgDraft((p) => ({ ...p, [loc.id]: e.target.value }))}
                    placeholder="Public status message…"
                    className="h-8 flex-1 rounded-lg border border-input bg-background px-2.5 text-[11px]"
                  />
                  <button
                    type="button"
                    onClick={() => void updateAvailability(loc.id, { publicMessage: msgDraft[loc.id] ?? "" }, `${loc.name} message saved.`)}
                    className="h-8 rounded-lg border border-border px-2.5 text-[11px] font-medium hover:border-silver/45"
                  >
                    Save
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-border pt-3 text-[11px]">
                <span className="font-mono text-muted-foreground">
                  {loc.price_adjust_type === "fixed_paise"
                    ? `${loc.price_adjust_value >= 0 ? "+" : ""}₹${(loc.price_adjust_value / 100).toFixed(0)}`
                    : loc.price_adjust_type === "percent"
                      ? `${loc.price_adjust_value >= 0 ? "+" : ""}${loc.price_adjust_value}%`
                      : "Base price"}
                </span>
                <RouteLink to={`/admin/locations/${encodeURIComponent(loc.id)}`} className="font-medium text-silver hover:text-foreground hover:underline">
                  All 13 toggles →
                </RouteLink>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Interactive Product × Location Availability Matrix */}
      <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Product × Location Availability Matrix</h2>
          <p className="text-xs text-muted-foreground">
            Disable individual products or tiers per location without affecting running servers or other products.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] text-left text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="py-2.5 pr-4">Product / Tier</th>
                {locations.map((loc) => (
                  <th key={loc.id} className="px-3 py-2.5 text-center">{loc.flag_emoji} {loc.name}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {MATRIX_SCOPES.map((scope) => (
                <tr key={`${scope.scopeType}:${scope.scopeKey}`} className="hover:bg-surface-subtle/60">
                  <td className="py-2.5 pr-4 font-medium text-foreground">{scope.label}</td>
                  {locations.map((loc) => {
                    const key = `${scope.scopeType}:${scope.scopeKey}`
                    const isOn = rulesMap[loc.id]?.[key] !== false
                    return (
                      <td key={loc.id} className="px-3 py-2.5 text-center">
                        <button
                          type="button"
                          onClick={() => void toggleMatrixCell(loc.id, scope.scopeType, scope.scopeKey, isOn)}
                          className={`rounded-full border px-3 py-1 text-[10px] font-semibold uppercase transition-colors ${
                            !loc.enabled
                              ? "border-border bg-surface-subtle text-muted-foreground opacity-60"
                              : isOn
                                ? "border-success/35 bg-success/10 text-success hover:bg-success/20"
                                : "border-destructive/35 bg-destructive/10 text-destructive hover:bg-destructive/20"
                          }`}
                        >
                          {isOn ? "ON" : "OFF"}
                        </button>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

export function AdminLogsManager({
  pathname,
  onNotify,
}: {
  pathname: string
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const isLive = pathname === "/admin/logs/live"
  const isSettings = pathname === "/admin/logs/settings"
  const isAlerts = pathname === "/admin/alerts"
  const catMatch = pathname.match(/^\/admin\/logs\/([^/]+)$/)
  const routeCat = catMatch && !["live", "settings"].includes(catMatch[1]) ? catMatch[1] : "all"

  const [logs, setLogs] = React.useState<Array<Record<string, unknown>>>([])
  const [kpis, setKpis] = React.useState<Record<string, number>>({})
  const [total, setTotal] = React.useState(0)
  const [page, setPage] = React.useState(1)
  const [q, setQ] = React.useState("")
  const [severity, setSeverity] = React.useState("")
  const [category, setCategory] = React.useState(routeCat)
  const [expandedId, setExpandedId] = React.useState<string | null>(null)
  const [loading, setLoading] = React.useState(true)

  // Live SSE state
  const [sseConnected, setSseConnected] = React.useState(false)
  const [ssePaused, setSsePaused] = React.useState(false)
  const [liveEvents, setLiveEvents] = React.useState<Array<Record<string, unknown>>>([])
  const pausedRef = React.useRef(false)
  pausedRef.current = ssePaused

  // Settings state
  const [settings, setSettings] = React.useState({
    verbosity: "INFO",
    retentionDays: 90,
    maskIp: true,
    alertCooldownMinutes: 15,
  })

  // Alerts state
  const [alerts, setAlerts] = React.useState<Array<Record<string, unknown>>>([])

  React.useEffect(() => {
    setCategory(routeCat)
    setPage(1)
  }, [routeCat])

  const loadLogs = React.useCallback(async () => {
    setLoading(true)
    const params = new URLSearchParams({ page: String(page), limit: "40" })
    if (q.trim()) params.set("q", q.trim())
    if (severity) params.set("severity", severity)
    if (category && category !== "all") params.set("category", category)
    const r = await apiJson<{
      items: Array<Record<string, unknown>>
      kpis: Record<string, number>
      total: number
    }>(`/api/admin/logs?${params.toString()}`)
    if (r.ok) {
      setLogs(r.data.items ?? [])
      setKpis(r.data.kpis ?? {})
      setTotal(r.data.total ?? 0)
    } else {
      onNotify(String((r.data as { error?: string })?.error ?? "Failed to load logs."), true)
    }
    setLoading(false)
  }, [page, q, severity, category, onNotify])

  const loadSettings = React.useCallback(async () => {
    const r = await apiJson<{ settings: Record<string, unknown> | null }>("/api/admin/logs/settings")
    if (r.ok && r.data.settings) {
      setSettings({
        verbosity: String(r.data.settings.verbosity ?? "INFO"),
        retentionDays: Number(r.data.settings.retention_days ?? 90),
        maskIp: Boolean(r.data.settings.mask_ip ?? true),
        alertCooldownMinutes: Number(r.data.settings.alert_cooldown_minutes ?? 15),
      })
    }
  }, [])

  const loadAlerts = React.useCallback(async () => {
    const r = await apiJson<{ items: Array<Record<string, unknown>> }>("/api/admin/alerts")
    if (r.ok) setAlerts(r.data.items ?? [])
  }, [])

  React.useEffect(() => {
    void loadLogs()
    if (isSettings) void loadSettings()
    if (isAlerts) void loadAlerts()
  }, [loadLogs, loadSettings, loadAlerts, isSettings, isAlerts])

  // Authenticated SSE connection on Live view
  React.useEffect(() => {
    if (!isLive) return
    const es = new EventSource("/api/admin/logs/live", { withCredentials: true })
    es.addEventListener("connected", () => setSseConnected(true))
    es.addEventListener("log", (ev) => {
      if (pausedRef.current) return
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as Record<string, unknown>
        setLiveEvents((prev) => [payload, ...prev].slice(0, 150))
      } catch {}
    })
    es.onerror = () => setSseConnected(false)
    return () => {
      es.close()
      setSseConnected(false)
    }
  }, [isLive])

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault()
    const r = await apiJson("/api/admin/logs/settings", {
      method: "PUT",
      body: JSON.stringify(settings),
    })
    if (r.ok) onNotify("Log settings saved.")
    else onNotify(String((r.data as { error?: string })?.error ?? "Failed to save settings."), true)
  }

  const updateAlert = async (id: string, action: "acknowledge" | "resolve") => {
    const r = await apiJson(`/api/admin/alerts/${encodeURIComponent(id)}/${action}`, {
      method: "POST",
      body: JSON.stringify({}),
    })
    if (r.ok) {
      onNotify(`Alert ${action}d.`)
      void loadAlerts()
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            {isLive ? "Live Log Stream (SSE)" : isAlerts ? "Security Alert Center" : isSettings ? "Log Settings & Retention" : "Centralized Logging & Monitoring"}
          </h1>
          <p className="text-xs text-muted-foreground">
            Redacted audit trail, real-time server events, IP masking, and cooldown-deduplicated security alerts.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <RouteLink to="/admin/logs" className={`inline-flex h-9 items-center rounded-xl border px-3 text-xs font-medium ${!isLive && !isAlerts && !isSettings ? "border-silver bg-accent" : "border-border bg-card"}`}>History</RouteLink>
          <RouteLink to="/admin/logs/live" className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium ${isLive ? "border-silver bg-accent" : "border-border bg-card"}`}>
            <Activity className="size-3.5" /> Live SSE
          </RouteLink>
          <RouteLink to="/admin/alerts" className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium ${isAlerts ? "border-silver bg-accent" : "border-border bg-card"}`}>
            <ShieldAlert className="size-3.5" /> Alerts ({kpis.open_alerts ?? 0})
          </RouteLink>
          <RouteLink to="/admin/logs/settings" className={`inline-flex h-9 items-center rounded-xl border px-3 text-xs font-medium ${isSettings ? "border-silver bg-accent" : "border-border bg-card"}`}>Settings</RouteLink>
          <a href="/api/admin/logs/export?format=csv" className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-xs font-medium hover:border-silver/45">
            <Download className="size-3.5" /> CSV
          </a>
          <a href="/api/admin/logs/export?format=json" className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-xs font-medium hover:border-silver/45">
            <Download className="size-3.5" /> JSON
          </a>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {[
          ["Total Events", kpis.total_events ?? 0],
          ["Auth Events", kpis.auth_events ?? 0],
          ["Owner / Location", kpis.owner_events ?? 0],
          ["Errors / Critical", kpis.error_events ?? 0],
          ["Billing Events", kpis.billing_events ?? 0],
          ["Discord Dead-Letter", kpis.discord_failures ?? 0],
          ["Email Dead-Letter", kpis.email_failures ?? 0],
          ["Open Alerts", kpis.open_alerts ?? 0],
        ].map(([label, val]) => (
          <div key={String(label)} className="rounded-2xl border border-border bg-card p-3.5">
            <p className="text-[11px] font-medium text-muted-foreground">{String(label)}</p>
            <p className="mt-1 text-lg font-semibold tabular-nums text-foreground">{String(val)}</p>
          </div>
        ))}
      </div>

      {isLive && (
        <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${sseConnected ? "border-success/40 bg-success/10 text-success" : "border-warning/40 bg-warning/10 text-warning"}`}>
              <span className={`size-2 rounded-full ${sseConnected ? "bg-success animate-pulse" : "bg-warning"}`} />
              {sseConnected ? "Connected to /api/admin/logs/live" : "Connecting…"}
            </span>
            <div className="flex gap-2">
              <button type="button" onClick={() => setSsePaused((v) => !v)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-medium">
                {ssePaused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
                {ssePaused ? "Resume" : "Pause"}
              </button>
              <button type="button" onClick={() => setLiveEvents([])} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-medium" title="Clears screen only; database logs are preserved">
                <Trash2 className="size-3.5" /> Clear screen
              </button>
            </div>
          </div>

          <div className="max-h-[480px] overflow-auto rounded-xl border border-border bg-surface-subtle p-3 font-mono text-[11px] space-y-1.5">
            {liveEvents.length === 0 ? (
              <p className="py-10 text-center text-muted-foreground">Waiting for new server events…</p>
            ) : (
              liveEvents.map((ev, idx) => (
                <div key={`${String(ev.id ?? idx)}-${idx}`} className="flex flex-wrap items-start gap-2 rounded-lg border border-border/60 bg-card px-3 py-2">
                  <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${sevBadge(ev.severity)}`}>{String(ev.severity ?? "INFO")}</span>
                  <span className="text-muted-foreground">{fmtDate(ev.created_at)}</span>
                  <span className="font-semibold text-foreground">{String(ev.event_type)}</span>
                  {ev.target_id ? <span className="text-silver">target:{String(ev.target_id)}</span> : null}
                  {ev.reason ? <span className="text-muted-foreground">— {String(ev.reason)}</span> : null}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {isSettings && (
        <form onSubmit={(e) => void saveSettings(e)} className="rounded-2xl border border-border bg-card p-5 space-y-4 max-w-2xl">
          <h2 className="text-sm font-semibold text-foreground">Retention &amp; Privacy Settings</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">Minimum verbosity</span>
              <select value={settings.verbosity} onChange={(e) => setSettings({ ...settings, verbosity: e.target.value })} className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs">
                {["DEBUG", "INFO", "WARNING", "ERROR"].map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">Retention days</span>
              <input type="number" min={7} max={3650} value={settings.retentionDays} onChange={(e) => setSettings({ ...settings, retentionDays: Number(e.target.value) })} className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs" />
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">Alert cooldown (minutes)</span>
              <input type="number" min={1} max={1440} value={settings.alertCooldownMinutes} onChange={(e) => setSettings({ ...settings, alertCooldownMinutes: Number(e.target.value) })} className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs" />
            </label>
            <label className="flex items-center justify-between rounded-xl border border-border bg-surface-subtle px-3 text-xs">
              <span>Mask IP addresses in UI</span>
              <input type="checkbox" checked={settings.maskIp} onChange={(e) => setSettings({ ...settings, maskIp: e.target.checked })} className="size-4 accent-foreground" />
            </label>
          </div>
          <button type="submit" className="h-9 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground">Save settings</button>
        </form>
      )}

      {isAlerts && (
        <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
          <h2 className="text-sm font-semibold text-foreground">Security Alerts ({alerts.length})</h2>
          {alerts.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">No security alerts recorded.</p>
          ) : (
            <div className="space-y-2.5">
              {alerts.map((a) => (
                <div key={String(a.id)} className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border bg-surface-subtle p-4 text-xs">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <AlertTriangle className="size-3.5 text-warning" />
                      <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${sevBadge(a.severity)}`}>{String(a.severity)}</span>
                      <span className="font-semibold text-foreground">{String(a.title)}</span>
                      <span className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px]">{String(a.occurrence_count)}×</span>
                      <span className="uppercase text-[10px] text-muted-foreground">{String(a.status)}</span>
                    </div>
                    <p className="text-muted-foreground">{String(a.summary)}</p>
                    <p className="text-[11px] text-muted-foreground">Updated {fmtDate(a.updated_at)} · Cooldown until {fmtDate(a.cooldown_until)}</p>
                  </div>
                  <div className="flex gap-2">
                    {a.status === "open" && (
                      <button type="button" onClick={() => void updateAlert(String(a.id), "acknowledge")} className="h-8 rounded-lg border border-border px-3 text-xs font-medium hover:border-silver/45">
                        Acknowledge
                      </button>
                    )}
                    {a.status !== "resolved" && (
                      <button type="button" onClick={() => void updateAlert(String(a.id), "resolve")} className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground">
                        <CheckCircle2 className="size-3.5" /> Resolve
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {!isLive && !isSettings && !isAlerts && (
        <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
          <div className="flex flex-wrap gap-2">
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search event, email, target, request ID…"
              className="h-9 min-w-[220px] flex-1 rounded-xl border border-input bg-background px-3 text-xs"
            />
            <select value={category} onChange={(e) => { setCategory(e.target.value); setPage(1) }} className="h-9 rounded-xl border border-input bg-background px-3 text-xs capitalize">
              {LOG_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <select value={severity} onChange={(e) => { setSeverity(e.target.value); setPage(1) }} className="h-9 rounded-xl border border-input bg-background px-3 text-xs">
              <option value="">All severities</option>
              {["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <button type="button" onClick={() => void loadLogs()} className="h-9 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground">Filter</button>
          </div>

          {loading ? (
            <div className="h-48 animate-pulse rounded-xl border border-border bg-surface-subtle" />
          ) : logs.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">No matching log events found.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                    <th className="py-2 pr-3">Time</th>
                    <th className="py-2 pr-3">Severity</th>
                    <th className="py-2 pr-3">Event</th>
                    <th className="py-2 pr-3">User</th>
                    <th className="py-2 pr-3">IP</th>
                    <th className="py-2 pr-3">Target / Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {logs.map((r) => {
                    const id = String(r.id)
                    const open = expandedId === id
                    return (
                      <React.Fragment key={id}>
                        <tr onClick={() => setExpandedId(open ? null : id)} className="cursor-pointer hover:bg-surface-subtle/60">
                          <td className="py-2.5 pr-3 whitespace-nowrap text-muted-foreground">{fmtDate(r.created_at)}</td>
                          <td className="py-2.5 pr-3"><span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${sevBadge(r.severity)}`}>{String(r.severity ?? "INFO")}</span></td>
                          <td className="py-2.5 pr-3 font-mono font-medium text-foreground">{String(r.event_type)}</td>
                          <td className="py-2.5 pr-3 text-muted-foreground">{String(r.email ?? "—")}</td>
                          <td className="py-2.5 pr-3 font-mono text-muted-foreground">{String(r.ip_address ?? "—")}</td>
                          <td className="py-2.5 pr-3 text-muted-foreground truncate max-w-[260px]">{String(r.reason ?? r.target_id ?? "—")}</td>
                        </tr>
                        {open && (
                          <tr className="bg-surface-subtle">
                            <td colSpan={6} className="p-3">
                              <pre className="max-h-48 overflow-auto font-mono text-[11px] text-foreground">
                                {JSON.stringify({ requestId: r.request_id, targetId: r.target_id, metadata: r.metadata }, null, 2)}
                              </pre>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex items-center justify-between border-t border-border pt-3 text-xs text-muted-foreground">
            <span>Showing {logs.length} of {total} events (page {page})</span>
            <div className="flex gap-2">
              <button type="button" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="h-8 rounded-lg border border-border px-3 disabled:opacity-40">Prev</button>
              <button type="button" disabled={page * 40 >= total} onClick={() => setPage((p) => p + 1)} className="h-8 rounded-lg border border-border px-3 disabled:opacity-40">Next</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
