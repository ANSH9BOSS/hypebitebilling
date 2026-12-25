import { AlertTriangle, ArrowLeft, LifeBuoy, Loader2, Plus, RefreshCw, Send, Trash2 } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { RouteLink } from "../../router"
import { DashboardShell, type DashboardShellUser } from "./dashboard-shell"

interface TicketSummary {
  id: string
  ticketNumber: string
  subject: string
  department: string
  priority: string
  status: string
  linkedServiceId: string | null
  linkedInvoiceId: string | null
  lastReplyAt: string
  lastReplyBy: string
  createdAt: string
}

interface TicketMessage {
  id: string
  authorRole: "customer" | "staff"
  authorName: string
  body: string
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
    case "awaiting_customer":
      return "border-warning/35 bg-warning/10 text-warning"
    case "closed":
      return "border-border bg-surface-subtle text-muted-foreground"
    default:
      return "border-success/35 bg-success/10 text-success"
  }
}

function statusLabel(status: string): string {
  switch (status) {
    case "awaiting_customer":
      return "Awaiting your reply"
    case "awaiting_staff":
      return "Awaiting support"
    case "open":
      return "Open"
    case "closed":
      return "Closed"
    default:
      return status
  }
}

export function TicketsView({
  pathname,
  queryParams,
  user,
  selectedTicketId,
  onNavigate,
  onSignOut,
}: {
  pathname: string
  queryParams: URLSearchParams
  user: DashboardShellUser | null
  selectedTicketId?: string | null
  onNavigate: (to: string) => void
  onSignOut: () => void
}) {
  const activeFilter = queryParams.get("status") ?? "all"
  const [showNew, setShowNew] = React.useState(queryParams.get("new") === "1")
  const [items, setItems] = React.useState<TicketSummary[]>([])
  const [detail, setDetail] = React.useState<TicketSummary | null>(null)
  const [messages, setMessages] = React.useState<TicketMessage[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [notice, setNotice] = React.useState<string | null>(null)

  // New ticket form
  const [subject, setSubject] = React.useState("")
  const [department, setDepartment] = React.useState("general")
  const [priority, setPriority] = React.useState("normal")
  const [body, setBody] = React.useState("")
  const [linkedServiceId] = React.useState(queryParams.get("serviceId") ?? "")
  const [linkedInvoiceId] = React.useState(queryParams.get("invoiceId") ?? "")

  // Reply form
  const [replyBody, setReplyBody] = React.useState("")
  const [ratingVal, setRatingVal] = React.useState(5)
  const [ratingText, setRatingText] = React.useState("")
  const [ratingDone, setRatingDone] = React.useState(false)

  // Live SSE incoming messages (strictly excludes internal Owner notes on backend!)
  React.useEffect(() => {
    if (!selectedTicketId || !user) return
    const es = new EventSource(`/api/tickets/${encodeURIComponent(selectedTicketId)}/stream`, {
      withCredentials: true,
    })
    es.addEventListener("message", (ev) => {
      try {
        const msg = JSON.parse((ev as MessageEvent).data) as TicketMessage
        setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]))
      } catch {}
    })
    es.addEventListener("status", (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as { status?: string }
        if (data.status === "deleted") {
          onNavigate("/dashboard/tickets")
        } else if (data.status) {
          setDetail((prev) => (prev ? { ...prev, status: data.status! } : prev))
        }
      } catch {}
    })
    return () => es.close()
  }, [selectedTicketId, user, onNavigate])

  const load = React.useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      if (selectedTicketId) {
        const res = await apiJson<{ ticket: TicketSummary; messages: TicketMessage[] }>(
          `/api/tickets/${encodeURIComponent(selectedTicketId)}`
        )
        if (!res.ok) {
          setError(res.status === 404 ? "Ticket not found." : "Could not load ticket.")
          setDetail(null)
          setMessages([])
        } else {
          setDetail(res.data.ticket)
          setMessages(res.data.messages ?? [])
        }
      } else {
        const qs = activeFilter !== "all" ? `&status=${encodeURIComponent(activeFilter)}` : ""
        const res = await apiJson<{ items: TicketSummary[] }>(`/api/tickets?limit=50${qs}`)
        if (!res.ok) {
          setError("Could not load support tickets.")
          setItems([])
        } else {
          setItems(res.data.items ?? [])
        }
      }
    } catch {
      setError("Network error while loading support tickets.")
    } finally {
      setLoading(false)
    }
  }, [selectedTicketId, activeFilter])

  React.useEffect(() => {
    if (user) void load()
    else setLoading(false)
  }, [user, load])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setNotice(null)
    try {
      const res = await apiJson<{ ticket?: TicketSummary; error?: string }>("/api/tickets", {
        method: "POST",
        body: JSON.stringify({
          subject,
          department,
          priority,
          message: body,
          ...(linkedServiceId ? { linkedServiceId } : {}),
          ...(linkedInvoiceId ? { linkedInvoiceId } : {}),
        }),
      })
      if (!res.ok || !res.data.ticket) {
        setNotice(res.data?.error ?? "Could not create ticket.")
        return
      }
      setSubject("")
      setBody("")
      setShowNew(false)
      onNavigate(`/dashboard/tickets/${encodeURIComponent(res.data.ticket.id)}`)
    } finally {
      setBusy(false)
    }
  }

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!detail || !replyBody.trim()) return
    setBusy(true)
    setNotice(null)
    try {
      const clientMsgId = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Date.now())
      const res = await apiJson<{ ok?: boolean; error?: string }>(
        `/api/tickets/${encodeURIComponent(detail.id)}/messages`,
        { method: "POST", body: JSON.stringify({ body: replyBody.trim(), clientMsgId }) }
      )
      if (!res.ok) {
        setNotice(res.data?.error ?? "Could not post reply.")
        return
      }
      setReplyBody("")
      await load()
    } finally {
      setBusy(false)
    }
  }

  const handleClose = async () => {
    if (!detail) return
    setBusy(true)
    try {
      await apiJson(`/api/tickets/${encodeURIComponent(detail.id)}/close`, { method: "POST" })
      await load()
    } finally {
      setBusy(false)
    }
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <RouteLink to="/auth?returnTo=/dashboard/tickets" className="inline-flex h-11 items-center rounded-xl bg-primary px-6 text-sm font-semibold text-primary-foreground">
          Sign in to open support tickets
        </RouteLink>
      </div>
    )
  }

  if (selectedTicketId) {
    return (
      <DashboardShell
        pathname={pathname}
        user={user}
        title={detail ? detail.subject : "Support ticket"}
        subtitle={detail ? `${detail.ticketNumber} · ${detail.department} · ${statusLabel(detail.status)}` : undefined}
        onSignOut={onSignOut}
        actions={
          detail && !["closed", "archived"].includes(detail.status) ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleClose()}
              className="inline-flex h-10 items-center rounded-xl border border-border bg-card px-4 text-sm font-medium text-foreground hover:border-silver/45 disabled:opacity-50"
            >
              Close ticket
            </button>
          ) : detail ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={async () => { setBusy(true); await apiJson(`/api/tickets/${encodeURIComponent(detail.id)}/reopen`, { method: "POST" }); await load(); setBusy(false) }}
                className="inline-flex h-10 items-center rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50"
              >
                Reopen ticket
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  if (!window.confirm("Permanently delete this closed ticket?")) return
                  setBusy(true)
                  const r = await apiJson(`/api/tickets/${encodeURIComponent(detail.id)}`, { method: "DELETE" })
                  setBusy(false)
                  if (r.ok) onNavigate("/dashboard/tickets")
                }}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-destructive/40 bg-destructive/10 px-4 text-sm font-medium text-destructive hover:bg-destructive/20 disabled:opacity-50"
              >
                <Trash2 className="size-4" aria-hidden="true" />
                Delete
              </button>
            </div>
          ) : undefined
        }
      >
        <RouteLink to="/dashboard/tickets" className="mb-5 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden="true" />
          <span>Back to tickets</span>
        </RouteLink>

        {loading ? (
          <div className="h-56 animate-pulse rounded-2xl border border-border bg-card" />
        ) : error || !detail ? (
          <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-6 text-sm text-foreground">
            {error ?? "Ticket not found."}
          </div>
        ) : (
          <div className="space-y-5">
            {notice && (
              <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-3.5 text-sm text-destructive">
                {notice}
              </div>
            )}

            <div className="space-y-3">
              {messages.map((m) => (
                <article
                  key={m.id}
                  className={`rounded-2xl border p-5 ${
                    m.authorRole === "staff"
                      ? "border-silver/40 bg-accent/50"
                      : "border-border bg-card"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">
                      {m.authorName}
                      {m.authorRole === "staff" ? " · HypeBite Support" : ""}
                    </span>
                    <span>{formatDate(m.createdAt)}</span>
                  </div>
                  <p className="mt-2.5 whitespace-pre-wrap text-sm leading-relaxed text-foreground">{m.body}</p>
                </article>
              ))}
            </div>

            <form onSubmit={handleReply} className="rounded-2xl border border-border bg-card p-5">
              <label htmlFor="ticket-reply" className="text-sm font-medium text-foreground">
                Post a reply
              </label>
              <textarea
                id="ticket-reply"
                rows={4}
                required
                minLength={2}
                value={replyBody}
                onChange={(e) => setReplyBody(e.target.value)}
                placeholder="Write your reply…"
                className="mt-2 block w-full rounded-xl border border-input bg-background p-3.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25"
              />
              <div className="mt-3 flex items-center justify-between gap-3">
                <span className="text-xs text-muted-foreground">
                  {detail.status === "closed" ? "Reopen this ticket above to continue replying." : "Live updates active · notified by email & Discord."}
                </span>
                <button
                  type="submit"
                  disabled={busy || detail.status === "closed"}
                  className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:opacity-50"
                >
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                  <span>Send reply</span>
                </button>
              </div>
            </form>

            {["resolved", "closed"].includes(detail.status) && !ratingDone && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault()
                  const r = await apiJson(`/api/tickets/${encodeURIComponent(detail.id)}/rating`, {
                    method: "POST",
                    body: JSON.stringify({ rating: ratingVal, resolved: true, feedback: ratingText }),
                  })
                  if (r.ok || r.status === 409) {
                    setRatingDone(true)
                    setNotice("Thanks for rating our support.")
                  }
                }}
                className="rounded-2xl border border-border bg-card p-5 space-y-3 text-xs"
              >
                <p className="text-sm font-semibold text-foreground">Rate your support experience</p>
                <div className="flex gap-2">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button key={n} type="button" onClick={() => setRatingVal(n)} className={`rounded-lg border px-3 py-1.5 font-semibold ${ratingVal >= n ? "border-warning bg-warning/15 text-warning" : "border-border text-muted-foreground"}`}>{n}★</button>
                  ))}
                </div>
                <input value={ratingText} onChange={(e) => setRatingText(e.target.value)} placeholder="Optional feedback…" className="h-9 w-full rounded-xl border border-input bg-background px-3" />
                <button type="submit" className="h-9 rounded-xl bg-primary px-4 font-semibold text-primary-foreground">Submit rating</button>
              </form>
            )}
          </div>
        )}
      </DashboardShell>
    )
  }

  return (
    <DashboardShell
      pathname={pathname}
      user={user}
      title="Support"
      subtitle="Open tickets, track responses, and link issues to a service or invoice."
      onSignOut={onSignOut}
      actions={
        <button
          type="button"
          onClick={() => setShowNew((v) => !v)}
          className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground"
        >
          <Plus className="size-4" aria-hidden="true" />
          <span>{showNew ? "Cancel" : "New ticket"}</span>
        </button>
      }
    >
      {showNew && (
        <form onSubmit={handleCreate} className="mb-6 rounded-2xl border border-border bg-card p-6 space-y-4">
          <h2 className="text-base font-semibold text-foreground">Open a support ticket</h2>
          {notice && (
            <p className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
              {notice}
            </p>
          )}
          <div>
            <label htmlFor="tk-subject" className="text-xs font-medium text-muted-foreground">Subject</label>
            <input
              id="tk-subject"
              required
              minLength={4}
              maxLength={140}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Briefly describe what you need help with"
              className="mt-1.5 block h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="tk-dept" className="text-xs font-medium text-muted-foreground">Department</label>
              <select
                id="tk-dept"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="mt-1.5 block h-11 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground"
              >
                <option value="general">General</option>
                <option value="technical">Technical</option>
                <option value="billing">Billing</option>
                <option value="sales">Sales / Custom quote</option>
              </select>
            </div>
            <div>
              <label htmlFor="tk-priority" className="text-xs font-medium text-muted-foreground">Priority</label>
              <select
                id="tk-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="mt-1.5 block h-11 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground"
              >
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="tk-msg" className="text-xs font-medium text-muted-foreground">Message</label>
            <textarea
              id="tk-msg"
              rows={5}
              required
              minLength={10}
              maxLength={4000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Include any error messages, invoice numbers, or server details."
              className="mt-1.5 block w-full rounded-xl border border-input bg-background p-3.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowNew(false)} className="inline-flex h-10 items-center rounded-xl border border-border bg-background px-4 text-sm font-medium text-foreground">
              Cancel
            </button>
            <button type="submit" disabled={busy} className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:opacity-50">
              {busy && <Loader2 className="size-4 animate-spin" />}
              <span>Submit ticket</span>
            </button>
          </div>
        </form>
      )}

      <div className="mb-5 flex flex-wrap gap-2">
        {[
          { key: "all", label: "All" },
          { key: "open_all", label: "Open" },
          { key: "awaiting_customer", label: "Awaiting reply" },
          { key: "closed", label: "Closed" },
        ].map((f) => (
          <RouteLink
            key={f.key}
            to={f.key === "all" ? "/dashboard/tickets" : `/dashboard/tickets?status=${f.key}`}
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
          <LifeBuoy className="mx-auto size-8 text-silver/80" aria-hidden="true" />
          <h2 className="mt-3 text-lg font-semibold text-foreground">No support tickets yet</h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-muted-foreground">
            Need help with billing, migrations, or choosing a hosting plan? Open a ticket and we'll respond here and notify you.
          </p>
          <button
            type="button"
            onClick={() => setShowNew(true)}
            className="mt-5 inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground"
          >
            <Plus className="size-4" aria-hidden="true" />
            <span>Open a ticket</span>
          </button>
        </div>
      ) : (
        <ul className="space-y-3">
          {items.map((tk) => (
            <li key={tk.id} className="rounded-2xl border border-border bg-card p-5 transition-colors hover:border-silver/40">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <RouteLink
                      to={`/dashboard/tickets/${encodeURIComponent(tk.id)}`}
                      className="text-base font-semibold text-foreground hover:underline"
                    >
                      {tk.subject}
                    </RouteLink>
                    <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${statusPill(tk.status)}`}>
                      {statusLabel(tk.status)}
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-xs text-muted-foreground">
                    {tk.ticketNumber} · {tk.department} · Updated {formatDate(tk.lastReplyAt)}
                  </p>
                </div>
                <RouteLink
                  to={`/dashboard/tickets/${encodeURIComponent(tk.id)}`}
                  className="inline-flex h-9 items-center rounded-xl border border-border bg-background px-3.5 text-xs font-medium text-foreground"
                >
                  Open
                </RouteLink>
              </div>
            </li>
          ))}
        </ul>
      )}
    </DashboardShell>
  )
}
