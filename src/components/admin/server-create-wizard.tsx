import { CheckCircle2, Rocket, Server, Sliders } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { RouteLink } from "../../router"
import {
  CustomerSelect,
  DurationSelect,
  LocationSelect,
  NestAndEggSelect,
  NodeSelect,
  PlanCascadeSelector,
  SearchableSelect,
  type SelectorPlan,
} from "./selectors"

function inr(paise: number): string {
  return `₹${Math.round(paise / 100).toLocaleString("en-IN")}`
}

export function AdminServerCreateWizard({
  onNotify,
}: {
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const [userId, setUserId] = React.useState("")
  const [customer, setCustomer] = React.useState<Record<string, unknown> | null>(null)
  const [category, setCategory] = React.useState("minecraft")
  const [tier, setTier] = React.useState("budget")
  const [gameSlug, setGameSlug] = React.useState("")
  const [planId, setPlanId] = React.useState("")
  const [plan, setPlan] = React.useState<SelectorPlan | null>(null)
  const [cycle, setCycle] = React.useState<"weekly" | "monthly" | "yearly">("monthly")
  const [locationId, setLocationId] = React.useState("loc-delhi")
  const [location, setLocation] = React.useState<Record<string, unknown> | null>(null)
  const [nodeId, setNodeId] = React.useState("auto")
  const [node, setNode] = React.useState<Record<string, unknown> | null>(null)
  const [nestId, setNestId] = React.useState("")
  const [eggId, setEggId] = React.useState("")
  const [egg, setEgg] = React.useState<Record<string, unknown> | null>(null)
  const [serviceName, setServiceName] = React.useState("")
  const [serviceType, setServiceType] = React.useState("complimentary")
  const [duration, setDuration] = React.useState("d:30")
  const [customMode, setCustomMode] = React.useState(false)
  const [overrides, setOverrides] = React.useState({
    ramGb: 0,
    cpuPercent: 0,
    storageGb: 0,
    backups: 0,
    databases: 0,
    extraPorts: 0,
  })
  const [reason, setReason] = React.useState("Created from Owner Server Wizard")
  const [busy, setBusy] = React.useState(false)
  const [createdId, setCreatedId] = React.useState<string | null>(null)

  const handlePlanChange = (id: string, p: SelectorPlan | null) => {
    setPlanId(id)
    setPlan(p)
    if (p) {
      setOverrides({
        ramGb: p.ramGb,
        cpuPercent: p.cpuPercent,
        storageGb: p.storageGb,
        backups: p.backups,
        databases: p.databases,
        extraPorts: p.extraPorts,
      })
      if (!serviceName) setServiceName(`${p.name} Server`)
      if (p.mapping) {
        if (p.mapping.nest_id) setNestId(String(p.mapping.nest_id))
        if (p.mapping.egg_id) setEggId(String(p.mapping.egg_id))
      }
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!userId || !planId || !locationId) {
      onNotify("Select a customer, plan, and location first.", true)
      return
    }
    setBusy(true)
    const isHour = duration.startsWith("h:")
    const numVal = Number(duration.split(":")[1] ?? 30)
    const res = await apiJson<{ ok: boolean; service: { id: string }; selectedNodeId: number | null }>("/api/admin/servers/create", {
      method: "POST",
      body: JSON.stringify({
        userId,
        productKind: category,
        planId,
        serviceName: serviceName.trim() || `${plan?.name ?? "Custom"} Server`,
        billingCycle: category === "hourly-lab" ? "hourly" : cycle,
        locationId,
        nodeId: nodeId === "auto" ? null : Number(nodeId),
        nestId: nestId ? Number(nestId) : null,
        eggId: eggId ? Number(eggId) : null,
        serviceType,
        durationDays: isHour ? 0 : numVal,
        durationHours: isHour ? numVal : 0,
        customMode,
        overrides: customMode ? overrides : undefined,
        reason,
      }),
    })
    setBusy(false)
    if (!res.ok) {
      onNotify(String((res.data as { error?: string })?.error ?? "Could not create server."), true)
      return
    }
    setCreatedId(res.data.service.id)
    onNotify(`Service created cleanly (${res.data.selectedNodeId ? `Node #${res.data.selectedNodeId}` : "Queued"}).`)
  }

  const activePrice = plan
    ? category === "hourly-lab"
      ? `${inr(plan.hourlyPaise ?? 0)}/hr`
      : `${inr(cycle === "weekly" ? plan.weeklyPaise : cycle === "yearly" ? plan.yearlyPaise : plan.monthlyPaise)}/${cycle === "weekly" ? "wk" : cycle === "yearly" ? "yr" : "mo"}`
    : "—"

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-foreground inline-flex items-center gap-2">
            <Rocket className="size-5 text-silver" /> Manual Server Creation Wizard
          </h1>
          <p className="text-xs text-muted-foreground">
            Zero manual IDs — cascading dynamic selectors backed by live PostgreSQL catalog &amp; Pterodactyl cache.
          </p>
        </div>
        <RouteLink to="/admin/servers" className="rounded-xl border border-border bg-card px-3 py-2 text-xs font-medium hover:border-silver/45">
          All Servers
        </RouteLink>
      </div>

      {createdId && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-success/40 bg-success/10 p-4 text-xs text-success">
          <span className="inline-flex items-center gap-2 font-semibold">
            <CheckCircle2 className="size-4" /> Service created: <span className="font-mono">{createdId}</span>
          </span>
          <button type="button" onClick={() => setCreatedId(null)} className="underline">Create another</button>
        </div>
      )}

      <form onSubmit={(e) => void handleSubmit(e)} className="grid gap-5 xl:grid-cols-12">
        <div className="xl:col-span-8 space-y-5">
          <section className="rounded-2xl border border-border bg-card p-5 space-y-4">
            <h2 className="text-sm font-semibold text-foreground">1. Customer &amp; Service Name</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <CustomerSelect value={userId} onChange={(id, c) => { setUserId(id); setCustomer(c) }} />
              <label className="space-y-1 text-xs">
                <span className="block text-[11px] font-medium text-muted-foreground">Service name</span>
                <input required value={serviceName} onChange={(e) => setServiceName(e.target.value)} placeholder="e.g. Survival SMP" className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs" />
              </label>
            </div>
          </section>

          <section className="rounded-2xl border border-border bg-card p-5 space-y-4">
            <h2 className="text-sm font-semibold text-foreground">2. Product, Tier / Game &amp; Plan</h2>
            <PlanCascadeSelector
              category={category}
              tier={tier}
              gameSlug={gameSlug}
              planId={planId}
              cycle={cycle}
              onCategoryChange={(c) => { setCategory(c); setDuration(c === "hourly-lab" ? "h:6" : "d:30") }}
              onTierChange={setTier}
              onGameChange={setGameSlug}
              onPlanChange={handlePlanChange}
              onCycleChange={setCycle}
            />
          </section>

          <section className="rounded-2xl border border-border bg-card p-5 space-y-4">
            <h2 className="text-sm font-semibold text-foreground">3. Location, Node &amp; Software (Pterodactyl)</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <LocationSelect
                value={locationId}
                onChange={(id, loc) => {
                  setLocationId(id)
                  setLocation(loc)
                  setNodeId("auto")
                  setNode(null)
                }}
              />
              <NodeSelect locationId={locationId} value={nodeId} onChange={(id, n) => { setNodeId(id); setNode(n) }} />
            </div>
            <NestAndEggSelect
              nestId={nestId}
              eggId={eggId}
              onNestChange={setNestId}
              onEggChange={(id, e) => { setEggId(id); setEgg(e) }}
            />
            {egg && egg.docker_image ? (
              <p className="rounded-xl border border-border bg-surface-subtle px-3 py-2 font-mono text-[11px] text-muted-foreground">
                Docker image: <span className="text-foreground">{String(egg.docker_image)}</span>
              </p>
            ) : null}
          </section>

          <section className="rounded-2xl border border-border bg-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground inline-flex items-center gap-1.5">
                <Sliders className="size-4 text-silver" /> 4. Specifications &amp; Overrides
              </h2>
              <div className="flex rounded-lg border border-border bg-background p-0.5 text-[11px]">
                <button type="button" onClick={() => setCustomMode(false)} className={`rounded px-2.5 py-1 font-medium ${!customMode ? "bg-accent text-foreground" : "text-muted-foreground"}`}>Standard Plan</button>
                <button type="button" onClick={() => setCustomMode(true)} className={`rounded px-2.5 py-1 font-medium ${customMode ? "bg-accent text-foreground" : "text-muted-foreground"}`}>Custom Configuration</button>
              </div>
            </div>
            {plan ? (
              <div className="grid gap-3 sm:grid-cols-3 text-xs">
                {([
                  ["ramGb", "RAM (GB)", plan.ramGb],
                  ["cpuPercent", "CPU (%)", plan.cpuPercent],
                  ["storageGb", "Storage (GB)", plan.storageGb],
                  ["backups", "Backups", plan.backups],
                  ["databases", "Databases", plan.databases],
                  ["extraPorts", "Extra Ports", plan.extraPorts],
                ] as const).map(([key, lbl, orig]) => {
                  const val = customMode ? overrides[key] : orig
                  const changed = customMode && Number(val) !== Number(orig)
                  return (
                    <label key={key} className={`rounded-xl border p-3 space-y-1 ${changed ? "border-warning/50 bg-warning/10" : "border-border bg-surface-subtle"}`}>
                      <span className="flex justify-between text-[10px] text-muted-foreground">
                        <span>{lbl}</span>
                        {changed && <span className="text-warning font-mono">orig {orig}</span>}
                      </span>
                      <input
                        type="number"
                        disabled={!customMode}
                        value={val}
                        onChange={(e) => setOverrides((p) => ({ ...p, [key]: Number(e.target.value) }))}
                        className="h-8 w-full rounded-lg border border-input bg-background px-2 font-mono text-xs disabled:opacity-70"
                      />
                    </label>
                  )
                })}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Select a plan above to auto-fill resource specifications.</p>
            )}
            <p className="text-[11px] text-muted-foreground">Custom overrides apply only to this service — the global catalog plan is never modified.</p>
          </section>

          <section className="rounded-2xl border border-border bg-card p-5 space-y-4">
            <h2 className="text-sm font-semibold text-foreground">5. Service Type, Duration &amp; Reason</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <SearchableSelect
                label="Service Type"
                allowClear={false}
                value={serviceType}
                onChange={setServiceType}
                options={[
                  { value: "complimentary", label: "Complimentary server", badge: "₹0" },
                  { value: "trial", label: "Trial server" },
                  { value: "promotional", label: "Promotional server" },
                  { value: "paid_invoice", label: "Paid service (requires invoice)" },
                  { value: "manual_approved", label: "Manually approved service" },
                  { value: "custom", label: "Custom service" },
                ]}
              />
              <DurationSelect
                value={duration}
                onChange={setDuration}
                isHourly={category === "hourly-lab"}
                allowNoExpiry={["complimentary", "custom", "manual_approved"].includes(serviceType)}
              />
            </div>
            <input required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Required administrative reason" className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs" />
          </section>
        </div>

        {/* Sticky Live Summary */}
        <aside className="xl:col-span-4">
          <div className="sticky top-20 rounded-2xl border border-border bg-card p-5 space-y-4 text-xs">
            <h2 className="text-sm font-semibold text-foreground inline-flex items-center gap-2">
              <Server className="size-4 text-silver" /> Live Deployment Summary
            </h2>
            <dl className="divide-y divide-border">
              {[
                ["Customer", customer ? `${String(customer.name)} (${String(customer.email)})` : "Not selected"],
                ["Category", category],
                ["Plan", plan ? `${plan.name} (${plan.ramGb} GB)` : "Not selected"],
                ["Catalog Price", activePrice],
                ["Location", location ? String(location.name) : locationId],
                ["Node", nodeId === "auto" ? "Automatically selected" : node ? String(node.name) : `Node #${nodeId}`],
                ["Software / Egg", egg ? String(egg.name) : "Optional / from mapping"],
                ["Resources", plan ? `${customMode ? overrides.ramGb : plan.ramGb}G RAM · ${customMode ? overrides.cpuPercent : plan.cpuPercent}% CPU · ${customMode ? overrides.storageGb : plan.storageGb}G NVMe` : "—"],
                ["Mode", customMode ? "Custom override" : "Standard plan"],
                ["Service Type", serviceType.replaceAll("_", " ")],
                ["Duration", duration === "d:0" ? "No expiration" : duration.replace("h:", "").replace("d:", "") + (duration.startsWith("h:") ? " hours" : " days")],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3 py-2">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="text-right font-medium text-foreground truncate max-w-[190px]">{v}</dd>
                </div>
              ))}
            </dl>
            <button
              type="submit"
              disabled={busy || !userId || !planId}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary text-sm font-semibold text-primary-foreground disabled:opacity-45"
            >
              <Rocket className="size-4" />
              {busy ? "Deploying…" : "Create & Queue Service"}
            </button>
          </div>
        </aside>
      </form>
    </div>
  )
}
