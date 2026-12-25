import { ArrowRight, CheckCircle2, Clock, MapPin, Package, RefreshCw, ShieldAlert, TrendingDown, TrendingUp } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"

interface ModPlan {
  planId: string
  name: string
  tier: string
  ramGb: number
  memoryMb: number
  cpuPercent: number
  diskMb: number
  backups: number
  databases: number
  ports: number
  cyclePricePaise: number
  isUpgrade: boolean
  isDowngrade: boolean
  proration: {
    currentPricePaise: number
    newPricePaise: number
    remainingDays: number
    unusedCreditPaise: number
    newPeriodCostPaise: number
    payablePaise: number
    nextRenewalPaise: number
  }
  downgradeCompatibility: {
    compatible: boolean
    blockers: string[]
    warnings: string[]
  }
}

interface ModPayload {
  service: Record<string, unknown>
  plans: ModPlan[]
  addons: Array<Record<string, unknown>>
  serviceAddons: Array<Record<string, unknown>>
  history: Array<Record<string, unknown>>
  migrations: Array<Record<string, unknown>>
  locations: Array<{ name: string; slug?: string; availability_status?: string }>
  settings: { upgradesEnabled: boolean; downgradesEnabled: boolean; migrationsEnabled: boolean; migrationChargePaise: number; migrationEstimatedDowntimeMin: number }
}

function inr(paise: unknown): string {
  const n = Number(paise ?? 0)
  return `₹${(n / 100).toLocaleString("en-IN", { minimumFractionDigits: n % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`
}

function ResourceBar({ label, current, proposed, unit }: { label: string; current: number; proposed: number; unit: string }) {
  const max = Math.max(current, proposed, 1)
  return (
    <div className="space-y-1 text-xs">
      <div className="flex justify-between">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-mono text-foreground">{current}{unit} → <strong>{proposed}{unit}</strong></span>
      </div>
      <div className="relative h-2 overflow-hidden rounded-full bg-surface-subtle">
        <div className="absolute inset-y-0 left-0 rounded-full bg-silver/40 transition-all duration-300" style={{ width: `${Math.min(100, (current / max) * 100)}%` }} />
        <div className="absolute inset-y-0 left-0 rounded-full bg-silver transition-all duration-500" style={{ width: `${Math.min(100, (proposed / max) * 100)}%`, opacity: 0.9 }} />
      </div>
    </div>
  )
}

export function ServerModificationTab({
  serviceId,
  mode,
  onChanged,
}: {
  serviceId: string
  mode: "upgrade" | "downgrade" | "addons" | "migration" | "history"
  onChanged?: () => void
}) {
  const [data, setData] = React.useState<ModPayload | null>(null)
  const [selectedPlanId, setSelectedPlanId] = React.useState("")
  const [planSearch, setPlanSearch] = React.useState("")
  const [toLocation, setToLocation] = React.useState("")
  const [migReason, setMigReason] = React.useState("")
  const [migConfirmed, setMigConfirmed] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [notice, setNotice] = React.useState<{ text: string; err?: boolean } | null>(null)

  const load = React.useCallback(async () => {
    const r = await apiJson<ModPayload>(`/api/services/${encodeURIComponent(serviceId)}/modifications`)
    if (r.ok) {
      setData(r.data)
      const list = mode === "downgrade" ? r.data.plans.filter((p) => p.isDowngrade) : r.data.plans.filter((p) => p.isUpgrade)
      if (!selectedPlanId && list[0]) setSelectedPlanId(list[0].planId)
      const otherLoc = r.data.locations.find((l) => l.name.toLowerCase() !== String(r.data.service.location ?? "").toLowerCase())
      if (!toLocation && otherLoc) setToLocation(otherLoc.name)
    }
  }, [serviceId, mode, selectedPlanId, toLocation])

  React.useEffect(() => { void load() }, [load])

  if (!data) return <div className="h-44 animate-pulse rounded-2xl border border-border bg-card" />

  const specs = (data.service.specs_json as Record<string, number>) ?? {}
  const curRam = Math.round(Number(specs.memoryMb ?? 2048) / 1024 * 10) / 10
  const curDisk = Math.round(Number(specs.diskMb ?? 10240) / 1024 * 10) / 10
  const curCpu = Number(specs.cpuPercent ?? 100)

  const filteredPlans = data.plans.filter((p) => {
    if (mode === "upgrade" && !p.isUpgrade) return false
    if (mode === "downgrade" && !p.isDowngrade) return false
    return !planSearch.trim() || `${p.name} ${p.tier} ${p.ramGb}gb`.toLowerCase().includes(planSearch.toLowerCase())
  })
  const activePlan = filteredPlans.find((p) => p.planId === selectedPlanId) ?? filteredPlans[0] ?? null

  const submitUpgrade = async (payWithWallet: boolean) => {
    if (!activePlan) return
    setBusy(true); setNotice(null)
    const r = await apiJson<{ paidWithWallet?: boolean; invoiceId?: string; invoiceNumber?: string; error?: string }>(
      `/api/services/${encodeURIComponent(serviceId)}/upgrade/checkout`,
      { method: "POST", body: JSON.stringify({ toPlanId: activePlan.planId, payWithWallet }) }
    )
    setBusy(false)
    if (!r.ok) { setNotice({ text: r.data?.error || "Upgrade failed.", err: true }); return }
    if (r.data.paidWithWallet) { setNotice({ text: `Upgrade applied (${r.data.invoiceNumber}).` }); await load(); onChanged?.() }
    else if (r.data.invoiceId) window.location.assign(`/invoices/${encodeURIComponent(r.data.invoiceId)}`)
  }

  const scheduleDowngrade = async () => {
    if (!activePlan) return
    setBusy(true); setNotice(null)
    const r = await apiJson<{ error?: string }>(`/api/services/${encodeURIComponent(serviceId)}/plan-change`, {
      method: "POST",
      body: JSON.stringify({ toPlanId: activePlan.planId, cycle: String(data.service.billing_cycle || "monthly") }),
    })
    setBusy(false)
    if (r.ok) { setNotice({ text: `Downgrade to ${activePlan.name} scheduled for your next renewal.` }); await load(); onChanged?.() }
    else setNotice({ text: r.data?.error || "Could not schedule downgrade.", err: true })
  }

  const cancelDowngrade = async () => {
    const r = await apiJson(`/api/services/${encodeURIComponent(serviceId)}/downgrade`, { method: "DELETE" })
    if (r.ok) { setNotice({ text: "Scheduled downgrade cancelled." }); await load(); onChanged?.() }
  }

  const requestMigration = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setNotice(null)
    const r = await apiJson<{ error?: string }>(`/api/services/${encodeURIComponent(serviceId)}/migrations/request`, {
      method: "POST",
      body: JSON.stringify({ toLocation, reason: migReason, confirmed: migConfirmed }),
    })
    setBusy(false)
    if (r.ok) { setNotice({ text: `Migration request to ${toLocation} submitted.` }); setMigReason(""); setMigConfirmed(false); await load() }
    else setNotice({ text: r.data?.error || "Migration request failed.", err: true })
  }

  return (
    <div className="space-y-4">
      {notice && (
        <div className={`rounded-xl border px-4 py-3 text-xs ${notice.err ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-success/40 bg-success/10 text-success"}`}>
          {notice.text}
        </div>
      )}

      {(mode === "upgrade" || mode === "downgrade") && (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="rounded-2xl border border-border bg-card p-5 space-y-4 lg:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                {mode === "upgrade" ? <TrendingUp className="size-4" /> : <TrendingDown className="size-4" />}
                {mode === "upgrade" ? "Select Target Plan to Upgrade" : "Schedule Plan Downgrade"}
              </h3>
              <input value={planSearch} onChange={(e) => setPlanSearch(e.target.value)} placeholder="Filter plans…" className="h-8 rounded-lg border border-input bg-background px-2.5 text-xs" />
            </div>
            {filteredPlans.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">No eligible {mode} plans available for this service.</p>
            ) : (
              <div className="grid gap-2.5 sm:grid-cols-2">
                {filteredPlans.map((p) => (
                  <button
                    key={p.planId}
                    type="button"
                    onClick={() => setSelectedPlanId(p.planId)}
                    className={`rounded-xl border p-3.5 text-left text-xs transition-colors ${activePlan?.planId === p.planId ? "border-silver bg-accent" : "border-border bg-background hover:border-silver/45"}`}
                  >
                    <div className="flex justify-between font-semibold text-foreground">
                      <span>{p.name} ({p.tier})</span>
                      <span>{inr(p.cyclePricePaise)}</span>
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">{p.ramGb} GB RAM · {p.cpuPercent}% CPU · {Math.round(p.diskMb / 1024)} GB NVMe</p>
                  </button>
                ))}
              </div>
            )}
            {activePlan && (
              <div className="space-y-3 border-t border-border pt-4">
                <ResourceBar label="RAM" current={curRam} proposed={activePlan.ramGb} unit=" GB" />
                <ResourceBar label="CPU" current={curCpu} proposed={activePlan.cpuPercent} unit="%" />
                <ResourceBar label="NVMe Storage" current={curDisk} proposed={Math.round(activePlan.diskMb / 1024)} unit=" GB" />
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-border bg-card p-5 space-y-3 text-xs h-fit lg:sticky lg:top-20">
            <h3 className="text-sm font-semibold text-foreground">Prorated Summary</h3>
            {activePlan ? (
              <>
                <div className="space-y-1.5 border-y border-border py-3">
                  <div className="flex justify-between"><span className="text-muted-foreground">Current plan price</span><span>{inr(activePlan.proration.currentPricePaise)}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">New plan price</span><span>{inr(activePlan.proration.newPricePaise)}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Remaining period</span><span>{activePlan.proration.remainingDays} days</span></div>
                  {mode === "upgrade" && (
                    <>
                      <div className="flex justify-between text-success"><span>Unused plan credit</span><span>-{inr(activePlan.proration.unusedCreditPaise)}</span></div>
                      <div className="flex justify-between border-t border-border pt-2 text-sm font-semibold text-foreground"><span>Payable today</span><span>{inr(activePlan.proration.payablePaise)}</span></div>
                    </>
                  )}
                </div>
                {mode === "upgrade" ? (
                  <div className="flex flex-col gap-2">
                    <button type="button" disabled={busy} onClick={() => void submitUpgrade(true)} className="h-9 rounded-xl border border-border bg-background font-medium text-foreground">Pay with Wallet</button>
                    <button type="button" disabled={busy} onClick={() => void submitUpgrade(false)} className="h-9 rounded-xl bg-primary font-semibold text-primary-foreground">Upgrade via Cashfree <ArrowRight className="ml-1 inline size-3" /></button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {activePlan.downgradeCompatibility.blockers.map((b) => (
                      <p key={b} className="rounded-lg border border-destructive/40 bg-destructive/10 p-2 text-[11px] text-destructive flex gap-1.5"><ShieldAlert className="size-3.5 shrink-0" /> {b}</p>
                    ))}
                    {activePlan.downgradeCompatibility.warnings.map((w) => (
                      <p key={w} className="text-[11px] text-muted-foreground">{w}</p>
                    ))}
                    <button type="button" disabled={busy || !activePlan.downgradeCompatibility.compatible} onClick={() => void scheduleDowngrade()} className="h-9 w-full rounded-xl bg-primary font-semibold text-primary-foreground disabled:opacity-50">Schedule Downgrade</button>
                    {Boolean(data.service.scheduled_downgrade_plan_id) && (
                      <button type="button" onClick={() => void cancelDowngrade()} className="h-8 w-full rounded-xl border border-border text-[11px]">Cancel Scheduled Downgrade</button>
                    )}
                  </div>
                )}
              </>
            ) : <p className="text-muted-foreground">Choose a plan to preview pricing.</p>}
          </div>
        </div>
      )}

      {mode === "addons" && (
        <div className="rounded-2xl border border-border bg-card p-5 space-y-3 text-xs">
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-2"><Package className="size-4" /> Attached Resource Add-ons ({data.serviceAddons.length})</h3>
          {data.serviceAddons.length === 0 ? <p className="text-muted-foreground">No add-ons attached to this server yet. Visit the Add-ons marketplace to add RAM, CPU, storage, backups, or ports.</p> : (
            data.serviceAddons.map((a) => (
              <div key={String(a.id)} className="flex justify-between rounded-xl border border-border bg-background px-3.5 py-2.5">
                <span className="font-medium text-foreground">{String(a.addon_name)} × {String(a.qty)}</span>
                <span className="font-mono text-muted-foreground">{inr(Number(a.unit_price_paise) * Number(a.qty))} · {String(a.status)}</span>
              </div>
            ))
          )}
        </div>
      )}

      {mode === "migration" && (
        <form onSubmit={requestMigration} className="rounded-2xl border border-border bg-card p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-2"><MapPin className="size-4" /> Location Migration</h3>
            <span className="text-muted-foreground">Current: <strong className="text-foreground">{String(data.service.location)}</strong></span>
          </div>
          <p className="text-muted-foreground">
            Fee: <strong className="text-foreground">{data.settings.migrationChargePaise > 0 ? inr(data.settings.migrationChargePaise) : "Free"}</strong> · Estimated downtime: <strong className="text-foreground">~{data.settings.migrationEstimatedDowntimeMin} min</strong>. Original files are preserved until destination integrity is verified.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <select value={toLocation} onChange={(e) => setToLocation(e.target.value)} className="h-9 rounded-xl border border-input bg-background px-3">
              {data.locations.filter((l) => l.name.toLowerCase() !== String(data.service.location).toLowerCase()).map((l) => (
                <option key={l.name} value={l.name}>{l.name}</option>
              ))}
            </select>
            <input value={migReason} onChange={(e) => setMigReason(e.target.value)} placeholder="Optional reason (e.g. lower latency)" className="h-9 rounded-xl border border-input bg-background px-3" />
          </div>
          <label className="flex items-center gap-2 text-muted-foreground">
            <input type="checkbox" checked={migConfirmed} onChange={(e) => setMigConfirmed(e.target.checked)} />
            I understand migration involves brief downtime and my connection address may change.
          </label>
          <button type="submit" disabled={busy || !migConfirmed || !toLocation} className="h-9 rounded-xl bg-primary px-4 font-semibold text-primary-foreground disabled:opacity-50">Request Migration</button>
          {data.migrations.length > 0 && (
            <div className="border-t border-border pt-3 space-y-2">
              {data.migrations.map((m) => (
                <div key={String(m.id)} className="flex justify-between rounded-xl border border-border bg-background px-3 py-2">
                  <span>{String(m.from_location)} → {String(m.to_location)}</span>
                  <span className="uppercase font-mono text-[10px]">{String(m.status)}</span>
                </div>
              ))}
            </div>
          )}
        </form>
      )}

      {mode === "history" && (
        <div className="rounded-2xl border border-border bg-card p-5 space-y-3 text-xs">
          <div className="flex justify-between items-center">
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-2"><Clock className="size-4" /> Modification History ({data.history.length})</h3>
            <button type="button" onClick={() => void load()} className="rounded-lg border border-border px-2.5 py-1"><RefreshCw className="size-3.5" /></button>
          </div>
          {data.history.length === 0 ? <p className="py-4 text-muted-foreground">No upgrades, downgrades, or add-ons recorded yet.</p> : (
            data.history.map((h) => (
              <div key={String(h.id)} className="flex flex-wrap justify-between gap-2 rounded-xl border border-border bg-background px-3.5 py-2.5">
                <span className="flex items-center gap-2"><CheckCircle2 className="size-3.5 text-silver" /> <strong className="uppercase text-[10px]">{String(h.kind)}</strong> {String(h.from_plan_id)} → {String(h.to_plan_id)}</span>
                <span className="font-mono text-muted-foreground">{inr(h.prorated_paise)} · {String(h.status)}</span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  )
}
