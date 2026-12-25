import { ArrowLeft, ArrowRight, Bell, Check, Copy, Sparkles, Tag } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { usePublicLive } from "../../hooks/use-public-live"
import { RouteLink, useRouter } from "../../router"

export interface PublicAnnouncement {
  id: string
  slug: string
  title: string
  summary: string
  body: string
  category: string
  announcement_type: string
  priority: number
  pinned: boolean
  cta_label: string | null
  cta_href: string | null
  expires_at: string | null
  published_at: string | null
  show_countdown: boolean
  coupon_code: string | null
  coupon?: {
    code: string
    discountType: string
    discountValue: number
    minOrderPaise: number
    validUntil: string | null
  } | null
}

function fmtDate(iso: string | null): string {
  if (!iso) return ""
  try { return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(new Date(iso)) } catch { return iso }
}

function fmtCountdown(iso: string | null): string | null {
  if (!iso) return null
  const diff = new Date(iso).getTime() - Date.now()
  if (diff <= 0) return "Expired"
  const d = Math.floor(diff / 86400e3)
  const h = Math.floor((diff % 86400e3) / 3600e3)
  return d > 0 ? `${d}d ${h}h left` : `${h}h left`
}

function fmtDiscount(coupon: NonNullable<PublicAnnouncement["coupon"]>): string {
  return coupon.discountType === "fixed_inr"
    ? `₹${Math.round(coupon.discountValue / 100)} OFF`
    : `${coupon.discountValue}% OFF`
}

export function HomepageAnnouncementsSection() {
  const [items, setItems] = React.useState<PublicAnnouncement[]>([])
  const [copied, setCopied] = React.useState<string | null>(null)
  const { navigate } = useRouter()

  const loadAnns = React.useCallback(() => {
    void apiJson<{ items: PublicAnnouncement[] }>("/api/public/announcements").then((r) => {
      if (r.ok && Array.isArray(r.data.items)) setItems(r.data.items.slice(0, 6))
    })
  }, [])
  React.useEffect(() => {
    loadAnns()
  }, [loadAnns])
  usePublicLive(["announcements"], loadAnns)

  // Prompt requirement: hide empty sections automatically!
  if (items.length === 0) return null

  return (
    <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8" aria-labelledby="hb-home-announcements">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-t border-border pt-12">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-silver">Updates &amp; Offers</p>
          <h2 id="hb-home-announcements" className="mt-1 font-[family-name:var(--font-display)] text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            Latest from HypeBite
          </h2>
        </div>
        <div className="flex gap-3 text-sm">
          <RouteLink to="/offers" className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">
            <Tag className="size-3.5" aria-hidden="true" /> Offers
          </RouteLink>
          <RouteLink to="/announcements" className="inline-flex items-center gap-1 font-medium text-foreground hover:underline">
            View all <ArrowRight className="size-3.5" aria-hidden="true" />
          </RouteLink>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {items.map((a) => {
          const countdown = a.show_countdown ? fmtCountdown(a.expires_at) : null
          return (
            <article key={a.id} className="flex flex-col rounded-2xl border border-border bg-card p-5 transition-colors hover:border-silver/45">
              <div className="flex items-center justify-between gap-2 text-[11px] uppercase tracking-wider text-muted-foreground">
                <span>{a.category}</span>
                {countdown && <span className="font-mono text-warning">{countdown}</span>}
              </div>
              <h3 className="mt-2.5 text-base font-semibold text-foreground">{a.title}</h3>
              <p className="mt-1.5 flex-1 text-xs leading-relaxed text-muted-foreground">{a.summary}</p>
              {a.coupon && (
                <div className="mt-4 flex items-center justify-between gap-2 rounded-xl border border-border bg-surface-subtle px-3 py-2 text-xs">
                  <span className="font-mono font-semibold text-foreground">{a.coupon.code} · {fmtDiscount(a.coupon)}</span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(a.coupon!.code)
                      setCopied(a.coupon!.code)
                      window.setTimeout(() => setCopied(null), 1500)
                    }}
                    aria-label="Copy coupon code"
                    className="text-muted-foreground hover:text-foreground"
                  >
                    {copied === a.coupon.code ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
                  </button>
                </div>
              )}
              <div className="mt-4 flex items-center justify-between gap-2 pt-2 text-xs">
                <RouteLink to={`/announcements/${encodeURIComponent(a.slug)}`} className="font-medium text-foreground hover:underline">
                  View details
                </RouteLink>
                {a.coupon && (
                  <button
                    type="button"
                    onClick={() => {
                      try { window.sessionStorage.setItem("hb_pending_coupon", a.coupon!.code) } catch {}
                      navigate(a.cta_href || "/minecraft/budget")
                    }}
                    className="rounded-lg bg-primary px-2.5 py-1 font-semibold text-primary-foreground"
                  >
                    Redeem
                  </button>
                )}
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}

export function AnnouncementsPublicPage({ slug, offersOnly }: { slug?: string | null; offersOnly?: boolean }) {
  const [items, setItems] = React.useState<PublicAnnouncement[]>([])
  const [detail, setDetail] = React.useState<PublicAnnouncement | null>(null)
  const [filter, setFilter] = React.useState("all")
  const [loading, setLoading] = React.useState(true)
  const { navigate } = useRouter()

  React.useEffect(() => {
    setLoading(true)
    if (slug) {
      void apiJson<{ announcement: PublicAnnouncement }>(`/api/public/announcements/${encodeURIComponent(slug)}`).then((r) => {
        if (r.ok) setDetail(r.data.announcement)
        setLoading(false)
      })
    } else if (offersOnly) {
      void apiJson<{ items: Array<Record<string, unknown>> }>("/api/public/offers").then((r) => {
        if (r.ok) {
          setItems(
            (r.data.items ?? []).map((o, i) => ({
              id: String(o.id ?? `offer-${i}`),
              slug: String(o.slug ?? ""),
              title: String(o.title ?? `${o.code} Offer`),
              summary: String(o.summary ?? "Active promotional discount."),
              body: String(o.summary ?? ""),
              category: "offer",
              announcement_type: "coupon",
              priority: 0,
              pinned: false,
              cta_label: String(o.cta_label ?? "Redeem Offer"),
              cta_href: String(o.cta_href ?? "/minecraft/budget"),
              expires_at: o.valid_until ? String(o.valid_until) : null,
              published_at: null,
              show_countdown: Boolean(o.valid_until),
              coupon_code: String(o.code ?? ""),
              coupon: {
                code: String(o.code ?? ""),
                discountType: String(o.discount_type ?? "percent"),
                discountValue: Number(o.discount_value ?? 0),
                minOrderPaise: Number(o.min_order_paise ?? 0),
                validUntil: o.valid_until ? String(o.valid_until) : null,
              },
            }))
          )
        }
        setLoading(false)
      })
    } else {
      void apiJson<{ items: PublicAnnouncement[] }>("/api/public/announcements").then((r) => {
        if (r.ok) setItems(r.data.items ?? [])
        setLoading(false)
      })
    }
  }, [slug, offersOnly])

  if (slug) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6">
        <RouteLink to="/announcements" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> All announcements
        </RouteLink>
        {loading ? (
          <div className="mt-6 h-56 animate-pulse rounded-2xl border border-border bg-card" />
        ) : !detail ? (
          <div className="mt-6 rounded-2xl border border-border bg-card p-10 text-center text-sm text-muted-foreground">Announcement not found or expired.</div>
        ) : (
          <article className="mt-6 rounded-2xl border border-border bg-card p-8">
            <p className="text-xs uppercase tracking-wider text-muted-foreground">{detail.category} · {fmtDate(detail.published_at)}</p>
            <h1 className="mt-2 text-2xl font-semibold text-foreground sm:text-3xl">{detail.title}</h1>
            <p className="mt-3 text-sm text-muted-foreground">{detail.summary}</p>
            <div className="mt-6 whitespace-pre-wrap border-t border-border pt-6 text-sm leading-relaxed text-foreground">{detail.body}</div>
            {detail.coupon && (
              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-silver/35 bg-surface-subtle p-4">
                <div>
                  <p className="text-xs text-muted-foreground">Active Coupon</p>
                  <p className="font-mono text-base font-semibold text-foreground">{detail.coupon.code} — {fmtDiscount(detail.coupon)}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    try { window.sessionStorage.setItem("hb_pending_coupon", detail.coupon!.code) } catch {}
                    navigate(detail.cta_href || "/minecraft/budget")
                  }}
                  className="h-10 rounded-xl bg-primary px-5 text-xs font-semibold text-primary-foreground"
                >
                  Redeem offer
                </button>
              </div>
            )}
          </article>
        )}
      </div>
    )
  }

  const visible = filter === "all" ? items : items.filter((a) => a.category === filter)

  return (
    <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 lg:px-8">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-silver">
            {offersOnly ? <Sparkles className="size-3.5" /> : <Bell className="size-3.5" />}
            <span>{offersOnly ? "Promotions" : "HypeBite Updates"}</span>
          </p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight text-foreground">
            {offersOnly ? "Active Hosting Offers" : "Announcements"}
          </h1>
        </div>
        {!offersOnly && (
          <div className="flex flex-wrap gap-1.5">
            {["all", "update", "maintenance", "offer", "incident"].map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setFilter(c)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium capitalize ${filter === c ? "border-silver/50 bg-accent text-foreground" : "border-border text-muted-foreground"}`}
              >
                {c}
              </button>
            ))}
          </div>
        )}
      </div>

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => <div key={i} className="h-44 animate-pulse rounded-2xl border border-border bg-card" />)}
        </div>
      ) : visible.length === 0 ? (
        <div className="rounded-2xl border border-border bg-card p-12 text-center text-sm text-muted-foreground">
          {offersOnly ? "No public promotional offers are active right now." : "No active announcements published yet."}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {visible.map((a) => (
            <article key={a.id} className="flex flex-col rounded-2xl border border-border bg-card p-6">
              <div className="flex justify-between text-[11px] uppercase tracking-wider text-muted-foreground">
                <span>{a.category}</span>
                <span>{a.expires_at ? fmtCountdown(a.expires_at) : fmtDate(a.published_at)}</span>
              </div>
              <h2 className="mt-2 text-lg font-semibold text-foreground">{a.title}</h2>
              <p className="mt-1.5 flex-1 text-xs leading-relaxed text-muted-foreground">{a.summary}</p>
              <div className="mt-5 flex items-center justify-between gap-2 text-xs">
                {a.slug ? (
                  <RouteLink to={`/announcements/${encodeURIComponent(a.slug)}`} className="font-medium text-foreground hover:underline">
                    Details
                  </RouteLink>
                ) : <span />}
                {a.coupon && (
                  <button
                    type="button"
                    onClick={() => {
                      try { window.sessionStorage.setItem("hb_pending_coupon", a.coupon!.code) } catch {}
                      navigate(a.cta_href || "/minecraft/budget")
                    }}
                    className="rounded-lg bg-primary px-3 py-1.5 font-semibold text-primary-foreground"
                  >
                    {a.coupon.code} · {fmtDiscount(a.coupon)}
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  )
}
