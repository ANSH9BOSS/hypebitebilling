import { ArrowUpRight, CheckCircle2, ChevronDown, Mail, Send, ShieldCheck } from "lucide-react"
import * as React from "react"
import { usePublicLive } from "../../hooks/use-public-live"
import { apiJson } from "../../lib/auth-client"
import { RouteLink } from "../../router"
import { DiscordIcon } from "../brand"
import { CopyButton } from "../ui/motion-primitives"
import type { PublicPolicyPageData } from "./policy-page"

interface ContactMailboxItem {
  department: string
  label: string
  email: string
}

const DEFAULT_MAILBOXES: ContactMailboxItem[] = [
  { department: "general", label: "General Enquiries", email: "mail@hypebite.host" },
  { department: "support", label: "Technical Support", email: "support@hypebite.host" },
  { department: "billing", label: "Billing & Invoices", email: "billing@hypebite.host" },
  { department: "abuse", label: "Abuse Reports", email: "abuse@hypebite.host" },
  { department: "partnerships", label: "Partnerships", email: "partnerships@hypebite.host" },
]

export function ContactPage() {
  const [page, setPage] = React.useState<PublicPolicyPageData | null>(null)
  const [mailboxes, setMailboxes] = React.useState<ContactMailboxItem[]>(DEFAULT_MAILBOXES)
  const [discordUrl, setDiscordUrl] = React.useState("https://discord.gg/z9HHWfQ5Bm")

  const [challengeToken, setChallengeToken] = React.useState("")
  const [name, setName] = React.useState("")
  const [email, setEmail] = React.useState("")
  const [department, setDepartment] = React.useState<"general" | "support" | "billing" | "abuse" | "partnerships">("support")
  const [subject, setSubject] = React.useState("")
  const [message, setMessage] = React.useState("")
  const [honeypot, setHoneypot] = React.useState("")

  const [submitting, setSubmitting] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [submittedRef, setSubmittedRef] = React.useState<{ referenceId: string; departmentEmail: string } | null>(null)

  const loadMeta = React.useCallback(async () => {
    const res = await apiJson<{
      page: PublicPolicyPageData
      mailboxes?: ContactMailboxItem[]
      discordInviteUrl?: string
    }>("/api/public/policies/contact")
    if (res.ok && res.data.page) {
      setPage(res.data.page)
      document.title = `${res.data.page.title} — HypeBite Hosting`
      if (Array.isArray(res.data.mailboxes) && res.data.mailboxes.length) {
        setMailboxes(res.data.mailboxes)
      }
      if (res.data.discordInviteUrl) setDiscordUrl(res.data.discordInviteUrl)
    }
  }, [])

  const loadChallenge = React.useCallback(async () => {
    const res = await apiJson<{ challengeToken: string }>("/api/public/contact/challenge")
    if (res.ok && res.data.challengeToken) setChallengeToken(res.data.challengeToken)
  }, [])

  React.useEffect(() => {
    void loadMeta()
    void loadChallenge()
  }, [loadMeta, loadChallenge])

  usePublicLive(["policies"], () => {
    void loadMeta()
  })

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!challengeToken) {
      await loadChallenge()
    }
    setSubmitting(true)
    try {
      const res = await apiJson<{ ok: boolean; referenceId: string; departmentEmail: string; error?: string; code?: string }>(
        "/api/public/contact",
        {
          method: "POST",
          body: JSON.stringify({
            name: name.trim(),
            email: email.trim(),
            department,
            subject: subject.trim(),
            message: message.trim(),
            website: honeypot,
            challengeToken,
          }),
        }
      )
      if (!res.ok) {
        setError(res.data?.error ?? "Could not send your message. Please try again.")
        if (res.data?.code === "INVALID_CHALLENGE") void loadChallenge()
        return
      }
      setSubmittedRef({
        referenceId: res.data.referenceId,
        departmentEmail: res.data.departmentEmail,
      })
      setName("")
      setEmail("")
      setSubject("")
      setMessage("")
      setHoneypot("")
      void loadChallenge()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
      <header className="max-w-3xl">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-silver">
          HypeBite Hosting
        </p>
        <h1 className="mt-2 font-[family-name:var(--font-display)] text-3xl font-semibold tracking-tight text-foreground sm:text-5xl">
          {page?.title ?? "Contact Us"}
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground sm:text-base">
          {page?.subtitle ??
            "Reach our team for general enquiries, technical support, billing questions, or abuse reports."}
        </p>
      </header>

      <div className="mt-10 grid gap-8 lg:grid-cols-12">
        {/* Direct email & Discord channels */}
        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-2xl border border-border bg-card p-6 space-y-4">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Mail className="size-4 text-silver" aria-hidden="true" />
              Email Departments
            </h2>
            <ul className="divide-y divide-border">
              {mailboxes.map((box) => (
                <li key={box.email} className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-1">
                  <div className="min-w-0">
                    <span className="block text-xs font-medium text-foreground">{box.label}</span>
                    <a
                      href={`mailto:${box.email}`}
                      className="font-mono text-xs text-muted-foreground transition-colors hover:text-foreground break-all"
                    >
                      {box.email}
                    </a>
                  </div>
                  <CopyButton text={box.email} label="" copiedLabel="Copied" className="shrink-0 px-2" />
                </li>
              ))}
            </ul>
          </div>

          <a
            href={discordUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between gap-4 rounded-2xl border border-border bg-card p-6 transition-colors hover:border-silver/50"
          >
            <div className="flex items-center gap-3">
              <div className="flex size-10 items-center justify-center rounded-xl bg-surface-subtle text-foreground">
                <DiscordIcon className="size-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-foreground">Discord Support Community</p>
                <p className="text-xs text-muted-foreground">
                  Get community help and scope custom VPS/VDS orders.
                </p>
              </div>
            </div>
            <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          </a>

          <div className="rounded-2xl border border-border bg-card p-6 space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Policies &amp; Pricing
            </h2>
            <div className="flex flex-wrap gap-2 text-xs">
              <RouteLink to="/pricing" className="rounded-lg border border-border bg-surface-subtle px-3 py-1.5 hover:text-foreground text-muted-foreground">
                INR Pricing
              </RouteLink>
              <RouteLink to="/terms" className="rounded-lg border border-border bg-surface-subtle px-3 py-1.5 hover:text-foreground text-muted-foreground">
                Terms
              </RouteLink>
              <RouteLink to="/refund-policy" className="rounded-lg border border-border bg-surface-subtle px-3 py-1.5 hover:text-foreground text-muted-foreground">
                Refunds
              </RouteLink>
              <RouteLink to="/privacy" className="rounded-lg border border-border bg-surface-subtle px-3 py-1.5 hover:text-foreground text-muted-foreground">
                Privacy
              </RouteLink>
              <RouteLink to="/delivery-policy" className="rounded-lg border border-border bg-surface-subtle px-3 py-1.5 hover:text-foreground text-muted-foreground">
                Delivery
              </RouteLink>
            </div>
          </div>
        </div>

        {/* Contact Form */}
        <div className="lg:col-span-7">
          <div className="rounded-2xl border border-border bg-card p-6 sm:p-8">
            <h2 className="text-lg font-semibold text-foreground">Send us a message</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Include your invoice number or server name if your request is about an existing service.
            </p>

            {submittedRef ? (
              <div className="mt-6 rounded-xl border border-success/35 bg-success/10 p-5 space-y-2">
                <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <CheckCircle2 className="size-4 text-success" aria-hidden="true" />
                  Message received ({submittedRef.referenceId})
                </p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Your inquiry has been routed to{" "}
                  <span className="font-mono text-foreground">{submittedRef.departmentEmail}</span>.
                  Please keep reference{" "}
                  <span className="font-mono font-semibold text-foreground">{submittedRef.referenceId}</span>{" "}
                  for follow-ups.
                </p>
                <button
                  type="button"
                  onClick={() => setSubmittedRef(null)}
                  className="mt-2 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground"
                >
                  Send another message
                </button>
              </div>
            ) : (
              <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-4">
                {error && (
                  <div className="rounded-xl border border-destructive/35 bg-destructive/10 px-4 py-3 text-xs text-destructive" role="alert">
                    {error}
                  </div>
                )}

                {/* Honeypot field hidden from human users */}
                <div className="hidden" aria-hidden="true">
                  <label htmlFor="contact-website">Website</label>
                  <input
                    id="contact-website"
                    name="website"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={honeypot}
                    onChange={(e) => setHoneypot(e.target.value)}
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block space-y-1.5 text-xs">
                    <span className="font-medium text-foreground">Your name</span>
                    <input
                      required
                      minLength={2}
                      maxLength={120}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Full name"
                      className="h-10 w-full rounded-xl border border-border bg-background px-3.5 text-sm text-foreground focus:border-silver focus:outline-none"
                    />
                  </label>
                  <label className="block space-y-1.5 text-xs">
                    <span className="font-medium text-foreground">Email address</span>
                    <input
                      required
                      type="email"
                      maxLength={180}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="h-10 w-full rounded-xl border border-border bg-background px-3.5 text-sm text-foreground focus:border-silver focus:outline-none"
                    />
                  </label>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block space-y-1.5 text-xs">
                    <span className="font-medium text-foreground">Department</span>
                    <div className="relative">
                      <select
                        value={department}
                        onChange={(e) => setDepartment(e.target.value as typeof department)}
                        className="h-10 w-full appearance-none rounded-xl border border-border bg-background px-3.5 pr-9 text-sm text-foreground focus:border-silver focus:outline-none"
                      >
                        <option value="support">Technical Support</option>
                        <option value="billing">Billing &amp; Invoices</option>
                        <option value="general">General Enquiries</option>
                        <option value="abuse">Abuse Reports</option>
                        <option value="partnerships">Partnerships</option>
                      </select>
                      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                    </div>
                  </label>
                  <label className="block space-y-1.5 text-xs">
                    <span className="font-medium text-foreground">Subject</span>
                    <input
                      required
                      minLength={3}
                      maxLength={160}
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      placeholder="Brief topic"
                      className="h-10 w-full rounded-xl border border-border bg-background px-3.5 text-sm text-foreground focus:border-silver focus:outline-none"
                    />
                  </label>
                </div>

                <label className="block space-y-1.5 text-xs">
                  <span className="font-medium text-foreground">Message</span>
                  <textarea
                    required
                    minLength={15}
                    maxLength={4000}
                    rows={6}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Describe how we can help, including any relevant invoice number or server name."
                    className="w-full rounded-xl border border-border bg-background p-3.5 text-sm text-foreground focus:border-silver focus:outline-none"
                  />
                </label>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <p className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <ShieldCheck className="size-3.5 text-silver" aria-hidden="true" />
                    Protected by rate limiting and automated spam filtering.
                  </p>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
                  >
                    <Send className="size-3.5" aria-hidden="true" />
                    {submitting ? "Sending…" : "Send message"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
