import { AlertTriangle, ArrowLeft, FileText, ShieldCheck } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { RouteLink } from "../../router"

interface LegalDoc {
  slug: string
  title: string
  subtitle: string
  requiresLegalReview: boolean
  sections: Array<{ heading: string; body: string; bullets?: string[] }>
}

export function LegalCenterPage({ slug }: { slug?: string | null }) {
  const [docs, setDocs] = React.useState<LegalDoc[]>([])
  const [pendingDetails, setPendingDetails] = React.useState<string[]>([])
  const [reviewNotice, setReviewNotice] = React.useState("")
  const [loading, setLoading] = React.useState(true)

  React.useEffect(() => {
    let active = true
    void apiJson<{
      reviewNotice: string
      pendingBusinessDetails: string[]
      documents: LegalDoc[]
    }>("/api/public/legal").then((r) => {
      if (!active) return
      if (r.ok) {
        setDocs(r.data.documents ?? [])
        setPendingDetails(r.data.pendingBusinessDetails ?? [])
        setReviewNotice(r.data.reviewNotice ?? "")
      }
      setLoading(false)
    })
    return () => { active = false }
  }, [])

  const activeDoc = slug ? docs.find((d) => d.slug === slug) : null

  return (
    <div className="mx-auto max-w-5xl px-4 py-12 space-y-6">
      <div className="space-y-2">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-silver">
          <ShieldCheck className="size-3.5" /> Legal Center
        </span>
        <h1 className="text-3xl font-semibold tracking-tight text-foreground">
          {activeDoc ? activeDoc.title : "Policies & Legal Documentation"}
        </h1>
        <p className="text-sm text-muted-foreground">
          {activeDoc ? activeDoc.subtitle : "Centralized hosting terms, Indian compliance references, SLA framework, and acceptable use rules."}
        </p>
      </div>

      <div className="flex items-start gap-2.5 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-xs text-warning">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
        <span>
          {reviewNotice || "Draft legal templates pending Owner confirmation and review by a qualified legal professional before public launch. No unapproved business registration or GST details are published."}
        </span>
      </div>

      {loading ? (
        <div className="h-48 animate-pulse rounded-2xl border border-border bg-card" />
      ) : slug && activeDoc ? (
        <div className="space-y-5">
          <RouteLink to="/legal" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-3.5" /> Back to Legal Center
          </RouteLink>
          <article className="rounded-2xl border border-border bg-card p-6 sm:p-8 space-y-6">
            {activeDoc.sections.map((s, idx) => (
              <section key={idx} className="space-y-2">
                <h2 className="text-base font-semibold text-foreground">{s.heading}</h2>
                <p className="text-sm leading-relaxed text-foreground/85">{s.body}</p>
                {s.bullets && s.bullets.length > 0 && (
                  <ul className="list-disc space-y-1 pl-5 text-sm text-foreground/85">
                    {s.bullets.map((b, i) => <li key={i}>{b}</li>)}
                  </ul>
                )}
              </section>
            ))}
          </article>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[
              { to: "/terms", title: "Terms & Conditions", desc: "Account, hosting, billing, renewals, and liability terms." },
              { to: "/privacy", title: "Privacy Policy", desc: "Data collection, Discord OAuth, Cashfree, and DPDP rights." },
              { to: "/refund-policy", title: "Refund Policy", desc: "Refund eligibility, duplicates, failed provisions, and timelines." },
              { to: "/delivery-policy", title: "Service Delivery Policy", desc: "Digital activation, provisioning delays, and access details." },
              ...docs.map((d) => ({ to: `/${d.slug}`, title: d.title, desc: d.subtitle })),
            ].map((item) => (
              <RouteLink key={item.to} to={item.to} className="rounded-2xl border border-border bg-card p-5 transition-colors hover:border-silver/45 space-y-1.5">
                <FileText className="size-4 text-silver" />
                <h2 className="text-sm font-semibold text-foreground">{item.title}</h2>
                <p className="text-xs text-muted-foreground">{item.desc}</p>
              </RouteLink>
            ))}
          </div>

          {pendingDetails.length > 0 && (
            <div className="rounded-2xl border border-border bg-card p-6 space-y-3">
              <h2 className="text-sm font-semibold text-foreground">Business Details Pending Owner Approval</h2>
              <ul className="grid gap-1.5 text-xs text-muted-foreground sm:grid-cols-2 list-disc pl-5">
                {pendingDetails.map((item) => <li key={item}>{item}</li>)}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
