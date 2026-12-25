import { AlertTriangle, ArrowLeft, ExternalLink, Plus, RefreshCw, Server } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { openPterodactylSso } from "../../lib/pterodactyl-sso"
import { RouteLink } from "../../router"
import { ConnectedPterodactylCard } from "./connected-pterodactyl-card"
import { DashboardShell, type DashboardShellUser } from "./dashboard-shell"

interface ServiceItem {
  id: string
  invoice_id: string | null
  product_kind: string
  plan_id: string
  service_name: string
  location: string
  status: string
  billing_cycle: string | null
  renewal_at: string | null
  panel_url: string | null
  specs_json?: Record<string, unknown>
  configuration_json?: Record<string, unknown>
  created_at: string
  updated_at: string
}

function formatDate(iso: string | null): string {
  if (!iso) return "Not scheduled"
  try {
    return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(new Date(iso))
  } catch {
    return iso
  }
}

function statusPill(status: string): string {
  switch (status) {
    case "active":
      return "border-success/35 bg-success/10 text-success"
    case "suspended":
    case "terminated":
      return "border-destructive/35 bg-destructive/10 text-destructive"
    case "pending_payment":
    case "provisioning":
      return "border-warning/35 bg-warning/10 text-warning"
    default:
      return "border-border bg-surface-subtle text-muted-foreground"
  }
}

function statusLabel(status: string): string {
  switch (status) {
    case "pending_payment":
      return "Pending payment"
    case "provisioning":
      return "Provisioning"
    case "active":
      return "Active"
    case "suspended":
      return "Suspended"
    case "terminated":
      return "Terminated"
    default:
      return status
  }
}

export function ServicesView({
  pathname,
  user,
  selectedServiceId,
  onSignOut,
}: {
  pathname: string
  user: DashboardShellUser | null
  selectedServiceId?: string | null
  onSignOut: () => void
}) {
  const [items, setItems] = React.useState<ServiceItem[]>([])
  const [detail, setDetail] = React.useState<ServiceItem | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)

  const load = React.useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      if (selectedServiceId) {
        const res = await apiJson<ServiceItem>(`/api/services/${encodeURIComponent(selectedServiceId)}`)
        if (!res.ok) {
          setError(res.status === 404 ? "Service not found on your account." : "Could not load service details.")
          setDetail(null)
        } else {
          setDetail(res.data)
        }
      } else {
        const res = await apiJson<{ items: ServiceItem[]; total: number }>("/api/services?limit=50")
        if (!res.ok) {
          setError("Could not load your services.")
          setItems([])
        } else {
          setItems(res.data.items ?? [])
        }
      }
    } catch {
      setError("Network error while loading services.")
    } finally {
      setLoading(false)
    }
  }, [selectedServiceId])

  React.useEffect(() => {
    if (user) void load()
    else setLoading(false)
  }, [user, load])

  if (!user) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <RouteLink to="/auth?returnTo=/dashboard/services" className="inline-flex h-11 items-center rounded-xl bg-primary px-6 text-sm font-semibold text-primary-foreground">
          Sign in to view services
        </RouteLink>
      </div>
    )
  }

  if (selectedServiceId) {
    return (
      <DashboardShell
        pathname={pathname}
        user={user}
        title={detail?.service_name ?? "Service details"}
        subtitle={detail ? `${detail.location} · ${statusLabel(detail.status)}` : undefined}
        onSignOut={onSignOut}
      >
        <RouteLink
          to="/dashboard/services"
          className="mb-5 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          <span>Back to services</span>
        </RouteLink>

        {!loading && <ConnectedPterodactylCard onSynced={() => void load()} />}
      {loading ? (
          <div className="h-56 animate-pulse rounded-2xl border border-border bg-card" />
        ) : error || !detail ? (
          <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-6 text-sm text-foreground">
            <p>{error ?? "Service not found."}</p>
            <button type="button" onClick={() => void load()} className="mt-4 inline-flex h-9 items-center gap-2 rounded-xl border border-border bg-card px-4 text-xs font-medium">
              <RefreshCw className="size-3.5" aria-hidden="true" />
              Retry
            </button>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="rounded-2xl border border-border bg-card p-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
                <div>
                  <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusPill(detail.status)}`}>
                    {statusLabel(detail.status)}
                  </span>
                  <h2 className="mt-2 text-xl font-semibold text-foreground">{detail.service_name}</h2>
                  <p className="mt-1 font-mono text-xs text-muted-foreground">Plan ID: {detail.plan_id}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {detail.panel_url && (
                    <a
                      href={detail.panel_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground"
                    >
                      <span>Open control panel</span>
                      <ExternalLink className="size-4" aria-hidden="true" />
                    </a>
                  )}
                  <RouteLink
                    to={`/dashboard/tickets?new=1&serviceId=${encodeURIComponent(detail.id)}`}
                    className="inline-flex h-10 items-center rounded-xl border border-border bg-background px-4 text-sm font-medium text-foreground hover:border-silver/45"
                  >
                    Get support
                  </RouteLink>
                </div>
              </div>

              <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <dt className="text-xs text-muted-foreground">Location</dt>
                  <dd className="mt-1 font-medium text-foreground">{detail.location}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Billing cycle</dt>
                  <dd className="mt-1 font-medium text-foreground capitalize">{detail.billing_cycle ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Next renewal</dt>
                  <dd className="mt-1 font-medium text-foreground">{formatDate(detail.renewal_at)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Related invoice</dt>
                  <dd className="mt-1 font-medium text-foreground">
                    {detail.invoice_id ? (
                      <RouteLink to={`/invoices/${encodeURIComponent(detail.invoice_id)}`} className="underline underline-offset-2">
                        View invoice
                      </RouteLink>
                    ) : (
                      "—"
                    )}
                  </dd>
                </div>
              </dl>

              {detail.specs_json && Object.keys(detail.specs_json).length > 0 && (
                <div className="mt-6 border-t border-border pt-5">
                  <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-silver/80">Specifications</h3>
                  <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
                    {Object.entries(detail.specs_json).map(([k, v]) => (
                      <div key={k} className="rounded-xl border border-border bg-surface-subtle p-3">
                        <dt className="text-xs capitalize text-muted-foreground">{k.replace(/_/g, " ")}</dt>
                        <dd className="mt-1 font-mono text-xs text-foreground">{String(v)}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}

              {!detail.panel_url && detail.status === "pending_payment" && (
                <p className="mt-5 rounded-xl border border-warning/35 bg-warning/10 p-3.5 text-xs text-warning">
                  Control panel access appears here once payment is completed and the server is provisioned.
                </p>
              )}
            </div>
          </div>
        )}
      </DashboardShell>
    )
  }

  return (
    <DashboardShell
      pathname={pathname}
      user={user}
      title="Services"
      subtitle="Your hosting plans, live provisioning status, and renewal dates."
      onSignOut={onSignOut}
      actions={
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-3.5 text-sm font-medium text-foreground"
        >
          <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      }
    >
      {!loading && <ConnectedPterodactylCard onSynced={() => void load()} />}
      {loading ? (
        <div className="space-y-3">
          {[0, 1].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-2xl border border-border bg-card" />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-6">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <AlertTriangle className="size-5 text-destructive" aria-hidden="true" />
              <p className="text-sm text-foreground">{error}</p>
            </div>
            <button type="button" onClick={() => void load()} className="rounded-xl border border-border bg-card px-4 py-2 text-xs font-medium">
              Retry
            </button>
          </div>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-border bg-card p-10 text-center">
          <Server className="mx-auto size-8 text-silver/80" aria-hidden="true" />
          <h2 className="mt-3 text-lg font-semibold text-foreground">No services yet</h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-muted-foreground">
            Services appear here once ordered and provisioned. Automated server provisioning activates in a later billing milestone.
          </p>
          <RouteLink
            to="/minecraft"
            className="mt-5 inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground"
          >
            <Plus className="size-4" aria-hidden="true" />
            <span>Browse hosting</span>
          </RouteLink>
        </div>
      ) : (
        <ul className="space-y-3">
          {items.map((svc) => (
            <li key={svc.id} className="rounded-2xl border border-border bg-card p-5 transition-colors hover:border-silver/40">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <RouteLink
                      to={`/dashboard/services/${encodeURIComponent(svc.id)}`}
                      className="text-base font-semibold text-foreground hover:underline"
                    >
                      {svc.service_name}
                    </RouteLink>
                    <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${statusPill(svc.status)}`}>
                      {statusLabel(svc.status)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {svc.location}
                    {svc.billing_cycle ? ` · ${svc.billing_cycle}` : ""}
                    {svc.renewal_at ? ` · Renews ${formatDate(svc.renewal_at)}` : ""}
                  </p>
                </div>
                {svc.panel_url && (
                  <button
                    type="button"
                    onClick={() => void openPterodactylSso(svc.id)}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-xs font-medium text-foreground hover:border-silver/45"
                  >
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                    Open Server
                  </button>
                )}
                <div className="flex flex-wrap gap-2">
                  {svc.panel_url && (
                    <a
                      href={svc.panel_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground"
                    >
                      <span>Panel</span>
                      <ExternalLink className="size-3.5" aria-hidden="true" />
                    </a>
                  )}
                  <RouteLink
                    to={`/dashboard/services/${encodeURIComponent(svc.id)}`}
                    className="inline-flex h-9 items-center rounded-xl border border-border bg-background px-3.5 text-xs font-medium text-foreground"
                  >
                    Manage
                  </RouteLink>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </DashboardShell>
  )
}
