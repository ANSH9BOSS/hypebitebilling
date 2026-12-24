import {
  Activity,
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
  { id: "catalog", label: "Catalog", icon: Package },
  { id: "availability", label: "Availability", icon: Globe2 },
  { id: "activity", label: "Activity", icon: Activity },
  { id: "accounts", label: "Accounts", icon: Users },
  { id: "tickets", label: "Tickets", icon: Ticket },
  { id: "payments", label: "Payments", icon: Wallet },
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

  const loadTab = React.useCallback(async (target: OwnerTab) => {
    setLoading(true)
    setError(null)
    const endpointMap: Record<OwnerTab, string> = {
      storefront: "/api/owner/storefront",
      catalog: "/api/owner/catalog",
      availability: "/api/owner/availability",
      activity: "/api/owner/activity?limit=30",
      accounts: "/api/owner/accounts?limit=30",
      tickets: "/api/staff/tickets?limit=30",
      payments: "/api/owner/payments",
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
      }
    } catch {
      setError("Network error while loading Owner Console.")
    } finally {
      setLoading(false)
    }
  }, [])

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

          {(tab === "catalog" || tab === "activity" || tab === "accounts" || tab === "tickets" || tab === "payments") && (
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
