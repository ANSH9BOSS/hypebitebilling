import { ArrowLeft, FileText, Mail, Printer } from "lucide-react"
import * as React from "react"
import { usePublicLive } from "../../hooks/use-public-live"
import { apiJson } from "../../lib/auth-client"
import { RouteLink } from "../../router"

export interface PublicPolicySection {
  id: string
  heading: string
  body: string
  bullets?: string[]
  callout?: string
}

export interface PublicPolicyPageData {
  slug: string
  title: string
  subtitle: string
  metaDescription: string
  sections: PublicPolicySection[]
  version: number
  publishedAt: string | null
  updatedAt: string | null
}

const POLICY_LINKS = [
  { slug: "contact", label: "Contact Us", to: "/contact" },
  { slug: "terms", label: "Terms & Conditions", to: "/terms" },
  { slug: "refund-policy", label: "Refunds & Cancellations", to: "/refund-policy" },
  { slug: "privacy", label: "Privacy Policy", to: "/privacy" },
  { slug: "delivery-policy", label: "Service Delivery Policy", to: "/delivery-policy" },
]

function formatPolicyDate(iso: string | null): string | null {
  if (!iso) return null
  try {
    return new Intl.DateTimeFormat("en-IN", { dateStyle: "long" }).format(new Date(iso))
  } catch {
    return null
  }
}

export function PolicyPage({ slug }: { slug: string }) {
  const [page, setPage] = React.useState<PublicPolicyPageData | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)

  const load = React.useCallback(async () => {
    setError(null)
    const res = await apiJson<{ page: PublicPolicyPageData }>(`/api/public/policies/${encodeURIComponent(slug)}`)
    if (res.ok && res.data.page) {
      setPage(res.data.page)
      document.title = `${res.data.page.title} — HypeBite Hosting`
    } else {
      setError("We could not load this policy page right now. Please try again shortly.")
    }
    setLoading(false)
  }, [slug])

  React.useEffect(() => {
    setLoading(true)
    void load()
  }, [load])

  usePublicLive(["policies"], () => {
    void load()
  })

  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <RouteLink
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          Back to HypeBite Hosting
        </RouteLink>
        <div className="flex items-center gap-2 print:hidden">
          <RouteLink
            to="/pricing"
            className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-silver/50"
          >
            View INR Pricing
          </RouteLink>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <Printer className="size-3.5" aria-hidden="true" />
            Print
          </button>
        </div>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-border bg-card p-8 text-sm text-muted-foreground">
          Loading policy document…
        </div>
      ) : error || !page ? (
        <div className="rounded-2xl border border-destructive/35 bg-card p-8 space-y-3">
          <h1 className="text-xl font-semibold text-foreground">Policy unavailable</h1>
          <p className="text-sm text-muted-foreground">{error ?? "Document not found."}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground"
          >
            Retry
          </button>
        </div>
      ) : (
        <div className="grid gap-8 lg:grid-cols-12">
          {/* Left sticky policy navigation & contents */}
          <aside className="space-y-6 lg:col-span-4 xl:col-span-3 print:hidden">
            <div className="rounded-2xl border border-border bg-card p-5 lg:sticky lg:top-24 space-y-6">
              <div>
                <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-silver">
                  <FileText className="size-3.5" aria-hidden="true" />
                  Legal &amp; Policies
                </p>
                <nav aria-label="Policy documents" className="mt-3 flex flex-col gap-1">
                  {POLICY_LINKS.map((item) => {
                    const active = item.slug === slug
                    return (
                      <RouteLink
                        key={item.slug}
                        to={item.to}
                        className={`rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                          active
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:bg-accent hover:text-foreground"
                        }`}
                      >
                        {item.label}
                      </RouteLink>
                    )
                  })}
                </nav>
              </div>

              {page.sections.length > 0 && (
                <div className="border-t border-border pt-4">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    On This Page
                  </p>
                  <ul className="mt-2.5 space-y-1.5 text-xs">
                    {page.sections.map((sec) => (
                      <li key={sec.id}>
                        <a
                          href={`#${sec.id}`}
                          className="block leading-snug text-muted-foreground transition-colors hover:text-foreground"
                        >
                          {sec.heading}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="border-t border-border pt-4 text-xs text-muted-foreground">
                <p className="font-medium text-foreground">Need clarification?</p>
                <a
                  href="mailto:billing@hypebite.host"
                  className="mt-1 inline-flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground hover:text-foreground"
                >
                  <Mail className="size-3" aria-hidden="true" />
                  billing@hypebite.host
                </a>
              </div>
            </div>
          </aside>

          {/* Main policy document */}
          <article className="lg:col-span-8 xl:col-span-9 rounded-2xl border border-border bg-card p-6 sm:p-10">
            <header className="border-b border-border pb-6">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-silver">
                HypeBite Hosting
              </p>
              <h1 className="mt-2 font-[family-name:var(--font-display)] text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
                {page.title}
              </h1>
              {page.subtitle && (
                <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground">
                  {page.subtitle}
                </p>
              )}
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                {formatPolicyDate(page.updatedAt ?? page.publishedAt) && (
                  <span>Last updated: {formatPolicyDate(page.updatedAt ?? page.publishedAt)}</span>
                )}
                <span>Version {page.version}</span>
                <span>Currency: INR (₹)</span>
              </div>
            </header>

            <div className="mt-8 space-y-8">
              {page.sections.map((sec) => (
                <section key={sec.id} id={sec.id} className="scroll-mt-24 space-y-3">
                  <h2 className="text-lg font-semibold tracking-tight text-foreground">
                    {sec.heading}
                  </h2>
                  <p className="text-sm leading-7 text-foreground/85 whitespace-pre-line">
                    {sec.body}
                  </p>
                  {Array.isArray(sec.bullets) && sec.bullets.length > 0 && (
                    <ul className="space-y-2 pl-5 text-sm leading-6 text-muted-foreground list-disc">
                      {sec.bullets.map((bullet, idx) => (
                        <li key={idx}>{bullet}</li>
                      ))}
                    </ul>
                  )}
                  {sec.callout && (
                    <div className="rounded-xl border border-border bg-surface-subtle px-4 py-3 text-xs leading-relaxed text-foreground/90">
                      {sec.callout}
                    </div>
                  )}
                </section>
              ))}
            </div>

            <footer className="mt-10 border-t border-border pt-6 flex flex-wrap items-center justify-between gap-4 text-xs text-muted-foreground">
              <span>© {new Date().getFullYear()} HypeBite Hosting</span>
              <RouteLink to="/contact" className="font-medium text-foreground hover:underline">
                Contact HypeBite Hosting →
              </RouteLink>
            </footer>
          </article>
        </div>
      )}
    </div>
  )
}
