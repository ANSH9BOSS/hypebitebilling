import { Archive, BarChart3, CheckCircle2, Download, Lock, MessageSquare, Pin, Send, Sparkles, Star, Trash2 } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { RouteLink } from "../../router"
import { SearchableSelect } from "./selectors"

function fmtDate(val: unknown): string {
  if (!val) return "—"
  try { return new Intl.DateTimeFormat("en-IN", { dateStyle: "short", timeStyle: "short" }).format(new Date(String(val))) } catch { return String(val) }
}

const STATUSES = ["new", "open", "in_progress", "awaiting_owner", "awaiting_customer", "on_hold", "escalated", "resolved", "closed", "archived"]
const PRIORITIES = ["low", "normal", "high", "urgent", "critical"]

export function AdminTicketsManager({
  pathname,
  onNotify,
}: {
  pathname: string
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const isAnalytics = pathname === "/admin/tickets/analytics"
  const isDepartments = pathname === "/admin/tickets/departments"
  const isTemplates = pathname === "/admin/tickets/templates"
  const isAutomation = pathname === "/admin/tickets/automation" || pathname === "/admin/tickets/settings"
  const viewMatch = pathname.match(/^\/admin\/tickets\/(inbox|unassigned|open|pending|closed|archived)$/)
  const activeView = viewMatch ? viewMatch[1] : "inbox"
  const idMatch = pathname.match(/^\/admin\/tickets\/([^/]+)$/)
  const routeTicketId = idMatch && !["inbox", "unassigned", "open", "pending", "closed", "archived", "departments", "templates", "automation", "analytics", "settings"].includes(idMatch[1]) ? decodeURIComponent(idMatch[1]) : null

  const [tickets, setTickets] = React.useState<Array<Record<string, unknown>>>([])
  const [selectedId, setSelectedId] = React.useState<string | null>(routeTicketId)
  const [detail, setDetail] = React.useState<Record<string, unknown> | null>(null)
  const [messages, setMessages] = React.useState<Array<Record<string, unknown>>>([])
  const [composerMode, setComposerMode] = React.useState<"public" | "internal">("public")
  const [draft, setDraft] = React.useState("")
  const [search, setSearch] = React.useState("")
  const [analytics, setAnalytics] = React.useState<Record<string, unknown> | null>(null)
  const [departments, setDepartments] = React.useState<Array<Record<string, unknown>>>([])
  const [owners, setOwners] = React.useState<Array<Record<string, unknown>>>([])
  const [templates, setTemplates] = React.useState<Array<Record<string, unknown>>>([])
  const [automation, setAutomation] = React.useState<Record<string, unknown>>({})
  const [newTpl, setNewTpl] = React.useState({ title: "", category: "general", body: "" })
  const [selectedBulk, setSelectedBulk] = React.useState<Set<string>>(new Set())
  const [deleteTarget, setDeleteTarget] = React.useState<{ id: string; label: string } | null>(null)

  React.useEffect(() => { if (routeTicketId) setSelectedId(routeTicketId) }, [routeTicketId])

  const loadList = React.useCallback(async () => {
    const params = new URLSearchParams({ view: activeView })
    if (search.trim()) params.set("q", search.trim())
    const r = await apiJson<{ items: Array<Record<string, unknown>> }>(`/api/admin/tickets?${params}`)
    if (r.ok) {
      setTickets(r.data.items ?? [])
      if (!selectedId && r.data.items?.[0]) setSelectedId(String(r.data.items[0].id))
    }
  }, [activeView, search, selectedId])

  const loadDetail = React.useCallback(async (id: string) => {
    const r = await apiJson<Record<string, unknown>>(`/api/admin/tickets/${encodeURIComponent(id)}`)
    if (r.ok) {
      setDetail(r.data)
      setMessages((r.data.messages as Array<Record<string, unknown>>) ?? [])
      setTemplates((r.data.templates as Array<Record<string, unknown>>) ?? [])
    }
  }, [])

  React.useEffect(() => {
    void apiJson<{ owners: Array<Record<string, unknown>> }>("/api/admin/owners").then((r) => r.ok && setOwners(r.data.owners ?? []))
    if (isAnalytics) void apiJson<Record<string, unknown>>("/api/admin/tickets/analytics").then((r) => r.ok && setAnalytics(r.data))
    else if (isDepartments) void apiJson<{ items: Array<Record<string, unknown>> }>("/api/admin/tickets/departments").then((r) => r.ok && setDepartments(r.data.items ?? []))
    else if (isTemplates) void apiJson<{ items: Array<Record<string, unknown>> }>("/api/admin/tickets/templates").then((r) => r.ok && setTemplates(r.data.items ?? []))
    else if (isAutomation) void apiJson<{ settings: Record<string, unknown> }>("/api/admin/tickets/automation").then((r) => r.ok && setAutomation(r.data.settings ?? {}))
    else void loadList()
  }, [isAnalytics, isDepartments, isTemplates, isAutomation, loadList])

  React.useEffect(() => {
    if (!selectedId || isAnalytics || isDepartments || isTemplates || isAutomation) return
    void loadDetail(selectedId)
    const es = new EventSource(`/api/admin/tickets/${encodeURIComponent(selectedId)}/stream`, { withCredentials: true })
    es.addEventListener("message", (ev) => {
      try {
        const msg = JSON.parse((ev as MessageEvent).data) as Record<string, unknown>
        setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]))
      } catch {}
    })
    es.addEventListener("status", () => {
      void loadDetail(selectedId)
      void loadList()
    })
    return () => es.close()
  }, [selectedId, isAnalytics, isDepartments, isTemplates, isAutomation, loadDetail, loadList])

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedId || !draft.trim()) return
    const url = composerMode === "internal"
      ? `/api/admin/tickets/${encodeURIComponent(selectedId)}/notes`
      : `/api/admin/tickets/${encodeURIComponent(selectedId)}/messages`
    const r = await apiJson<{ message?: Record<string, unknown>; note?: Record<string, unknown> }>(url, {
      method: "POST",
      body: JSON.stringify({ body: draft.trim() }),
    })
    if (!r.ok) { onNotify(String((r.data as { error?: string })?.error ?? "Failed to send."), true); return }
    setDraft("")
    onNotify(composerMode === "internal" ? "Internal note saved (hidden from customer)." : "Reply sent live & queued to Email/Discord.")
    void loadDetail(selectedId)
    void loadList()
  }

  const updateField = async (endpoint: string, body: Record<string, unknown>, msg: string) => {
    if (!selectedId) return
    const r = await apiJson(`/api/admin/tickets/${encodeURIComponent(selectedId)}/${endpoint}`, { method: "PATCH", body: JSON.stringify(body) })
    if (r.ok) { onNotify(msg); void loadDetail(selectedId); void loadList() }
    else onNotify(String((r.data as { error?: string })?.error ?? "Update failed."), true)
  }

  const runBulk = async (action: "close" | "reopen" | "archive" | "delete") => {
    const ids = Array.from(selectedBulk)
    if (ids.length === 0) return
    const r = await apiJson<{ ok?: boolean; affected?: number }>("/api/admin/tickets/bulk", {
      method: "POST",
      body: JSON.stringify({ ids, action }),
    })
    if (r.ok) {
      onNotify(`${action.toUpperCase()} applied to ${r.data.affected ?? ids.length} ticket(s).`)
      setSelectedBulk(new Set())
      if (action === "delete" && selectedId && ids.includes(selectedId)) {
        setSelectedId(null)
        setDetail(null)
        setMessages([])
      }
      void loadList()
    } else {
      onNotify("Bulk action failed.", true)
    }
  }

  const confirmDeleteTicket = async () => {
    if (!deleteTarget) return
    const target = deleteTarget
    setDeleteTarget(null)
    const r = await apiJson(`/api/admin/tickets/${encodeURIComponent(target.id)}`, { method: "DELETE" })
    if (r.ok) {
      onNotify(`Deleted ticket ${target.label}.`)
      if (selectedId === target.id) {
        setSelectedId(null)
        setDetail(null)
        setMessages([])
      }
      void loadList()
    } else {
      onNotify("Could not delete ticket.", true)
    }
  }

  const navStrip = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap gap-1.5 text-xs">
        {([
          ["/admin/tickets/inbox", "Inbox"],
          ["/admin/tickets/unassigned", "Unassigned"],
          ["/admin/tickets/open", "Open"],
          ["/admin/tickets/pending", "Pending"],
          ["/admin/tickets/closed", "Closed"],
          ["/admin/tickets/archived", "Archived"],
          ["/admin/tickets/departments", "Departments"],
          ["/admin/tickets/templates", "Templates"],
          ["/admin/tickets/automation", "Automation"],
          ["/admin/tickets/analytics", "Analytics"],
        ] as const).map(([to, lbl]) => (
          <RouteLink key={to} to={to} className={`rounded-xl border px-3 py-1.5 font-medium ${pathname === to ? "border-silver bg-accent text-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground"}`}>
            {lbl}
          </RouteLink>
        ))}
      </div>
    </div>
  )

  if (isAnalytics && analytics) {
    const r = (analytics.ratings as { total_ratings?: number; avg_rating?: number }) ?? {}
    return (
      <div className="space-y-5">
        {navStrip}
        <h1 className="text-xl font-semibold text-foreground inline-flex items-center gap-2"><BarChart3 className="size-5" /> Support Analytics</h1>
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
          {[
            ["Total Tickets", analytics.total_tickets ?? 0],
            ["Open Tickets", analytics.open_tickets ?? 0],
            ["Awaiting Owner", analytics.awaiting_owner ?? 0],
            ["Unassigned", analytics.unassigned_tickets ?? 0],
            ["Avg First Response", `${analytics.avg_first_response_min ?? 0}m`],
            ["Avg Resolution", `${analytics.avg_resolution_min ?? 0}m`],
            ["Reopen Rate", `${analytics.reopenRatePct ?? 0}%`],
            ["Avg Rating", `${r.avg_rating ?? 0} / 5 (${r.total_ratings ?? 0})`],
          ].map(([lbl, val]) => (
            <div key={String(lbl)} className="rounded-2xl border border-border bg-card p-4">
              <p className="text-[11px] text-muted-foreground">{String(lbl)}</p>
              <p className="mt-1 text-xl font-semibold tabular-nums text-foreground">{String(val)}</p>
            </div>
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-2 text-xs">
          <div className="rounded-2xl border border-border bg-card p-5 space-y-2">
            <h2 className="text-sm font-semibold">By Department</h2>
            {((analytics.byDepartment as Array<{ department: string; count: number }>) ?? []).map((d) => (
              <div key={d.department} className="flex justify-between border-b border-border/50 py-1.5"><span className="capitalize">{d.department}</span><span className="font-mono">{d.count}</span></div>
            ))}
          </div>
          <div className="rounded-2xl border border-border bg-card p-5 space-y-2">
            <h2 className="text-sm font-semibold">By Owner</h2>
            {((analytics.byOwner as Array<{ owner_email: string; count: number }>) ?? []).map((o) => (
              <div key={o.owner_email} className="flex justify-between border-b border-border/50 py-1.5"><span>{o.owner_email}</span><span className="font-mono">{o.count}</span></div>
            ))}
          </div>
        </div>
      </div>
    )
  }

  if (isDepartments) {
    return (
      <div className="space-y-5">
        {navStrip}
        <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
          <h1 className="text-lg font-semibold">Support Departments ({departments.length})</h1>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 text-xs">
            {departments.map((d) => (
              <div key={String(d.id)} className="rounded-xl border border-border bg-surface-subtle p-4 space-y-1">
                <div className="flex items-center justify-between">
                  <strong className="text-foreground">{String(d.name)}</strong>
                  <span className="font-mono text-[10px] uppercase text-muted-foreground">{String(d.default_priority)}</span>
                </div>
                <p className="text-muted-foreground">{String(d.description)}</p>
                <p className="text-[11px] text-silver">SLA: {String(d.expected_response_minutes)}m · {d.enabled ? "Enabled" : "Disabled"}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    )
  }

  if (isTemplates) {
    return (
      <div className="space-y-5">
        {navStrip}
        <form onSubmit={async (e) => {
          e.preventDefault()
          const r = await apiJson("/api/admin/tickets/templates", { method: "POST", body: JSON.stringify(newTpl) })
          if (r.ok) { onNotify("Template saved."); setNewTpl({ title: "", category: "general", body: "" }); void apiJson<{ items: Array<Record<string, unknown>> }>("/api/admin/tickets/templates").then((x) => x.ok && setTemplates(x.data.items ?? [])) }
        }} className="rounded-2xl border border-border bg-card p-5 space-y-3 max-w-2xl">
          <h2 className="text-sm font-semibold">Add Saved Reply Template</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            <input required value={newTpl.title} onChange={(e) => setNewTpl({ ...newTpl, title: e.target.value })} placeholder="Title" className="h-9 rounded-xl border border-input bg-background px-3 text-xs" />
            <input value={newTpl.category} onChange={(e) => setNewTpl({ ...newTpl, category: e.target.value })} placeholder="Category" className="h-9 rounded-xl border border-input bg-background px-3 text-xs" />
          </div>
          <textarea required rows={3} value={newTpl.body} onChange={(e) => setNewTpl({ ...newTpl, body: e.target.value })} placeholder="Supports {{customer_name}}, {{ticket_id}}, {{owner_name}}, {{support_url}}" className="w-full rounded-xl border border-input bg-background p-3 text-xs" />
          <button type="submit" className="h-9 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground">Save template</button>
        </form>
        <div className="grid gap-3 md:grid-cols-2 text-xs">
          {templates.map((t) => (
            <div key={String(t.id)} className="rounded-xl border border-border bg-card p-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-foreground">{String(t.title)}</strong>
                <div className="flex items-center gap-1.5">
                  <span className="rounded border border-border px-1.5 py-0.5 text-[10px] uppercase">{String(t.category)}</span>
                  <button
                    type="button"
                    onClick={async () => {
                      const r = await apiJson(`/api/admin/tickets/templates/${encodeURIComponent(String(t.id))}`, { method: "DELETE" })
                      if (r.ok) { onNotify("Template deleted."); setTemplates((prev) => prev.filter((x) => x.id !== t.id)) }
                    }}
                    aria-label="Delete template"
                    className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>
              <p className="text-muted-foreground">{String(t.body)}</p>
            </div>
          ))}
        </div>
      </div>
    )
  }

  if (isAutomation) {
    return (
      <div className="space-y-5">
        {navStrip}
        <form onSubmit={async (e) => {
          e.preventDefault()
          const r = await apiJson("/api/admin/tickets/automation", {
            method: "PUT",
            body: JSON.stringify({
              firstUnansweredAlertMinutes: Number(automation.first_unanswered_alert_minutes ?? 30),
              followUpAlertMinutes: Number(automation.follow_up_alert_minutes ?? 120),
              customerInactivityReminderHours: Number(automation.customer_inactivity_reminder_hours ?? 24),
              autoCloseAwaitingCustomerHours: Number(automation.auto_close_awaiting_customer_hours ?? 72),
              reopenWindowDays: Number(automation.reopen_window_days ?? 7),
              roundRobinEnabled: Boolean(automation.round_robin_enabled ?? true),
              maxOpenTicketsPerCustomer: Number(automation.max_open_tickets_per_customer ?? 10),
              maxMessagesPerMinute: Number(automation.max_messages_per_minute ?? 15),
              maxAttachmentSizeMb: Number(automation.max_attachment_size_mb ?? 5),
            }),
          })
          if (r.ok) onNotify("Support automation & anti-spam rules saved.")
        }} className="rounded-2xl border border-border bg-card p-5 space-y-4 max-w-2xl text-xs">
          <h1 className="text-lg font-semibold">Automation &amp; Anti-Spam Settings</h1>
          <div className="grid gap-3 sm:grid-cols-2">
            {([
              ["first_unanswered_alert_minutes", "First unanswered alert (min)"],
              ["follow_up_alert_minutes", "Follow-up alert (min)"],
              ["customer_inactivity_reminder_hours", "Customer reminder (hrs)"],
              ["auto_close_awaiting_customer_hours", "Auto-close awaiting customer (hrs)"],
              ["reopen_window_days", "Reopen window (days)"],
              ["max_open_tickets_per_customer", "Max open tickets / customer"],
              ["max_messages_per_minute", "Max messages / min"],
              ["max_attachment_size_mb", "Max attachment size (MB)"],
            ] as const).map(([key, label]) => (
              <label key={key} className="space-y-1">
                <span className="text-muted-foreground">{label}</span>
                <input type="number" value={Number(automation[key] ?? 0)} onChange={(e) => setAutomation((p) => ({ ...p, [key]: Number(e.target.value) }))} className="h-9 w-full rounded-xl border border-input bg-background px-3" />
              </label>
            ))}
          </div>
          <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(automation.round_robin_enabled)} onChange={(e) => setAutomation((p) => ({ ...p, round_robin_enabled: e.target.checked }))} className="size-4 accent-foreground" /> Round-robin assignment among Owners</label>
          <button type="submit" className="h-9 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground">Save rules</button>
        </form>
      </div>
    )
  }

  const activeTicket = (detail?.ticket as Record<string, unknown>) ?? null

  return (
    <div className="space-y-4">
      {navStrip}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 space-y-4 shadow-2xl">
            <h2 className="text-base font-semibold text-foreground">Delete ticket permanently?</h2>
            <p className="text-xs text-muted-foreground">
              This will permanently delete <strong className="font-mono text-foreground">{deleteTarget.label}</strong> along with all messages, internal notes, events, and attachments.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDeleteTarget(null)} className="h-9 rounded-xl border border-border px-4 text-xs">Cancel</button>
              <button type="button" onClick={() => void confirmDeleteTicket()} className="h-9 rounded-xl bg-destructive px-4 text-xs font-semibold text-destructive-foreground">Delete Ticket</button>
            </div>
          </div>
        </div>
      )}
      {selectedBulk.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-silver/30 bg-accent/60 px-4 py-2 text-xs">
          <span className="font-medium text-foreground">{selectedBulk.size} ticket(s) selected</span>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => void runBulk("close")} className="rounded-lg border border-border bg-card px-2.5 py-1 hover:bg-surface-subtle">Close</button>
            <button type="button" onClick={() => void runBulk("reopen")} className="rounded-lg border border-border bg-card px-2.5 py-1 hover:bg-surface-subtle">Reopen</button>
            <button type="button" onClick={() => void runBulk("archive")} className="rounded-lg border border-border bg-card px-2.5 py-1 hover:bg-surface-subtle">Archive</button>
            <button type="button" onClick={() => void runBulk("delete")} className="rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1 text-destructive">Delete</button>
            <button type="button" onClick={() => setSelectedBulk(new Set())} className="rounded-lg px-2 py-1 text-muted-foreground hover:text-foreground">Clear</button>
          </div>
        </div>
      )}
      {/* 3-Column Owner Support Inbox */}
      <div className="grid gap-4 xl:grid-cols-12 min-h-[640px]">
        {/* Left: Ticket List */}
        <div className="xl:col-span-3 rounded-2xl border border-border bg-card flex flex-col overflow-hidden">
          <div className="border-b border-border p-3 space-y-2">
            <input value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void loadList()} placeholder="Search tickets…" className="h-8 w-full rounded-lg border border-input bg-background px-2.5 text-xs" />
          </div>
          <div className="flex-1 overflow-y-auto divide-y divide-border max-h-[580px]">
            {tickets.length === 0 ? <p className="p-6 text-center text-xs text-muted-foreground">No tickets in this queue.</p> : tickets.map((t) => {
              const tid = String(t.id)
              const checked = selectedBulk.has(tid)
              return (
                <div
                  key={tid}
                  className={`flex items-start gap-2 p-3 text-left text-xs transition-colors ${selectedId === tid ? "bg-accent" : "hover:bg-surface-subtle"}`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    aria-label={`Select ${String(t.ticket_number)}`}
                    onChange={(e) => setSelectedBulk((prev) => {
                      const next = new Set(prev)
                      if (e.target.checked) next.add(tid)
                      else next.delete(tid)
                      return next
                    })}
                    className="mt-1 size-3.5 shrink-0 accent-foreground"
                  />
                  <button
                    type="button"
                    onClick={() => setSelectedId(tid)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] text-silver inline-flex items-center gap-1">
                        {t.pinned ? <Pin className="size-2.5 text-warning" /> : null}
                        {String(t.ticket_number)}
                      </span>
                      {t.unread_owner ? <span className="size-2 rounded-full bg-warning" title="Unread" /> : null}
                    </div>
                    <p className="mt-0.5 font-semibold text-foreground truncate">{String(t.subject)}</p>
                    <p className="truncate text-[11px] text-muted-foreground">{String(t.last_message_preview ?? t.customer_email)}</p>
                    <div className="mt-1 flex items-center gap-1.5 text-[10px] uppercase text-muted-foreground">
                      <span>{String(t.status).replaceAll("_", " ")}</span>·<span>{String(t.priority)}</span>
                    </div>
                  </button>
                </div>
              )
            })}
          </div>
        </div>

        {/* Center: Live Conversation */}
        <div className="xl:col-span-6 rounded-2xl border border-border bg-card flex flex-col overflow-hidden">
          {!activeTicket ? (
            <div className="flex flex-1 items-center justify-center p-10 text-xs text-muted-foreground">
              <MessageSquare className="mr-2 size-4" /> Select a ticket to view the live conversation.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-4">
                <div>
                  <p className="font-mono text-[10px] text-silver">{String(activeTicket.ticket_number)} · {String(activeTicket.department)}</p>
                  <h2 className="text-sm font-semibold text-foreground">{String(activeTicket.subject)}</h2>
                </div>
                <div className="flex flex-wrap gap-1.5 text-xs items-center">
                  <select value={String(activeTicket.status)} onChange={(e) => void updateField("status", { status: e.target.value }, "Status updated.")} className="h-8 rounded-lg border border-input bg-background px-2 text-[11px]">
                    {STATUSES.map((s) => <option key={s} value={s}>{s.replaceAll("_", " ")}</option>)}
                  </select>
                  <select value={String(activeTicket.priority)} onChange={(e) => void updateField("priority", { priority: e.target.value }, "Priority updated.")} className="h-8 rounded-lg border border-input bg-background px-2 text-[11px]">
                    {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                  <div className="w-40">
                    <SearchableSelect
                      placeholder="Assign owner…"
                      value={String(activeTicket.assigned_owner_id ?? "")}
                      onChange={(ownerId) => void updateField("assign", { ownerId: ownerId || null }, ownerId ? "Ticket assigned." : "Ticket unassigned.")}
                      options={owners.map((o) => ({
                        value: String(o.id),
                        label: String(o.name || o.email),
                        sublabel: String(o.email),
                      }))}
                    />
                  </div>
                  <button
                    type="button"
                    title={activeTicket.pinned ? "Unpin ticket" : "Pin ticket"}
                    onClick={() => void updateField("pin", { pinned: !activeTicket.pinned }, activeTicket.pinned ? "Ticket unpinned." : "Ticket pinned.")}
                    className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border ${activeTicket.pinned ? "border-warning/50 bg-warning/10 text-warning" : "border-border text-muted-foreground hover:text-foreground"}`}
                  >
                    <Pin className="size-3.5" />
                  </button>
                  <a
                    href={`/api/admin/tickets/${encodeURIComponent(String(activeTicket.id))}/transcript`}
                    title="Download transcript"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border text-muted-foreground hover:text-foreground"
                  >
                    <Download className="size-3.5" />
                  </a>
                  {String(activeTicket.status) !== "closed" ? (
                    <button
                      type="button"
                      onClick={() => void updateField("status", { status: "closed" }, "Ticket closed.")}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-[11px] font-medium hover:bg-accent"
                    >
                      <CheckCircle2 className="size-3" /> Close
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void updateField("status", { status: "open" }, "Ticket reopened.")}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-silver/40 bg-accent px-2.5 text-[11px] font-medium"
                    >
                      Reopen
                    </button>
                  )}
                  <button
                    type="button"
                    title="Archive ticket"
                    onClick={() => void updateField("status", { status: "archived" }, "Ticket archived.")}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border text-muted-foreground hover:text-foreground"
                  >
                    <Archive className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Delete ticket"
                    onClick={() => setDeleteTarget({ id: String(activeTicket.id), label: String(activeTicket.ticket_number) })}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/20"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-3 max-h-[420px]">
                {messages.map((m) => (
                  <div
                    key={String(m.id)}
                    className={`rounded-xl border p-3 text-xs ${
                      m.is_internal_note
                        ? "border-warning/40 bg-warning/10"
                        : m.author_role === "staff"
                          ? "border-silver/35 bg-accent/60 ml-6"
                          : "border-border bg-surface-subtle mr-6"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground mb-1">
                      <span className="font-semibold text-foreground inline-flex items-center gap-1">
                        {m.is_internal_note ? <Lock className="size-3 text-warning" /> : null}
                        {String(m.author_name)}
                        {m.is_internal_note ? <span className="rounded bg-warning/20 px-1 text-warning">INTERNAL ONLY</span> : null}
                      </span>
                      <span>{fmtDate(m.created_at)}</span>
                    </div>
                    <p className="whitespace-pre-wrap text-foreground leading-relaxed">{String(m.body)}</p>
                  </div>
                ))}
              </div>

              <form onSubmit={(e) => void sendMessage(e)} className="border-t border-border p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex gap-1 rounded-lg border border-border bg-background p-0.5 text-[11px]">
                    <button type="button" onClick={() => setComposerMode("public")} className={`rounded px-2.5 py-1 font-medium ${composerMode === "public" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>Public Reply</button>
                    <button type="button" onClick={() => setComposerMode("internal")} className={`rounded px-2.5 py-1 font-medium ${composerMode === "internal" ? "bg-warning/20 text-warning" : "text-muted-foreground"}`}>Internal Note</button>
                  </div>
                  {templates.length > 0 && composerMode === "public" && (
                    <select onChange={(e) => { if (e.target.value) setDraft(e.target.value); e.target.value = "" }} defaultValue="" className="h-7 rounded-lg border border-input bg-background px-2 text-[11px]">
                      <option value="">Insert saved reply…</option>
                      {templates.map((tpl) => <option key={String(tpl.id)} value={String(tpl.body)}>{String(tpl.title)}</option>)}
                    </select>
                  )}
                </div>
                <div className="flex gap-2">
                  <textarea rows={2} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={composerMode === "internal" ? "Private Owner-only note (never sent to customer)…" : "Type reply to customer…"} className="flex-1 rounded-xl border border-input bg-background p-2.5 text-xs" />
                  <button type="submit" className={`inline-flex items-center gap-1 rounded-xl px-4 text-xs font-semibold ${composerMode === "internal" ? "bg-warning text-black" : "bg-primary text-primary-foreground"}`}>
                    {composerMode === "internal" ? <Sparkles className="size-3.5" /> : <Send className="size-3.5" />}
                    Send
                  </button>
                </div>
              </form>
            </>
          )}
        </div>

        {/* Right: Customer Context Sidebar */}
        <div className="xl:col-span-3 rounded-2xl border border-border bg-card p-4 space-y-4 text-xs overflow-y-auto max-h-[640px]">
          {activeTicket ? (
            <>
              <div>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Customer</p>
                <RouteLink to={`/admin/customers/${encodeURIComponent(String(activeTicket.user_id))}`} className="mt-1 block font-semibold text-foreground hover:underline">
                  {String(activeTicket.customer_name)}
                </RouteLink>
                <p className="text-muted-foreground">{String(activeTicket.customer_email)}</p>
                <p className="font-mono text-[10px] text-silver">{String(activeTicket.customer_code ?? "")} {activeTicket.discord_username ? `· @${String(activeTicket.discord_username)}` : ""}</p>
              </div>
              {detail?.rating ? (
                <div className="rounded-xl border border-border bg-surface-subtle p-3">
                  <p className="inline-flex items-center gap-1 font-semibold"><Star className="size-3.5 text-warning" /> Rating: {String((detail.rating as Record<string, unknown>).rating)}/5</p>
                  <p className="text-muted-foreground mt-1">{String((detail.rating as Record<string, unknown>).feedback ?? "")}</p>
                </div>
              ) : null}
              <div>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1.5">Timeline</p>
                <ul className="space-y-1.5 text-[11px] text-muted-foreground">
                  {((detail?.events as Array<Record<string, unknown>>) ?? []).slice(-8).map((ev) => (
                    <li key={String(ev.id)} className="border-l-2 border-border pl-2">
                      <span className="text-foreground">{String(ev.detail)}</span>
                      <span className="block text-[10px]">{fmtDate(ev.created_at)}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1.5">Private Notes</p>
                {((detail?.customerNotes as Array<Record<string, unknown>>) ?? []).length === 0 ? <p className="text-[11px] text-muted-foreground">No notes.</p> : (
                  <ul className="space-y-1.5 text-[11px]">
                    {((detail?.customerNotes as Array<Record<string, unknown>>) ?? []).map((n) => (
                      <li key={String(n.id)} className="rounded-lg border border-border bg-surface-subtle p-2">{String(n.note)}</li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          ) : <p className="text-muted-foreground">Customer details appear here.</p>}
        </div>
      </div>
    </div>
  )
}
