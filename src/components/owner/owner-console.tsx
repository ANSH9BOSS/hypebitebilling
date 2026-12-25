import {
  Activity,
  Cpu,
  Download,
  FileCode2,
  Globe2,
  LayoutDashboard,
  Loader2,
  Lock,
  Mail,
  Package,
  RefreshCw,
  Server,
  Tag,
  Ticket,
  Users,
  Wallet,
} from "lucide-react"
import * as React from "react"
import { formatINR } from "../../catalog/pricing"
import { apiJson } from "../../lib/auth-client"
import { DashboardShell, type DashboardShellUser } from "../dashboard/dashboard-shell"

type OwnerTab =
  | "storefront"
  | "infrastructure"
  | "catalog"
  | "availability"
  | "activity"
  | "accounts"
  | "tickets"
  | "payments"
  | "integrations"
  | "provisioning"
  | "coupons"

const TABS: Array<{ id: OwnerTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "storefront", label: "Storefront", icon: LayoutDashboard },
  { id: "infrastructure", label: "Infrastructure", icon: Cpu },
  { id: "catalog", label: "Catalog", icon: Package },
  { id: "availability", label: "Availability", icon: Globe2 },
  { id: "activity", label: "Activity", icon: Activity },
  { id: "accounts", label: "Accounts", icon: Users },
  { id: "tickets", label: "Tickets", icon: Ticket },
  { id: "payments", label: "Payment Center", icon: Wallet },
  { id: "integrations", label: "Email & Discord", icon: Mail },
  { id: "provisioning", label: "Provisioning", icon: Server },
  { id: "coupons", label: "Coupons", icon: Tag },
]

export function OwnerConsoleView({
  pathname,
  user,
  onSignOut,
}: {
  pathname: string
  user: DashboardShellUser | null
  onSignOut: () => void
}) {
  const [tab, setTab] = React.useState<OwnerTab>("storefront")
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [notice, setNotice] = React.useState<string | null>(null)
  const [payload, setPayload] = React.useState<Record<string, unknown>>({})

  // Simple controlled forms
  const [sfHeadline, setSfHeadline] = React.useState("")
  const [sfSubcopy, setSfSubcopy] = React.useState("")
  const [sfCta, setSfCta] = React.useState("Explore Hosting")
  const [sfHref, setSfHref] = React.useState("/minecraft")
  const [sfBanner, setSfBanner] = React.useState("")

  const [couponCode, setCouponCode] = React.useState("")
  const [couponType, setCouponType] = React.useState<"percent" | "fixed_inr">("percent")
  const [couponValue, setCouponValue] = React.useState("10")
  const [couponLimit, setCouponLimit] = React.useState("50")

  const [grantEmail, setGrantEmail] = React.useState("")
  const [grantPlan, setGrantPlan] = React.useState("mc-budget-pluto")
  const [grantName, setGrantName] = React.useState("")
  const [grantReason, setGrantReason] = React.useState("")

  const [testEmailTo, setTestEmailTo] = React.useState(user?.email ?? "")

  const [availScope, setAvailScope] = React.useState<"location" | "product" | "plan">("location")
  const [availKey, setAvailKey] = React.useState("Delhi")
  const [availEnabled, setAvailEnabled] = React.useState(true)
  const [availReason, setAvailReason] = React.useState("")
  const [ttlInput, setTtlInput] = React.useState("10")
  const [txSearch, setTxSearch] = React.useState("")
  const [txEnv, setTxEnv] = React.useState<"" | "production" | "sandbox">("")
  const [mapPlanId, setMapPlanId] = React.useState("mc-budget-pluto")
  const [mapSoftware, setMapSoftware] = React.useState("paper")
  const [mapNestId, setMapNestId] = React.useState("1")
  const [mapEggId, setMapEggId] = React.useState("2")
  const [mapNodeIds, setMapNodeIds] = React.useState("4")
  const [mapMemMb, setMapMemMb] = React.useState("2048")
  const [mapCpu, setMapCpu] = React.useState("100")
  const [mapDiskMb, setMapDiskMb] = React.useState("10240")
  const [mapBackups, setMapBackups] = React.useState("2")
  const [mapDbs, setMapDbs] = React.useState("1")
  const [mapExtraPorts, setMapExtraPorts] = React.useState("1")
  const [mapStrategy, setMapStrategy] = React.useState<"most_free_ram" | "least_allocated" | "round_robin">("most_free_ram")
  const [mapAvailable, setMapAvailable] = React.useState(true)

  const loadTab = React.useCallback(async (target: OwnerTab) => {
    setLoading(true)
    setError(null)
    const payQs = new URLSearchParams()
    if (txSearch.trim()) payQs.set("q", txSearch.trim())
    if (txEnv) payQs.set("env", txEnv)
    const endpointMap: Record<OwnerTab, string> = {
      storefront: "/api/owner/storefront",
      infrastructure: "/api/owner/infrastructure",
      catalog: "/api/owner/catalog",
      availability: "/api/owner/availability",
      activity: "/api/owner/activity?limit=30",
      accounts: "/api/owner/accounts?limit=30",
      tickets: "/api/staff/tickets?limit=30",
      payments: `/api/owner/payment-center${payQs.toString() ? `?${payQs.toString()}` : ""}`,
      integrations: "/api/owner/integrations",
      provisioning: "/api/owner/provisioning",
      coupons: "/api/owner/coupons",
    }
    try {
      const res = await apiJson<Record<string, unknown>>(endpointMap[target])
      if (!res.ok) {
        setError(String((res.data as { error?: string })?.error ?? "Owner MFA access required."))
        setPayload({})
      } else {
        setPayload(res.data)
        if (target === "payments" && res.data.invoiceExpirationTtlMinutes !== undefined) {
          setTtlInput(String(res.data.invoiceExpirationTtlMinutes))
        }
      }
    } catch {
      setError("Network error while loading Owner Console.")
    } finally {
      setLoading(false)
    }
  }, [txSearch, txEnv])

  React.useEffect(() => {
    void loadTab(tab)
  }, [tab, loadTab])

  const act = async (path: string, method: "POST" | "PUT" | "PATCH", body?: unknown, successMsg = "Saved.") => {
    setNotice(null)
    const res = await apiJson<{ error?: string }>(path, {
      method,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
    if (!res.ok) {
      setNotice(res.data?.error ?? "Action failed.")
      return
    }
    setNotice(successMsg)
    await loadTab(tab)
  }

  return (
    <DashboardShell
      pathname={pathname}
      user={user}
      title="Owner Console"
      subtitle="Private Owner-only administration with MFA, recent reauth, and full audit logging."
      onSignOut={onSignOut}
      actions={
        <button
          type="button"
          onClick={() => void loadTab(tab)}
          className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-3.5 text-sm font-medium"
        >
          <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      }
    >
      <div className="mb-5 flex flex-wrap gap-2">
        {TABS.map((t) => {
          const Icon = t.icon
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => { setNotice(null); setTab(t.id) }}
              className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition-colors ${
                tab === t.id
                  ? "border-silver/50 bg-accent text-foreground"
                  : "border-border bg-card text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="size-3.5" aria-hidden="true" />
              <span>{t.label}</span>
            </button>
          )
        })}
      </div>

      {notice && (
        <div className="mb-5 rounded-xl border border-silver/40 bg-accent/40 px-4 py-3 text-sm text-foreground">
          {notice}
        </div>
      )}

      {error ? (
        <div className="flex items-center gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-6 text-sm text-destructive">
          <Lock className="size-5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : loading ? (
        <div className="flex h-48 items-center justify-center rounded-2xl border border-border bg-card">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <div className="space-y-5">
          {tab === "storefront" && (
            <div className="grid gap-5 lg:grid-cols-2">
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void act("/api/owner/storefront/draft", "POST", {
                    heroHeadline: sfHeadline,
                    heroSubcopy: sfSubcopy,
                    primaryCtaLabel: sfCta,
                    primaryCtaHref: sfHref,
                    homepageBannerText: sfBanner,
                  }, "Draft version created.")
                }}
                className="rounded-2xl border border-border bg-card p-5 space-y-3"
              >
                <h2 className="text-sm font-semibold text-foreground">New Storefront Draft</h2>
                <input required value={sfHeadline} onChange={(e) => setSfHeadline(e.target.value)} placeholder="Hero headline" className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm" />
                <textarea required rows={2} value={sfSubcopy} onChange={(e) => setSfSubcopy(e.target.value)} placeholder="Supporting copy" className="w-full rounded-xl border border-input bg-background p-3 text-sm" />
                <div className="grid grid-cols-2 gap-2">
                  <input required value={sfCta} onChange={(e) => setSfCta(e.target.value)} placeholder="CTA label" className="h-10 rounded-xl border border-input bg-background px-3 text-sm" />
                  <input required value={sfHref} onChange={(e) => setSfHref(e.target.value)} placeholder="CTA path (/minecraft)" className="h-10 rounded-xl border border-input bg-background px-3 text-sm" />
                </div>
                <input value={sfBanner} onChange={(e) => setSfBanner(e.target.value)} placeholder="Optional homepage announcement banner" className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm" />
                <button type="submit" className="h-10 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground">Save draft</button>
              </form>
              <div className="rounded-2xl border border-border bg-card p-5">
                <h2 className="text-sm font-semibold text-foreground">Version History</h2>
                <ul className="mt-3 space-y-2.5">
                  {((payload.versions as Array<Record<string, unknown>>) ?? []).map((v) => (
                    <li key={String(v.id)} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-subtle p-3 text-xs">
                      <div className="min-w-0">
                        <p className="font-mono font-semibold text-foreground">v{String(v.version_number)} · {String(v.status)}</p>
                        <p className="truncate text-muted-foreground">{String(v.hero_headline)}</p>
                      </div>
                      {v.status !== "published" && (
                        <button
                          type="button"
                          onClick={() => void act(`/api/owner/storefront/${String(v.id)}/${v.status === "archived" ? "rollback" : "publish"}`, "POST", {}, "Version published.")}
                          className="shrink-0 rounded-lg border border-border bg-background px-3 py-1.5 font-medium"
                        >
                          {v.status === "archived" ? "Rollback" : "Publish"}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {tab === "availability" && (
            <div className="grid gap-5 lg:grid-cols-2">
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void act("/api/owner/availability", "PUT", {
                    scopeType: availScope,
                    scopeKey: availKey,
                    location: availScope === "location" ? availKey : "all",
                    enabled: availEnabled,
                    reason: availReason,
                  }, "Availability updated (existing services untouched).")
                }}
                className="rounded-2xl border border-border bg-card p-5 space-y-3"
              >
                <h2 className="text-sm font-semibold text-foreground">Pause or Enable New Sales</h2>
                <select value={availScope} onChange={(e) => setAvailScope(e.target.value as "location" | "product" | "plan")} className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm">
                  <option value="location">Location</option>
                  <option value="product">Product</option>
                  <option value="plan">Plan ID</option>
                </select>
                <input required value={availKey} onChange={(e) => setAvailKey(e.target.value)} placeholder="e.g. Delhi, minecraft, mc-budget-pluto" className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm" />
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input type="checkbox" checked={availEnabled} onChange={(e) => setAvailEnabled(e.target.checked)} />
                  <span>New sales enabled</span>
                </label>
                <input value={availReason} onChange={(e) => setAvailReason(e.target.value)} placeholder="Optional reason" className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm" />
                <button type="submit" className="h-10 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground">Save rule</button>
              </form>
              <div className="rounded-2xl border border-border bg-card p-5">
                <h2 className="text-sm font-semibold text-foreground">Active Rules</h2>
                <ul className="mt-3 space-y-2 text-xs">
                  {((payload.items as Array<Record<string, unknown>>) ?? []).map((r) => (
                    <li key={String(r.id)} className="flex justify-between rounded-xl border border-border bg-surface-subtle p-3">
                      <span className="font-mono">{String(r.scope_type)}:{String(r.scope_key)}</span>
                      <span className={r.enabled ? "text-success" : "text-warning"}>{r.enabled ? "Open" : "Paused"}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {tab === "coupons" && (
            <div className="grid gap-5 lg:grid-cols-2">
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void act("/api/owner/coupons", "POST", {
                    code: couponCode,
                    discountType: couponType,
                    discountValue: couponType === "fixed_inr" ? Math.round(Number(couponValue) * 100) : Math.round(Number(couponValue)),
                    globalLimit: couponLimit ? Number(couponLimit) : undefined,
                  }, "Coupon created.")
                }}
                className="rounded-2xl border border-border bg-card p-5 space-y-3"
              >
                <h2 className="text-sm font-semibold text-foreground">Create Coupon</h2>
                <input required value={couponCode} onChange={(e) => setCouponCode(e.target.value)} placeholder="Code (e.g. LAUNCH10)" className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm" />
                <div className="grid grid-cols-2 gap-2">
                  <select value={couponType} onChange={(e) => setCouponType(e.target.value as "percent" | "fixed_inr")} className="h-10 rounded-xl border border-input bg-background px-3 text-sm">
                    <option value="percent">Percent (%)</option>
                    <option value="fixed_inr">Fixed INR (₹)</option>
                  </select>
                  <input required type="number" value={couponValue} onChange={(e) => setCouponValue(e.target.value)} placeholder="Value" className="h-10 rounded-xl border border-input bg-background px-3 text-sm" />
                </div>
                <input type="number" value={couponLimit} onChange={(e) => setCouponLimit(e.target.value)} placeholder="Global limit" className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm" />
                <button type="submit" className="h-10 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground">Create coupon</button>
              </form>
              <ul className="space-y-2.5">
                {((payload.coupons as Array<Record<string, unknown>>) ?? []).map((c) => (
                  <li key={String(c.id)} className="flex items-center justify-between rounded-2xl border border-border bg-card p-4 text-xs">
                    <div>
                      <p className="font-mono text-sm font-semibold text-foreground">{String(c.code)}</p>
                      <p className="text-muted-foreground">
                        {c.discount_type === "fixed_inr" ? formatINR(Number(c.discount_value)) : `${String(c.discount_value)}%`} · {String(c.used_count)} used
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void act(`/api/owner/coupons/${String(c.id)}`, "PATCH", { active: !c.active }, "Updated.")}
                      className="rounded-lg border border-border bg-background px-3 py-1.5 font-medium"
                    >
                      {c.active ? "Disable" : "Enable"}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {tab === "provisioning" && (
            <div className="space-y-5">
              <div className="rounded-2xl border border-border bg-card p-5 text-sm">
                <p className="font-semibold text-foreground">
                  Pterodactyl API: {payload.pterodactylConfigured ? "Configured" : "Not configured in VPS .env"} · Auto-Provisioning: {payload.provisioningEnabled ? "Enabled" : "Disabled (Safe Mode)"}
                </p>
              </div>
              <div className="grid gap-5 lg:grid-cols-2">
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    void act("/api/owner/provisioning/grants", "POST", {
                      userEmail: grantEmail,
                      planId: grantPlan,
                      serviceName: grantName,
                      reason: grantReason,
                    }, "Complimentary server grant queued (no fake paid invoice created).")
                  }}
                  className="rounded-2xl border border-border bg-card p-5 space-y-3"
                >
                  <h2 className="text-sm font-semibold text-foreground">Complimentary Server Grant</h2>
                  <input required type="email" value={grantEmail} onChange={(e) => setGrantEmail(e.target.value)} placeholder="Customer email" className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm" />
                  <input required value={grantPlan} onChange={(e) => setGrantPlan(e.target.value)} placeholder="Plan ID (e.g. mc-budget-pluto)" className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm" />
                  <input required value={grantName} onChange={(e) => setGrantName(e.target.value)} placeholder="Server display name" className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm" />
                  <input required minLength={5} value={grantReason} onChange={(e) => setGrantReason(e.target.value)} placeholder="Audit reason (required)" className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm" />
                  <button type="submit" className="h-10 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground">Issue grant</button>
                </form>

                <div className="rounded-2xl border border-border bg-card p-5">
                  <h2 className="text-sm font-semibold text-foreground">Pending Service Claims ({((payload.claims as unknown[]) ?? []).length})</h2>
                  <ul className="mt-3 space-y-2 text-xs">
                    {((payload.claims as Array<Record<string, unknown>>) ?? []).map((cl) => (
                      <li key={String(cl.id)} className="rounded-xl border border-border bg-surface-subtle p-3">
                        <p className="font-mono font-semibold text-foreground">{String(cl.panel_server_identifier)} · {String(cl.status)}</p>
                        <p className="text-muted-foreground">{String(cl.user_email)} (panel: {String(cl.panel_email)})</p>
                        {(cl.status === "pending_review" || cl.status === "ambiguous") && (
                          <div className="mt-2 flex gap-2">
                            <button type="button" onClick={() => void act(`/api/owner/claims/${String(cl.id)}/review`, "POST", { decision: "approved", reason: "Owner verified ownership" }, "Claim approved as active unbilled service.")} className="rounded-lg bg-primary px-2.5 py-1 text-primary-foreground">Approve</button>
                            <button type="button" onClick={() => void act(`/api/owner/claims/${String(cl.id)}/review`, "POST", { decision: "rejected", reason: "Ownership could not be verified" }, "Claim rejected.")} className="rounded-lg border border-border px-2.5 py-1">Reject</button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}

          {tab === "integrations" && (
            <div className="grid gap-5 lg:grid-cols-2">
              <div className="rounded-2xl border border-border bg-card p-5 space-y-3 text-sm">
                <h2 className="font-semibold text-foreground">Sender &amp; Bot Status</h2>
                <p className="text-xs text-muted-foreground">Secrets remain write-protected on the VPS in <code className="font-mono">/opt/hypebite-billing/.env</code> (mode 600).</p>
                <pre className="overflow-x-auto rounded-xl border border-border bg-surface-subtle p-3 font-mono text-xs">{JSON.stringify(payload, null, 2)}</pre>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void act("/api/owner/integrations/test-email", "POST", { to: testEmailTo }, "Test email queued.")
                }}
                className="rounded-2xl border border-border bg-card p-5 space-y-3 h-fit"
              >
                <h2 className="text-sm font-semibold text-foreground">Test Sends (Rate-Limited)</h2>
                <input required type="email" value={testEmailTo} onChange={(e) => setTestEmailTo(e.target.value)} placeholder="Designated email" className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm" />
                <div className="flex flex-wrap gap-2">
                  <button type="submit" className="h-10 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground">Send test email</button>
                  <button type="button" onClick={() => void act("/api/owner/integrations/test-discord", "POST", {}, "Test Discord DM queued.")} className="h-10 rounded-xl border border-border bg-background px-4 text-sm font-medium">Send test Discord DM</button>
                </div>
              </form>
            </div>
          )}

          {tab === "infrastructure" && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-5">
                <div className="space-y-1 text-sm">
                  <p className="font-semibold text-foreground">
                    Local Pterodactyl Bridge:{" "}
                    <span className={(payload.bridge as { online?: boolean } | undefined)?.online ? "text-success" : "text-warning"}>
                      {(payload.bridge as { online?: boolean } | undefined)?.online ? "Connected (Unix socket)" : "Offline"}
                    </span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Locations: {((payload.locations as unknown[]) ?? []).length} · Nodes: {((payload.nodes as unknown[]) ?? []).length} · Eggs: {((payload.eggs as unknown[]) ?? []).length} · Auto-Provisioning: {payload.provisioningEnabled ? "Enabled" : "Safe Mode (Disabled)"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void act("/api/owner/infrastructure/sync", "POST", {}, "Infrastructure synced from local Pterodactyl bridge.")}
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground"
                >
                  <RefreshCw className="size-3.5" aria-hidden="true" />
                  <span>Sync infrastructure</span>
                </button>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-border bg-card p-5">
                <h2 className="mb-3 text-sm font-semibold text-foreground">Discovered Nodes</h2>
                <table className="w-full min-w-[640px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th className="py-2 pr-3">ID</th>
                      <th className="py-2 pr-3">Node</th>
                      <th className="py-2 pr-3">Servers</th>
                      <th className="py-2 pr-3">Free Allocs</th>
                      <th className="py-2 pr-3">RAM (Used / Eff Max)</th>
                      <th className="py-2 pr-3">Disk (Used / Eff Max)</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {((payload.nodes as Array<Record<string, unknown>>) ?? []).map((n) => (
                      <tr key={String(n.id)}>
                        <td className="py-2.5 pr-3 font-mono">{String(n.id)}</td>
                        <td className="py-2.5 pr-3 font-medium text-foreground">{String(n.name)}</td>
                        <td className="py-2.5 pr-3 font-mono">{String(n.server_count)}</td>
                        <td className="py-2.5 pr-3 font-mono">{String(n.free_allocations)} / {String(n.total_allocations)}</td>
                        <td className="py-2.5 pr-3 font-mono">{Math.round(Number(n.allocated_memory_mb) / 1024)}G / {Math.round(Number(n.effective_max_memory_mb) / 1024)}G</td>
                        <td className="py-2.5 pr-3 font-mono">{Math.round(Number(n.allocated_disk_mb) / 1024)}G / {Math.round(Number(n.effective_max_disk_mb) / 1024)}G</td>
                        <td className="py-2.5">
                          <span className={`rounded-full border px-2 py-0.5 text-[11px] ${n.maintenance_mode ? "border-warning/35 bg-warning/10 text-warning" : "border-success/35 bg-success/10 text-success"}`}>
                            {n.maintenance_mode ? "Maintenance" : "Available"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  const nodeIds = mapNodeIds.split(",").map((v) => Number(v.trim())).filter((n) => Number.isInteger(n) && n > 0)
                  void act(
                    "/api/owner/infrastructure/mappings",
                    "PUT",
                    {
                      planId: mapPlanId,
                      softwareKey: mapSoftware,
                      nestId: Number(mapNestId),
                      eggId: Number(mapEggId),
                      eligibleNodeIds: nodeIds,
                      memoryMb: Number(mapMemMb),
                      cpuPercent: Number(mapCpu),
                      diskMb: Number(mapDiskMb),
                      backups: Number(mapBackups),
                      databases: Number(mapDbs),
                      extraPorts: Number(mapExtraPorts),
                      allocationStrategy: mapStrategy,
                      isAvailable: mapAvailable,
                    },
                    "Plan mapping verified via local bridge and saved."
                  )
                }}
                className="rounded-2xl border border-border bg-card p-5 space-y-3"
              >
                <h2 className="text-sm font-semibold text-foreground">Configure Plan → Pterodactyl Mapping</h2>
                <p className="text-xs text-muted-foreground">Eggs and Docker images are verified directly via the private local bridge.</p>
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                  <input required value={mapPlanId} onChange={(e) => setMapPlanId(e.target.value)} placeholder="Plan ID (mc-budget-pluto)" className="h-9 rounded-xl border border-input bg-background px-3 font-mono text-xs" />
                  <input required value={mapSoftware} onChange={(e) => setMapSoftware(e.target.value)} placeholder="Software (paper)" className="h-9 rounded-xl border border-input bg-background px-3 font-mono text-xs" />
                  <input required type="number" value={mapNestId} onChange={(e) => setMapNestId(e.target.value)} placeholder="Nest ID" className="h-9 rounded-xl border border-input bg-background px-3 font-mono text-xs" />
                  <input required type="number" value={mapEggId} onChange={(e) => setMapEggId(e.target.value)} placeholder="Egg ID" className="h-9 rounded-xl border border-input bg-background px-3 font-mono text-xs" />
                  <input required value={mapNodeIds} onChange={(e) => setMapNodeIds(e.target.value)} placeholder="Node IDs (e.g. 4,5)" className="h-9 rounded-xl border border-input bg-background px-3 font-mono text-xs" />
                  <input required type="number" value={mapMemMb} onChange={(e) => setMapMemMb(e.target.value)} placeholder="RAM MB" className="h-9 rounded-xl border border-input bg-background px-3 font-mono text-xs" />
                  <input required type="number" value={mapCpu} onChange={(e) => setMapCpu(e.target.value)} placeholder="CPU %" className="h-9 rounded-xl border border-input bg-background px-3 font-mono text-xs" />
                  <input required type="number" value={mapDiskMb} onChange={(e) => setMapDiskMb(e.target.value)} placeholder="Disk MB" className="h-9 rounded-xl border border-input bg-background px-3 font-mono text-xs" />
                  <input required type="number" value={mapBackups} onChange={(e) => setMapBackups(e.target.value)} placeholder="Backups" className="h-9 rounded-xl border border-input bg-background px-3 font-mono text-xs" />
                  <input required type="number" value={mapDbs} onChange={(e) => setMapDbs(e.target.value)} placeholder="Databases" className="h-9 rounded-xl border border-input bg-background px-3 font-mono text-xs" />
                  <input required type="number" value={mapExtraPorts} onChange={(e) => setMapExtraPorts(e.target.value)} placeholder="Extra ports" className="h-9 rounded-xl border border-input bg-background px-3 font-mono text-xs" />
                  <select value={mapStrategy} onChange={(e) => setMapStrategy(e.target.value as "most_free_ram" | "least_allocated" | "round_robin")} className="h-9 rounded-xl border border-input bg-background px-2 text-xs">
                    <option value="most_free_ram">Most Free RAM</option>
                    <option value="least_allocated">Least Allocated</option>
                    <option value="round_robin">Round Robin</option>
                  </select>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <input type="checkbox" checked={mapAvailable} onChange={(e) => setMapAvailable(e.target.checked)} />
                    <span>Available for new checkout orders</span>
                  </label>
                  <button type="submit" className="h-9 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground">Verify &amp; save mapping</button>
                </div>
                {((payload.mappings as Array<Record<string, unknown>>) ?? []).length > 0 && (
                  <ul className="mt-3 divide-y divide-border border-t border-border pt-2 text-xs">
                    {((payload.mappings as Array<Record<string, unknown>>) ?? []).map((m) => (
                      <li key={String(m.id)} className="flex flex-wrap justify-between gap-2 py-2 font-mono">
                        <span>{String(m.plan_id)} ({String(m.software_key)}) → nest:{String(m.nest_id)} egg:{String(m.egg_id)} ({String(m.egg_name)})</span>
                        <span>{String(m.memory_mb ?? "?")}MB · nodes:[{Array.isArray(m.eligible_node_ids) ? m.eligible_node_ids.join(",") : ""}] · {m.is_available ? "Open" : "Paused"}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </form>
            </div>
          )}

          {tab === "payments" && (() => {
            const metrics = (payload.metrics as Record<string, number> | undefined) ?? {}
            const gateway = (payload.gateway as Record<string, unknown> | undefined) ?? {}
            const txs = (payload.transactions as Array<Record<string, unknown>> | undefined) ?? []
            const webhooks = (payload.webhooks as Array<Record<string, unknown>> | undefined) ?? []
            const exceptions = (payload.exceptions as Array<Record<string, unknown>> | undefined) ?? []
            return (
              <div className="space-y-5">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-2xl border border-border bg-card p-4">
                    <p className="text-xs text-muted-foreground">Total Verified Revenue (Prod)</p>
                    <p className="mt-1 text-xl font-semibold text-foreground">{formatINR((metrics.totalRevenuePaise ?? 0) / 100)}</p>
                  </div>
                  <div className="rounded-2xl border border-border bg-card p-4">
                    <p className="text-xs text-muted-foreground">Today&apos;s Revenue (Prod)</p>
                    <p className="mt-1 text-xl font-semibold text-foreground">{formatINR((metrics.todayRevenuePaise ?? 0) / 100)}</p>
                  </div>
                  <div className="rounded-2xl border border-border bg-card p-4">
                    <p className="text-xs text-muted-foreground">Monthly Revenue (Prod)</p>
                    <p className="mt-1 text-xl font-semibold text-foreground">{formatINR((metrics.monthlyRevenuePaise ?? 0) / 100)}</p>
                  </div>
                  <div className="rounded-2xl border border-border bg-card p-4">
                    <p className="text-xs text-muted-foreground">Refunds / Coupon Discounts</p>
                    <p className="mt-1 text-sm font-semibold text-foreground">
                      {formatINR((metrics.refundTotalPaise ?? 0) / 100)} / {formatINR((metrics.couponDiscountPaise ?? 0) / 100)}
                    </p>
                  </div>
                </div>

                <div className="grid gap-5 lg:grid-cols-2">
                  <div className="rounded-2xl border border-border bg-card p-5 text-xs space-y-1.5">
                    <h2 className="text-sm font-semibold text-foreground">Cashfree Gateway Health</h2>
                    <p>Mode: <strong className="font-mono">{String(gateway.mode ?? "sandbox")}</strong> · API: <span className="font-mono">{String(gateway.apiVersion ?? "2025-01-01")}</span></p>
                    <p>Live Latch: <strong>{gateway.liveLatchEnabled ? "ON" : "OFF (Safe)"}</strong> · Active: <strong>{gateway.active ? "Yes" : "No"}</strong></p>
                    <p>Success: {metrics.successCount ?? 0} · Failed: {metrics.failedCount ?? 0} · Pending Orders: {metrics.pendingOrdersCount ?? 0} · Expired Invoices: {metrics.expiredInvoicesCount ?? 0} · Exceptions: {metrics.flaggedCount ?? 0}</p>
                    <p className="break-all text-muted-foreground">Webhook: <code className="font-mono">{String(gateway.webhookUrl ?? "")}</code></p>
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      void act("/api/owner/settings/invoice-expiration", "PUT", { ttlMinutes: Math.max(0, Math.round(Number(ttlInput))) }, "Invoice expiration TTL updated.")
                    }}
                    className="rounded-2xl border border-border bg-card p-5 space-y-3"
                  >
                    <h2 className="text-sm font-semibold text-foreground">Checkout Invoice Expiration TTL</h2>
                    <p className="text-xs text-muted-foreground">Non-destructive expiry in minutes (0 disables). Renewal invoices are always excluded.</p>
                    <div className="flex gap-2">
                      <input type="number" min={0} max={10080} value={ttlInput} onChange={(e) => setTtlInput(e.target.value)} className="h-9 w-28 rounded-xl border border-input bg-background px-3 text-sm" />
                      <button type="submit" className="h-9 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground">Save TTL</button>
                      <a href="/api/owner/payment-center/export.csv" className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-background px-3 text-xs font-medium">
                        <Download className="size-3.5" aria-hidden="true" />
                        <span>CSV</span>
                      </a>
                    </div>
                  </form>
                </div>

                {exceptions.length > 0 && (
                  <div className="rounded-2xl border border-warning/40 bg-warning/10 p-5 text-xs">
                    <h2 className="text-sm font-semibold text-warning">Reconciliation Exceptions ({exceptions.length})</h2>
                    <ul className="mt-2 space-y-1.5">
                      {exceptions.map((ex) => (
                        <li key={String(ex.id)} className="font-mono">
                          {String(ex.invoice_number)} · {String(ex.provider_payment_id)} · {formatINR(Number(ex.amount_paise) / 100)} — {String(ex.flag_reason)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="rounded-2xl border border-border bg-card p-5">
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <h2 className="mr-auto text-sm font-semibold text-foreground">Transactions</h2>
                    <input value={txSearch} onChange={(e) => setTxSearch(e.target.value)} placeholder="Search invoice / email / payment ID" className="h-8 rounded-lg border border-input bg-background px-2.5 text-xs" />
                    <select value={txEnv} onChange={(e) => setTxEnv(e.target.value as "" | "production" | "sandbox")} className="h-8 rounded-lg border border-input bg-background px-2 text-xs">
                      <option value="">All envs</option>
                      <option value="production">Production</option>
                      <option value="sandbox">Sandbox</option>
                    </select>
                    <button type="button" onClick={() => void loadTab("payments")} className="h-8 rounded-lg border border-border bg-background px-3 text-xs font-medium">Filter</button>
                  </div>
                  {txs.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No verified payment transactions recorded yet.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[640px] text-left text-xs">
                        <thead>
                          <tr className="border-b border-border text-muted-foreground">
                            <th className="py-2 pr-3">Invoice</th>
                            <th className="py-2 pr-3">Customer</th>
                            <th className="py-2 pr-3">Env</th>
                            <th className="py-2 pr-3">Amount</th>
                            <th className="py-2 pr-3">Status</th>
                            <th className="py-2">Payment ID</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {txs.map((t) => (
                            <tr key={String(t.id)}>
                              <td className="py-2 pr-3 font-mono">{String(t.invoice_number)}</td>
                              <td className="py-2 pr-3">{String(t.customer_email)}</td>
                              <td className="py-2 pr-3 font-mono">{String(t.environment)}</td>
                              <td className="py-2 pr-3 font-semibold">{formatINR(Number(t.amount_paise) / 100)}</td>
                              <td className="py-2 pr-3">{String(t.status)}</td>
                              <td className="py-2 font-mono">
                                {String(t.provider_payment_id)}
                                {Boolean(t.order_id) && (
                                  <button
                                    type="button"
                                    onClick={() => void act(`/api/owner/payment-center/orders/${encodeURIComponent(String(t.order_id))}/reconcile`, "POST", {}, `Reconciled order ${String(t.order_id)}.`)}
                                    className="ml-2 rounded border border-border px-1.5 py-0.5 text-[10px] hover:border-silver/45"
                                  >
                                    Recheck
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-border bg-card p-5 text-xs">
                  <h2 className="mb-2 text-sm font-semibold text-foreground">Webhook Delivery History ({webhooks.length})</h2>
                  {webhooks.length === 0 ? (
                    <p className="text-muted-foreground">No webhook deliveries yet.</p>
                  ) : (
                    <ul className="divide-y divide-border">
                      {webhooks.slice(0, 15).map((w) => (
                        <li key={String(w.id)} className="flex flex-wrap justify-between gap-2 py-2 font-mono">
                          <span>{String(w.event_type)} ({String(w.environment)})</span>
                          <span>{String(w.outcome)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )
          })()}

          {(tab === "catalog" || tab === "activity" || tab === "accounts" || tab === "tickets") && (
            <div className="rounded-2xl border border-border bg-card p-5">
              <div className="mb-3 flex items-center gap-2">
                <FileCode2 className="size-4 text-silver/80" aria-hidden="true" />
                <h2 className="text-sm font-semibold capitalize text-foreground">{tab} (Live VPS Data)</h2>
              </div>
              <pre className="max-h-[520px] overflow-auto rounded-xl border border-border bg-surface-subtle p-4 font-mono text-xs">
                {JSON.stringify(payload, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </DashboardShell>
  )
}
