import { ArrowLeft, Award, BookOpen, Check, Copy, Gift, Search, ThumbsDown, ThumbsUp, Users } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { useDebouncedValue } from "../../hooks/use-debounced-value"
import { PaginationBar } from "../ui/pagination-bar"
import { RouteLink } from "../../router"
import { DashboardShell, type DashboardShellUser } from "./dashboard-shell"

function inr(paise: unknown): string {
  const n = Number(paise ?? 0)
  return `₹${(n / 100).toLocaleString("en-IN", { minimumFractionDigits: n % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`
}

function renderInlineMd(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = []
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g
  let last = 0
  let m: RegExpExecArray | null
  let k = 0
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index))
    const tok = m[0]
    if (tok.startsWith("**") && tok.endsWith("**")) {
      nodes.push(<strong key={k++} className="font-semibold text-foreground">{tok.slice(2, -2)}</strong>)
    } else if (tok.startsWith("`") && tok.endsWith("`")) {
      nodes.push(<code key={k++} className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[12px] text-foreground">{tok.slice(1, -1)}</code>)
    }
    last = re.lastIndex
  }
  if (last < text.length) nodes.push(text.slice(last))
  return nodes
}

function KbMarkdownBody({ content }: { content: string }) {
  const blocks: React.ReactNode[] = []
  const parts = content.replace(/\r\n/g, "\n").split(/(```[\s\S]*?```)/g)
  let key = 0
  for (const part of parts) {
    if (part.startsWith("```") && part.endsWith("```")) {
      const code = part.slice(3, -3).replace(/^[a-zA-Z0-9_-]*\n/, "")
      blocks.push(
        <pre key={key++} className="overflow-x-auto rounded-xl border border-border bg-background p-3.5 font-mono text-xs text-foreground">
          <code>{code.trimEnd()}</code>
        </pre>
      )
      continue
    }
    const paragraphs = part.split(/\n{2,}/)
    for (const para of paragraphs) {
      const trimmed = para.trim()
      if (!trimmed) continue
      const lines = trimmed.split("\n")
      if (lines.length === 1 && lines[0].startsWith("## ")) {
        blocks.push(<h3 key={key++} className="pt-2 text-base font-semibold text-foreground">{renderInlineMd(lines[0].slice(3))}</h3>)
      } else if (lines.every((l) => l.startsWith("- "))) {
        blocks.push(
          <ul key={key++} className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-foreground/90">
            {lines.map((l, i) => <li key={i}>{renderInlineMd(l.slice(2))}</li>)}
          </ul>
        )
      } else if (lines.every((l) => /^\d+\.\s/.test(l))) {
        blocks.push(
          <ol key={key++} className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-foreground/90">
            {lines.map((l, i) => <li key={i}>{renderInlineMd(l.replace(/^\d+\.\s/, ""))}</li>)}
          </ol>
        )
      } else {
        blocks.push(
          <div key={key++} className="space-y-1.5 text-sm leading-relaxed text-foreground/90">
            {lines.map((l, i) => (
              <p key={i}>{l.startsWith("## ") ? <strong className="text-base font-semibold text-foreground">{renderInlineMd(l.slice(3))}</strong> : renderInlineMd(l)}</p>
            ))}
          </div>
        )
      }
    }
  }
  return <div className="space-y-3 border-t border-border pt-4">{blocks}</div>
}

export function KnowledgeBasePage({ slug }: { slug?: string | null }) {
  const [categories, setCategories] = React.useState<Array<Record<string, unknown>>>([])
  const [articles, setArticles] = React.useState<Array<Record<string, unknown>>>([])
  const [activeCat, setActiveCat] = React.useState("")
  const [query, setQuery] = React.useState("")
  const debouncedQuery = useDebouncedValue(query, 250)
  const [page, setPage] = React.useState(1)
  const [limit, setLimit] = React.useState(20)
  const [total, setTotal] = React.useState(0)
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
      const params = new URLSearchParams({ page: String(page), limit: String(limit) })
      if (debouncedQuery.trim()) params.set("q", debouncedQuery.trim())
      if (activeCat) params.set("category", activeCat)
      void apiJson<{ categories: Array<Record<string, unknown>>; articles: Array<Record<string, unknown>>; total?: number }>(`/api/kb?${params}`)
        .then((r) => {
          if (r.ok) {
            setCategories(r.data.categories ?? [])
            setArticles(r.data.articles ?? [])
            setTotal(Number(r.data.total ?? r.data.articles?.length ?? 0))
          }
          setLoading(false)
        })
    }
  }, [slug, activeCat, debouncedQuery, page, limit])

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
              <KbMarkdownBody content={String(detail.article.content_md)} />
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
              onChange={(e) => { setQuery(e.target.value); setPage(1) }}
              placeholder="Search tutorials, errors, DNS, billing…"
              className="h-10 w-full rounded-xl border border-input bg-card pl-10 pr-4 text-sm text-foreground"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => { setActiveCat(""); setPage(1) }} className={`rounded-full border px-3 py-1 text-xs ${!activeCat ? "border-silver bg-accent text-foreground" : "border-border text-muted-foreground"}`}>All Categories</button>
            {categories.map((c) => (
              <button key={String(c.slug)} type="button" onClick={() => { setActiveCat(String(c.slug)); setPage(1) }} className={`rounded-full border px-3 py-1 text-xs ${activeCat === c.slug ? "border-silver bg-accent text-foreground" : "border-border text-muted-foreground"}`}>
                {String(c.name)}
              </button>
            ))}
          </div>
          {loading ? <div className="h-48 animate-pulse rounded-2xl border border-border bg-card" /> : (
            <>
              {articles.length === 0 ? (
                <p className="rounded-2xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">No matching articles found.</p>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {articles.map((a) => (
                    <RouteLink key={String(a.slug)} to={`/kb/${encodeURIComponent(String(a.slug))}`} className="rounded-2xl border border-border bg-card p-5 transition-colors hover:border-silver/45 space-y-2">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{String(a.category_slug || "").replace(/-/g, " ")}</span>
                      <h2 className="text-sm font-semibold text-foreground">{String(a.title)}</h2>
                      <p className="text-xs text-muted-foreground line-clamp-2">{String(a.summary)}</p>
                    </RouteLink>
                  ))}
                </div>
              )}
              <PaginationBar
                page={page}
                limit={limit}
                total={total}
                onPageChange={setPage}
                onLimitChange={(next) => { setLimit(next); setPage(1) }}
              />
            </>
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
