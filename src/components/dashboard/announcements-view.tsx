import { AlertTriangle, ArrowLeft, ExternalLink, Megaphone, RefreshCw } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { RouteLink } from "../../router"
import { DashboardShell, type DashboardShellUser } from "./dashboard-shell"

interface Announcement {
  id: string
  slug: string
  title: string
  summary: string
  body: string
  category: string
  publishedAt: string | null
}

function formatDate(iso: string | null): string {
  if (!iso) return "—"
  try {
    return new Intl.DateTimeFormat("en-IN", { dateStyle: "long" }).format(new Date(iso))
  } catch {
    return iso
  }
}

export function AnnouncementsView({
  pathname,
  user,
  selectedSlug,
  onSignOut,
}: {
  pathname: string
  user: DashboardShellUser | null
  selectedSlug?: string | null
  onSignOut: () => void
}) {
  const [items, setItems] = React.useState<Announcement[]>([])
  const [detail, setDetail] = React.useState<Announcement | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)

  const load = React.useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      if (selectedSlug) {
        const res = await apiJson<Announcement>(`/api/announcements/${encodeURIComponent(selectedSlug)}`)
        if (!res.ok) {
          setError(res.status === 404 ? "Announcement not found." : "Could not load announcement.")
          setDetail(null)
        } else {
          setDetail(res.data)
        }
      } else {
        const res = await apiJson<{ items: Announcement[] }>("/api/announcements?limit=30")
        if (!res.ok) {
          setError("Could not load announcements.")
          setItems([])
        } else {
          setItems(res.data.items ?? [])
        }
      }
    } catch {
      setError("Network error while loading announcements.")
    } finally {
      setLoading(false)
    }
  }, [selectedSlug])

  React.useEffect(() => {
    void load()
  }, [load])

  const statusLink = (
    <a
      href="https://status.hypebite.host"
      target="_blank"
      rel="noreferrer"
      className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-medium text-foreground hover:border-silver/45"
    >
      <span>Live status</span>
      <ExternalLink className="size-3.5" aria-hidden="true" />
    </a>
  )

  if (selectedSlug) {
    return (
      <DashboardShell
        pathname={pathname}
        user={user}
        title={detail?.title ?? "Announcement"}
        subtitle={detail ? `${detail.category} · ${formatDate(detail.publishedAt)}` : undefined}
        onSignOut={onSignOut}
        actions={statusLink}
      >
        <RouteLink to="/dashboard/announcements" className="mb-5 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden="true" />
          <span>All announcements</span>
        </RouteLink>
        {loading ? (
          <div className="h-48 animate-pulse rounded-2xl border border-border bg-card" />
        ) : error || !detail ? (
          <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-6 text-sm text-foreground">
            {error ?? "Announcement not found."}
          </div>
        ) : (
          <article className="rounded-2xl border border-border bg-card p-6 sm:p-8">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-silver/80">{detail.category}</p>
            <h2 className="mt-2 text-2xl font-semibold text-foreground">{detail.title}</h2>
            <p className="mt-1 text-xs text-muted-foreground">Published {formatDate(detail.publishedAt)}</p>
            <p className="mt-6 whitespace-pre-wrap text-sm leading-relaxed text-foreground">{detail.body}</p>
          </article>
        )}
      </DashboardShell>
    )
  }

  return (
    <DashboardShell
      pathname={pathname}
      user={user}
      title="Announcements"
      subtitle="Published HypeBite maintenance notices and platform updates."
      onSignOut={onSignOut}
      actions={statusLink}
    >
      {loading ? (
        <div className="space-y-3">
          {[0, 1].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-2xl border border-border bg-card" />
          ))}
        </div>
      ) : error ? (
        <div className="flex items-center justify-between gap-4 rounded-2xl border border-destructive/40 bg-destructive/10 p-6">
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
          <Megaphone className="mx-auto size-8 text-silver/80" aria-hidden="true" />
          <h2 className="mt-3 text-lg font-semibold text-foreground">No announcements published</h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-muted-foreground">
            For real-time uptime and incident tracking, check{" "}
            <a href="https://status.hypebite.host" target="_blank" rel="noreferrer" className="text-foreground underline underline-offset-2">
              status.hypebite.host
            </a>
            .
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {items.map((a) => (
            <li key={a.id} className="rounded-2xl border border-border bg-card p-5 transition-colors hover:border-silver/40">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="rounded-full border border-border bg-surface-subtle px-2.5 py-0.5 uppercase tracking-[0.08em]">
                  {a.category}
                </span>
                <span>{formatDate(a.publishedAt)}</span>
              </div>
              <RouteLink
                to={`/dashboard/announcements/${encodeURIComponent(a.slug)}`}
                className="mt-2 block text-base font-semibold text-foreground hover:underline"
              >
                {a.title}
              </RouteLink>
              <p className="mt-1 text-sm text-muted-foreground">{a.summary}</p>
            </li>
          ))}
        </ul>
      )}
    </DashboardShell>
  )
}
