import { AdminRecords } from "./admin-records"
import {
  Bell,
  Download,
  Gift,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  UserCheck,
  UserX,
} from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { useDebouncedValue } from "../../hooks/use-debounced-value"
import { RouteLink } from "../../router"
import { DurationSelect, LocationSelect, PlanCascadeSelector } from "./selectors"

function inr(paise: unknown): string {
  const n = Number(paise)
  if (!Number.isFinite(n)) return "₹0"
  return `₹${(n / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
}
function fmtDate(val: unknown): string {
  if (!val) return "—"
  try { return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(String(val))) } catch { return String(val) }
}

const RESTRICTIONS: Array<{ key: string; label: string }> = [
  { key: "block_purchases", label: "Block new purchases" },
  { key: "block_coupons", label: "Block coupon redemption" },
  { key: "block_hourly_lab", label: "Block Hourly Lab bookings" },
  { key: "block_upgrades", label: "Block upgrades" },
  { key: "block_tickets", label: "Restrict new ticket creation" },
  { key: "require_extra_verification", label: "Require extra verification" },
  { key: "disable_login", label: "Temporarily disable login" },
  { key: "require_password_reset", label: "Require password reset" },
  { key: "restrict_billing_edits", label: "Restrict billing edits" },
]

export function AdminCustomersManager({
  pathname,
  onNotify,
}: {
  pathname: string
  onNotify: (msg: string, isErr?: boolean) => void
}) {
  const isCreate = pathname === "/admin/customers/create"
  const isSuspendedView = pathname === "/admin/suspended"
  const isDeletionsView = pathname === "/admin/deletion-requests"
  const isOwnersView = pathname === "/admin/owners" || pathname === "/admin/owners/invite"
  const detailMatch = pathname.match(/^\/admin\/customers\/([^/]+)/)
  const detailId = detailMatch && detailMatch[1] !== "create" ? decodeURIComponent(detailMatch[1]) : null

  const [customers, setCustomers] = React.useState<Array<Record<string, unknown>>>([])
  const [kpis, setKpis] = React.useState<Record<string, number>>({})
  const [total, setTotal] = React.useState(0)
  const [page, setPage] = React.useState(1)
  const [q, setQ] = React.useState("")
  const debouncedQ = useDebouncedValue(q, 250)
  const [statusFilter, setStatusFilter] = React.useState(isSuspendedView ? "suspended" : "")
  const [sort, setSort] = React.useState("createdAt")
  const [loading, setLoading] = React.useState(true)

  // Detail state
  const [detail, setDetail] = React.useState<Record<string, unknown> | null>(null)
  const [tab, setTab] = React.useState("overview")
  const [noteBody, setNoteBody] = React.useState("")
  const [noteCat, setNoteCat] = React.useState("general")
  const [notifSubj, setNotifSubj] = React.useState("")
  const [notifBody, setNotifBody] = React.useState("")
  const [notifCh, setNotifCh] = React.useState<"in_app" | "email" | "discord_dm" | "all">("in_app")
  const [grantForm, setGrantForm] = React.useState({ name: "", planId: "", productKind: "minecraft", tier: "budget", gameSlug: "", location: "loc-delhi", duration: "d:30", reason: "" })
  const [restrDraft, setRestrDraft] = React.useState<Record<string, unknown>>({})

  // Create customer invite
  const [inviteForm, setInviteForm] = React.useState({ firstName: "", lastName: "", email: "", phone: "", companyName: "", welcomeMessage: "", sendEmail: true })
  // Owners & deletions
  const [ownersData, setOwnersData] = React.useState<{ owners: Array<Record<string, unknown>>; invitations: Array<Record<string, unknown>> }>({ owners: [], invitations: [] })
  const [ownerInvite, setOwnerInvite] = React.useState({ name: "", email: "" })
  const [promoteEmail, setPromoteEmail] = React.useState("")
  const [deletions, setDeletions] = React.useState<Array<Record<string, unknown>>>([])

  // Inline 2FA / Email verification code re-authentication modal (auto-retries pending sensitive action!)
  const [reauthPrompt, setReauthPrompt] = React.useState<{
    method: "totp" | "email_otp"
    code: string
    emailSentTo: string | null
    sendingOtp: boolean
    busy: boolean
    error: string
    retry: () => Promise<boolean>
  } | null>(null)

  // Suspend reason confirmation modal
  const [suspendTarget, setSuspendTarget] = React.useState<{ id: string; name: string; reason: string } | null>(null)

  React.useEffect(() => { setStatusFilter(isSuspendedView ? "suspended" : "") }, [isSuspendedView])

  const loadList = React.useCallback(async () => {
    setLoading(true)
    const params = new URLSearchParams({ page: String(page), limit: "20", sort })
    if (debouncedQ.trim()) params.set("q", debouncedQ.trim())
    if (statusFilter) params.set("status", statusFilter)
    const r = await apiJson<{ items: Array<Record<string, unknown>>; kpis: Record<string, number>; total: number }>(`/api/admin/customers?${params}`)
    if (r.ok) {
      setCustomers(r.data.items ?? [])
      setKpis(r.data.kpis ?? {})
      setTotal(r.data.total ?? 0)
    } else onNotify(String((r.data as { error?: string })?.error ?? "Failed to load customers."), true)
    setLoading(false)
  }, [page, debouncedQ, statusFilter, sort, onNotify])

  const loadDetail = React.useCallback(async (uid: string) => {
    setLoading(true)
    const r = await apiJson<Record<string, unknown>>(`/api/admin/customers/${encodeURIComponent(uid)}`)
    if (r.ok) {
      setDetail(r.data)
      setRestrDraft((r.data.restrictions as Record<string, unknown>) ?? {})
    } else onNotify(String((r.data as { error?: string })?.error ?? "Customer not found."), true)
    setLoading(false)
  }, [onNotify])

  const loadOwners = React.useCallback(async () => {
    const r = await apiJson<{ owners: Array<Record<string, unknown>>; invitations: Array<Record<string, unknown>> }>("/api/admin/owners")
    if (r.ok) setOwnersData({ owners: r.data.owners ?? [], invitations: r.data.invitations ?? [] })
  }, [])

  const loadDeletions = React.useCallback(async () => {
    const r = await apiJson<{ items: Array<Record<string, unknown>> }>("/api/admin/deletion-requests")
    if (r.ok) setDeletions(r.data.items ?? [])
  }, [])

  React.useEffect(() => {
    if (detailId) void loadDetail(detailId)
    else if (isOwnersView) { void loadOwners(); setLoading(false) }
    else if (isDeletionsView) { void loadDeletions(); setLoading(false) }
    else void loadList()
  }, [detailId, isOwnersView, isDeletionsView, loadDetail, loadOwners, loadDeletions, loadList])

  const action = async (url: string, method: "POST" | "PUT" | "PATCH" | "DELETE", body: unknown, okMsg: string): Promise<boolean> => {
    const r = await apiJson(url, { method, body: JSON.stringify(body) })
    const errPayload = r.data as { error?: string; code?: string } | null
    if (!r.ok) {
      if (r.status === 403 && errPayload?.code === "RECENT_AUTH_REQUIRED") {
        setReauthPrompt({
          method: "totp",
          code: "",
          emailSentTo: null,
          sendingOtp: false,
          busy: false,
          error: "",
          retry: () => action(url, method, body, okMsg),
        })
        return false
      }
      onNotify(String(errPayload?.error ?? "Action failed."), true)
      return false
    }
    onNotify(okMsg)
    if (detailId) void loadDetail(detailId)
    else if (isOwnersView) void loadOwners()
    else if (isDeletionsView) void loadDeletions()
    else void loadList()
    return true
  }

  const sendReauthEmailOtp = async () => {
    setReauthPrompt((p) => (p ? { ...p, sendingOtp: true, error: "" } : null))
    const res = await apiJson<{ ok?: boolean; maskedEmail?: string; error?: string }>("/api/account/reauth/send-otp", {
      method: "POST",
    })
    if (!res.ok) {
      setReauthPrompt((p) => (p ? { ...p, sendingOtp: false, error: res.data?.error ?? "Could not send email code." } : null))
      return
    }
    setReauthPrompt((p) =>
      p
        ? {
            ...p,
            method: "email_otp",
            sendingOtp: false,
            emailSentTo: res.data?.maskedEmail ?? "your email",
            error: "",
          }
        : null
    )
  }

  const reauthModal = reauthPrompt ? (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          const cleanCode = reauthPrompt.code.replace(/\D/g, "").slice(0, 6)
          if (cleanCode.length !== 6) {
            setReauthPrompt((p) => (p ? { ...p, error: "Enter the 6-digit verification code." } : null))
            return
          }
          setReauthPrompt((p) => (p ? { ...p, busy: true, error: "" } : null))
          const res = await apiJson<{ ok?: boolean; error?: string }>("/api/account/reauth/verify-code", {
            method: "POST",
            body: JSON.stringify({ method: reauthPrompt.method, code: cleanCode }),
          })
          if (!res.ok) {
            setReauthPrompt((p) => (p ? { ...p, busy: false, error: res.data?.error ?? "Invalid verification code." } : null))
            return
          }
          const retryFn = reauthPrompt.retry
          setReauthPrompt(null)
          onNotify("Verified. Continuing action…")
          void retryFn()
        }}
        className="w-full max-w-md rounded-2xl border border-border bg-card p-6 space-y-4 shadow-2xl"
      >
        <div>
          <h2 className="text-base font-semibold text-foreground">Security verification required</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Verify with your 6-digit Authenticator 2FA code or an email verification code to continue.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-border bg-background p-1 text-xs">
          <button
            type="button"
            onClick={() => setReauthPrompt((p) => (p ? { ...p, method: "totp", code: "", error: "" } : null))}
            className={`h-8 rounded-lg font-medium transition-colors ${
              reauthPrompt.method === "totp" ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Authenticator 2FA
          </button>
          <button
            type="button"
            onClick={() => {
              setReauthPrompt((p) => (p ? { ...p, method: "email_otp", code: "", error: "" } : null))
              if (!reauthPrompt.emailSentTo && !reauthPrompt.sendingOtp) {
                void sendReauthEmailOtp()
              }
            }}
            className={`h-8 rounded-lg font-medium transition-colors ${
              reauthPrompt.method === "email_otp" ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Email Code
          </button>
        </div>
        {reauthPrompt.method === "email_otp" && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-surface-subtle px-3 py-2 text-[11px] text-muted-foreground">
            <span>
              {reauthPrompt.sendingOtp
                ? "Sending 6-digit code…"
                : reauthPrompt.emailSentTo
                  ? `Code sent to ${reauthPrompt.emailSentTo}`
                  : "Request a 6-digit code via email"}
            </span>
            <button
              type="button"
              disabled={reauthPrompt.sendingOtp}
              onClick={() => void sendReauthEmailOtp()}
              className="shrink-0 font-medium text-foreground underline underline-offset-4 disabled:opacity-50"
            >
              {reauthPrompt.emailSentTo ? "Resend" : "Send code"}
            </button>
          </div>
        )}
        {reauthPrompt.error && (
          <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {reauthPrompt.error}
          </p>
        )}
        <input
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          required
          autoFocus
          value={reauthPrompt.code}
          onChange={(e) => setReauthPrompt((p) => (p ? { ...p, code: e.target.value.replace(/\D/g, "").slice(0, 6) } : null))}
          placeholder="000000"
          className="h-11 w-full rounded-xl border border-input bg-background px-3 text-center font-mono text-lg tracking-[0.35em] text-foreground"
        />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => setReauthPrompt(null)} className="h-9 rounded-xl border border-border px-4 text-xs">
            Cancel
          </button>
          <button type="submit" disabled={reauthPrompt.busy || reauthPrompt.code.length !== 6} className="h-9 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-50">
            {reauthPrompt.busy ? "Verifying…" : "Verify & Continue"}
          </button>
        </div>
      </form>
    </div>
  ) : null

  const suspendModal = suspendTarget ? (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          const target = suspendTarget
          setSuspendTarget(null)
          await action(
            `/api/admin/customers/${encodeURIComponent(target.id)}/suspend`,
            "POST",
            { reason: target.reason.trim() || "Administrative suspension" },
            `${target.name} has been suspended and all active sessions were revoked.`
          )
        }}
        className="w-full max-w-md rounded-2xl border border-border bg-card p-6 space-y-4 shadow-2xl"
      >
        <div>
          <h2 className="text-base font-semibold text-foreground">Suspend account</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            This will immediately revoke all active sessions and block sign-in for <strong className="text-foreground">{suspendTarget.name}</strong>.
          </p>
        </div>
        <input
          type="text"
          value={suspendTarget.reason}
          onChange={(e) => setSuspendTarget((p) => (p ? { ...p, reason: e.target.value } : null))}
          placeholder="Suspension reason (e.g. Terms violation, unpaid dispute)"
          className="h-10 w-full rounded-xl border border-input bg-background px-3 text-xs text-foreground"
        />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => setSuspendTarget(null)} className="h-9 rounded-xl border border-border px-4 text-xs">
            Cancel
          </button>
          <button type="submit" className="h-9 rounded-xl bg-destructive px-4 text-xs font-semibold text-destructive-foreground">
            Suspend Account
          </button>
        </div>
      </form>
    </div>
  ) : null

  if (isOwnersView) {
    return (
      <div className="space-y-5">
        {reauthModal}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-foreground">Owner Account Management</h1>
            <p className="text-xs text-muted-foreground">Strict two-role model (Customer | Owner). Authenticator 2FA is optional; email verification code is required for Owner login.</p>
          </div>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <form onSubmit={(e) => { e.preventDefault(); void action("/api/admin/owners/invite", "POST", ownerInvite, "Owner invitation sent.").then((ok) => ok && setOwnerInvite({ name: "", email: "" })) }} className="rounded-2xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-sm font-semibold text-foreground">Invite New Owner</h2>
            <div className="flex flex-wrap gap-2">
              <input required value={ownerInvite.name} onChange={(e) => setOwnerInvite({ ...ownerInvite, name: e.target.value })} placeholder="Owner full name" className="h-9 flex-1 min-w-[150px] rounded-xl border border-input bg-background px-3 text-xs" />
              <input required type="email" value={ownerInvite.email} onChange={(e) => setOwnerInvite({ ...ownerInvite, email: e.target.value })} placeholder="owner@domain.com" className="h-9 flex-1 min-w-[180px] rounded-xl border border-input bg-background px-3 text-xs" />
              <button type="submit" className="h-9 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground">Invite Owner</button>
            </div>
          </form>
          <form onSubmit={(e) => { e.preventDefault(); void action("/api/admin/owners/promote", "POST", { email: promoteEmail }, "Account promoted to Owner.").then((ok) => ok && setPromoteEmail("")) }} className="rounded-2xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-sm font-semibold text-foreground">Promote Existing Account</h2>
            <div className="flex flex-wrap gap-2">
              <input required type="email" value={promoteEmail} onChange={(e) => setPromoteEmail(e.target.value)} placeholder="Existing customer email" className="h-9 flex-1 min-w-[200px] rounded-xl border border-input bg-background px-3 text-xs" />
              <button type="submit" className="h-9 rounded-xl border border-silver/45 bg-accent px-4 text-xs font-semibold text-foreground">Promote</button>
            </div>
          </form>
        </div>
        <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
          <h2 className="text-sm font-semibold text-foreground">Active Owners ({ownersData.owners.length})</h2>
          <div className="divide-y divide-border text-xs">
            {ownersData.owners.map((o) => (
              <div key={String(o.id)} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <p className="font-semibold text-foreground">{String(o.name)} <span className="font-mono text-muted-foreground">({String(o.email)})</span></p>
                  <p className="text-[11px] text-muted-foreground">2FA: {o.twoFactorEnabled ? "Enabled (Optional)" : "Optional · Email OTP active"} · Joined {fmtDate(o.createdAt)}</p>
                </div>
                <button type="button" onClick={() => void action(`/api/admin/owners/${encodeURIComponent(String(o.id))}/demote`, "POST", {}, "Owner demoted.")} className="rounded-lg border border-destructive/40 px-3 py-1.5 text-[11px] text-destructive">Remove Owner</button>
              </div>
            ))}
          </div>
        </div>
        {ownersData.invitations.length > 0 && (
          <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-sm font-semibold text-foreground">Pending Invitations ({ownersData.invitations.length})</h2>
            <div className="divide-y divide-border text-xs">
              {ownersData.invitations.map((inv) => (
                <div key={String(inv.id)} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div>
                    <p className="font-medium text-foreground">{String(inv.name)} <span className="font-mono text-muted-foreground">({String(inv.email)})</span></p>
                    <p className="text-[11px] text-muted-foreground">Status: {String(inv.status)} · Expires {fmtDate(inv.expires_at)}</p>
                  </div>
                  <button type="button" onClick={() => void action(`/api/admin/owners/invitations/${encodeURIComponent(String(inv.id))}`, "DELETE", {}, "Invitation cancelled.")} className="rounded-lg border border-border px-3 py-1 text-[11px] text-muted-foreground hover:text-destructive">Cancel</button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    )
  }

  if (isDeletionsView) {
    return (
      <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
        <h1 className="text-xl font-semibold text-foreground">Account Deletion Requests ({deletions.length})</h1>
        {deletions.length === 0 ? <p className="py-8 text-center text-xs text-muted-foreground">No pending account deletion requests.</p> : (
          <div className="space-y-2.5">
            {deletions.map((r) => (
              <div key={String(r.id)} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-subtle p-4 text-xs">
                <div>
                  <p className="font-semibold text-foreground">{String(r.name)} ({String(r.email)}) · {String(r.status).toUpperCase()}</p>
                  <p className="text-muted-foreground">{String(r.reason || "No reason supplied")} · Requested {fmtDate(r.requested_at)}</p>
                </div>
                {r.status !== "cancelled" && r.status !== "completed" && (
                  <button type="button" onClick={() => void action(`/api/admin/deletion-requests/${encodeURIComponent(String(r.id))}/cancel`, "POST", {}, "Deletion request cancelled.")} className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-3 text-xs">
                    <Trash2 className="size-3.5" /> Cancel deletion
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  if (isCreate) {
    return (
      <form onSubmit={(e) => { e.preventDefault(); void action("/api/admin/customers", "POST", inviteForm, "Customer invitation queued (no Owner-known password created).").then((ok) => ok && setInviteForm({ firstName: "", lastName: "", email: "", phone: "", companyName: "", welcomeMessage: "", sendEmail: true })) }} className="rounded-2xl border border-border bg-card p-6 space-y-4 max-w-2xl">
        <div>
          <h1 className="text-lg font-semibold text-foreground">Invite / Create Customer Account</h1>
          <p className="text-xs text-muted-foreground">Sends a secure single-use setup link. Owners never create or view plaintext customer passwords.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <input required value={inviteForm.firstName} onChange={(e) => setInviteForm({ ...inviteForm, firstName: e.target.value })} placeholder="First name" className="h-9 rounded-xl border border-input bg-background px-3 text-xs" />
          <input value={inviteForm.lastName} onChange={(e) => setInviteForm({ ...inviteForm, lastName: e.target.value })} placeholder="Last name" className="h-9 rounded-xl border border-input bg-background px-3 text-xs" />
          <input required type="email" value={inviteForm.email} onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })} placeholder="customer@domain.com" className="h-9 rounded-xl border border-input bg-background px-3 text-xs sm:col-span-2" />
          <input value={inviteForm.phone} onChange={(e) => setInviteForm({ ...inviteForm, phone: e.target.value })} placeholder="Phone (optional)" className="h-9 rounded-xl border border-input bg-background px-3 text-xs" />
          <input value={inviteForm.companyName} onChange={(e) => setInviteForm({ ...inviteForm, companyName: e.target.value })} placeholder="Company (optional)" className="h-9 rounded-xl border border-input bg-background px-3 text-xs" />
        </div>
        <textarea rows={3} value={inviteForm.welcomeMessage} onChange={(e) => setInviteForm({ ...inviteForm, welcomeMessage: e.target.value })} placeholder="Optional welcome message included in invitation email" className="w-full rounded-xl border border-input bg-background p-3 text-xs" />
        <label className="flex items-center gap-2 text-xs text-foreground">
          <input type="checkbox" checked={inviteForm.sendEmail} onChange={(e) => setInviteForm({ ...inviteForm, sendEmail: e.target.checked })} className="size-4 accent-foreground" />
          Send account activation email immediately
        </label>
        <div className="flex gap-2">
          <button type="submit" className="h-9 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground">Send invitation</button>
          <RouteLink to="/admin/customers" className="inline-flex h-9 items-center rounded-xl border border-border px-4 text-xs">Cancel</RouteLink>
        </div>
      </form>
    )
  }

  if (detailId && detail) {
    const c = (detail.customer as Record<string, unknown>) ?? {}
    const tabs = ["overview", "services", "invoices", "payments", "tickets", "sessions", "restrictions", "notes", "grants", "notify", "activity"]
    return (
      <div className="space-y-5">
        {reauthModal}
        {suspendModal}
        <div className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-border bg-card p-5">
          <div>
            <RouteLink to="/admin/customers" className="text-[11px] text-muted-foreground hover:underline">← Back to customers</RouteLink>
            <h1 className="mt-1 text-xl font-semibold text-foreground">{String(c.name)} <span className="font-mono text-xs text-muted-foreground">{String(c.customer_code ?? c.id)}</span></h1>
            <p className="text-xs text-muted-foreground">
              {String(c.email)} · Role: <strong className="uppercase">{String(c.role)}</strong> · Verified: {c.emailVerified ? "Yes" : "No"} · MFA: {c.twoFactorEnabled ? "On" : "Off"} · Spent: {inr(c.lifetimeSpentPaise)} · Due: {inr(c.outstandingPaise)}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void action(`/api/admin/customers/${encodeURIComponent(String(c.id))}/password-reset`, "POST", {}, "Password reset queued.")} className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-3 text-xs"><KeyRound className="size-3.5" /> Reset PW</button>
            <button type="button" onClick={() => void action(`/api/admin/customers/${encodeURIComponent(String(c.id))}/sessions/revoke`, "POST", {}, "All sessions revoked.")} className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-3 text-xs"><Lock className="size-3.5" /> Revoke sessions</button>
            {c.suspended_at ? (
              <button type="button" onClick={() => void action(`/api/admin/customers/${encodeURIComponent(String(c.id))}/restore`, "POST", { reason: "Owner restore" }, "Account restored.")} className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground"><UserCheck className="size-3.5" /> Restore</button>
            ) : (
              <button type="button" onClick={() => setSuspendTarget({ id: String(c.id), name: String(c.name || c.email), reason: "" })} className="inline-flex h-8 items-center gap-1 rounded-lg border border-destructive/40 bg-destructive/10 px-3 text-xs font-semibold text-destructive"><UserX className="size-3.5" /> Suspend</button>
            )}
          </div>
        </div>

        <div className="flex gap-1 overflow-x-auto rounded-xl border border-border bg-card p-1">
          {tabs.map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)} className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize ${tab === t ? "bg-accent text-foreground" : "text-muted-foreground"}`}>{t}</button>
          ))}
        </div>

        <div className="rounded-2xl border border-border bg-card p-5 text-xs">
          {tab === "restrictions" ? (
            <div className="space-y-4">
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {RESTRICTIONS.map((r) => (
                  <label key={r.key} className="flex items-center justify-between rounded-xl border border-border bg-surface-subtle px-3 py-2">
                    <span>{r.label}</span>
                    <input type="checkbox" checked={Boolean(restrDraft[r.key])} onChange={(e) => setRestrDraft((p) => ({ ...p, [r.key]: e.target.checked }))} className="size-4 accent-foreground" />
                  </label>
                ))}
              </div>
              <input value={String(restrDraft.customer_message ?? "")} onChange={(e) => setRestrDraft((p) => ({ ...p, customer_message: e.target.value }))} placeholder="Customer-facing explanation" className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs" />
              <button
                type="button"
                onClick={() => void action(`/api/admin/customers/${encodeURIComponent(String(c.id))}/restrictions`, "PUT", {
                  blockPurchases: Boolean(restrDraft.block_purchases),
                  blockCoupons: Boolean(restrDraft.block_coupons),
                  blockHourlyLab: Boolean(restrDraft.block_hourly_lab),
                  blockUpgrades: Boolean(restrDraft.block_upgrades),
                  blockTickets: Boolean(restrDraft.block_tickets),
                  requireExtraVerification: Boolean(restrDraft.require_extra_verification),
                  disableLogin: Boolean(restrDraft.disable_login),
                  requirePasswordReset: Boolean(restrDraft.require_password_reset),
                  restrictBillingEdits: Boolean(restrDraft.restrict_billing_edits),
                  customerMessage: String(restrDraft.customer_message ?? ""),
                }, "Restrictions saved & enforced server-side.")}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground"
              >
                <ShieldAlert className="size-3.5" /> Save restrictions
              </button>
            </div>
          ) : tab === "notes" ? (
            <div className="space-y-4">
              <form onSubmit={(e) => { e.preventDefault(); void action(`/api/admin/customers/${encodeURIComponent(String(c.id))}/notes`, "POST", { note: noteBody, category: noteCat }, "Private Owner note saved.").then((ok) => ok && setNoteBody("")) }} className="flex flex-wrap gap-2">
                <select value={noteCat} onChange={(e) => setNoteCat(e.target.value)} className="h-9 rounded-xl border border-input bg-background px-3 text-xs">
                  {["general", "billing", "technical", "security", "followup", "service", "dispute"].map((ct) => <option key={ct} value={ct}>{ct}</option>)}
                </select>
                <input required minLength={2} value={noteBody} onChange={(e) => setNoteBody(e.target.value)} placeholder="Private Owner-only internal note…" className="h-9 flex-1 min-w-[220px] rounded-xl border border-input bg-background px-3 text-xs" />
                <button type="submit" className="h-9 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground">Add note</button>
              </form>
              <div className="divide-y divide-border">
                {((detail.notes as Array<Record<string, unknown>>) ?? []).map((n) => (
                  <div key={String(n.id)} className="flex items-start justify-between gap-2 py-2.5">
                    <div>
                      <p className="text-foreground"><span className="mr-2 rounded border border-border px-1.5 py-0.5 text-[10px] uppercase">{String(n.category ?? "general")}</span>{String(n.note)}</p>
                      <p className="text-[11px] text-muted-foreground">{String(n.author_email ?? "Owner")} · {fmtDate(n.created_at)}</p>
                    </div>
                    <button type="button" onClick={() => void action(`/api/admin/customers/${encodeURIComponent(String(c.id))}/notes/${encodeURIComponent(String(n.id))}`, "PATCH", { pinned: !n.pinned }, n.pinned ? "Unpinned." : "Pinned.")} className="rounded border border-border px-2 py-1 text-[10px]">{n.pinned ? "Unpin" : "Pin"}</button>
                  </div>
                ))}
              </div>
            </div>
          ) : tab === "grants" ? (
            <form onSubmit={(e) => {
              e.preventDefault()
              const days = grantForm.duration.startsWith("h:") ? 1 : Number(grantForm.duration.split(":")[1] ?? 30)
              void action(`/api/admin/customers/${encodeURIComponent(String(c.id))}/grants`, "POST", {
                name: grantForm.name,
                planId: grantForm.planId,
                productKind: grantForm.productKind,
                location: grantForm.location,
                durationDays: days,
                reason: grantForm.reason,
              }, "Complimentary grant recorded separately from paid revenue.")
            }} className="space-y-4 max-w-2xl">
              <h3 className="text-sm font-semibold text-foreground inline-flex items-center gap-1.5"><Gift className="size-4" /> Grant Complimentary Service</h3>
              <input required value={grantForm.name} onChange={(e) => setGrantForm({ ...grantForm, name: e.target.value })} placeholder="Service name (e.g. Community SMP)" className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs" />
              <PlanCascadeSelector
                category={grantForm.productKind}
                tier={grantForm.tier}
                gameSlug={grantForm.gameSlug}
                planId={grantForm.planId}
                cycle="monthly"
                onCategoryChange={(productKind) => setGrantForm((p) => ({ ...p, productKind }))}
                onTierChange={(tier) => setGrantForm((p) => ({ ...p, tier }))}
                onGameChange={(gameSlug) => setGrantForm((p) => ({ ...p, gameSlug }))}
                onPlanChange={(planId, pl) => setGrantForm((p) => ({ ...p, planId, name: p.name || (pl ? `${pl.name} Server` : "") }))}
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <LocationSelect value={grantForm.location} onChange={(locId, loc) => setGrantForm((p) => ({ ...p, location: loc ? String(loc.name) : locId }))} />
                <DurationSelect value={grantForm.duration} onChange={(duration) => setGrantForm((p) => ({ ...p, duration }))} allowNoExpiry={false} />
              </div>
              <input required value={grantForm.reason} onChange={(e) => setGrantForm({ ...grantForm, reason: e.target.value })} placeholder="Required administrative reason" className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs" />
              <button type="submit" disabled={!grantForm.planId} className="h-9 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-45">Issue grant</button>
            </form>
          ) : tab === "notify" ? (
            <form onSubmit={(e) => { e.preventDefault(); void action(`/api/admin/customers/${encodeURIComponent(String(c.id))}/notifications`, "POST", { channel: notifCh, subject: notifSubj, message: notifBody }, "Notification dispatched.").then((ok) => { if (ok) { setNotifSubj(""); setNotifBody("") } }) }} className="space-y-3 max-w-xl">
              <h3 className="text-sm font-semibold text-foreground inline-flex items-center gap-1.5"><Bell className="size-4" /> Send Customer Notification</h3>
              <select value={notifCh} onChange={(e) => setNotifCh(e.target.value as typeof notifCh)} className="h-9 rounded-xl border border-input bg-background px-3 text-xs">
                <option value="in_app">In-app dashboard bell</option>
                <option value="email">Transactional email</option>
                <option value="discord_dm">Discord DM</option>
                <option value="all">All channels</option>
              </select>
              <input required value={notifSubj} onChange={(e) => setNotifSubj(e.target.value)} placeholder="Subject / title" className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs" />
              <textarea required rows={3} value={notifBody} onChange={(e) => setNotifBody(e.target.value)} placeholder="Message body" className="w-full rounded-xl border border-input bg-background p-3 text-xs" />
              <button type="submit" className="h-9 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground">Send now</button>
            </form>
          ) : (
            <AdminRecords value={tab === "overview" ? { customer: c, profile: detail.profile, pterodactylAccount: detail.pterodactylAccount } : detail[tab]} />
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {reauthModal}
      {suspendModal}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-foreground">{isSuspendedView ? "Suspended Accounts" : "Customer & Account Management"}</h1>
          <p className="text-xs text-muted-foreground">Search by ID, email, Discord ID, Pterodactyl user ID, invoice number, or server ID.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <RouteLink to="/admin/customers/create" className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground"><Plus className="size-3.5" /> Invite Customer</RouteLink>
          <a href="/api/admin/customers/export.csv" className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-xs font-medium"><Download className="size-3.5" /> Export CSV</a>
          <button type="button" onClick={() => void loadList()} className="inline-flex h-9 items-center rounded-xl border border-border bg-card px-3 text-xs"><RefreshCw className="size-3.5" /></button>
        </div>
      </div>

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {[
          ["Total Customers", kpis.total_customers ?? 0],
          ["Verified", kpis.verified_customers ?? 0],
          ["Discord Linked", kpis.discord_linked ?? 0],
          ["MFA Enabled", kpis.mfa_enabled ?? 0],
          ["Active Services", kpis.with_active_services ?? 0],
          ["Overdue Invoices", kpis.with_overdue_invoices ?? 0],
          ["Suspended", kpis.suspended_customers ?? 0],
          ["Pending Deletions", kpis.pending_deletions ?? 0],
        ].map(([lbl, val]) => (
          <div key={String(lbl)} className="rounded-2xl border border-border bg-card p-3.5">
            <p className="text-[11px] text-muted-foreground">{String(lbl)}</p>
            <p className="mt-1 text-lg font-semibold tabular-nums text-foreground">{String(val)}</p>
          </div>
        ))}
      </div>

      <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
        <div className="flex flex-wrap gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search ID, email, username, Discord, invoice, server…" className="h-9 min-w-[240px] flex-1 rounded-xl border border-input bg-background px-3 text-xs" />
          <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1) }} className="h-9 rounded-xl border border-input bg-background px-3 text-xs">
            <option value="">All accounts</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
            <option value="verified">Email verified</option>
            <option value="unverified">Unverified</option>
            <option value="mfa">MFA enabled</option>
            <option value="discord">Discord linked</option>
            <option value="owner">Owners</option>
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value)} className="h-9 rounded-xl border border-input bg-background px-3 text-xs">
            <option value="createdAt">Newest</option>
            <option value="spending">Highest spent</option>
            <option value="services">Most services</option>
            <option value="email">Email</option>
          </select>
          <button type="button" onClick={() => { setPage(1); void loadList() }} className="h-9 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground">Apply</button>
        </div>

        {loading ? <div className="h-44 animate-pulse rounded-xl bg-surface-subtle" /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead>
                <tr className="border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className="py-2 pr-3">Customer</th>
                  <th className="py-2 pr-3">Email / Role</th>
                  <th className="py-2 pr-3">Discord</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Services</th>
                  <th className="py-2 pr-3">Spent / Due</th>
                  <th className="py-2 pr-3">Joined</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {customers.map((c) => (
                  <tr key={String(c.id)} className="hover:bg-surface-subtle/60">
                    <td className="py-2.5 pr-3">
                      <RouteLink to={`/admin/customers/${encodeURIComponent(String(c.id))}`} className="font-semibold text-foreground hover:underline">{String(c.name)}</RouteLink>
                      <p className="font-mono text-[10px] text-muted-foreground">{String(c.customer_code ?? c.id)}</p>
                    </td>
                    <td className="py-2.5 pr-3">
                      <p className="text-foreground">{String(c.email)}</p>
                      <span className="font-mono text-[10px] uppercase text-muted-foreground">{String(c.role)} · {c.emailVerified ? "Verified" : "Unverified"} · {c.twoFactorEnabled ? "MFA" : "No MFA"}</span>
                    </td>
                    <td className="py-2.5 pr-3 text-muted-foreground">{c.discord_username ? `@${String(c.discord_username)}` : "—"}</td>
                    <td className="py-2.5 pr-3">
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${c.suspended_at ? "border-destructive/35 bg-destructive/10 text-destructive" : "border-success/35 bg-success/10 text-success"}`}>
                        {c.suspended_at ? "Suspended" : "Active"}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono">{String(c.service_count ?? 0)}</td>
                    <td className="py-2.5 pr-3 font-mono">{inr(c.lifetime_spent_paise)} / {inr(c.outstanding_paise)}</td>
                    <td className="py-2.5 pr-3 text-muted-foreground">{fmtDate(c.createdAt)}</td>
                    <td className="py-2.5 text-right whitespace-nowrap">
                      {c.suspended_at ? (
                        <button
                          type="button"
                          onClick={() => void action(`/api/admin/customers/${encodeURIComponent(String(c.id))}/restore`, "POST", { reason: "Owner restore" }, `${String(c.name)} restored.`)}
                          className="rounded-lg border border-success/40 bg-success/10 px-2.5 py-1 text-[11px] font-medium text-success hover:bg-success/20"
                        >
                          Restore
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setSuspendTarget({ id: String(c.id), name: String(c.name || c.email), reason: "" })}
                          className="rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1 text-[11px] font-medium text-destructive hover:bg-destructive/20"
                        >
                          Suspend
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex items-center justify-between border-t border-border pt-3 text-xs text-muted-foreground">
          <span>Showing {customers.length} of {total}</span>
          <div className="flex gap-2">
            <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="h-8 rounded-lg border border-border px-3 disabled:opacity-40">Prev</button>
            <button type="button" disabled={page * 25 >= total} onClick={() => setPage((p) => p + 1)} className="h-8 rounded-lg border border-border px-3 disabled:opacity-40">Next</button>
          </div>
        </div>
      </div>
    </div>
  )
}
