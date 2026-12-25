import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  History,
  Layers,
  MapPin,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Server,
  ShieldCheck,
  Sliders,
  Trash2,
  X,
} from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"

interface PlanItem {
  id: string
  name: string
  category: string
  groupLabel: string
  tier: string | null
  gameSlug: string | null
  ramGb: number
  cpuPercent: number
  storageGb: number
  backups: number
  databases: number
  extraPorts: number
  monthlyPaise: number
  hourlyPaise?: number
  status: string
  isMapped: boolean
}

interface NodeItem {
  id: number
  name: string
  location_id: number
  maintenance_mode: boolean
  free_memory_mb: number
  effective_max_memory_mb: number
  allocated_memory_mb: number
  free_disk_mb: number
  free_allocations: number
  total_allocations: number
  server_count: number
  ramUtilPct: number
  diskUtilPct: number
  linkedLocations: Array<{ id: string; slug: string; name: string; flag: string; enabled: boolean; maintenance: boolean }>
}

interface EggCacheItem {
  id: number
  nest_id: number
  nest_name: string
  name: string
  docker_image: string
}

interface EggConfig {
  eggId: number
  nestId: number
  name: string
  enabled: boolean
  customerSelectable: boolean
  ownerOnly: boolean
  dockerImage: string
  startup: string
  env: Record<string, string>
}

interface EggBridgeDetail {
  id: number
  name: string
  dockerImage: string
  dockerImages: Record<string, string> | string[]
  startup: string
  variables: Array<{ name: string; description: string; envVariable: string; defaultValue: string; rules: string }>
}

interface MappingRow {
  id: string
  plan_id: string
  planName: string
  planGroup: string
  planRamGb: number
  software_key: string
  nodeNames: string[]
  eligible_node_ids: number[]
  eligible_location_slugs: string[]
  allowed_nest_ids: number[]
  allowed_egg_ids: number[]
  nestNames: string[]
  eggNames: string[]
  egg_id: number
  nest_id: number
  defaultEggName: string
  egg_configs_json: EggConfig[]
  memory_mb: number
  cpu_percent: number
  disk_mb: number
  swap_mb: number
  io_weight: number
  backups: number
  databases: number
  extra_ports: number
  deployment_strategy: string
  auto_failover: boolean
  min_ram_reserve_mb: number
  min_disk_reserve_mb: number
  max_servers_per_node: number | null
  inherit_plan_specs: boolean
  enabled: boolean
  updated_at: string
}

const STRATEGIES = [
  { value: "most_free_ram", label: "Most available RAM", desc: "Balances new servers onto the node with the highest free RAM." },
  { value: "lowest_utilization", label: "Lowest resource utilisation", desc: "Targets the node with the lowest combined RAM/disk pressure." },
  { value: "round_robin", label: "Round robin", desc: "Distributes deployments evenly across eligible nodes." },
  { value: "preferred_order", label: "Preferred node priority", desc: "Fills nodes in the order selected above." },
  { value: "manual", label: "Manual node selection", desc: "Requires explicit Owner selection when deploying." },
] as const

function inr(paise: number): string {
  return `₹${Math.round(paise / 100).toLocaleString("en-IN")}`
}

function fmtDate(val: string): string {
  try { return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(val)) } catch { return val }
}

export function AdminDeploymentMappingsView({
  onNotify,
}: {
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const [loading, setLoading] = React.useState(true)
  const [syncing, setSyncing] = React.useState(false)
  const [saving, setSaving] = React.useState(false)

  const [plans, setPlans] = React.useState<PlanItem[]>([])
  const [nodes, setNodes] = React.useState<NodeItem[]>([])
  const [nests, setNests] = React.useState<Array<{ id: number; name: string; eggCount: number }>>([])
  const [eggs, setEggs] = React.useState<EggCacheItem[]>([])
  const [mappings, setMappings] = React.useState<MappingRow[]>([])

  // Builder state
  const [planSearch, setPlanSearch] = React.useState("")
  const [selectedPlanIds, setSelectedPlanIds] = React.useState<string[]>([])
  const [selectedNodeIds, setSelectedNodeIds] = React.useState<number[]>([])
  const [nodeSearch, setNodeSearch] = React.useState("")
  const [selectedLocationSlugs, setSelectedLocationSlugs] = React.useState<string[]>([])
  const [selectedNestIds, setSelectedNestIds] = React.useState<number[]>([])
  const [nestSearch, setNestSearch] = React.useState("")
  const [eggSearch, setEggSearch] = React.useState("")
  const [eggConfigs, setEggConfigs] = React.useState<EggConfig[]>([])
  const [defaultEggId, setDefaultEggId] = React.useState<number>(0)

  const [inheritPlanSpecs, setInheritPlanSpecs] = React.useState(true)
  const [overrides, setOverrides] = React.useState({
    ramGb: 4, cpuPercent: 100, diskGb: 16, swapMb: 0, ioWeight: 500, databases: 1, backups: 2, extraPorts: 1,
  })
  const [strategy, setStrategy] = React.useState("most_free_ram")
  const [autoFailover, setAutoFailover] = React.useState(true)
  const [minRamReserveMb, setMinRamReserveMb] = React.useState(512)
  const [minDiskReserveMb, setMinDiskReserveMb] = React.useState(1024)
  const [maxServersPerNode, setMaxServersPerNode] = React.useState<string>("")

  // Egg bridge detail modal
  const [activeEggDetail, setActiveEggDetail] = React.useState<EggBridgeDetail | null>(null)
  const [detailLoading, setDetailLoading] = React.useState(false)

  // Table state
  const [tableSearch, setTableSearch] = React.useState("")
  const [tableStatusFilter, setTableStatusFilter] = React.useState<"all" | "enabled" | "disabled">("all")
  const [checkedMappingIds, setCheckedMappingIds] = React.useState<string[]>([])
  const [historyTarget, setHistoryTarget] = React.useState<{ id: string; planName: string; items: Array<Record<string, unknown>> } | null>(null)
  const [testResult, setTestResult] = React.useState<{ planName: string; ok: boolean; healthyNodes: number; readyNodes: Array<{ name: string; freeMemoryMb: number; freeAllocations: number }>; warnings: string[] } | null>(null)

  const load = React.useCallback(async () => {
    setLoading(true)
    const r = await apiJson<{
      plans: PlanItem[]
      nodes: NodeItem[]
      nests: Array<{ id: number; name: string; eggCount: number }>
      eggs: EggCacheItem[]
      mappings: MappingRow[]
    }>("/api/admin/mappings/bootstrap")
    if (r.ok) {
      setPlans(r.data.plans ?? [])
      setNodes(r.data.nodes ?? [])
      setNests(r.data.nests ?? [])
      setEggs(r.data.eggs ?? [])
      setMappings(r.data.mappings ?? [])
    } else {
      onNotify(String((r.data as { error?: string })?.error ?? "Could not load deployment mappings."), true)
    }
    setLoading(false)
  }, [onNotify])

  React.useEffect(() => { void load() }, [load])

  // Auto-derive compatible locations ONLY from selected nodes
  const availableLocations = React.useMemo(() => {
    const map = new Map<string, { slug: string; name: string; flag: string; enabled: boolean; maintenance: boolean }>()
    for (const nid of selectedNodeIds) {
      const nd = nodes.find((n) => n.id === nid)
      if (!nd) continue
      for (const l of nd.linkedLocations) map.set(l.slug, l)
    }
    return [...map.values()]
  }, [selectedNodeIds, nodes])

  React.useEffect(() => {
    const validSlugs = new Set(availableLocations.map((l) => l.slug))
    setSelectedLocationSlugs((prev) => {
      const kept = prev.filter((s) => validSlugs.has(s))
      return kept.length > 0 ? kept : availableLocations.filter((l) => l.enabled && !l.maintenance).map((l) => l.slug)
    })
  }, [availableLocations])

  // Group plans for Step 1
  const groupedPlans = React.useMemo(() => {
    const q = planSearch.trim().toLowerCase().replace(/(\d)\s+gb/g, "$1gb")
    const filtered = !q
      ? plans
      : plans.filter((p) => `${p.name} ${p.groupLabel} ${p.category} ${p.tier ?? ""} ${p.ramGb}gb`.toLowerCase().includes(q))
    const map = new Map<string, PlanItem[]>()
    for (const p of filtered) {
      const list = map.get(p.groupLabel) ?? []
      list.push(p)
      map.set(p.groupLabel, list)
    }
    return [...map.entries()]
  }, [plans, planSearch])

  const filteredNodes = React.useMemo(() => {
    const q = nodeSearch.trim().toLowerCase()
    return !q ? nodes : nodes.filter((n) => `${n.name} ${n.linkedLocations.map((l) => l.name).join(" ")}`.toLowerCase().includes(q))
  }, [nodes, nodeSearch])

  const filteredNests = React.useMemo(() => {
    const q = nestSearch.trim().toLowerCase()
    return !q ? nests : nests.filter((n) => n.name.toLowerCase().includes(q))
  }, [nests, nestSearch])

  const groupedEggs = React.useMemo(() => {
    const q = eggSearch.trim().toLowerCase()
    const out: Array<{ nestId: number; nestName: string; items: EggCacheItem[] }> = []
    for (const nid of selectedNestIds) {
      const nInfo = nests.find((n) => n.id === nid)
      const items = eggs.filter((e) => e.nest_id === nid && (!q || e.name.toLowerCase().includes(q)))
      out.push({ nestId: nid, nestName: nInfo?.name ?? `Nest ${nid}`, items })
    }
    return out
  }, [selectedNestIds, nests, eggs, eggSearch])

  const matches = groupedPlans.flatMap(([, group]) => group.map(p => p.id))
  const toggleNest = (id: number) => {
    if (!selectedNestIds.includes(id)) {
      setSelectedNestIds([...selectedNestIds, id])
      return
    }
    const kept = eggConfigs.filter(e => e.nestId !== id)
    setSelectedNestIds(selectedNestIds.filter(n => n !== id))
    setEggConfigs(kept)
    if (!kept.some(e => e.eggId === defaultEggId))
      setDefaultEggId(kept.find(e => e.enabled && !e.ownerOnly)?.eggId ?? 0)
    setActiveEggDetail(null)
  }

  const togglePlan = (id: string) =>
    setSelectedPlanIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))

  const toggleGroupPlans = (groupPlans: PlanItem[]) => {
    const ids = groupPlans.map((p) => p.id)
    const allIn = ids.every((id) => selectedPlanIds.includes(id))
    setSelectedPlanIds((prev) => (allIn ? prev.filter((id) => !ids.includes(id)) : Array.from(new Set([...prev, ...ids]))))
  }

  const toggleEgg = (e: EggCacheItem) => {
    setEggConfigs((prev) => {
      const exists = prev.some((c) => c.eggId === e.id)
      if (exists) {
        const next = prev.filter((c) => c.eggId !== e.id)
        if (defaultEggId === e.id) setDefaultEggId(next[0]?.eggId ?? 0)
        return next
      }
      const next: EggConfig[] = [
        ...prev,
        { eggId: e.id, nestId: e.nest_id, name: e.name, enabled: true, customerSelectable: true, ownerOnly: false, dockerImage: e.docker_image || "", startup: "", env: {} },
      ]
      if (!defaultEggId) setDefaultEggId(e.id)
      return next
    })
  }

  const openEggConfig = async (cfg: EggConfig) => {
    setDetailLoading(true)
    setActiveEggDetail(null)
    const r = await apiJson<{ egg: EggBridgeDetail }>(`/api/admin/mappings/egg-detail/${cfg.nestId}/${cfg.eggId}`)
    setDetailLoading(false)
    if (r.ok) setActiveEggDetail(r.data.egg)
    else onNotify("Could not fetch live egg options from Pterodactyl bridge.", true)
  }

  const validationWarnings = React.useMemo(() => {
    const w: string[] = []
    if (selectedPlanIds.length === 0) w.push("Select at least one hosting plan.")
    if (selectedNodeIds.length === 0) w.push("Select at least one eligible node.")
    if (selectedLocationSlugs.length === 0 && selectedNodeIds.length > 0) w.push("No active location linked to selected nodes.")
    if (selectedNestIds.length === 0) w.push("Select at least one nest.")
    if (eggConfigs.length === 0) w.push("Select at least one software egg.")
    if (eggConfigs.length > 0 && !eggConfigs.some((e) => e.eggId === defaultEggId)) w.push("Pick a default egg from your selected eggs.")
    if (selectedNodeIds.some(id => !nodes.find(n => n.id === id)?.linkedLocations.some(l => l.enabled && !l.maintenance && selectedLocationSlugs.includes(l.slug))))
      w.push("Choose a matching active location for every node.")
    if (selectedNestIds.some(id => !eggConfigs.some(e => e.nestId === id && e.enabled)))
      w.push("Select an enabled egg for each nest.")
    if (eggConfigs.some(e => e.eggId === defaultEggId && (e.ownerOnly || !e.enabled)))
      w.push("The default egg must be enabled and available for automatic orders.")
    const allMaint = selectedNodeIds.length > 0 && selectedNodeIds.every((nid) => nodes.find((n) => n.id === nid)?.maintenance_mode)
    if (allMaint) w.push("Every selected node is currently in maintenance mode.")
    return w
  }, [selectedPlanIds, selectedNodeIds, selectedLocationSlugs, selectedNestIds, eggConfigs, defaultEggId, nodes])

  const handleSave = async () => {
    if (validationWarnings.length > 0) {
      onNotify(validationWarnings[0], true)
      return
    }
    const affected = selectedPlanIds.filter(id => mappings.some(m => m.plan_id === id))
    if (affected.length && !window.confirm(`Update existing deployment settings for ${affected.length} of ${selectedPlanIds.length} selected plans?`)) return
    setSaving(true)
    const r = await apiJson<{ count: number }>("/api/admin/mappings/bulk-save", {
      method: "POST",
      body: JSON.stringify({
        planIds: selectedPlanIds,
        nodeIds: selectedNodeIds,
        locationSlugs: selectedLocationSlugs,
        nestIds: selectedNestIds,
        eggConfigs,
        defaultEggId,
        deploymentStrategy: strategy,
        autoFailover,
        minRamReserveMb: Number(minRamReserveMb) || 0,
        minDiskReserveMb: Number(minDiskReserveMb) || 0,
        maxServersPerNode: maxServersPerNode ? Number(maxServersPerNode) : null,
        inheritPlanSpecs,
        overrides: inheritPlanSpecs
          ? undefined
          : {
              memoryMb: Math.round(overrides.ramGb * 1024),
              cpuPercent: Math.round(overrides.cpuPercent),
              diskMb: Math.round(overrides.diskGb * 1024),
              swapMb: Math.round(overrides.swapMb),
              ioWeight: Math.round(overrides.ioWeight),
              databases: Math.round(overrides.databases),
              backups: Math.round(overrides.backups),
              extraPorts: Math.round(overrides.extraPorts),
            },
        enabled: true,
      }),
    })
    setSaving(false)
    if (!r.ok) {
      onNotify(String((r.data as { error?: string })?.error ?? "Could not save mapping."), true)
      return
    }
    onNotify(`Saved deployment configuration for ${r.data.count} plan${r.data.count === 1 ? "" : "s"}.`)
    await load()
  }

  const editExisting = (m: MappingRow) => {
    setPlanSearch("")
    setNestSearch("")
    setNodeSearch("")
    setEggSearch("")
    setSelectedPlanIds([m.plan_id])
    setSelectedNodeIds(Array.isArray(m.eligible_node_ids) ? m.eligible_node_ids : [])
    setSelectedLocationSlugs(Array.isArray(m.eligible_location_slugs) ? m.eligible_location_slugs : [])
    const nIds = Array.isArray(m.allowed_nest_ids) && m.allowed_nest_ids.length > 0 ? m.allowed_nest_ids : [m.nest_id]
    setSelectedNestIds(nIds)
    const cfgs = Array.isArray(m.egg_configs_json) && m.egg_configs_json.length > 0
      ? m.egg_configs_json
      : [{ eggId: m.egg_id, nestId: m.nest_id, name: m.defaultEggName, enabled: true, customerSelectable: true, ownerOnly: false, dockerImage: "", startup: "", env: {} }]
    setEggConfigs(cfgs)
    setDefaultEggId(m.egg_id)
    setStrategy(m.deployment_strategy || "most_free_ram")
    setAutoFailover(m.auto_failover !== false)
    setInheritPlanSpecs(m.inherit_plan_specs !== false)
    setMinRamReserveMb(m.min_ram_reserve_mb ?? 512)
    setMinDiskReserveMb(m.min_disk_reserve_mb ?? 1024)
    setMaxServersPerNode(m.max_servers_per_node ? String(m.max_servers_per_node) : "")
    setOverrides({
      ramGb: Math.round((m.memory_mb ?? 2048) / 1024),
      cpuPercent: m.cpu_percent ?? 100,
      diskGb: Math.round((m.disk_mb ?? 10240) / 1024),
      swapMb: m.swap_mb ?? 0,
      ioWeight: m.io_weight ?? 500,
      databases: m.databases ?? 1,
      backups: m.backups ?? 2,
      extraPorts: m.extra_ports ?? 1,
    })
    window.scrollTo({ top: 0, behavior: "smooth" })
    onNotify(`Loaded "${m.planName}" into the builder.`)
  }

  const syncBridge = async () => {
    setSyncing(true)
    const r = await apiJson("/api/owner/infrastructure/sync", { method: "POST", body: "{}" })
    setSyncing(false)
    if (!r.ok) { onNotify(String((r.data as { error?: string })?.error ?? "Bridge sync failed."), true); return }
    onNotify("Synchronized live nodes, nests, and eggs from Pterodactyl.")
    await load()
  }

  const visibleMappings = mappings.filter((m) => {
    if (tableStatusFilter === "enabled" && !m.enabled) return false
    if (tableStatusFilter === "disabled" && m.enabled) return false
    const q = tableSearch.trim().toLowerCase()
    if (!q) return true
    return `${m.planName} ${m.planGroup} ${m.nodeNames.join(" ")} ${m.eligible_location_slugs.join(" ")} ${m.defaultEggName}`.toLowerCase().includes(q)
  })

  if (loading) {
    return (
      <div className="grid gap-4 lg:grid-cols-3">
        {[0, 1, 2].map((i) => <div key={i} className="h-48 animate-pulse rounded-2xl border border-border bg-card" />)}
      </div>
    )
  }

  const selectedPlansObj = selectedPlanIds.map((id) => plans.find((p) => p.id === id)).filter(Boolean) as PlanItem[]
  const defaultEggObj = eggConfigs.find((e) => e.eggId === defaultEggId)

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground inline-flex items-center gap-2">
            <Layers className="size-5 text-silver" /> Plan Deployment Mappings
          </h1>
          <p className="text-xs text-muted-foreground">
            Visually map hosting plans to Pterodactyl nodes, locations, nests, and allowed software — zero manual IDs or JSON.
          </p>
        </div>
        <button
          type="button"
          disabled={syncing}
          onClick={() => void syncBridge()}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-50"
        >
          <RefreshCw className={`size-3.5 ${syncing ? "animate-spin" : ""}`} />
          {syncing ? "Syncing…" : "Sync from Pterodactyl"}
        </button>
      </div>

      {/* Main Builder + Live Preview */}
      <div className="grid gap-5 xl:grid-cols-12">
        <div className="xl:col-span-8 space-y-5">
          {/* STEP 1 — PLAN SELECTOR */}
          <section className="rounded-2xl border border-border bg-card p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">1. Select Hosting Plans ({selectedPlanIds.length} selected)</h2>
              <div className="flex flex-wrap gap-2 text-[11px]">
                <button type="button" disabled={!matches.length} onClick={() => setSelectedPlanIds(prev => Array.from(new Set([...prev, ...matches])))} className="rounded-lg border border-border px-2.5 py-1 hover:border-silver/45">{planSearch.trim() ? "Select matches" : "Select all"} ({matches.length})</button>
                <button type="button" onClick={() => setSelectedPlanIds([])} className="rounded-lg border border-border px-2.5 py-1 hover:border-silver/45">Clear</button>
              </div>
            </div>

            {selectedPlanIds.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {selectedPlansObj.slice(0, 14).map((p) => (
                  <span key={p.id} className="inline-flex items-center gap-1 rounded-full border border-silver/35 bg-accent px-2.5 py-0.5 text-[11px] font-medium">
                    {p.name} ({p.ramGb}G)
                    <X className="size-3 cursor-pointer text-muted-foreground hover:text-foreground" onClick={() => togglePlan(p.id)} />
                  </span>
                ))}
                {selectedPlanIds.length > 14 && (
                  <span className="rounded-full border border-border px-2.5 py-0.5 text-[11px] text-muted-foreground">+{selectedPlanIds.length - 14} more</span>
                )}
              </div>
            )}

            <details className="space-y-2" open>
              <summary className="cursor-pointer rounded-xl border border-border bg-surface-subtle px-3 py-2 text-xs font-medium">Browse plans ({matches.length})</summary>
            <div className="relative">
              <Search className="absolute left-3 top-2.5 size-3.5 text-muted-foreground" />
              <input aria-label="Search hosting plans" value={planSearch} onChange={(e) => setPlanSearch(e.target.value)} placeholder="Search by plan name, RAM, category, or tier…" className="h-9 w-full rounded-xl border border-input bg-background pl-9 pr-3 text-xs" />
            </div>

            <div className="max-h-64 overflow-y-auto rounded-xl border border-border divide-y divide-border">
              {!matches.length && <p className="p-4 text-xs text-muted-foreground">No matching plans. <button type="button" className="underline" onClick={() => setPlanSearch("")}>Clear search</button></p>}
              {groupedPlans.map(([group, list]) => {
                const allSel = list.every((p) => selectedPlanIds.includes(p.id))
                return (
                  <div key={group} className="p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-silver">{group} ({list.length})</span>
                      <button type="button" onClick={() => toggleGroupPlans(list)} className="text-[11px] font-medium text-muted-foreground hover:text-foreground">
                        {allSel ? "Unselect group" : "Select group"}
                      </button>
                    </div>
                    <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                      {list.map((p) => {
                        const checked = selectedPlanIds.includes(p.id)
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => togglePlan(p.id)}
                            className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${checked ? "border-silver bg-accent text-foreground" : "border-border/70 bg-surface-subtle hover:border-silver/45"}`}
                          >
                            <div className="min-w-0">
                              <p className="font-medium truncate">{p.name}</p>
                              <p className="text-[10px] text-muted-foreground">{p.ramGb} GB · {inr(p.monthlyPaise)}/mo</p>
                            </div>
                            <span className={`shrink-0 rounded px-1 py-0.5 text-[9px] uppercase ${p.isMapped ? "bg-success/15 text-success" : "text-muted-foreground"}`}>
                              {checked ? <Check className="size-3" /> : p.isMapped ? "Mapped" : "New"}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
            </details>
          </section>

          {/* STEP 2 — NODE SELECTOR */}
          <section className="rounded-2xl border border-border bg-card p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground inline-flex items-center gap-1.5"><Server className="size-4 text-silver" /> 2. Eligible Pterodactyl Nodes ({selectedNodeIds.length} selected)</h2>
              <input value={nodeSearch} onChange={(e) => setNodeSearch(e.target.value)} placeholder="Search nodes…" className="h-8 rounded-lg border border-input bg-background px-2.5 text-xs" />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {filteredNodes.map((n) => {
                const checked = selectedNodeIds.includes(n.id)
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => setSelectedNodeIds((prev) => (prev.includes(n.id) ? prev.filter((x) => x !== n.id) : [...prev, n.id]))}
                    className={`rounded-xl border p-3.5 text-left text-xs transition-colors space-y-2 ${checked ? "border-silver bg-accent" : "border-border bg-surface-subtle hover:border-silver/45"}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-foreground">{n.name}</span>
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${n.maintenance_mode ? "border-warning/40 bg-warning/10 text-warning" : "border-success/40 bg-success/10 text-success"}`}>
                        {n.maintenance_mode ? "Maintenance" : "Online"}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {n.linkedLocations.map((l) => `${l.flag} ${l.name}`).join(", ") || "Unassigned location"} · {n.server_count} servers · {n.free_allocations}/{n.total_allocations} free ports
                    </p>
                    <div className="space-y-1 text-[10px]">
                      <div className="flex justify-between"><span>RAM ({Math.round(n.free_memory_mb / 1024)}G free)</span><span>{n.ramUtilPct}%</span></div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-background"><div style={{ width: `${n.ramUtilPct}%` }} className="h-full bg-silver" /></div>
                      <div className="flex justify-between"><span>Disk ({Math.round(n.free_disk_mb / 1024)}G free)</span><span>{n.diskUtilPct}%</span></div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-background"><div style={{ width: `${n.diskUtilPct}%` }} className="h-full bg-muted-foreground" /></div>
                    </div>
                  </button>
                )
              })}
            </div>
          </section>

          {/* STEP 3 — AUTO-FILTERED LOCATIONS */}
          <section className="rounded-2xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-sm font-semibold text-foreground inline-flex items-center gap-1.5"><MapPin className="size-4 text-silver" /> 3. Eligible Billing Locations (auto-filtered by selected nodes)</h2>
            {availableLocations.length === 0 ? (
              <p className="text-xs text-muted-foreground">Select one or more nodes above to reveal their linked billing locations.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {availableLocations.map((l) => {
                  const checked = selectedLocationSlugs.includes(l.slug)
                  const disabled = !l.enabled || l.maintenance
                  return (
                    <button
                      key={l.slug}
                      type="button"
                      disabled={disabled}
                      onClick={() => setSelectedLocationSlugs((prev) => (prev.includes(l.slug) ? prev.filter((x) => x !== l.slug) : [...prev, l.slug]))}
                      className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium ${disabled ? "cursor-not-allowed border-border/50 opacity-50" : checked ? "border-silver bg-accent text-foreground" : "border-border bg-surface-subtle hover:border-silver/45"}`}
                    >
                      <span>{l.flag} {l.name}</span>
                      {disabled ? <span className="text-[10px] text-warning">Unavailable</span> : checked ? <Check className="size-3.5 text-success" /> : null}
                    </button>
                  )
                })}
              </div>
            )}
          </section>

          {/* STEP 4 — NESTS */}
          <section className="rounded-2xl border border-border bg-card p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">4. Select Nests ({selectedNestIds.length} selected)</h2>
              <input value={nestSearch} onChange={(e) => setNestSearch(e.target.value)} placeholder="Search nests…" className="h-8 rounded-lg border border-input bg-background px-2.5 text-xs" />
            </div>
            <div className="flex flex-wrap gap-2 max-h-44 overflow-y-auto">
              {filteredNests.map((n) => {
                const checked = selectedNestIds.includes(n.id)
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => toggleNest(n.id)}
                    className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${checked ? "border-silver bg-accent text-foreground" : "border-border bg-surface-subtle hover:border-silver/45"}`}
                  >
                    {n.name} <span className="ml-1 font-mono text-[10px] text-muted-foreground">({n.eggCount})</span>
                  </button>
                )
              })}
            </div>
          </section>

          {/* STEP 5 — EGGS & SOFTWARE */}
          <section className="rounded-2xl border border-border bg-card p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">5. Select Allowed Eggs &amp; Software ({eggConfigs.length} selected)</h2>
              <input value={eggSearch} onChange={(e) => setEggSearch(e.target.value)} placeholder="Search eggs…" className="h-8 rounded-lg border border-input bg-background px-2.5 text-xs" />
            </div>
            {groupedEggs.length === 0 ? (
              <p className="text-xs text-muted-foreground">Select one or more nests in Step 4 to display compatible eggs.</p>
            ) : (
              <div className="space-y-4 max-h-80 overflow-y-auto">
                {groupedEggs.map((grp) => (
                  <div key={grp.nestId} className="space-y-2 rounded-xl border border-border bg-surface-subtle p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-silver">{grp.nestName}</span>
                      <button
                        type="button"
                        onClick={() => {
                          grp.items.forEach((item) => {
                            if (!eggConfigs.some((c) => c.eggId === item.id)) toggleEgg(item)
                          })
                        }}
                        className="text-[11px] text-muted-foreground hover:text-foreground"
                      >
                        Select all in nest
                      </button>
                    </div>
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      {grp.items.map((e) => {
                        const cfg = eggConfigs.find((c) => c.eggId === e.id)
                        const isDef = defaultEggId === e.id
                        return (
                          <div key={e.id} className={`rounded-lg border p-2.5 text-xs space-y-2 ${cfg ? "border-silver bg-card" : "border-border/70 bg-background/40"}`}>
                            <div className="flex items-center justify-between gap-2">
                              <label className="flex cursor-pointer items-center gap-2 font-medium text-foreground">
                                <input type="checkbox" checked={Boolean(cfg)} onChange={() => toggleEgg(e)} className="size-3.5 accent-foreground" />
                                <span className="truncate">{e.name}</span>
                              </label>
                              {cfg && (
                                <button type="button" onClick={() => setDefaultEggId(e.id)} className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${isDef ? "bg-primary text-primary-foreground" : "border border-border text-muted-foreground"}`}>
                                  {isDef ? "Default" : "Set default"}
                                </button>
                              )}
                            </div>
                            {cfg && (
                              <div className="flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
                                <label className="flex items-center gap-1">
                                  <input type="checkbox" checked={cfg.customerSelectable} onChange={(ev) => setEggConfigs((p) => p.map((x) => (x.eggId === e.id ? { ...x, customerSelectable: ev.target.checked } : x)))} />
                                  Customer selectable
                                </label>
                                <label className="flex items-center gap-1">
                                  <input type="checkbox" checked={cfg.ownerOnly} onChange={(ev) => setEggConfigs((p) => p.map((x) => (x.eggId === e.id ? { ...x, ownerOnly: ev.target.checked } : x)))} />
                                  Owner only
                                </label>
                                <button type="button" onClick={() => void openEggConfig(cfg)} className="ml-auto underline hover:text-foreground">
                                  Configure
                                </button>
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* STEP 6 — RESOURCE CONFIGURATION */}
          <section className="rounded-2xl border border-border bg-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground inline-flex items-center gap-1.5"><Sliders className="size-4 text-silver" /> 6. Resource Configuration</h2>
              <div className="flex rounded-lg border border-border bg-background p-0.5 text-[11px]">
                <button type="button" onClick={() => setInheritPlanSpecs(true)} className={`rounded px-2.5 py-1 font-medium ${inheritPlanSpecs ? "bg-accent text-foreground" : "text-muted-foreground"}`}>Inherit from each plan</button>
                <button type="button" onClick={() => setInheritPlanSpecs(false)} className={`rounded px-2.5 py-1 font-medium ${!inheritPlanSpecs ? "bg-accent text-foreground" : "text-muted-foreground"}`}>Override limits</button>
              </div>
            </div>
            {inheritPlanSpecs ? (
              <p className="text-xs text-muted-foreground">Each selected plan keeps its own RAM, CPU, storage, backups, databases, and extra ports automatically.</p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-4 text-xs">
                {([
                  ["ramGb", "RAM (GB)"], ["cpuPercent", "CPU (%)"], ["diskGb", "Disk (GB)"], ["swapMb", "Swap (MB)"],
                  ["ioWeight", "IO Weight"], ["databases", "Databases"], ["backups", "Backups"], ["extraPorts", "Extra Ports"],
                ] as const).map(([key, lbl]) => (
                  <label key={key} className="space-y-1">
                    <span className="text-[11px] text-muted-foreground">{lbl}</span>
                    <input type="number" value={overrides[key]} onChange={(e) => setOverrides((p) => ({ ...p, [key]: Number(e.target.value) }))} className="h-9 w-full rounded-xl border border-input bg-background px-3 font-mono" />
                  </label>
                ))}
              </div>
            )}
          </section>

          {/* STEP 7 — DEPLOYMENT STRATEGY */}
          <section className="rounded-2xl border border-border bg-card p-5 space-y-4">
            <h2 className="text-sm font-semibold text-foreground inline-flex items-center gap-1.5"><ShieldCheck className="size-4 text-silver" /> 7. Deployment Strategy &amp; Capacity Guards</h2>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 text-xs">
              {STRATEGIES.map((st) => (
                <button key={st.value} type="button" onClick={() => setStrategy(st.value)} className={`rounded-xl border p-3 text-left transition-colors ${strategy === st.value ? "border-silver bg-accent" : "border-border bg-surface-subtle hover:border-silver/45"}`}>
                  <p className="font-semibold text-foreground">{st.label}</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">{st.desc}</p>
                </button>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-4 text-xs">
              <label className="space-y-1"><span className="text-muted-foreground">Min RAM Reserve (MB)</span><input type="number" value={minRamReserveMb} onChange={(e) => setMinRamReserveMb(Number(e.target.value))} className="h-9 w-full rounded-xl border border-input bg-background px-3 font-mono" /></label>
              <label className="space-y-1"><span className="text-muted-foreground">Min Disk Reserve (MB)</span><input type="number" value={minDiskReserveMb} onChange={(e) => setMinDiskReserveMb(Number(e.target.value))} className="h-9 w-full rounded-xl border border-input bg-background px-3 font-mono" /></label>
              <label className="space-y-1"><span className="text-muted-foreground">Max Servers / Node</span><input type="number" placeholder="Unlimited" value={maxServersPerNode} onChange={(e) => setMaxServersPerNode(e.target.value)} className="h-9 w-full rounded-xl border border-input bg-background px-3 font-mono" /></label>
              <label className="flex items-center justify-between rounded-xl border border-border bg-surface-subtle px-3"><span>Auto failover</span><input type="checkbox" checked={autoFailover} onChange={(e) => setAutoFailover(e.target.checked)} className="size-4 accent-foreground" /></label>
            </div>
          </section>
        </div>

        {/* Sticky Live Preview */}
        <aside className="xl:col-span-4">
          <div className="sticky top-20 rounded-2xl border border-border bg-card p-5 space-y-4 text-xs">
            <h2 className="text-sm font-semibold text-foreground">Live Configuration Preview</h2>
            <dl className="divide-y divide-border">
              {[
                ["Selected Plans", String(selectedPlanIds.length)],
                ["Eligible Nodes", selectedNodeIds.map((id) => nodes.find((n) => n.id === id)?.name ?? `Node ${id}`).join(", ") || "None"],
                ["Locations", selectedLocationSlugs.join(", ") || "None"],
                ["Nests", selectedNestIds.map((id) => nests.find((n) => n.id === id)?.name ?? `Nest ${id}`).join(", ") || "None"],
                ["Allowed Eggs", `${eggConfigs.length} selected`],
                ["Default Egg", defaultEggObj?.name || "None"],
                ["Strategy", STRATEGIES.find((s) => s.value === strategy)?.label ?? strategy],
                ["Resources", inheritPlanSpecs ? "Inherited from each plan" : `${overrides.ramGb}G / ${overrides.cpuPercent}% / ${overrides.diskGb}G`],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3 py-2">
                  <dt className="text-muted-foreground shrink-0">{k}</dt>
                  <dd className="text-right font-medium text-foreground truncate">{v}</dd>
                </div>
              ))}
            </dl>
            {validationWarnings.length > 0 && (
              <div className="rounded-xl border border-warning/35 bg-warning/10 p-3 space-y-1 text-[11px] text-warning">
                {validationWarnings.map((w) => (
                  <p key={w} className="flex items-start gap-1.5"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" />{w}</p>
                ))}
              </div>
            )}
            <button
              type="button"
              disabled={saving || validationWarnings.length > 0}
              onClick={() => void handleSave()}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary text-sm font-semibold text-primary-foreground disabled:opacity-45"
            >
              <Save className="size-4" />
              {saving ? "Saving…" : `Save Mapping (${selectedPlanIds.length} plan${selectedPlanIds.length === 1 ? "" : "s"})`}
            </button>
          </div>
        </aside>
      </div>

      {/* Existing Mappings Table */}
      <section className="rounded-2xl border border-border bg-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-foreground">Existing Plan Mappings ({visibleMappings.length})</h2>
          <div className="flex flex-wrap gap-2 text-xs">
            <input value={tableSearch} onChange={(e) => setTableSearch(e.target.value)} placeholder="Search mappings…" className="h-8 rounded-lg border border-input bg-background px-3" />
            <select value={tableStatusFilter} onChange={(e) => setTableStatusFilter(e.target.value as typeof tableStatusFilter)} className="h-8 rounded-lg border border-input bg-background px-2">
              <option value="all">All statuses</option>
              <option value="enabled">Enabled</option>
              <option value="disabled">Disabled</option>
            </select>
            {checkedMappingIds.length > 0 && (
              <>
                <button type="button" onClick={async () => { await apiJson("/api/admin/mappings/bulk-toggle", { method: "POST", body: JSON.stringify({ ids: checkedMappingIds, enabled: true }) }); setCheckedMappingIds([]); onNotify("Selected mappings enabled."); await load() }} className="h-8 rounded-lg border border-success/40 px-2.5 text-success">Enable ({checkedMappingIds.length})</button>
                <button type="button" onClick={async () => { await apiJson("/api/admin/mappings/bulk-toggle", { method: "POST", body: JSON.stringify({ ids: checkedMappingIds, enabled: false }) }); setCheckedMappingIds([]); onNotify("Selected mappings disabled."); await load() }} className="h-8 rounded-lg border border-warning/40 px-2.5 text-warning">Disable ({checkedMappingIds.length})</button>
              </>
            )}
          </div>
        </div>

        {visibleMappings.length === 0 ? (
          <p className="py-10 text-center text-xs text-muted-foreground">No saved mappings match yet. Configure plans above to start.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-left text-xs">
              <thead>
                <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                  <th className="py-2 pr-2"><input type="checkbox" checked={checkedMappingIds.length === visibleMappings.length} onChange={(e) => setCheckedMappingIds(e.target.checked ? visibleMappings.map((m) => m.id) : [])} /></th>
                  <th className="py-2 pr-3">Plan</th><th className="py-2 pr-3">Nodes</th><th className="py-2 pr-3">Locations</th><th className="py-2 pr-3">Default Egg</th><th className="py-2 pr-3">Strategy</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Updated</th><th className="py-2">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {visibleMappings.map((m) => (
                  <tr key={m.id} className="hover:bg-surface-subtle/60">
                    <td className="py-2.5 pr-2"><input type="checkbox" checked={checkedMappingIds.includes(m.id)} onChange={(e) => setCheckedMappingIds((p) => (e.target.checked ? [...p, m.id] : p.filter((x) => x !== m.id)))} /></td>
                    <td className="py-2.5 pr-3"><p className="font-semibold text-foreground">{m.planName}</p><p className="text-[10px] text-muted-foreground">{m.planGroup} · {Math.round(m.memory_mb / 1024)}G</p></td>
                    <td className="py-2.5 pr-3 text-muted-foreground">{m.nodeNames.join(", ")}</td>
                    <td className="py-2.5 pr-3 capitalize">{m.eligible_location_slugs.join(", ") || "All"}</td>
                    <td className="py-2.5 pr-3">{m.defaultEggName} <span className="text-[10px] text-muted-foreground">({m.eggNames.length})</span></td>
                    <td className="py-2.5 pr-3 text-muted-foreground">{m.deployment_strategy.replaceAll("_", " ")}</td>
                    <td className="py-2.5 pr-3"><span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${m.enabled ? "border-success/35 bg-success/10 text-success" : "border-border text-muted-foreground"}`}>{m.enabled ? "Enabled" : "Disabled"}</span></td>
                    <td className="py-2.5 pr-3 text-muted-foreground whitespace-nowrap">{fmtDate(m.updated_at)}</td>
                    <td className="py-2.5 flex flex-wrap gap-1">
                      <button type="button" onClick={() => editExisting(m)} title="Edit" className="rounded border border-border p-1.5 hover:border-silver/45"><Edit3 className="size-3.5" /></button>
                      <button type="button" onClick={async () => {
                        const r = await apiJson<{ ok: boolean; healthyNodes: number; readyNodes: Array<{ name: string; freeMemoryMb: number; freeAllocations: number }>; warnings: string[] }>(`/api/admin/mappings/${encodeURIComponent(m.id)}/test`, { method: "POST" })
                        if (r.ok) setTestResult({ planName: m.planName, ...r.data })
                      }} title="Test config" className="rounded border border-border p-1.5 hover:border-silver/45"><Play className="size-3.5" /></button>
                      <button type="button" onClick={async () => {
                        const r = await apiJson<{ items: Array<Record<string, unknown>> }>(`/api/admin/mappings/${encodeURIComponent(m.id)}/history`)
                        if (r.ok) setHistoryTarget({ id: m.id, planName: m.planName, items: r.data.items ?? [] })
                      }} title="History" className="rounded border border-border p-1.5 hover:border-silver/45"><History className="size-3.5" /></button>
                      <button type="button" onClick={async () => {
                        const r = await apiJson(`/api/admin/mappings/${encodeURIComponent(m.id)}/toggle`, { method: "PATCH", body: JSON.stringify({ enabled: !m.enabled }) })
                        if (r.ok) { onNotify(m.enabled ? "Mapping disabled." : "Mapping enabled."); await load() }
                      }} title="Toggle" className="rounded border border-border p-1.5 hover:border-silver/45"><Copy className="size-3.5" /></button>
                      <button type="button" onClick={async () => {
                        if (!window.confirm(`Remove mapping for "${m.planName}"? Existing servers will NOT be affected.`)) return
                        const r = await apiJson(`/api/admin/mappings/${encodeURIComponent(m.id)}`, { method: "DELETE" })
                        if (r.ok) { onNotify("Mapping removed (history saved)."); await load() }
                      }} title="Remove" className="rounded border border-destructive/35 p-1.5 text-destructive hover:bg-destructive/10"><Trash2 className="size-3.5" /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Live Egg Bridge Config Modal */}
      {(detailLoading || activeEggDetail) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
          <div className="w-full max-w-xl rounded-2xl border border-border bg-card p-6 space-y-4 max-h-[85vh] overflow-y-auto text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">{activeEggDetail ? `Configure ${activeEggDetail.name}` : "Loading from Pterodactyl…"}</h3>
              <button type="button" onClick={() => { setActiveEggDetail(null); setDetailLoading(false) }}><X className="size-4" /></button>
            </div>
            {activeEggDetail && (
              <>
                <label className="block space-y-1">
                  <span className="text-muted-foreground">Docker Image</span>
                  <input
                    value={eggConfigs.find((c) => c.eggId === activeEggDetail.id)?.dockerImage ?? activeEggDetail.dockerImage}
                    onChange={(e) => setEggConfigs((p) => p.map((x) => (x.eggId === activeEggDetail.id ? { ...x, dockerImage: e.target.value } : x)))}
                    className="h-9 w-full rounded-xl border border-input bg-background px-3 font-mono"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-muted-foreground">Startup Command</span>
                  <input
                    value={eggConfigs.find((c) => c.eggId === activeEggDetail.id)?.startup ?? activeEggDetail.startup}
                    onChange={(e) => setEggConfigs((p) => p.map((x) => (x.eggId === activeEggDetail.id ? { ...x, startup: e.target.value } : x)))}
                    className="h-9 w-full rounded-xl border border-input bg-background px-3 font-mono"
                  />
                </label>
                {activeEggDetail.variables.length > 0 && (
                  <div className="space-y-2 border-t border-border pt-3">
                    <p className="font-semibold text-foreground">Environment Variables</p>
                    {activeEggDetail.variables.map((v) => (
                      <label key={v.envVariable} className="block space-y-1">
                        <span className="text-muted-foreground">{v.name}</span>
                        <input
                          defaultValue={eggConfigs.find((c) => c.eggId === activeEggDetail.id)?.env?.[v.envVariable] ?? v.defaultValue}
                          onChange={(e) => setEggConfigs((p) => p.map((x) => (x.eggId === activeEggDetail.id ? { ...x, env: { ...x.env, [v.envVariable]: e.target.value } } : x)))}
                          placeholder={v.description}
                          className="h-8 w-full rounded-lg border border-input bg-background px-2.5 font-mono"
                        />
                      </label>
                    ))}
                  </div>
                )}
                <button type="button" onClick={() => setActiveEggDetail(null)} className="h-9 w-full rounded-xl bg-primary font-semibold text-primary-foreground">Done</button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Test Config Result Modal */}
      {testResult && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold inline-flex items-center gap-1.5">
                {testResult.ok ? <CheckCircle2 className="size-4 text-success" /> : <AlertTriangle className="size-4 text-warning" />}
                Validation: {testResult.planName}
              </h3>
              <button type="button" onClick={() => setTestResult(null)}><X className="size-4" /></button>
            </div>
            <p className="text-muted-foreground">Healthy nodes: {testResult.healthyNodes} · Ready nodes: {testResult.readyNodes.length}</p>
            {testResult.readyNodes.map((n) => (
              <div key={n.name} className="flex justify-between rounded-lg border border-border bg-surface-subtle px-3 py-2">
                <span>{n.name}</span><span className="font-mono">{Math.round(n.freeMemoryMb / 1024)}G RAM · {n.freeAllocations} ports</span>
              </div>
            ))}
            {testResult.warnings.map((w) => <p key={w} className="text-warning">{w}</p>)}
            <button type="button" onClick={() => setTestResult(null)} className="h-9 w-full rounded-xl border border-border">Close</button>
          </div>
        </div>
      )}

      {/* History & Rollback Modal */}
      {historyTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-5 space-y-3 text-xs max-h-[80vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">History: {historyTarget.planName}</h3>
              <button type="button" onClick={() => setHistoryTarget(null)}><X className="size-4" /></button>
            </div>
            {historyTarget.items.length === 0 ? <p className="text-muted-foreground">No revisions recorded yet.</p> : historyTarget.items.map((h) => (
              <div key={String(h.id)} className="flex items-center justify-between gap-2 rounded-xl border border-border bg-surface-subtle p-3">
                <div>
                  <p className="font-medium capitalize">{String(h.action)} by {String(h.actor_email ?? "Owner")}</p>
                  <p className="text-[10px] text-muted-foreground">{fmtDate(String(h.created_at))}</p>
                </div>
                {Boolean(h.can_rollback) && (
                  <button type="button" onClick={async () => {
                    const r = await apiJson(`/api/admin/mappings/history/${encodeURIComponent(String(h.id))}/rollback`, { method: "POST" })
                    if (r.ok) { onNotify("Rolled back mapping configuration."); setHistoryTarget(null); await load() }
                  }} className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 hover:border-silver/45">
                    <RotateCcw className="size-3" /> Rollback
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
