import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  LogOut,
  Mail,
  MonitorSmartphone,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { RouteLink } from "../../router"
import { DiscordIcon } from "../brand"

interface SecuritySession {
  id: string
  createdAt: string
  updatedAt: string
  expiresAt: string
  deviceLabel: string
  maskedIp: string | null
  authMethod: string
  authMethodLabel: string
  mfaVerified: boolean
  isCurrent: boolean
}

interface SecurityHistoryItem {
  id: string
  eventType: string
  title: string
  detail: string
  createdAt: string
}

interface SecurityViewPayload {
  user: {
    id: string
    email: string
    emailVerified: boolean
    name: string
    role: string
    isStaff: boolean
    twoFactorEnabled: boolean
    hasPassword: boolean
  }
  recentAuth: boolean
  recentAuthWindowSeconds: number
  discord: {
    discordUserId: string
    username: string
    globalName: string | null
    avatar: string | null
    linkedAt: string
    welcomeDmStatus: string
    guildMembershipStatus?: string
  } | null
  inviteUrl: string | null
  discordGuildConfigured: boolean
  discordOAuthConfigured: boolean
  sessions: SecuritySession[]
  auditLogs: SecurityHistoryItem[]
  onboardingComplete: boolean
  onboardingBlockers: string[]
}

const panel = "rounded-2xl border border-border bg-card p-6 text-card-foreground"
const inputClass =
  "mt-1.5 block h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25"
const primaryBtn =
  "inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
const secondaryBtn =
  "inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-border bg-background px-4 text-sm font-medium text-foreground transition-colors hover:border-silver/45 disabled:opacity-50"
const dangerBtn =
  "inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-destructive/40 bg-destructive/12 px-4 text-sm font-medium text-destructive transition-colors hover:bg-destructive/20 disabled:opacity-50"

function guildLabel(status?: string): { text: string; cls: string } {
  switch (status) {
    case "joined":
    case "already_member":
      return { text: "Server member", cls: "border-success/35 bg-success/10 text-success" }
    case "pending_screening":
      return { text: "Complete server rules in Discord.", cls: "border-warning/35 bg-warning/10 text-warning" }
    case "banned":
      return { text: "Restricted from server", cls: "border-destructive/35 bg-destructive/10 text-destructive" }
    case "missing_scope":
    case "failed":
      return { text: "Needs attention", cls: "border-warning/35 bg-warning/10 text-warning" }
    default:
      return { text: "Not verified yet", cls: "border-border bg-surface-subtle text-muted-foreground" }
  }
}

function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  destructive = false,
  onClose,
  onConfirm,
  busy = false,
  children,
}: {
  open: boolean
  title: string
  description: string
  confirmLabel: string
  destructive?: boolean
  onClose: () => void
  onConfirm: () => void
  busy?: boolean
  children?: React.ReactNode
}) {
  React.useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, onClose])

  if (!open) return null
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="sec-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <h3 id="sec-dialog-title" className="text-lg font-semibold text-foreground">
            {title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-lg p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">{description}</p>
        {children && <div className="mt-4">{children}</div>}
        <div className="mt-6 flex flex-wrap justify-end gap-2.5">
          <button type="button" onClick={onClose} disabled={busy} className={secondaryBtn}>
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={destructive ? dangerBtn : primaryBtn}
          >
            {busy && <Loader2 className="size-4 animate-spin" />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

export function AccountSecurityView({
  queryParams,
  onNavigate,
  onRefreshMe,
  onSignOut,
}: {
  queryParams: URLSearchParams
  onNavigate: (path: string) => void
  onRefreshMe: () => Promise<void>
  onSignOut: () => Promise<void>
}) {
  const [data, setData] = React.useState<SecurityViewPayload | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [busy, setBusy] = React.useState(false)
  const [notice, setNotice] = React.useState<{ tone: "success" | "error" | "warning"; text: string } | null>(() => {
    if (queryParams.get("discord") === "replaced") {
      return { tone: "success", text: "Your linked Discord account was replaced." }
    }
    const err = queryParams.get("error")
    if (err === "discord_already_linked") {
      return { tone: "error", text: "That Discord account is already linked to another HypeBite account. Your current link was kept." }
    }
    if (err === "discord_canceled") {
      return { tone: "warning", text: "Discord replacement was canceled. Your previous link is still active." }
    }
    if (err === "recent_auth_required") {
      return { tone: "warning", text: "Confirm your password before replacing your linked Discord account." }
    }
    return null
  })

  // Paginated security history
  const [history, setHistory] = React.useState<SecurityHistoryItem[]>([])
  const [historyPage, setHistoryPage] = React.useState(1)
  const [historyTotal, setHistoryTotal] = React.useState(0)
  const historyLimit = 10

  // Sign-in methods state
  const [showPwForm, setShowPwForm] = React.useState(false)
  const [currentPassword, setCurrentPassword] = React.useState("")
  const [newPassword, setNewPassword] = React.useState("")
  const [confirmPassword, setConfirmPassword] = React.useState("")

  const [showEmailForm, setShowEmailForm] = React.useState(false)
  const [newEmail, setNewEmail] = React.useState("")

  // Reauth dialog state
  const [reauthOpen, setReauthOpen] = React.useState(false)
  const [reauthMethod, setReauthMethod] = React.useState<"totp" | "email_otp">("totp")
  const [reauthCode, setReauthCode] = React.useState("")
  const [reauthEmailSentTo, setReauthEmailSentTo] = React.useState<string | null>(null)
  const [reauthSendingOtp, setReauthSendingOtp] = React.useState(false)
  const [pendingAction, setPendingAction] = React.useState<(() => void | Promise<void>) | null>(null)

  // Session revocation confirmation dialog
  const [revokeDialog, setRevokeDialog] = React.useState<
    { kind: "one"; session: SecuritySession } | { kind: "others" } | null
  >(null)

  // MFA enrollment / recovery codes / disable state
  const [mfaEnrollPassword, setMfaEnrollPassword] = React.useState("")
  const [showMfaEnroll, setShowMfaEnroll] = React.useState(false)
  const [mfaSetup, setMfaSetup] = React.useState<{
    qrDataUrl: string
    manualSecret: string
    backupCodes: string[]
  } | null>(null)
  const [mfaVerifyCode, setMfaVerifyCode] = React.useState("")
  const [oneTimeCodes, setOneTimeCodes] = React.useState<string[] | null>(null)

  const [mfaActionDialog, setMfaActionDialog] = React.useState<"regen" | "disable" | null>(null)
  const [mfaActionPassword, setMfaActionPassword] = React.useState("")
  const [mfaActionCode, setMfaActionCode] = React.useState("")

  const load = React.useCallback(async () => {
    setLoading(true)
    try {
      const res = await apiJson<SecurityViewPayload>("/api/account/security")
      if (res.status === 401) {
        onNavigate("/auth?returnTo=/account/security")
        return
      }
      if (res.ok) setData(res.data)
    } finally {
      setLoading(false)
    }
  }, [onNavigate])

  const loadHistory = React.useCallback(async (page: number) => {
    const res = await apiJson<{ items: SecurityHistoryItem[]; page: number; total: number }>(
      `/api/account/security/history?page=${page}&limit=${historyLimit}`
    )
    if (res.ok) {
      setHistory(res.data.items)
      setHistoryPage(res.data.page)
      setHistoryTotal(res.data.total)
    }
  }, [])

  React.useEffect(() => {
    void load()
    void loadHistory(1)
  }, [load, loadHistory])

  const sendReauthEmailOtp = async () => {
    setReauthSendingOtp(true)
    setNotice(null)
    try {
      const res = await apiJson<{ ok?: boolean; maskedEmail?: string; error?: string }>("/api/account/reauth/send-otp", {
        method: "POST",
      })
      if (!res.ok) {
        setNotice({ tone: "error", text: res.data?.error || "Could not send email code." })
        return
      }
      setReauthMethod("email_otp")
      setReauthEmailSentTo(res.data?.maskedEmail ?? "your email")
    } finally {
      setReauthSendingOtp(false)
    }
  }

  const ensureRecentAuth = (action: () => void | Promise<void>) => {
    if (data?.recentAuth) {
      void action()
    } else {
      setPendingAction(() => action)
      const defaultMethod = data?.user.twoFactorEnabled ? "totp" : "email_otp"
      setReauthMethod(defaultMethod)
      setReauthCode("")
      setReauthEmailSentTo(null)
      setReauthOpen(true)
      if (defaultMethod === "email_otp") {
        void sendReauthEmailOtp()
      }
    }
  }

  const submitReauth = async () => {
    const cleanCode = reauthCode.replace(/\D/g, "").slice(0, 6)
    if (cleanCode.length !== 6) {
      setNotice({ tone: "error", text: "Enter the 6-digit verification code." })
      return
    }
    setBusy(true)
    setNotice(null)
    try {
      const res = await apiJson<{ ok?: boolean; error?: string }>("/api/account/reauth/verify-code", {
        method: "POST",
        body: JSON.stringify({ method: reauthMethod, code: cleanCode }),
      })
      if (!res.ok) {
        setNotice({ tone: "error", text: res.data.error || "Invalid verification code." })
        return
      }
      setReauthOpen(false)
      setReauthCode("")
      await load()
      const act = pendingAction
      setPendingAction(null)
      if (act) await act()
    } finally {
      setBusy(false)
    }
  }

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setNotice(null)
    if (newPassword.length < 8) {
      setNotice({ tone: "error", text: "New password must be at least 8 characters." })
      return
    }
    if (newPassword !== confirmPassword) {
      setNotice({ tone: "error", text: "Passwords do not match." })
      return
    }
    setBusy(true)
    try {
      const isAdd = !data?.user.hasPassword
      const res = await apiJson<{ ok?: boolean; error?: string }>(
        isAdd ? "/api/account/password/set" : "/api/account/password/change",
        {
          method: "POST",
          body: JSON.stringify(
            isAdd ? { newPassword } : { currentPassword, newPassword }
          ),
        }
      )
      if (!res.ok) {
        setNotice({ tone: "error", text: res.data.error || "Could not update password." })
        return
      }
      setShowPwForm(false)
      setCurrentPassword("")
      setNewPassword("")
      setConfirmPassword("")
      setNotice({
        tone: "success",
        text: isAdd
          ? "Password added. You can now sign in with email and password."
          : "Password changed. Other active sessions were signed out.",
      })
      await load()
      await loadHistory(1)
    } finally {
      setBusy(false)
    }
  }

  const handleEmailChangeSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newEmail.trim()) return
    ensureRecentAuth(async () => {
      setBusy(true)
      setNotice(null)
      try {
        const res = await apiJson<{ ok?: boolean; error?: string }>("/api/account/email/change-request", {
          method: "POST",
          body: JSON.stringify({ newEmail: newEmail.trim().toLowerCase() }),
        })
        if (!res.ok) {
          setNotice({ tone: "error", text: res.data.error || "Could not start email change." })
          return
        }
        setShowEmailForm(false)
        setNewEmail("")
        setNotice({
          tone: "success",
          text: "Verification link sent to your new email. Your current email stays active until confirmed.",
        })
        await loadHistory(1)
      } finally {
        setBusy(false)
      }
    })
  }

  const startMfaEnroll = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setNotice(null)
    try {
      const res = await apiJson<{
        qrDataUrl: string
        manualSecret: string
        backupCodes: string[]
        error?: string
      }>("/api/account/mfa/enroll", {
        method: "POST",
        body: JSON.stringify({ password: mfaEnrollPassword }),
      })
      if (!res.ok) {
        setNotice({ tone: "error", text: res.data.error || "Could not start authenticator setup." })
        return
      }
      setMfaSetup(res.data)
      setMfaEnrollPassword("")
    } finally {
      setBusy(false)
    }
  }

  const cancelMfaEnroll = async () => {
    await apiJson("/api/account/mfa/cancel-enroll", { method: "POST" })
    setMfaSetup(null)
    setShowMfaEnroll(false)
    setMfaVerifyCode("")
    setMfaEnrollPassword("")
  }

  const confirmMfaEnroll = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setNotice(null)
    try {
      const res = await apiJson<{ ok?: boolean; error?: string }>("/api/account/mfa/confirm", {
        method: "POST",
        body: JSON.stringify({ code: mfaVerifyCode.trim() }),
      })
      if (!res.ok) {
        setNotice({ tone: "error", text: res.data.error || "That code did not match. Try again." })
        return
      }
      setOneTimeCodes(mfaSetup?.backupCodes ?? null)
      setMfaSetup(null)
      setShowMfaEnroll(false)
      setMfaVerifyCode("")
      setNotice({ tone: "success", text: "Two-factor authentication is now enabled. Save your recovery codes now." })
      await onRefreshMe()
      await load()
      await loadHistory(1)
    } finally {
      setBusy(false)
    }
  }

  const submitMfaAction = async () => {
    if (!mfaActionDialog) return
    setBusy(true)
    setNotice(null)
    try {
      const endpoint =
        mfaActionDialog === "regen"
          ? "/api/account/mfa/recovery-codes/regenerate"
          : "/api/account/mfa/disable"
      const res = await apiJson<{ ok?: boolean; backupCodes?: string[]; error?: string }>(endpoint, {
        method: "POST",
        body: JSON.stringify({ password: mfaActionPassword, code: mfaActionCode.trim() }),
      })
      if (!res.ok) {
        setNotice({ tone: "error", text: res.data.error || "Verification failed." })
        return
      }
      if (mfaActionDialog === "regen" && res.data.backupCodes) {
        setOneTimeCodes(res.data.backupCodes)
        setNotice({ tone: "success", text: "New recovery codes generated. Previous codes are now invalid." })
      } else {
        setOneTimeCodes(null)
        setNotice({ tone: "success", text: "Two-factor authentication has been turned off." })
      }
      setMfaActionDialog(null)
      setMfaActionPassword("")
      setMfaActionCode("")
      await onRefreshMe()
      await load()
      await loadHistory(1)
    } finally {
      setBusy(false)
    }
  }

  const executeRevoke = async () => {
    if (!revokeDialog) return
    setBusy(true)
    setNotice(null)
    try {
      if (revokeDialog.kind === "one") {
        const target = revokeDialog.session
        const res = await apiJson<{ ok?: boolean; error?: string }>(
          `/api/me/sessions/${encodeURIComponent(target.id)}`,
          { method: "DELETE" }
        )
        if (!res.ok) {
          setNotice({ tone: "error", text: res.data.error || "Could not revoke session." })
          return
        }
        setRevokeDialog(null)
        if (target.isCurrent) {
          await onSignOut()
          return
        }
        setNotice({ tone: "success", text: `Signed out ${target.deviceLabel}.` })
      } else {
        const res = await apiJson<{ ok?: boolean; revokedCount?: number }>(
          "/api/account/sessions/revoke-others",
          { method: "POST" }
        )
        setRevokeDialog(null)
        setNotice({ tone: "success", text: `Signed out ${res.data.revokedCount ?? 0} other session(s).` })
      }
      await load()
      await loadHistory(1)
    } finally {
      setBusy(false)
    }
  }

  const copyCodes = async (codes: string[]) => {
    try {
      await navigator.clipboard.writeText(codes.join("\n"))
      setNotice({ tone: "success", text: "Recovery codes copied to clipboard." })
    } catch {
      setNotice({ tone: "warning", text: "Copy manually and store them somewhere safe." })
    }
  }

  if (loading || !data) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:px-8">
        <div className={`${panel} flex items-center gap-3 text-sm text-muted-foreground`}>
          <Loader2 className="size-4 animate-spin" />
          Loading account security…
        </div>
      </div>
    )
  }

  const guildBadge = guildLabel(data.discord?.guildMembershipStatus)
  const totalPages = Math.max(1, Math.ceil(historyTotal / historyLimit))

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      {/* Header */}
      <div className="flex flex-col gap-4 border-b border-border pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-silver/75">Account</p>
          <h1 className="mt-1.5 text-3xl font-semibold tracking-[-0.025em] text-foreground">
            Account Security
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage sign-in methods, two-factor authentication, active devices, and security activity.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <RouteLink to="/profile" className={secondaryBtn}>
            Profile
          </RouteLink>
          <button type="button" onClick={() => void onSignOut()} className={secondaryBtn}>
            <LogOut className="size-4" />
            Sign out
          </button>
        </div>
      </div>

      {/* Notices */}
      {notice && (
        <div
          role="status"
          className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm ${
            notice.tone === "success"
              ? "border-success/35 bg-success/10 text-success"
              : notice.tone === "warning"
                ? "border-warning/35 bg-warning/10 text-warning"
                : "border-destructive/35 bg-destructive/10 text-destructive"
          }`}
        >
          {notice.tone === "success" ? (
            <CheckCircle2 className="size-4 shrink-0" />
          ) : (
            <AlertTriangle className="size-4 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {/* One-time recovery codes reveal */}
      {oneTimeCodes && (
        <section className="rounded-2xl border border-warning/40 bg-warning/10 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-warning">Save your recovery codes now</h2>
              <p className="mt-1 text-xs text-foreground/85">
                These single-use codes are shown only once. Store them offline in a password manager. They are never
                emailed or sent over Discord.
              </p>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => void copyCodes(oneTimeCodes)} className={secondaryBtn}>
                <Copy className="size-3.5" />
                Copy
              </button>
              <button type="button" onClick={() => setOneTimeCodes(null)} className={secondaryBtn}>
                Done
              </button>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl border border-border bg-card p-3 font-mono text-xs sm:grid-cols-5">
            {oneTimeCodes.map((code) => (
              <span key={code} className="text-center text-foreground">
                {code}
              </span>
            ))}
          </div>
        </section>
      )}

      {/* Overview Row */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-xs text-muted-foreground">Email status</p>
          <p className={`mt-1 text-sm font-semibold ${data.user.emailVerified ? "text-success" : "text-warning"}`}>
            {data.user.emailVerified ? "Email verified" : "Email unverified"}
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-xs text-muted-foreground">Two-factor authentication</p>
          <p className={`mt-1 text-sm font-semibold ${data.user.twoFactorEnabled ? "text-success" : "text-warning"}`}>
            {data.user.twoFactorEnabled
              ? "Authenticator MFA is on"
              : "Two-factor authentication is off"}
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-xs text-muted-foreground">Active sessions</p>
          <p className="mt-1 text-sm font-semibold text-foreground tabular-nums">
            {data.sessions.length} active {data.sessions.length === 1 ? "session" : "sessions"}
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-xs text-muted-foreground">Linked Discord</p>
          <p className={`mt-1 text-sm font-semibold ${data.discord ? "text-foreground" : "text-warning"}`}>
            {data.discord ? `@${data.discord.username}` : "Not linked"}
          </p>
        </div>
      </div>

      {/* Sign-in Methods & Linked Discord */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className={panel}>
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            <KeyRound className="size-4.5 text-silver" />
            Sign-in methods
          </h2>

          <div className="mt-4 space-y-3">
            {/* Email */}
            <div className="rounded-xl border border-border bg-surface-subtle p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm font-medium text-foreground">
                    <Mail className="size-4 text-muted-foreground" />
                    <span className="truncate">{data.user.email}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {data.user.emailVerified ? "Verified sign-in email" : "Verification pending"} · Billing contact is
                    managed separately in Profile.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowEmailForm((v) => !v)}
                  className={secondaryBtn}
                >
                  Change email
                </button>
              </div>
              {showEmailForm && (
                <form onSubmit={handleEmailChangeSubmit} className="mt-3 space-y-2.5 border-t border-border pt-3">
                  <input
                    type="email"
                    required
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="New email address"
                    className={`${inputClass} mt-0`}
                  />
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setShowEmailForm(false)} className={secondaryBtn}>
                      Cancel
                    </button>
                    <button type="submit" disabled={busy || !newEmail.trim()} className={primaryBtn}>
                      Send verification
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Password */}
            <div className="rounded-xl border border-border bg-surface-subtle p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-medium text-foreground">Password</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {data.user.hasPassword
                      ? "Configured · Changing your password signs out other sessions."
                      : "Discord-only account · Add a password for email sign-in."}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPwForm((v) => !v)}
                  className={secondaryBtn}
                >
                  {data.user.hasPassword ? "Change password" : "Add a password"}
                </button>
              </div>
              {showPwForm && (
                <form onSubmit={handlePasswordSubmit} className="mt-3 space-y-2.5 border-t border-border pt-3">
                  {data.user.hasPassword && (
                    <input
                      type="password"
                      required
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder="Current password"
                      className={`${inputClass} mt-0`}
                    />
                  )}
                  <input
                    type="password"
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="New password (8+ characters)"
                    className={`${inputClass} mt-0`}
                  />
                  <input
                    type="password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Confirm new password"
                    className={`${inputClass} mt-0`}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {data.user.hasPassword ? (
                      <RouteLink to="/forgot-password" className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground">
                        Forgot password?
                      </RouteLink>
                    ) : (
                      <span />
                    )}
                    <div className="flex gap-2">
                      <button type="button" onClick={() => setShowPwForm(false)} className={secondaryBtn}>
                        Cancel
                      </button>
                      <button type="submit" disabled={busy} className={primaryBtn}>
                        {data.user.hasPassword ? "Update password" : "Save password"}
                      </button>
                    </div>
                  </div>
                </form>
              )}
            </div>
          </div>
        </section>

        {/* Linked Discord */}
        <section className={panel}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
              <DiscordIcon className="size-4.5 text-discord" />
              Linked Discord
            </h2>
            {data.discord && (
              <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${guildBadge.cls}`}>
                {guildBadge.text}
              </span>
            )}
          </div>

          {data.discord ? (
            <div className="mt-4 space-y-3">
              <div className="rounded-xl border border-border bg-surface-subtle p-4 text-xs">
                <p className="text-sm font-medium text-foreground">
                  {data.discord.globalName || data.discord.username}
                </p>
                <p className="mt-0.5 font-mono text-muted-foreground">ID: {data.discord.discordUserId}</p>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-muted-foreground">
                    Welcome DM: {data.discord.welcomeDmStatus.replaceAll("_", " ")}
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true)
                      try {
                        const res = await apiJson<{ ok?: boolean; error?: string }>("/api/account/welcome-dm/retry", {
                          method: "POST",
                        })
                        setNotice(
                          res.ok
                            ? { tone: "success", text: "Welcome DM queued for retry." }
                            : { tone: "error", text: res.data.error || "Retry failed." }
                        )
                        await load()
                      } finally {
                        setBusy(false)
                      }
                    }}
                    className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-4 hover:text-silver"
                  >
                    <RefreshCw className="size-3" />
                    Retry DM
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2.5">
                {data.discordOAuthConfigured && (
                  <button
                    type="button"
                    onClick={() =>
                      ensureRecentAuth(() => {
                        window.location.href = "/api/auth/discord/start?mode=replace&next=/account/security"
                      })
                    }
                    className={secondaryBtn}
                  >
                    Replace Discord
                  </button>
                )}
                {data.discordOAuthConfigured && (
                  <a href="/api/auth/discord/start?mode=join_guild&next=/account/security" className={secondaryBtn}>
                    Join HypeBite Discord
                  </a>
                )}
                {data.inviteUrl && (
                  <a href={data.inviteUrl} target="_blank" rel="noreferrer" className={secondaryBtn}>
                    Invite link
                    <ExternalLink className="size-3.5" />
                  </a>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Your existing Discord link stays active until a replacement finishes. One Discord account per HypeBite
                billing account.
              </p>
            </div>
          ) : (
            <div className="mt-4 space-y-2.5">
              <a
                href="/api/auth/discord/start?mode=link&next=/account/security"
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-discord px-4 text-sm font-medium text-discord-foreground hover:opacity-90"
              >
                <DiscordIcon className="size-4" />
                Link Discord
              </a>
              <p className="text-[11px] text-muted-foreground">
                Continuing with Discord will also request permission to join the HypeBite community server.
              </p>
            </div>
          )}
        </section>
      </div>

      {/* Two-Factor Authentication & Recovery */}
      <section className={panel}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
              <Shield className="size-4.5 text-silver" />
              Two-factor authentication
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {data.user.isStaff
                ? "Mandatory for staff accounts. Protects your console with 6-digit authenticator codes."
                : "Protect your account with a 6-digit authenticator app and single-use recovery codes."}
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${
              data.user.twoFactorEnabled
                ? "border-success/35 bg-success/10 text-success"
                : "border-warning/35 bg-warning/10 text-warning"
            }`}
          >
            {data.user.twoFactorEnabled ? <ShieldCheck className="size-3.5" /> : <AlertTriangle className="size-3.5" />}
            {data.user.twoFactorEnabled ? "Enabled" : "Off"}
          </span>
        </div>

        {!data.user.twoFactorEnabled ? (
          <div className="mt-4">
            {!data.user.hasPassword ? (
              <p className="rounded-xl border border-border bg-surface-subtle p-4 text-xs text-muted-foreground">
                Add a password under Sign-in methods before enabling authenticator MFA.
              </p>
            ) : !showMfaEnroll && !mfaSetup ? (
              <button type="button" onClick={() => setShowMfaEnroll(true)} className={primaryBtn}>
                Set up authenticator app
              </button>
            ) : !mfaSetup ? (
              <form onSubmit={startMfaEnroll} className="max-w-sm space-y-3 rounded-xl border border-border bg-surface-subtle p-4">
                <p className="text-xs text-muted-foreground">Confirm your password to generate a QR code.</p>
                <input
                  type="password"
                  required
                  value={mfaEnrollPassword}
                  onChange={(e) => setMfaEnrollPassword(e.target.value)}
                  placeholder="Account password"
                  className={`${inputClass} mt-0`}
                />
                <div className="flex gap-2">
                  <button type="button" onClick={() => void cancelMfaEnroll()} className={secondaryBtn}>
                    Cancel
                  </button>
                  <button type="submit" disabled={busy || !mfaEnrollPassword} className={primaryBtn}>
                    Continue
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={confirmMfaEnroll} className="max-w-md space-y-4 rounded-xl border border-border bg-surface-subtle p-5">
                <div className="flex flex-col items-center gap-2 rounded-xl bg-white p-3">
                  <img src={mfaSetup.qrDataUrl} alt="Authenticator app QR code" className="size-40" />
                </div>
                <p className="break-all text-center font-mono text-xs text-muted-foreground">
                  Manual key: {mfaSetup.manualSecret}
                </p>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={mfaVerifyCode}
                  onChange={(e) => setMfaVerifyCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="Enter 6-digit code to finish"
                  className={`${inputClass} mt-0 text-center font-mono tracking-widest`}
                />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => void cancelMfaEnroll()} className={secondaryBtn}>
                    Cancel setup
                  </button>
                  <button type="submit" disabled={busy || mfaVerifyCode.length !== 6} className={primaryBtn}>
                    Verify & enable MFA
                  </button>
                </div>
              </form>
            )}
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() =>
                  ensureRecentAuth(() => {
                    setMfaActionPassword("")
                    setMfaActionCode("")
                    setMfaActionDialog("regen")
                  })
                }
                className={secondaryBtn}
              >
                Regenerate recovery codes
              </button>
              {!data.user.isStaff && (
                <button
                  type="button"
                  onClick={() =>
                    ensureRecentAuth(() => {
                      setMfaActionPassword("")
                      setMfaActionCode("")
                      setMfaActionDialog("disable")
                    })
                  }
                  className={dangerBtn}
                >
                  Disable MFA
                </button>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Lost both your authenticator app and recovery codes? Contact{" "}
              <a href="mailto:support@hypebite.host" className="text-foreground underline underline-offset-4">
                support@hypebite.host
              </a>{" "}
              for manual identity verification — password resets never bypass MFA requirements.
            </p>
          </div>
        )}
      </section>

      {/* Active Sessions */}
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            <MonitorSmartphone className="size-4.5 text-silver" />
            Active sessions ({data.sessions.length})
          </h2>
          {data.sessions.length > 1 && (
            <button
              type="button"
              onClick={() => setRevokeDialog({ kind: "others" })}
              className={dangerBtn}
            >
              Sign out all other sessions
            </button>
          )}
        </div>

        <ul className="mt-4 divide-y divide-border">
          {data.sessions.map((s) => (
            <li key={s.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium text-foreground">{s.deviceLabel}</p>
                  {s.isCurrent && (
                    <span className="rounded-full border border-success/35 bg-success/10 px-2 py-0.5 text-[11px] font-medium text-success">
                      This device
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {s.authMethodLabel}
                  {s.maskedIp ? ` · ${s.maskedIp}` : ""} · Last active {new Date(s.updatedAt).toLocaleString()}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRevokeDialog({ kind: "one", session: s })}
                className={s.isCurrent ? secondaryBtn : dangerBtn}
              >
                {s.isCurrent ? "Sign out" : "Revoke"}
              </button>
            </li>
          ))}
        </ul>
      </section>

      {/* Paginated Security History */}
      <section className={panel}>
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            <ShieldAlert className="size-4.5 text-silver" />
            Recent security activity
          </h2>
          <span className="text-xs text-muted-foreground tabular-nums">
            Page {historyPage} of {totalPages}
          </span>
        </div>

        {history.length === 0 ? (
          <p className="mt-4 text-sm text-muted-foreground">No security events recorded yet.</p>
        ) : (
          <ul className="mt-4 divide-y divide-border">
            {history.map((item) => (
              <li key={item.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium text-foreground">{item.title}</p>
                  <p className="text-xs text-muted-foreground">{item.detail}</p>
                </div>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {new Date(item.createdAt).toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        )}

        {totalPages > 1 && (
          <div className="mt-4 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={historyPage <= 1}
              onClick={() => void loadHistory(historyPage - 1)}
              className={secondaryBtn}
            >
              <ChevronLeft className="size-4" />
              Previous
            </button>
            <button
              type="button"
              disabled={historyPage >= totalPages}
              onClick={() => void loadHistory(historyPage + 1)}
              className={secondaryBtn}
            >
              Next
              <ChevronRight className="size-4" />
            </button>
          </div>
        )}
      </section>

      {/* Reauthentication Dialog (2FA or Email Verification Code) */}
      <ConfirmDialog
        open={reauthOpen}
        title="Security verification required"
        description="Verify with your 6-digit Authenticator 2FA code or an email verification code to continue."
        confirmLabel="Verify & Continue"
        busy={busy}
        onClose={() => {
          setReauthOpen(false)
          setPendingAction(null)
        }}
        onConfirm={() => void submitReauth()}
      >
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-border bg-background p-1 text-xs">
            <button
              type="button"
              onClick={() => { setReauthMethod("totp"); setReauthCode("") }}
              className={`h-8 rounded-lg font-medium transition-colors ${
                reauthMethod === "totp" ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Authenticator 2FA
            </button>
            <button
              type="button"
              onClick={() => {
                setReauthMethod("email_otp")
                setReauthCode("")
                if (!reauthEmailSentTo && !reauthSendingOtp) void sendReauthEmailOtp()
              }}
              className={`h-8 rounded-lg font-medium transition-colors ${
                reauthMethod === "email_otp" ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Email Code
            </button>
          </div>
          {reauthMethod === "email_otp" && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-surface-subtle px-3 py-2 text-[11px] text-muted-foreground">
              <span>
                {reauthSendingOtp
                  ? "Sending 6-digit code…"
                  : reauthEmailSentTo
                    ? `Code sent to ${reauthEmailSentTo}`
                    : "Request a 6-digit code via email"}
              </span>
              <button
                type="button"
                disabled={reauthSendingOtp}
                onClick={() => void sendReauthEmailOtp()}
                className="shrink-0 font-medium text-foreground underline underline-offset-4 disabled:opacity-50"
              >
                {reauthEmailSentTo ? "Resend" : "Send code"}
              </button>
            </div>
          )}
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={reauthCode}
            onChange={(e) => setReauthCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="000000"
            className={`${inputClass} mt-0 text-center font-mono text-lg tracking-[0.35em]`}
          />
        </div>
      </ConfirmDialog>

      {/* MFA Action Dialog */}
      <ConfirmDialog
        open={Boolean(mfaActionDialog)}
        title={mfaActionDialog === "regen" ? "Regenerate recovery codes" : "Disable two-factor authentication"}
        description={
          mfaActionDialog === "regen"
            ? "Generating new recovery codes immediately invalidates your previous codes."
            : "Disabling MFA removes authenticator verification from your account. Enter your password and current 6-digit code."
        }
        confirmLabel={mfaActionDialog === "regen" ? "Regenerate codes" : "Disable MFA"}
        destructive={mfaActionDialog === "disable"}
        busy={busy}
        onClose={() => setMfaActionDialog(null)}
        onConfirm={() => void submitMfaAction()}
      >
        <div className="space-y-2.5">
          <input
            type="password"
            value={mfaActionPassword}
            onChange={(e) => setMfaActionPassword(e.target.value)}
            placeholder="Current password"
            className={`${inputClass} mt-0`}
          />
          <input
            type="text"
            inputMode="numeric"
            maxLength={6}
            value={mfaActionCode}
            onChange={(e) => setMfaActionCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="6-digit authenticator code"
            className={`${inputClass} mt-0 text-center font-mono tracking-widest`}
          />
        </div>
      </ConfirmDialog>

      {/* Session Revocation Confirmation */}
      <ConfirmDialog
        open={Boolean(revokeDialog)}
        title={revokeDialog?.kind === "others" ? "Sign out all other sessions?" : revokeDialog?.session.isCurrent ? "Sign out of this device?" : "Revoke session?"}
        description={
          revokeDialog?.kind === "others"
            ? "Every other signed-in device will be signed out immediately."
            : revokeDialog?.session.isCurrent
              ? "You will need to sign in again on this browser."
              : `${revokeDialog?.session.deviceLabel ?? "This device"} will be signed out immediately.`
        }
        confirmLabel={revokeDialog?.kind === "others" ? "Sign out others" : revokeDialog?.session.isCurrent ? "Sign out" : "Revoke"}
        destructive={revokeDialog?.kind === "others" || Boolean(revokeDialog && !revokeDialog.session.isCurrent)}
        busy={busy}
        onClose={() => setRevokeDialog(null)}
        onConfirm={() => void executeRevoke()}
      />
    </div>
  )
}
