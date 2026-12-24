import { AlertTriangle, ArrowLeft, CheckCircle2, ExternalLink, Loader2, ReceiptText, RefreshCw } from "lucide-react"
import * as React from "react"
import { formatINR } from "../../catalog/pricing"
import { apiJson } from "../../lib/auth-client"
import { RouteLink } from "../../router"
import { DiscordIcon } from "../brand"
import { DashboardShell, type DashboardShellUser } from "./dashboard-shell"

interface QuoteItem {
  id: string
  kind: "staff_quote" | "estimate"
  quoteNumber: string
  title: string
  description: string
  productKind: string
  location: string
  lineItems: Array<{ description: string; detail: string; amountPaise: number }>
  subtotalPaise: number
  totalPaise: number
  currency: string
  status: string
  expiresAt: string
  convertedInvoiceId: string | null
  canAccept: boolean
  createdAt: string
}

function formatDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso))
  } catch {
    return iso
  }
}

function statusPill(status: string): string {
  switch (status) {
    case "accepted":
      return "border-success/35 bg-success/10 text-success"
    case "ready_for_review":
      return "border-warning/35 bg-warning/10 text-warning"
    case "expired":
    case "cancelled":
      return "border-destructive/35 bg-destructive/10 text-destructive"
    default:
      return "border-border bg-surface-subtle text-muted-foreground"
  }
}

function statusLabel(status: string): string {
  switch (status) {
    case "ready_for_review":
      return "Ready for review"
    case "estimate":
      return "Estimate"
    case "accepted":
      return "Accepted"
    case "expired":
      return "Expired"
    case "cancelled":
      return "Cancelled"
    default:
      return status
  }
}

export function QuotesView({
  pathname,
  queryParams,
  user,
  selectedQuoteId,
  onNavigate,
  onSignOut,
}: {
  pathname: string
  queryParams: URLSearchParams
  user: DashboardShellUser | null
  selectedQuoteId?: string | null
  onNavigate: (to: string) => void
  onSignOut: () => void
}) {
  const activeFilter = queryParams.get("status") ?? "all"
  const [items, setItems] = React.useState<QuoteItem[]>([])
  const [detail, setDetail] = React.useState<QuoteItem | null>(null)
  const [discordInviteUrl, setDiscordInviteUrl] = React.useState<string>("https://discord.gg/z9HHWfQ5Bm")
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [accepting, setAccepting] = React.useState(false)
  const [notice, setNotice] = React.useState<{ tone: "success" | "error"; text: string } | null>(null)

  const load = React.useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      if (selectedQuoteId) {
        const res = await apiJson<{ quote: QuoteItem; discordInviteUrl?: string }>(
          `/api/quotes/${encodeURIComponent(selectedQuoteId)}`
        )
        if (!res.ok) {
          setError(res.status === 404 ? "Quote not found." : "Could not load quote.")
          setDetail(null)
        } else {
          setDetail(res.data.quote)
          if (res.data.discordInviteUrl) setDiscordInviteUrl(res.data.discordInviteUrl)
        }
      } else {
        const qs = activeFilter !== "all" ? `&status=${encodeURIComponent(activeFilter)}` : ""
        const res = await apiJson<{ items: QuoteItem[]; discordInviteUrl?: string }>(`/api/quotes?limit=50${qs}`)
        if (!res.ok) {
          setError("Could not load quotes.")
          setItems([])
        } else {
          setItems(res.data.items ?? [])
          if (res.data.discordInviteUrl) setDiscordInviteUrl(res.data.discordInviteUrl)
        }
      }
    } catch {
      setError("Network error while loading quotes.")
    } finally {
      setLoading(false)
    }
  }, [selectedQuoteId, activeFilter])

  React.useEffect(() => {
    if (user) void load()
    else setLoading(false)
  }, [user, load])

  const handleAccept = async (quoteId: string) => {
    setAccepting(true)
    setNotice(null)
    try {
      const res = await apiJson<{ ok?: boolean; invoiceId?: string; error?: string }>(
        `/api/quotes/${encodeURIComponent(quoteId)}/accept`,
        { method: "POST" }
      )
      if (!res.ok || !res.data.invoiceId) {
        setNotice({ tone: "error", text: res.data?.error ?? "Could not accept quote." })
      } else {
        onNavigate(`/invoices/${encodeURIComponent(res.data.invoiceId)}`)
      }
    } finally {
      setAccepting(false)
    }
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <RouteLink to="/auth?returnTo=/dashboard/quotes" className="inline-flex h-11 items-center rounded-xl bg-primary px-6 text-sm font-semibold text-primary-foreground">
          Sign in to view quotes
        </RouteLink>
      </div>
    )
  }

  if (selectedQuoteId) {
    return (
      <DashboardShell
        pathname={pathname}
        user={user}
        title={detail?.quoteNumber ?? "Quote details"}
        subtitle={detail ? `${detail.title} · ${statusLabel(detail.status)}` : undefined}
        onSignOut={onSignOut}
      >
        <RouteLink to="/dashboard/quotes" className="mb-5 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden="true" />
          <span>Back to quotes</span>
        </RouteLink>

        {loading ? (
          <div className="h-56 animate-pulse rounded-2xl border border-border bg-card" />
        ) : error || !detail ? (
          <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-6 text-sm text-foreground">
            {error ?? "Quote not found."}
          </div>
        ) : (
          <div className="rounded-2xl border border-border bg-card p-6">
            {notice && (
              <div className={`mb-5 rounded-xl border p-3.5 text-sm ${notice.tone === "error" ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-success/35 bg-success/10 text-success"}`}>
                {notice.text}
              </div>
            )}
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
              <div>
                <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusPill(detail.status)}`}>
                  {statusLabel(detail.status)}
                </span>
                <h2 className="mt-2 text-xl font-semibold text-foreground">{detail.title}</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {detail.location} · Expires {formatDate(detail.expiresAt)}
                </p>
              </div>
              <div className="text-left sm:text-right">
                <p className="text-xs text-muted-foreground">Quoted total</p>
                <p className="mt-0.5 font-[family-name:var(--font-display)] text-3xl font-semibold text-foreground tabular-nums">
                  {formatINR(detail.totalPaise)}
                </p>
              </div>
            </div>

            {detail.description && (
              <p className="mt-4 text-sm text-muted-foreground">{detail.description}</p>
            )}

            <ul className="mt-5 divide-y divide-border/70 border-y border-border/70">
              {detail.lineItems.map((li, i) => (
                <li key={i} className="flex items-start justify-between gap-4 py-3 text-sm">
                  <div>
                    <p className="font-medium text-foreground">{li.description}</p>
                    {li.detail && <p className="text-xs text-muted-foreground">{li.detail}</p>}
                  </div>
                  <span className="shrink-0 font-mono text-foreground tabular-nums">{formatINR(li.amountPaise)}</span>
                </li>
              ))}
            </ul>

            <div className="mt-6 flex flex-wrap gap-3">
              {detail.canAccept && (
                <button
                  type="button"
                  disabled={accepting}
                  onClick={() => void handleAccept(detail.id)}
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:opacity-50"
                >
                  {accepting ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
                  <span>Accept quote &amp; create invoice</span>
                </button>
              )}
              {detail.convertedInvoiceId && (
                <RouteLink
                  to={`/invoices/${encodeURIComponent(detail.convertedInvoiceId)}`}
                  className="inline-flex h-10 items-center rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground"
                >
                  View issued invoice
                </RouteLink>
              )}
              {detail.kind === "estimate" && detail.status === "estimate" && (
                <RouteLink
                  to="/checkout"
                  className="inline-flex h-10 items-center rounded-xl border border-border bg-background px-4 text-sm font-medium text-foreground"
                >
                  Return to checkout
                </RouteLink>
              )}
            </div>
          </div>
        )}
      </DashboardShell>
    )
  }

  const filters = [
    { key: "all", label: "All" },
    { key: "pending", label: "Pending" },
    { key: "ready_for_review", label: "Ready for review" },
    { key: "estimate", label: "Estimates" },
    { key: "accepted", label: "Accepted" },
    { key: "expired", label: "Expired" },
  ]

  return (
    <DashboardShell
      pathname={pathname}
      user={user}
      title="Quotes"
      subtitle="Checkout estimates and staff-issued custom hosting quotes."
      onSignOut={onSignOut}
      actions={
        <a
          href={discordInviteUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-medium text-foreground hover:border-silver/45"
        >
          <DiscordIcon className="size-4 text-discord" />
          <span>Custom VPS / VDS inquiry</span>
          <ExternalLink className="size-3.5" aria-hidden="true" />
        </a>
      }
    >
      <div className="mb-5 flex flex-wrap gap-2">
        {filters.map((f) => (
          <RouteLink
            key={f.key}
            to={f.key === "all" ? "/dashboard/quotes" : `/dashboard/quotes?status=${f.key}`}
            className={`inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors ${
              activeFilter === f.key
                ? "border-silver/50 bg-accent text-foreground"
                : "border-border bg-card text-muted-foreground hover:text-foreground"
            }`}
          >
            {f.label}
          </RouteLink>
        ))}
      </div>

      {loading ? (
        <div className="space-y-3">
          {[0, 1].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-2xl border border-border bg-card" />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <AlertTriangle className="size-5 text-destructive" aria-hidden="true" />
            <p className="text-sm text-foreground">{error}</p>
          </div>
          <button type="button" onClick={() => void load()} className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 text-xs font-medium">
            <RefreshCw className="size-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-border bg-card p-10 text-center">
          <ReceiptText className="mx-auto size-8 text-silver/80" aria-hidden="true" />
          <h2 className="mt-3 text-lg font-semibold text-foreground">No quotes found</h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-muted-foreground">
            Self-service checkout estimates and custom VPS/VDS quotes issued by our team will appear here.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {items.map((q) => (
            <li key={q.id} className="rounded-2xl border border-border bg-card p-5 transition-colors hover:border-silver/40">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <RouteLink
                      to={`/dashboard/quotes/${encodeURIComponent(q.id)}`}
                      className="font-mono text-sm font-semibold text-foreground hover:underline"
                    >
                      {q.quoteNumber}
                    </RouteLink>
                    <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${statusPill(q.status)}`}>
                      {statusLabel(q.status)}
                    </span>
                  </div>
                  <p className="mt-1 text-sm font-medium text-foreground">{q.title}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {q.location} · Expires {formatDate(q.expiresAt)}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono text-base font-semibold text-foreground tabular-nums">
                    {formatINR(q.totalPaise)}
                  </span>
                  <RouteLink
                    to={`/dashboard/quotes/${encodeURIComponent(q.id)}`}
                    className="inline-flex h-9 items-center rounded-xl border border-border bg-background px-3.5 text-xs font-medium text-foreground"
                  >
                    {q.canAccept ? "Review" : "View"}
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
