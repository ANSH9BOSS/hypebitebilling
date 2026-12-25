import { ArrowLeft, Award, BookOpen, Check, Copy, Gift, Search, ThumbsDown, ThumbsUp, Users } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { RouteLink } from "../../router"
import { DashboardShell, type DashboardShellUser } from "./dashboard-shell"

function inr(paise: unknown): string {
  const n = Number(paise ?? 0)
  return `₹${(n / 100).toLocaleString("en-IN", { minimumFractionDigits: n % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`
}

export function KnowledgeBasePage({ slug }: { slug?: string | null }) {
  const [categories, setCategories] = React.useState<Array<Record<string, unknown>>>([])
  const [articles, setArticles] = React.useState<Array<Record<string, unknown>>>([])
  const [activeCat, setActiveCat] = React.useState("")
  const [query, setQuery] = React.useState("")
  const [detail, setDetail] = React.useState<{ article: Record<string, unknown>; related: Array<Record<string, unknown>> } | null>(null)
  const [voted, setVoted] = React.useState<"yes" | "no" | null>(null)
  const [loading, setLoading] = React.useState(true)

  React.useEffect(() => {
    setLoading(true)
    setVoted(null)
    if (slug) {
      void apiJson<{ article: Record<string, unknown>; related: Array<Record<string, unknown>> }>(`/api/kb/${encodeURIComponent(slug)}`)
        .then((r) => { if (r.ok) setDetail(r.data); setLoading(false) })
    } else {
      setDetail(null)
      const params = new URLSearchParams()
      if (query.trim()) params.set("q", query.trim())
      if (activeCat) params.set("category", activeCat)
      void apiJson<{ categories: Array<Record<string, unknown>>; articles: Array<Record<string, unknown>> }>(`/api/kb?${params}`)
        .then((r) => { if (r.ok) { setCategories(r.data.categories ?? []); setArticles(r.data.articles ?? []) } setLoading(false) })
    }
  }, [slug, activeCat, query])

  const vote = async (helpful: boolean) => {
    if (!slug || voted) return
    await apiJson(`/api/kb/${encodeURIComponent(slug)}/vote`, { method: "POST", body: JSON.stringify({ helpful }) })
    setVoted(helpful ? "yes" : "no")
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-12 space-y-8">
      <div className="space-y-2">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-silver">
          <BookOpen className="size-3.5" /> Knowledge Base
        </span>
        <h1 className="text-3xl font-semibold tracking-tight text-foreground">HypeBite Help Center</h1>
        <p className="text-sm text-muted-foreground">Guides for Minecraft, Discord bots, Pterodactyl SSO, Cashfree billing, security, and troubleshooting.</p>
      </div>

      {slug ? (
        loading ? <div className="h-64 animate-pulse rounded-2xl border border-border bg-card" /> : !detail ? (
          <div className="rounded-2xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">Article not found.</div>
        ) : (
          <div className="space-y-6">
            <RouteLink to="/kb" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
              <ArrowLeft className="size-3.5" /> Back to Knowledge Base
            </RouteLink>
            <article className="rounded-2xl border border-border bg-card p-7 space-y-4">
              <span className="rounded-full border border-border px-2.5 py-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">
                {String(detail.article.category_slug)}
              </span>
              <h2 className="text-2xl font-semibold text-foreground">{String(detail.article.title)}</h2>
              <p className="text-sm text-muted-foreground">{String(detail.article.summary)}</p>
              <div className="whitespace-pre-wrap border-t border-border pt-4 text-sm leading-relaxed text-foreground/90 font-sans">
                {String(detail.article.content_md)}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-xs">
                <span className="text-muted-foreground">Was this article helpful?</span>
                <div className="flex gap-2">
                  <button type="button" disabled={Boolean(voted)} onClick={() => void vote(true)} className={`inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 ${voted === "yes" ? "border-success bg-success/10 text-success" : "border-border"}`}><ThumbsUp className="size-3.5" /> Yes</button>
                  <button type="button" disabled={Boolean(voted)} onClick={() => void vote(false)} className={`inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 ${voted === "no" ? "border-destructive bg-destructive/10 text-destructive" : "border-border"}`}><ThumbsDown className="size-3.5" /> No</button>
                </div>
              </div>
            </article>
            {detail.related.length > 0 && (
              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold text-foreground">Related articles</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  {detail.related.map((r) => (
                    <RouteLink key={String(r.slug)} to={`/kb/${encodeURIComponent(String(r.slug))}`} className="rounded-xl border border-border bg-card p-4 hover:border-silver/45">
                      <p className="text-sm font-semibold text-foreground">{String(r.title)}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{String(r.summary)}</p>
                    </RouteLink>
                  ))}
                </div>
              </div>
            )}
          </div>
        )
      ) : (
        <div className="space-y-6">
          <div className="relative max-w-xl">
            <Search className="pointer-events-none absolute left-3.5 top-3 size-4 text-muted-foreground" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search tutorials, errors, DNS, billing…"
              className="h-10 w-full rounded-xl border border-input bg-card pl-10 pr-4 text-sm text-foreground"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setActiveCat("")} className={`rounded-full border px-3 py-1 text-xs ${!activeCat ? "border-silver bg-accent text-foreground" : "border-border text-muted-foreground"}`}>All Categories</button>
            {categories.map((c) => (
              <button key={String(c.slug)} type="button" onClick={() => setActiveCat(String(c.slug))} className={`rounded-full border px-3 py-1 text-xs ${activeCat === c.slug ? "border-silver bg-accent text-foreground" : "border-border text-muted-foreground"}`}>
                {String(c.name)}
              </button>
            ))}
          </div>
          {loading ? <div className="h-48 animate-pulse rounded-2xl border border-border bg-card" /> : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {articles.map((a) => (
                <RouteLink key={String(a.slug)} to={`/kb/${encodeURIComponent(String(a.slug))}`} className="rounded-2xl border border-border bg-card p-5 transition-colors hover:border-silver/45 space-y-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{String(a.category_slug)}</span>
                  <h2 className="text-sm font-semibold text-foreground">{String(a.title)}</h2>
                  <p className="text-xs text-muted-foreground line-clamp-2">{String(a.summary)}</p>
                </RouteLink>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export function ReferralsView({
  pathname,
  user,
  onSignOut,
}: {
  pathname: string
  user: DashboardShellUser | null
  onSignOut: () => void
}) {
  const [data, setData] = React.useState<{
    settings: { enabled: boolean; rewards_approved: boolean; commission_pct: number; referred_discount_pct: number; min_purchase_paise: number; hold_days: number; milestones_json: Array<{ count: number; tier: string; bonusPaise: number }> }
    code: string
    shareUrl: string
    stats: { clicks: number; registrations: number; payingReferrals: number; pendingPaise: number; approvedPaise: number; lifetimePaise: number }
    commissions: Array<Record<string, unknown>>
  } | null>(null)
  const [copied, setCopied] = React.useState(false)

  React.useEffect(() => {
    if (!user) return
    void apiJson<NonNullable<typeof data>>("/api/referrals/me").then((r) => { if (r.ok) setData(r.data) })
  }, [user])

  if (!user) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <RouteLink to="/auth?returnTo=/dashboard/referrals" className="inline-flex h-11 items-center rounded-xl bg-primary px-6 text-sm font-semibold text-primary-foreground">
          Sign in to view Referrals
        </RouteLink>
      </div>
    )
  }

  return (
    <DashboardShell pathname={pathname} user={user} title="Referrals" subtitle="Share HypeBite, track clicks & signups, and earn wallet rewards once approved." onSignOut={onSignOut}>
      {!data ? <div className="h-48 animate-pulse rounded-2xl border border-border bg-card" /> : (
        <div className="space-y-5">
          {(!data.settings.enabled || !data.settings.rewards_approved) && (
            <div className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-xs text-warning">
              Referral rewards are currently disabled pending Owner approval. Your code and link are ready to share for tracking.
            </div>
          )}

          <div className="rounded-2xl border border-border bg-card p-6 space-y-3">
            <div className="flex items-center gap-2 text-xs text-muted-foreground"><Gift className="size-4 text-silver" /> Your Referral Link</div>
            <div className="flex flex-wrap gap-2">
              <input readOnly value={data.shareUrl} className="h-10 min-w-[260px] flex-1 rounded-xl border border-input bg-background px-3 font-mono text-xs text-foreground" />
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(data.shareUrl)
                  setCopied(true)
                  setTimeout(() => setCopied(false), 1600)
                }}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground"
              >
                {copied ? <><Check className="size-3.5" /> Copied</> : <><Copy className="size-3.5" /> Copy Link</>}
              </button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Code: <strong className="font-mono text-foreground">{data.code}</strong> · Proposed terms: {data.settings.commission_pct}% referrer commission, {data.settings.referred_discount_pct}% friend discount, min {inr(data.settings.min_purchase_paise)}, {data.settings.hold_days}-day hold.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["Clicks", String(data.stats.clicks)],
              ["Registrations", String(data.stats.registrations)],
              ["Paying Referrals", String(data.stats.payingReferrals)],
              ["Lifetime Earnings", inr(data.stats.lifetimePaise)],
            ].map(([label, val]) => (
              <div key={label} className="rounded-2xl border border-border bg-card p-4">
                <p className="text-[11px] text-muted-foreground">{label}</p>
                <p className="mt-1 text-2xl font-semibold text-foreground">{val}</p>
              </div>
            ))}
          </div>

          <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-sm font-semibold text-foreground flex items-center gap-2"><Award className="size-4" /> Milestones</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 text-xs">
              {(data.settings.milestones_json ?? []).map((m) => {
                const pct = Math.min(100, Math.round((data.stats.payingReferrals / Math.max(1, m.count)) * 100))
                return (
                  <div key={m.tier} className="rounded-xl border border-border bg-background p-3 space-y-1.5">
                    <div className="flex justify-between font-semibold"><span>{m.tier}</span><span>{inr(m.bonusPaise)}</span></div>
                    <p className="text-[11px] text-muted-foreground">{data.stats.payingReferrals} / {m.count} paying</p>
                    <div className="h-1.5 rounded-full bg-surface-subtle overflow-hidden"><div className="h-full bg-silver transition-all" style={{ width: `${pct}%` }} /></div>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-card p-5 space-y-2 text-xs">
            <h2 className="text-sm font-semibold text-foreground flex items-center gap-2"><Users className="size-4" /> Commission History ({data.commissions.length})</h2>
            {data.commissions.length === 0 ? <p className="py-4 text-muted-foreground">No referral commissions yet.</p> : data.commissions.map((c) => (
              <div key={String(c.id)} className="flex justify-between rounded-xl border border-border bg-background px-3.5 py-2.5">
                <span className="font-mono">{String(c.status)}</span>
                <span className="font-mono font-semibold">{inr(c.commission_paise)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </DashboardShell>
  )
}
