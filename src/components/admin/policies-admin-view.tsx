import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  ExternalLink,
  History,
  Inbox,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { RouteLink } from "../../router"
import type { PublicPolicySection } from "../pages/policy-page"

interface AdminPolicyPage {
  slug: string
  title: string
  subtitle: string
  metaDescription: string
  sections: PublicPolicySection[]
  missingDetails: string[]
  status: "draft" | "published"
  version: number
  publishedAt: string | null
  updatedAt: string | null
}

interface PolicyVersionRow {
  id: string
  version: number
  title: string
  status: string
  change_note: string
  created_at: string
}

interface ContactInquiryRow {
  id: string
  name: string
  email: string
  department: string
  subject: string
  message: string
  status: "new" | "read" | "replied" | "spam" | "closed"
  created_at: string
}

function errMsg(data: unknown, fallback: string): string {
  if (data && typeof data === "object" && "error" in data && typeof (data as { error?: unknown }).error === "string") {
    return (data as { error: string }).error
  }
  return fallback
}

function fmtDate(val: string | null | undefined): string {
  if (!val) return "—"
  try {
    return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(val))
  } catch {
    return val
  }
}

export function AdminPoliciesManager({ onNotify }: { onNotify: (msg: string, isErr?: boolean) => void }) {
  const [pages, setPages] = React.useState<AdminPolicyPage[]>([])
  const [unreadInquiries, setUnreadInquiries] = React.useState(0)
  const [activeSlug, setActiveSlug] = React.useState("terms")
  const [versions, setVersions] = React.useState<PolicyVersionRow[]>([])
  const [draft, setDraft] = React.useState<AdminPolicyPage | null>(null)
  const [changeNote, setChangeNote] = React.useState("")
  const [newMissingItem, setNewMissingItem] = React.useState("")
  const [loading, setLoading] = React.useState(true)
  const [saving, setSaving] = React.useState(false)

  const loadList = React.useCallback(async () => {
    const res = await apiJson<{ items: AdminPolicyPage[]; unreadInquiries: number }>("/api/admin/policies")
    if (res.ok) {
      setPages(res.data.items ?? [])
      setUnreadInquiries(res.data.unreadInquiries ?? 0)
    } else {
      onNotify(errMsg(res.data, "Failed to load policy pages."), true)
    }
    setLoading(false)
  }, [onNotify])

  const loadPage = React.useCallback(
    async (slug: string) => {
      const res = await apiJson<{ page: AdminPolicyPage; versions: PolicyVersionRow[] }>(
        `/api/admin/policies/${encodeURIComponent(slug)}`
      )
      if (res.ok) {
        setDraft(res.data.page)
        setVersions(res.data.versions ?? [])
        setChangeNote("")
      } else {
        onNotify(errMsg(res.data, "Failed to load policy page."), true)
      }
    },
    [onNotify]
  )

  React.useEffect(() => {
    void loadList()
  }, [loadList])

  React.useEffect(() => {
    void loadPage(activeSlug)
  }, [activeSlug, loadPage])

  const savePage = async (status: "draft" | "published") => {
    if (!draft) return
    setSaving(true)
    try {
      const res = await apiJson<{ ok: boolean; version: number; status: string }>(
        `/api/admin/policies/${encodeURIComponent(draft.slug)}`,
        {
          method: "PUT",
          body: JSON.stringify({
            title: draft.title,
            subtitle: draft.subtitle,
            metaDescription: draft.metaDescription,
            sections: draft.sections.map((s) => ({
              id: s.id.trim() || `sec-${Date.now()}`,
              heading: s.heading.trim(),
              body: s.body.trim(),
              ...(s.bullets && s.bullets.length ? { bullets: s.bullets.map((b) => b.trim()).filter(Boolean) } : {}),
              ...(s.callout && s.callout.trim() ? { callout: s.callout.trim() } : {}),
            })),
            missingDetails: draft.missingDetails.map((m) => m.trim()).filter(Boolean),
            status,
            changeNote: changeNote.trim(),
          }),
        }
      )
      if (!res.ok) {
        onNotify(errMsg(res.data, "Save failed."), true)
        return
      }
      onNotify(
        status === "published"
          ? `Published ${draft.title} (v${res.data.version}). Live website updated.`
          : `Saved draft for ${draft.title} (v${res.data.version}).`
      )
      await Promise.all([loadList(), loadPage(draft.slug)])
    } finally {
      setSaving(false)
    }
  }

  const restoreVersion = async (versionId: string) => {
    if (!draft) return
    setSaving(true)
    try {
      const res = await apiJson<{ ok: boolean; version: number; restoredFrom: number }>(
        `/api/admin/policies/${encodeURIComponent(draft.slug)}/restore/${encodeURIComponent(versionId)}`,
        { method: "POST" }
      )
      if (!res.ok) {
        onNotify(errMsg(res.data, "Restore failed."), true)
        return
      }
      onNotify(`Restored from v${res.data.restoredFrom} and published as v${res.data.version}.`)
      await Promise.all([loadList(), loadPage(draft.slug)])
    } finally {
      setSaving(false)
    }
  }

  const updateSection = (idx: number, patch: Partial<PublicPolicySection>) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            sections: prev.sections.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
          }
        : prev
    )
  }

  const moveSection = (idx: number, delta: -1 | 1) => {
    setDraft((prev) => {
      if (!prev) return prev
      const target = idx + delta
      if (target < 0 || target >= prev.sections.length) return prev
      const next = [...prev.sections]
      ;[next[idx], next[target]] = [next[target], next[idx]]
      return { ...prev, sections: next }
    })
  }

  if (loading) {
    return <div className="rounded-2xl border border-border bg-card p-6 text-xs text-muted-foreground">Loading policy editor…</div>
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-foreground">Policy &amp; Legal Pages</h1>
          <p className="text-xs text-muted-foreground">
            Edit and publish Contact, Terms, Refund, Privacy, and Service Delivery pages. Changes go live immediately without rebuilding.
          </p>
        </div>
        <RouteLink
          to="/admin/tickets/inquiries"
          className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground hover:border-silver/50"
        >
          <Inbox className="size-3.5" aria-hidden="true" />
          Contact Inquiries ({unreadInquiries} new)
        </RouteLink>
      </div>

      {/* Page selector tabs */}
      <div className="flex flex-wrap gap-2">
        {pages.map((p) => {
          const active = p.slug === activeSlug
          return (
            <button
              key={p.slug}
              type="button"
              onClick={() => setActiveSlug(p.slug)}
              className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors ${
                active
                  ? "bg-primary text-primary-foreground"
                  : "border border-border bg-card text-muted-foreground hover:text-foreground"
              }`}
            >
              <span>{p.title}</span>
              <span className="font-mono text-[10px] opacity-75">v{p.version}</span>
              {p.missingDetails.length > 0 && (
                <span
                  title={`${p.missingDetails.length} items pending owner confirmation`}
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                    active ? "bg-amber-400/20 text-amber-200" : "bg-warning/15 text-warning"
                  }`}
                >
                  {p.missingDetails.length}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {draft && (
        <div className="grid gap-6 xl:grid-cols-12">
          <div className="space-y-5 xl:col-span-8">
            {/* Owner confirmation checklist */}
            <div className="rounded-2xl border border-warning/35 bg-warning/5 p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <AlertTriangle className="size-4 text-warning" aria-hidden="true" />
                    Missing Details Flagged for Owner Confirmation ({draft.missingDetails.length})
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    These checklist items are private to Owner Admin. Remove each item once confirmed in the published text below.
                  </p>
                </div>
              </div>
              {draft.missingDetails.length === 0 ? (
                <p className="text-xs text-success flex items-center gap-1.5">
                  <Check className="size-3.5" aria-hidden="true" />
                  All flagged items confirmed for this page.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {draft.missingDetails.map((item, idx) => (
                    <li
                      key={idx}
                      className="flex items-start justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2 text-xs text-foreground"
                    >
                      <span>{item}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((prev) =>
                            prev
                              ? { ...prev, missingDetails: prev.missingDetails.filter((_, i) => i !== idx) }
                              : prev
                          )
                        }
                        className="shrink-0 rounded border border-border px-2 py-0.5 text-[10px] font-medium text-muted-foreground hover:text-foreground"
                      >
                        Mark confirmed
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex gap-2 pt-1">
                <input
                  value={newMissingItem}
                  onChange={(e) => setNewMissingItem(e.target.value)}
                  placeholder="Flag another detail to confirm before Cashfree review…"
                  className="h-9 flex-1 rounded-lg border border-border bg-background px-3 text-xs text-foreground focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newMissingItem.trim()) return
                    setDraft((prev) =>
                      prev
                        ? { ...prev, missingDetails: [...prev.missingDetails, newMissingItem.trim()] }
                        : prev
                    )
                    setNewMissingItem("")
                  }}
                  className="h-9 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground hover:border-silver/50"
                >
                  Add
                </button>
              </div>
            </div>

            {/* Metadata editor */}
            <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-foreground">Page Details — /{draft.slug}</h2>
                <a
                  href={`/${draft.slug}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-silver hover:text-foreground"
                >
                  Open live page <ExternalLink className="size-3" aria-hidden="true" />
                </a>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1 text-xs">
                  <span className="font-medium text-foreground">Title</span>
                  <input
                    value={draft.title}
                    onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                    className="h-9 w-full rounded-lg border border-border bg-background px-3 text-xs text-foreground focus:outline-none"
                  />
                </label>
                <label className="block space-y-1 text-xs">
                  <span className="font-medium text-foreground">Change Note</span>
                  <input
                    value={changeNote}
                    onChange={(e) => setChangeNote(e.target.value)}
                    placeholder="e.g. Added registered business address"
                    className="h-9 w-full rounded-lg border border-border bg-background px-3 text-xs text-foreground focus:outline-none"
                  />
                </label>
              </div>
              <label className="block space-y-1 text-xs">
                <span className="font-medium text-foreground">Subtitle</span>
                <input
                  value={draft.subtitle}
                  onChange={(e) => setDraft({ ...draft, subtitle: e.target.value })}
                  className="h-9 w-full rounded-lg border border-border bg-background px-3 text-xs text-foreground focus:outline-none"
                />
              </label>
              <label className="block space-y-1 text-xs">
                <span className="font-medium text-foreground">SEO Meta Description</span>
                <input
                  value={draft.metaDescription}
                  onChange={(e) => setDraft({ ...draft, metaDescription: e.target.value })}
                  className="h-9 w-full rounded-lg border border-border bg-background px-3 text-xs text-foreground focus:outline-none"
                />
              </label>
            </div>

            {/* Structured sections editor */}
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-foreground">Sections ({draft.sections.length})</h2>
                <button
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      sections: [
                        ...draft.sections,
                        {
                          id: `section-${draft.sections.length + 1}`,
                          heading: "New Section",
                          body: "",
                        },
                      ],
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:border-silver/50"
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  Add section
                </button>
              </div>

              {draft.sections.map((sec, idx) => (
                <div key={`${idx}-${sec.id}`} className="rounded-2xl border border-border bg-card p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                      <input
                        value={sec.heading}
                        onChange={(e) => updateSection(idx, { heading: e.target.value })}
                        placeholder="Section heading"
                        className="h-9 flex-1 rounded-lg border border-border bg-background px-3 text-xs font-semibold text-foreground focus:outline-none"
                      />
                      <input
                        value={sec.id}
                        onChange={(e) => updateSection(idx, { id: e.target.value.replace(/[^a-z0-9-]/gi, "").toLowerCase() })}
                        placeholder="anchor-id"
                        className="h-9 w-32 rounded-lg border border-border bg-background px-2.5 font-mono text-[11px] text-muted-foreground focus:outline-none"
                      />
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => moveSection(idx, -1)}
                        disabled={idx === 0}
                        className="rounded border border-border p-1.5 text-muted-foreground hover:text-foreground disabled:opacity-40"
                        title="Move up"
                      >
                        <ArrowUp className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveSection(idx, 1)}
                        disabled={idx === draft.sections.length - 1}
                        className="rounded border border-border p-1.5 text-muted-foreground hover:text-foreground disabled:opacity-40"
                        title="Move down"
                      >
                        <ArrowDown className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setDraft({ ...draft, sections: draft.sections.filter((_, i) => i !== idx) })
                        }
                        disabled={draft.sections.length <= 1}
                        className="rounded border border-destructive/35 p-1.5 text-destructive disabled:opacity-40"
                        title="Remove section"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  </div>

                  <label className="block space-y-1 text-xs">
                    <span className="text-muted-foreground">Body</span>
                    <textarea
                      rows={3}
                      value={sec.body}
                      onChange={(e) => updateSection(idx, { body: e.target.value })}
                      className="w-full rounded-lg border border-border bg-background p-3 text-xs leading-relaxed text-foreground focus:outline-none"
                    />
                  </label>

                  <label className="block space-y-1 text-xs">
                    <span className="text-muted-foreground">Bullet Points (one per line, optional)</span>
                    <textarea
                      rows={2}
                      value={(sec.bullets ?? []).join("\n")}
                      onChange={(e) =>
                        updateSection(idx, {
                          bullets: e.target.value ? e.target.value.split("\n") : [],
                        })
                      }
                      className="w-full rounded-lg border border-border bg-background p-3 text-xs leading-relaxed text-foreground focus:outline-none"
                    />
                  </label>

                  <label className="block space-y-1 text-xs">
                    <span className="text-muted-foreground">Callout Note (optional)</span>
                    <input
                      value={sec.callout ?? ""}
                      onChange={(e) => updateSection(idx, { callout: e.target.value })}
                      className="h-9 w-full rounded-lg border border-border bg-background px-3 text-xs text-foreground focus:outline-none"
                    />
                  </label>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={saving}
                onClick={() => void savePage("draft")}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-border bg-card px-4 text-xs font-medium text-foreground hover:border-silver/50 disabled:opacity-60"
              >
                <Save className="size-3.5" aria-hidden="true" />
                Save draft
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void savePage("published")}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-primary px-5 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60"
              >
                {saving ? "Publishing…" : "Publish live"}
              </button>
            </div>
          </div>

          {/* Right rail: Version history */}
          <aside className="space-y-4 xl:col-span-4">
            <div className="rounded-2xl border border-border bg-card p-5 space-y-3 xl:sticky xl:top-24">
              <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                <History className="size-3.5" aria-hidden="true" />
                Version History ({versions.length})
              </h2>
              <p className="text-[11px] text-muted-foreground">
                Current live version: <span className="font-mono text-foreground">v{draft.version}</span> ({draft.status})
              </p>
              {versions.length === 0 ? (
                <p className="py-4 text-xs text-muted-foreground">No saved revisions yet. Initial seed content is active.</p>
              ) : (
                <ul className="divide-y divide-border max-h-96 overflow-y-auto">
                  {versions.map((v) => (
                    <li key={v.id} className="py-2.5 flex items-start justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-medium text-foreground">
                          v{v.version} · <span className="text-muted-foreground">{v.status}</span>
                        </p>
                        <p className="text-[11px] text-muted-foreground truncate">{v.change_note || v.title}</p>
                        <p className="text-[10px] text-muted-foreground">{fmtDate(v.created_at)}</p>
                      </div>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void restoreVersion(v.id)}
                        className="inline-flex shrink-0 items-center gap-1 rounded border border-border px-2 py-1 text-[10px] font-medium text-foreground hover:border-silver/50"
                      >
                        <RotateCcw className="size-3" aria-hidden="true" />
                        Restore
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}

export function AdminContactInquiriesView({ onNotify }: { onNotify: (msg: string, isErr?: boolean) => void }) {
  const [items, setItems] = React.useState<ContactInquiryRow[]>([])
  const [statusFilter, setStatusFilter] = React.useState("")
  const [loading, setLoading] = React.useState(true)

  const load = React.useCallback(async () => {
    setLoading(true)
    const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : ""
    const res = await apiJson<{ items: ContactInquiryRow[] }>(`/api/admin/policies/contact-inquiries${qs}`)
    if (res.ok) setItems(res.data.items ?? [])
    else onNotify(errMsg(res.data, "Failed to load inquiries."), true)
    setLoading(false)
  }, [statusFilter, onNotify])

  React.useEffect(() => {
    void load()
  }, [load])

  const setStatus = async (id: string, status: ContactInquiryRow["status"]) => {
    const res = await apiJson(`/api/admin/policies/contact-inquiries/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    })
    if (!res.ok) {
      onNotify(errMsg(res.data, "Update failed."), true)
      return
    }
    onNotify(`Inquiry marked ${status}.`)
    void load()
  }

  const remove = async (id: string) => {
    const res = await apiJson(`/api/admin/policies/contact-inquiries/${encodeURIComponent(id)}`, {
      method: "DELETE",
    })
    if (!res.ok) {
      onNotify(errMsg(res.data, "Delete failed."), true)
      return
    }
    onNotify("Inquiry deleted.")
    void load()
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-foreground">Contact Form Inquiries</h1>
          <p className="text-xs text-muted-foreground">
            Messages submitted via https://billing.hypebite.host/contact (rate-limited with spam filtering).
          </p>
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-9 rounded-lg border border-border bg-card px-3 text-xs text-foreground"
        >
          <option value="">All statuses</option>
          <option value="new">New</option>
          <option value="read">Read</option>
          <option value="replied">Replied</option>
          <option value="spam">Spam</option>
          <option value="closed">Closed</option>
        </select>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-border bg-card p-6 text-xs text-muted-foreground">Loading inquiries…</div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-border bg-card p-10 text-center text-xs text-muted-foreground">
          No contact form inquiries found.
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((inq) => (
            <div key={inq.id} className="rounded-2xl border border-border bg-card p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-foreground">{inq.subject}</p>
                  <p className="text-xs text-muted-foreground">
                    {inq.name} · <a href={`mailto:${inq.email}`} className="font-mono hover:underline">{inq.email}</a> ·{" "}
                    <span className="uppercase">{inq.department}</span> · {fmtDate(inq.created_at)}
                  </p>
                </div>
                <span className="rounded-full border border-border px-2.5 py-0.5 text-[10px] font-semibold uppercase text-foreground">
                  {inq.status}
                </span>
              </div>
              <p className="text-xs leading-relaxed text-foreground/90 whitespace-pre-line">{inq.message}</p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {(["read", "replied", "closed", "spam"] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void setStatus(inq.id, s)}
                    className="rounded-lg border border-border bg-background px-2.5 py-1 text-[11px] font-medium capitalize text-foreground hover:border-silver/50"
                  >
                    Mark {s}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => void remove(inq.id)}
                  className="ml-auto rounded-lg border border-destructive/35 px-2.5 py-1 text-[11px] font-medium text-destructive"
                >
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
