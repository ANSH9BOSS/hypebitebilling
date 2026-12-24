import { Loader2, Lock, Megaphone, ReceiptText, RefreshCw, ShieldAlert } from "lucide-react"
import * as React from "react"
import { formatINR } from "../../catalog/pricing"
import { apiJson } from "../../lib/auth-client"
import { DashboardShell, type DashboardShellUser } from "./dashboard-shell"

export function StaffConsoleView({
  pathname,
  user,
  onSignOut,
}: {
  pathname: string
  user: DashboardShellUser | null
  onSignOut: () => void
}) {
  const [tab, setTab] = React.useState<"tickets" | "quotes" | "announcements">("tickets")
  const [tickets, setTickets] = React.useState<Array<{ id: string; ticketNumber: string; subject: string; customerEmail: string; status: string }>>([])
  const [quotes, setQuotes] = React.useState<Array<{ id: string; quoteNumber: string; title: string; customerEmail: string; status: string; totalPaise: number }>>([])
  const [announcements, setAnnouncements] = React.useState<Array<{ id: string; title: string; status: string; category: string; summary: string }>>([])
  const [error, setError] = React.useState<string | null>(null)
  const [notice, setNotice] = React.useState<string | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [busy, setBusy] = React.useState(false)

  // Staff ticket reply
  const [selectedTicketId, setSelectedTicketId] = React.useState<string | null>(null)
  const [replyText, setReplyText] = React.useState("")
  const [isInternalNote, setIsInternalNote] = React.useState(false)

  // New staff quote
  const [qEmail, setQEmail] = React.useState("")
  const [qTitle, setQTitle] = React.useState("")
  const [qDesc, setQDesc] = React.useState("")
  const [qAmountInr, setQAmountInr] = React.useState("")
  const [qPublish, setQPublish] = React.useState(true)

  // New announcement
  const [aTitle, setATitle] = React.useState("")
  const [aSummary, setASummary] = React.useState("")
  const [aBody, setABody] = React.useState("")
  const [aCategory, setACategory] = React.useState("update")
  const [aPublish, setAPublish] = React.useState(true)

  const loadAll = React.useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [tRes, qRes, aRes] = await Promise.all([
        apiJson<{ items: typeof tickets; error?: string }>("/api/staff/tickets"),
        apiJson<{ items: typeof quotes; error?: string }>("/api/staff/quotes"),
        apiJson<{ items: typeof announcements; error?: string }>("/api/staff/announcements"),
      ])
      if (!tRes.ok) {
        setError(tRes.data?.error ?? "Staff MFA access required.")
      } else {
        setTickets(tRes.data.items ?? [])
        setQuotes(qRes.ok ? qRes.data.items ?? [] : [])
        setAnnouncements(aRes.ok ? aRes.data.items ?? [] : [])
      }
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    void loadAll()
  }, [loadAll])

  const submitReply = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedTicketId || !replyText.trim()) return
    setBusy(true)
    setNotice(null)
    try {
      const res = await apiJson<{ ok?: boolean; error?: string }>(
        `/api/staff/tickets/${encodeURIComponent(selectedTicketId)}/replies`,
        {
          method: "POST",
          body: JSON.stringify({ body: replyText.trim(), isInternalNote }),
        }
      )
      if (!res.ok) setNotice(res.data?.error ?? "Could not post reply.")
      else {
        setReplyText("")
        setNotice(isInternalNote ? "Internal note saved (hidden from customer)." : "Reply sent and customer notified.")
        await loadAll()
      }
    } finally {
      setBusy(false)
    }
  }

  const createQuote = async (e: React.FormEvent) => {
    e.preventDefault()
    const inr = Number(qAmountInr)
    if (!Number.isFinite(inr) || inr <= 0) {
      setNotice("Enter a valid INR amount.")
      return
    }
    setBusy(true)
    setNotice(null)
    try {
      const res = await apiJson<{ error?: string }>("/api/staff/quotes", {
        method: "POST",
        body: JSON.stringify({
          userEmail: qEmail.trim(),
          title: qTitle.trim(),
          description: qDesc.trim(),
          lineItems: [{ description: qTitle.trim(), detail: qDesc.trim(), amountPaise: Math.round(inr * 100) }],
          publish: qPublish,
        }),
      })
      if (!res.ok) setNotice(res.data?.error ?? "Could not create quote.")
      else {
        setQEmail("")
        setQTitle("")
        setQDesc("")
        setQAmountInr("")
        setNotice(qPublish ? "Quote published for customer review." : "Draft quote saved.")
        await loadAll()
      }
    } finally {
      setBusy(false)
    }
  }

  const createAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setNotice(null)
    try {
      const res = await apiJson<{ error?: string }>("/api/staff/announcements", {
        method: "POST",
        body: JSON.stringify({
          title: aTitle.trim(),
          summary: aSummary.trim(),
          body: aBody.trim(),
          category: aCategory,
          status: aPublish ? "published" : "draft",
        }),
      })
      if (!res.ok) setNotice(res.data?.error ?? "Could not save announcement.")
      else {
        setATitle("")
        setASummary("")
        setABody("")
        setNotice(aPublish ? "Announcement published." : "Draft announcement saved.")
        await loadAll()
      }
    } finally {
      setBusy(false)
    }
  }

  const togglePublish = async (id: string, currentStatus: string) => {
    setBusy(true)
    try {
      await apiJson(`/api/staff/announcements/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status: currentStatus === "published" ? "draft" : "published" }),
      })
      await loadAll()
    } finally {
      setBusy(false)
    }
  }

  return (
    <DashboardShell
      pathname={pathname}
      user={user}
      title="Staff Console"
      subtitle="Protected staff workspace for support replies, custom quotes, and announcements."
      onSignOut={onSignOut}
      actions={
        <button
          type="button"
          onClick={() => void loadAll()}
          className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-3.5 text-sm font-medium"
        >
          <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      }
    >
      {error ? (
        <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-6 flex items-center gap-3 text-sm text-destructive">
          <Lock className="size-5 shrink-0" />
          <span>{error}</span>
        </div>
      ) : (
        <div className="space-y-5">
          {notice && (
            <div className="rounded-xl border border-silver/35 bg-accent/50 p-3.5 text-sm text-foreground">
              {notice}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {[
              { id: "tickets" as const, label: `Tickets (${tickets.length})`, icon: ShieldAlert },
              { id: "quotes" as const, label: `Quotes (${quotes.length})`, icon: ReceiptText },
              { id: "announcements" as const, label: `Announcements (${announcements.length})`, icon: Megaphone },
            ].map((t) => {
              const Icon = t.icon
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`inline-flex h-9 items-center gap-2 rounded-full border px-4 text-xs font-medium ${
                    tab === t.id ? "border-silver/50 bg-accent text-foreground" : "border-border bg-card text-muted-foreground"
                  }`}
                >
                  <Icon className="size-3.5" />
                  {t.label}
                </button>
              )
            })}
          </div>

          {tab === "tickets" && (
            <div className="grid gap-5 lg:grid-cols-2">
              <ul className="space-y-2.5">
                {tickets.map((tk) => (
                  <li key={tk.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedTicketId(tk.id)}
                      className={`w-full rounded-2xl border p-4 text-left transition-colors ${
                        selectedTicketId === tk.id ? "border-silver/60 bg-accent/40" : "border-border bg-card hover:border-silver/40"
                      }`}
                    >
                      <p className="font-mono text-xs text-muted-foreground">{tk.ticketNumber} · {tk.status}</p>
                      <p className="mt-1 text-sm font-semibold text-foreground">{tk.subject}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">{tk.customerEmail}</p>
                    </button>
                  </li>
                ))}
                {tickets.length === 0 && <p className="text-sm text-muted-foreground">No tickets yet.</p>}
              </ul>

              <form onSubmit={submitReply} className="rounded-2xl border border-border bg-card p-5 space-y-3 h-fit">
                <h2 className="text-sm font-semibold text-foreground">
                  {selectedTicketId ? "Reply to selected ticket" : "Select a ticket to reply"}
                </h2>
                <textarea
                  rows={4}
                  required
                  disabled={!selectedTicketId}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder="Write a reply or internal note…"
                  className="block w-full rounded-xl border border-input bg-background p-3 text-sm text-foreground"
                />
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={isInternalNote}
                    onChange={(e) => setIsInternalNote(e.target.checked)}
                  />
                  <span>Internal staff-only note (hidden from customer)</span>
                </label>
                <button
                  type="submit"
                  disabled={!selectedTicketId || busy}
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50"
                >
                  {busy && <Loader2 className="size-4 animate-spin" />}
                  <span>{isInternalNote ? "Save note" : "Send reply"}</span>
                </button>
              </form>
            </div>
          )}

          {tab === "quotes" && (
            <div className="grid gap-5 lg:grid-cols-2">
              <form onSubmit={createQuote} className="rounded-2xl border border-border bg-card p-5 space-y-3">
                <h2 className="text-sm font-semibold text-foreground">Issue custom quote</h2>
                <input required type="email" value={qEmail} onChange={(e) => setQEmail(e.target.value)} placeholder="Customer email" className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm" />
                <input required value={qTitle} onChange={(e) => setQTitle(e.target.value)} placeholder="Quote title (e.g. Custom VDS 16 vCPU)" className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm" />
                <textarea rows={2} value={qDesc} onChange={(e) => setQDesc(e.target.value)} placeholder="Description / terms" className="w-full rounded-xl border border-input bg-background p-3 text-sm" />
                <input required type="number" step="0.01" min="1" value={qAmountInr} onChange={(e) => setQAmountInr(e.target.value)} placeholder="Total INR" className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm" />
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input type="checkbox" checked={qPublish} onChange={(e) => setQPublish(e.target.checked)} />
                  <span>Publish immediately as Ready for review</span>
                </label>
                <button type="submit" disabled={busy} className="inline-flex h-10 items-center rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground">
                  Create quote
                </button>
              </form>

              <ul className="space-y-2.5">
                {quotes.map((q) => (
                  <li key={q.id} className="rounded-2xl border border-border bg-card p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs text-muted-foreground">{q.quoteNumber} · {q.status}</span>
                      <span className="font-mono text-sm font-semibold">{formatINR(q.totalPaise)}</span>
                    </div>
                    <p className="mt-1 text-sm font-medium text-foreground">{q.title}</p>
                    <p className="text-xs text-muted-foreground">{q.customerEmail}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {tab === "announcements" && (
            <div className="grid gap-5 lg:grid-cols-2">
              <form onSubmit={createAnnouncement} className="rounded-2xl border border-border bg-card p-5 space-y-3">
                <h2 className="text-sm font-semibold text-foreground">New announcement</h2>
                <input required value={aTitle} onChange={(e) => setATitle(e.target.value)} placeholder="Title" className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm" />
                <input required value={aSummary} onChange={(e) => setASummary(e.target.value)} placeholder="Short summary" className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm" />
                <select value={aCategory} onChange={(e) => setACategory(e.target.value)} className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm">
                  <option value="update">Update</option>
                  <option value="maintenance">Maintenance</option>
                  <option value="incident">Incident</option>
                  <option value="billing">Billing</option>
                </select>
                <textarea required rows={4} value={aBody} onChange={(e) => setABody(e.target.value)} placeholder="Full announcement body" className="w-full rounded-xl border border-input bg-background p-3 text-sm" />
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input type="checkbox" checked={aPublish} onChange={(e) => setAPublish(e.target.checked)} />
                  <span>Publish immediately</span>
                </label>
                <button type="submit" disabled={busy} className="inline-flex h-10 items-center rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground">
                  Save announcement
                </button>
              </form>

              <ul className="space-y-2.5">
                {announcements.map((a) => (
                  <li key={a.id} className="rounded-2xl border border-border bg-card p-4 flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs uppercase text-muted-foreground">{a.category} · {a.status}</p>
                      <p className="mt-0.5 text-sm font-semibold text-foreground">{a.title}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">{a.summary}</p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void togglePublish(a.id, a.status)}
                      className="shrink-0 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium"
                    >
                      {a.status === "published" ? "Unpublish" : "Publish"}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </DashboardShell>
  )
}
