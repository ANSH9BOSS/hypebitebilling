import {
  AlertTriangle,
  ArrowRight,
  ExternalLink,
  FileText,
  LifeBuoy,
  Megaphone,
  Plus,
  ReceiptText,
  RefreshCw,
  Server,
  ShieldCheck,
} from "lucide-react"
import * as React from "react"
import { formatINR } from "../../catalog/pricing"
import { apiJson } from "../../lib/auth-client"
import { RouteLink } from "../../router"
import { DashboardShell, type DashboardShellUser } from "./dashboard-shell"

interface OverviewResponse {
  user: DashboardShellUser & { emailVerified: boolean; twoFactorEnabled: boolean }
  onboardingComplete: boolean
  onboardingBlockers: string[]
  counts: {
    services: number
    pendingQuotes: number
    openTickets: number
    awaitingReplyTickets: number
    unpaidInvoices: number
  }
  financials: {
    currency: string
    unpaidTotalPaise: number
    overdueCount: number
  }
  actionItems: Array<{
    id: string
    kind: "onboarding" | "overdue_invoice" | "ticket_reply" | "quote_review"
    title: string
    detail: string
    href: string
    severity: "warning" | "danger" | "info"
  }>
  recentServices: Array<{
    id: string
    serviceName: string
    location: string
    status: string
    renewalAt: string | null
    panelUrl: string | null
  }>
  recentInvoices: Array<{
    id: string
    invoiceNumber: string
    planName: string
    status: string
    statusLabel: string
    amountDuePaise: number
    dueAt: string
  }>
  recentTickets: Array<{
    id: string
    ticketNumber: string
    subject: string
    status: string
    lastReplyAt: string
  }>
  announcements: Array<{
    id: string
    slug: string
    title: string
    summary: string
    category: string
    publishedAt: string | null
  }>
}

function formatDate(iso: string | null): string {
  if (!iso) return "—"
  try {
    return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(new Date(iso))
  } catch {
    return iso
  }
}

function statusPill(status: string): string {
  switch (status) {
    case "active":
    case "paid":
      return "border-success/35 bg-success/10 text-success"
    case "overdue":
    case "suspended":
    case "terminated":
    case "cancelled":
      return "border-destructive/35 bg-destructive/10 text-destructive"
    case "awaiting_payment":
    case "awaiting_customer":
    case "pending_payment":
    case "provisioning":
      return "border-warning/35 bg-warning/10 text-warning"
    default:
      return "border-border bg-surface-subtle text-muted-foreground"
  }
}

function readableStatus(status: string): string {
  return status.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
}

export function DashboardOverview({
  pathname,
  user,
  onSignOut,
}: {
  pathname: string
  user: DashboardShellUser | null
  onSignOut: () => void
}) {
  const [data, setData] = React.useState<OverviewResponse | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)

  const load = React.useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await apiJson<OverviewResponse>("/api/dashboard/overview")
      if (!res.ok) {
        setError(res.data && "error" in res.data ? String((res.data as { error?: string }).error) : "Could not load your dashboard.")
        setData(null)
      } else {
        setData(res.data)
      }
    } catch {
      setError("Network error while loading your dashboard.")
      setData(null)
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    if (user) void load()
    else setLoading(false)
  }, [user, load])

  const [ownerInvites, setOwnerInvites] = React.useState<Array<{
    id: string
    name: string
    email: string
    expires_at: string
    invited_by_name?: string | null
    invited_by_email?: string | null
  }>>([])
  const [inviteBusy, setInviteBusy] = React.useState<string | null>(null)
  const [inviteMsg, setInviteMsg] = React.useState<string | null>(null)

  const loadOwnerInvites = React.useCallback(async () => {
    const r = await apiJson<{ items: typeof ownerInvites }>("/api/account/owner-invitations")
    if (r.ok && Array.isArray(r.data.items)) setOwnerInvites(r.data.items)
  }, [])

  React.useEffect(() => {
    if (user) void loadOwnerInvites()
  }, [user, loadOwnerInvites])

  if (!user) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <div className="rounded-2xl border border-border bg-card p-10">
          <Server className="mx-auto size-8 text-silver" aria-hidden="true" />
          <h1 className="mt-4 text-2xl font-semibold text-foreground">Sign in to your dashboard</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Manage your services, invoices, quotes, and support tickets in one place.
          </p>
          <RouteLink
            to="/auth?returnTo=/dashboard"
            className="mt-6 inline-flex min-h-11 items-center rounded-xl bg-primary px-6 text-sm font-semibold text-primary-foreground"
          >
            Sign in
          </RouteLink>
        </div>
      </div>
    )
  }

  const displayName = data?.user.name || user.name || user.email
  const hasAnyRecords =
    data &&
    (data.counts.services > 0 ||
      data.counts.pendingQuotes > 0 ||
      data.counts.openTickets > 0 ||
      data.counts.unpaidInvoices > 0 ||
      data.recentInvoices.length > 0)

  return (
    <DashboardShell
      pathname={pathname}
      user={data?.user ?? user}
      onboardingComplete={data?.onboardingComplete ?? true}
      title={`Welcome back, ${displayName.split(" ")[0]}`}
      subtitle="Account overview across your HypeBite hosting services, billing, and support."
      onSignOut={onSignOut}
      actions={
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-3.5 text-sm font-medium text-foreground transition-colors hover:border-silver/45 disabled:opacity-50"
        >
          <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      }
    >
      {loading && !data ? (
        <div className="space-y-6" aria-busy="true" aria-label="Loading dashboard">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-28 animate-pulse rounded-2xl border border-border bg-card" />
            ))}
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="h-56 animate-pulse rounded-2xl border border-border bg-card" />
            <div className="h-56 animate-pulse rounded-2xl border border-border bg-card" />
          </div>
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden="true" />
              <div>
                <h2 className="text-base font-semibold text-foreground">Unable to load dashboard data</h2>
                <p className="mt-1 text-sm text-muted-foreground">{error}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-medium text-foreground"
            >
              <RefreshCw className="size-4" aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        </div>
      ) : data ? (
        <div className="space-y-6">
          {/* Pending Owner Invitations (Accept / Decline right from Dashboard!) */}
          {ownerInvites.length > 0 && (
            <div className="space-y-3">
              {ownerInvites.map((inv) => (
                <div
                  key={inv.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-silver/45 bg-accent/70 p-5"
                >
                  <div className="flex items-start gap-3">
                    <ShieldCheck className="mt-0.5 size-5 shrink-0 text-silver" aria-hidden="true" />
                    <div>
                      <h2 className="text-sm font-semibold text-foreground">Owner Invitation Pending</h2>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {inv.invited_by_name || inv.invited_by_email || "An Owner"} invited you to become a HypeBite Owner.
                        Authenticator 2FA is optional; an email verification code is required on Owner login.
                      </p>
                      {inviteMsg && <p className="mt-1.5 text-xs text-warning">{inviteMsg}</p>}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={inviteBusy === inv.id}
                      onClick={async () => {
                        setInviteBusy(inv.id)
                        setInviteMsg(null)
                        const r = await apiJson<{ ok?: boolean; error?: string }>(
                          `/api/account/owner-invitations/${encodeURIComponent(inv.id)}/decline`,
                          { method: "POST" }
                        )
                        setInviteBusy(null)
                        if (r.ok) {
                          setOwnerInvites((prev) => prev.filter((x) => x.id !== inv.id))
                        } else {
                          setInviteMsg(r.data?.error ?? "Could not decline invitation.")
                        }
                      }}
                      className="inline-flex h-9 items-center rounded-xl border border-border bg-card px-4 text-xs font-medium text-foreground hover:bg-surface-subtle disabled:opacity-50"
                    >
                      Decline
                    </button>
                    <button
                      type="button"
                      disabled={inviteBusy === inv.id}
                      onClick={async () => {
                        setInviteBusy(inv.id)
                        setInviteMsg(null)
                        const r = await apiJson<{ ok?: boolean; error?: string }>(
                          `/api/account/owner-invitations/${encodeURIComponent(inv.id)}/accept`,
                          { method: "POST" }
                        )
                        setInviteBusy(null)
                        if (r.ok) {
                          window.location.href = "/admin"
                        } else {
                          setInviteMsg(r.data?.error ?? "Could not accept invitation.")
                        }
                      }}
                      className="inline-flex h-9 items-center rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-50"
                    >
                      {inviteBusy === inv.id ? "Accepting…" : "Accept Owner Role"}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* 4 Account Totals */}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <RouteLink
              to="/dashboard/services"
              className="group rounded-2xl border border-border bg-card p-5 transition-colors hover:border-silver/45"
            >
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>Services</span>
                <Server className="size-4 text-silver/80" aria-hidden="true" />
              </div>
              <p className="mt-3 text-3xl font-semibold text-foreground tabular-nums">{data.counts.services}</p>
              <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground group-hover:text-foreground">
                <span>View services</span>
                <ArrowRight className="size-3" aria-hidden="true" />
              </p>
            </RouteLink>

            <RouteLink
              to="/dashboard/quotes?status=pending"
              className="group rounded-2xl border border-border bg-card p-5 transition-colors hover:border-silver/45"
            >
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>Pending quotes</span>
                <ReceiptText className="size-4 text-silver/80" aria-hidden="true" />
              </div>
              <p className="mt-3 text-3xl font-semibold text-foreground tabular-nums">{data.counts.pendingQuotes}</p>
              <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground group-hover:text-foreground">
                <span>Review quotes</span>
                <ArrowRight className="size-3" aria-hidden="true" />
              </p>
            </RouteLink>

            <RouteLink
              to="/dashboard/tickets?status=open_all"
              className="group rounded-2xl border border-border bg-card p-5 transition-colors hover:border-silver/45"
            >
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>Open tickets</span>
                <LifeBuoy className="size-4 text-silver/80" aria-hidden="true" />
              </div>
              <p className="mt-3 text-3xl font-semibold text-foreground tabular-nums">{data.counts.openTickets}</p>
              <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground group-hover:text-foreground">
                <span>
                  {data.counts.awaitingReplyTickets > 0
                    ? `${data.counts.awaitingReplyTickets} awaiting reply`
                    : "View support"}
                </span>
                <ArrowRight className="size-3" aria-hidden="true" />
              </p>
            </RouteLink>

            <RouteLink
              to="/invoices?status=unpaid"
              className="group rounded-2xl border border-border bg-card p-5 transition-colors hover:border-silver/45"
            >
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>Unpaid invoices</span>
                <FileText className="size-4 text-silver/80" aria-hidden="true" />
              </div>
              <p className="mt-3 text-3xl font-semibold text-foreground tabular-nums">{data.counts.unpaidInvoices}</p>
              <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground group-hover:text-foreground">
                <span>
                  {data.financials.unpaidTotalPaise > 0
                    ? `${formatINR(data.financials.unpaidTotalPaise)} due`
                    : "View invoices"}
                </span>
                <ArrowRight className="size-3" aria-hidden="true" />
              </p>
            </RouteLink>
          </div>

          {/* Conditional Action Needed */}
          {data.actionItems.length > 0 && (
            <section className="rounded-2xl border border-warning/35 bg-warning/8 p-5">
              <h2 className="text-sm font-semibold text-foreground">Action needed</h2>
              <ul className="mt-3 space-y-2.5">
                {data.actionItems.map((item) => (
                  <li key={item.id}>
                    <RouteLink
                      to={item.href}
                      className="flex items-center justify-between gap-4 rounded-xl border border-border bg-card px-4 py-3 text-sm transition-colors hover:border-silver/45"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-foreground">{item.title}</p>
                        <p className="truncate text-xs text-muted-foreground">{item.detail}</p>
                      </div>
                      <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </RouteLink>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* First-time customer empty state */}
          {!hasAnyRecords ? (
            <section className="rounded-2xl border border-border bg-card p-8 text-center">
              <Server className="mx-auto size-8 text-silver/80" aria-hidden="true" />
              <h2 className="mt-3 text-lg font-semibold text-foreground">Your HypeBite account is ready</h2>
              <p className="mx-auto mt-1.5 max-w-md text-sm text-muted-foreground">
                You do not have any services, invoices, or support tickets yet. Browse hosting plans or open a ticket if you need help choosing specs.
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                <RouteLink
                  to="/minecraft"
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground"
                >
                  <Plus className="size-4" aria-hidden="true" />
                  <span>Browse hosting</span>
                </RouteLink>
                <RouteLink
                  to="/dashboard/tickets?new=1"
                  className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-background px-5 text-sm font-medium text-foreground hover:border-silver/45"
                >
                  <LifeBuoy className="size-4" aria-hidden="true" />
                  <span>Open a ticket</span>
                </RouteLink>
              </div>
            </section>
          ) : (
            <div className="grid gap-6 lg:grid-cols-2">
              {/* Recent Services */}
              <section className="rounded-2xl border border-border bg-card p-5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-semibold text-foreground">Recent services</h2>
                  <RouteLink to="/dashboard/services" className="text-xs font-medium text-muted-foreground hover:text-foreground">
                    View all
                  </RouteLink>
                </div>
                {data.recentServices.length === 0 ? (
                  <p className="mt-4 text-sm text-muted-foreground">
                    No services provisioned yet.{" "}
                    <RouteLink to="/minecraft" className="text-foreground underline underline-offset-2">
                      Browse hosting
                    </RouteLink>
                    .
                  </p>
                ) : (
                  <ul className="mt-4 divide-y divide-border/70">
                    {data.recentServices.map((svc) => (
                      <li key={svc.id} className="flex items-center justify-between gap-3 py-3">
                        <div className="min-w-0">
                          <RouteLink
                            to={`/dashboard/services/${encodeURIComponent(svc.id)}`}
                            className="truncate text-sm font-medium text-foreground hover:underline"
                          >
                            {svc.serviceName}
                          </RouteLink>
                          <p className="text-xs text-muted-foreground">
                            {svc.location}
                            {svc.renewalAt ? ` · Renews ${formatDate(svc.renewalAt)}` : ""}
                          </p>
                        </div>
                        <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${statusPill(svc.status)}`}>
                          {readableStatus(svc.status)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Recent Invoices */}
              <section className="rounded-2xl border border-border bg-card p-5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-semibold text-foreground">Recent invoices</h2>
                  <RouteLink to="/invoices" className="text-xs font-medium text-muted-foreground hover:text-foreground">
                    View all
                  </RouteLink>
                </div>
                {data.recentInvoices.length === 0 ? (
                  <p className="mt-4 text-sm text-muted-foreground">No invoices issued yet.</p>
                ) : (
                  <ul className="mt-4 divide-y divide-border/70">
                    {data.recentInvoices.map((inv) => (
                      <li key={inv.id} className="flex items-center justify-between gap-3 py-3">
                        <div className="min-w-0">
                          <RouteLink
                            to={`/invoices/${encodeURIComponent(inv.id)}`}
                            className="font-mono text-sm font-medium text-foreground hover:underline"
                          >
                            {inv.invoiceNumber}
                          </RouteLink>
                          <p className="truncate text-xs text-muted-foreground">
                            {inv.planName} · Due {formatDate(inv.dueAt)}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <span className="font-mono text-sm font-medium text-foreground tabular-nums">
                            {formatINR(inv.amountDuePaise)}
                          </span>
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusPill(inv.status)}`}>
                            {inv.statusLabel}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          )}

          {/* Support & Conditional Announcements */}
          <div className={`grid gap-6 ${data.announcements.length > 0 ? "lg:grid-cols-2" : ""}`}>
            <section className="rounded-2xl border border-border bg-card p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-foreground">Support tickets</h2>
                <RouteLink to="/dashboard/tickets" className="text-xs font-medium text-muted-foreground hover:text-foreground">
                  View all
                </RouteLink>
              </div>
              {data.recentTickets.length === 0 ? (
                <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-sm text-muted-foreground">No active support conversations.</p>
                  <RouteLink
                    to="/dashboard/tickets?new=1"
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-border bg-background px-3.5 text-xs font-medium text-foreground hover:border-silver/45"
                  >
                    <LifeBuoy className="size-3.5" aria-hidden="true" />
                    <span>Open a ticket</span>
                  </RouteLink>
                </div>
              ) : (
                <ul className="mt-4 divide-y divide-border/70">
                  {data.recentTickets.map((tk) => (
                    <li key={tk.id} className="flex items-center justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <RouteLink
                          to={`/dashboard/tickets/${encodeURIComponent(tk.id)}`}
                          className="truncate text-sm font-medium text-foreground hover:underline"
                        >
                          {tk.subject}
                        </RouteLink>
                        <p className="font-mono text-xs text-muted-foreground">
                          {tk.ticketNumber} · {formatDate(tk.lastReplyAt)}
                        </p>
                      </div>
                      <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${statusPill(tk.status)}`}>
                        {readableStatus(tk.status)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

          </div>
        </div>
      ) : null}
    </DashboardShell>
  )
}
