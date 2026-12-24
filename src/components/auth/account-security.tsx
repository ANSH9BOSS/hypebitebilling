import {
  CheckCircle2,
  Loader2,
  LogOut,
  MonitorSmartphone,
  RefreshCw,
  Shield,
  ShieldAlert,
} from "lucide-react"
import * as React from "react"
import { DiscordIcon, HypeBiteMark } from "../brand"
import {
  apiJson,
  authClient,
  type SecurityPayload,
} from "../../lib/auth-client"
import {
  discordButton,
  focusRing,
  inputClass,
  primaryButton,
  secondaryButton,
  StatusBanner,
} from "./auth-shell"

const panel = "rounded-3xl border border-border bg-card p-6 text-card-foreground"

function welcomeBadge(status: string) {
  switch (status) {
    case "sent":
      return { text: "Welcome DM sent", cls: "bg-success/15 text-success" }
    case "blocked_fallback_sent":
      return { text: "DM blocked · email fallback sent", cls: "bg-warning/15 text-warning" }
    case "failed":
      return { text: "DM failed", cls: "bg-destructive/15 text-destructive" }
    case "not_configured":
      return { text: "Bot not configured", cls: "bg-foreground/10 text-foreground/75" }
    default:
      return { text: "Pending delivery", cls: "bg-primary/15 text-primary" }
  }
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
  const [data, setData] = React.useState<SecurityPayload | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [notice, setNotice] = React.useState(
    queryParams.get("discord") === "replaced"
      ? "Your linked Discord account was replaced."
      : ""
  )
  const [error, setError] = React.useState(
    queryParams.get("error") === "discord_already_linked"
      ? "That Discord account is already linked to another HypeBite account. Your previous link was kept."
      : queryParams.get("error") === "discord_canceled"
        ? "Discord replacement was canceled. Your previous link is still active."
        : queryParams.get("error") === "recent_auth_required"
          ? "Please confirm your password before replacing your Discord link."
          : ""
  )
  const [busy, setBusy] = React.useState(false)

  // Re-auth modal/form for replacing Discord
  const [showReauth, setShowReauth] = React.useState(false)
  const [reauthPassword, setReauthPassword] = React.useState("")

  // Email change form
  const [newEmail, setNewEmail] = React.useState("")

  // Optional customer MFA enrollment
  const [mfaPassword, setMfaPassword] = React.useState("")
  const [mfaSetup, setMfaSetup] = React.useState<{
    qrDataUrl: string
    manualSecret: string
    backupCodes: string[]
  } | null>(null)
  const [mfaCode, setMfaCode] = React.useState("")

  const load = React.useCallback(async () => {
    setLoading(true)
    try {
      const res = await apiJson<SecurityPayload>("/api/account/security")
      if (res.status === 401) {
        onNavigate("/login?next=/account/security")
        return
      }
      if (res.ok) setData(res.data)
    } finally {
      setLoading(false)
    }
  }, [onNavigate])

  React.useEffect(() => {
    void load()
  }, [load])

  const startDiscordReplace = () => {
    if (!data) return
    if (!data.recentAuth) {
      setShowReauth(true)
      return
    }
    window.location.href = "/api/auth/discord/start?mode=replace&next=/account/security"
  }

  const confirmReauth = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError("")
    try {
      const res = await apiJson<{ ok?: boolean; error?: string }>("/api/account/reauth", {
        method: "POST",
        body: JSON.stringify({ password: reauthPassword }),
      })
      if (!res.ok) {
        setError(res.data.error || "Incorrect password.")
        return
      }
      setShowReauth(false)
      setReauthPassword("")
      window.location.href = "/api/auth/discord/start?mode=replace&next=/account/security"
    } finally {
      setBusy(false)
    }
  }

  const retryWelcomeDm = async () => {
    setBusy(true)
    setError("")
    setNotice("")
    try {
      const res = await apiJson<{ ok?: boolean; discordBotConfigured?: boolean; error?: string }>(
        "/api/account/welcome-dm/retry",
        { method: "POST" }
      )
      if (!res.ok) setError(res.data.error || "Could not retry welcome DM.")
      else {
        setNotice(
          res.data.discordBotConfigured
            ? "Welcome DM queued for retry."
            : "Queued — note that DISCORD_BOT_TOKEN is not configured yet on this server."
        )
        await load()
      }
    } finally {
      setBusy(false)
    }
  }

  const revokeSession = async (id: string, isCurrent: boolean) => {
    setBusy(true)
    setError("")
    try {
      const res = await apiJson<{ ok?: boolean; error?: string }>(`/api/account/sessions/${encodeURIComponent(id)}/revoke`, {
        method: "POST",
      })
      if (!res.ok) {
        setError(res.data.error || "Could not revoke session.")
        return
      }
      if (isCurrent) {
        await onSignOut()
        return
      }
      setNotice("Session revoked.")
      await load()
    } finally {
      setBusy(false)
    }
  }

  const revokeOthers = async () => {
    setBusy(true)
    setError("")
    try {
      const res = await apiJson<{ ok?: boolean; revokedCount?: number }>("/api/account/sessions/revoke-others", {
        method: "POST",
      })
      if (res.ok) {
        setNotice(`Signed out ${res.data.revokedCount ?? 0} other session(s).`)
        await load()
      }
    } finally {
      setBusy(false)
    }
  }

  const requestEmailChange = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newEmail.trim()) return
    setBusy(true)
    setError("")
    setNotice("")
    try {
      const res = await authClient.changeEmail({
        newEmail: newEmail.trim().toLowerCase(),
        callbackURL: `${window.location.origin}/account/security`,
      })
      if (res.error) setError(res.error.message || "Could not start email change.")
      else {
        setNotice("Confirmation email sent to your new address.")
        setNewEmail("")
      }
    } finally {
      setBusy(false)
    }
  }

  const startMfaEnroll = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError("")
    try {
      const res = await apiJson<{
        qrDataUrl: string
        manualSecret: string
        backupCodes: string[]
        error?: string
      }>("/api/account/mfa/enroll", {
        method: "POST",
        body: JSON.stringify({ password: mfaPassword }),
      })
      if (!res.ok) {
        setError(res.data.error || "Could not start MFA enrollment.")
        return
      }
      setMfaSetup(res.data)
    } finally {
      setBusy(false)
    }
  }

  const confirmMfa = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError("")
    try {
      const res = await apiJson<{ ok?: boolean; error?: string }>("/api/account/mfa/confirm", {
        method: "POST",
        body: JSON.stringify({ code: mfaCode.trim() }),
      })
      if (!res.ok) {
        setError(res.data.error || "Invalid authenticator code.")
        return
      }
      setMfaSetup(null)
      setMfaCode("")
      setMfaPassword("")
      setNotice("Authenticator MFA is now enabled.")
      await onRefreshMe()
      await load()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex h-16 max-w-5xl items-center gap-3 px-5">
          <div className="flex items-center gap-2.5">
            <HypeBiteMark className="size-8" />
            <span className="font-semibold tracking-tight">HypeBite</span>
          </div>
          <nav className="ml-2 flex items-center gap-1.5 text-sm">
            <button
              type="button"
              onClick={() => onNavigate("/profile")}
              className={`h-9 rounded-full px-3 font-medium text-muted-foreground hover:bg-accent hover:text-foreground ${focusRing}`}
            >
              Profile
            </button>
            <button
              type="button"
              onClick={() => onNavigate("/account/security")}
              className={`h-9 rounded-full px-3 font-medium text-foreground hover:bg-accent ${focusRing}`}
            >
              Security
            </button>
            <button
              type="button"
              onClick={() => onNavigate("/checkout")}
              className={`h-9 rounded-full px-3 font-medium text-muted-foreground hover:bg-accent hover:text-foreground max-sm:hidden ${focusRing}`}
            >
              Checkout
            </button>
            {data?.user.isStaff && (
              <button
                type="button"
                onClick={() => onNavigate("/staff")}
                className={`h-9 rounded-full px-3 font-medium text-primary hover:bg-accent ${focusRing}`}
              >
                Staff
              </button>
            )}
          </nav>
          <button
            type="button"
            onClick={() => void onSignOut()}
            className={`ml-auto h-9 rounded-full border border-input px-4 text-sm font-medium hover:bg-accent ${focusRing}`}
          >
            Sign out
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-5 px-5 py-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Account Security</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage your linked Discord account, active sessions, email, and authenticator MFA.
          </p>
        </div>

        {error && <StatusBanner tone="error">{error}</StatusBanner>}
        {notice && <StatusBanner tone="success">{notice}</StatusBanner>}

        {loading || !data ? (
          <div className={`${panel} flex items-center gap-3 text-sm text-muted-foreground`}>
            <Loader2 className="size-4 animate-spin" />
            Loading security settings…
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Discord Linking */}
            <section className={panel}>
              <div className="flex items-center justify-between gap-3">
                <h2 className="flex items-center gap-2 text-lg font-semibold">
                  <DiscordIcon className="size-5 text-discord" />
                  Discord account
                </h2>
                {data.discord ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2.5 py-0.5 text-xs font-medium text-success">
                    <CheckCircle2 className="size-3.5" />
                    Linked
                  </span>
                ) : (
                  <span className="rounded-full bg-warning/15 px-2.5 py-0.5 text-xs font-medium text-warning">
                    Not linked
                  </span>
                )}
              </div>

              {data.discord ? (
                <div className="mt-4 space-y-4">
                  <div className="rounded-2xl border border-border bg-background/50 p-4">
                    <p className="text-sm font-medium">{data.discord.globalName || data.discord.username}</p>
                    <p className="mt-0.5 font-mono text-xs text-muted-foreground">ID: {data.discord.discordUserId}</p>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      {(() => {
                        const badge = welcomeBadge(data.discord.welcomeDmStatus)
                        return (
                          <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${badge.cls}`}>
                            {badge.text}
                          </span>
                        )
                      })()}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void retryWelcomeDm()}
                        className={`inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline ${focusRing}`}
                      >
                        <RefreshCw className="size-3.5" />
                        Retry welcome DM
                      </button>
                    </div>
                  </div>

                  {!showReauth ? (
                    <button type="button" onClick={startDiscordReplace} className={secondaryButton}>
                      Replace linked Discord account
                    </button>
                  ) : (
                    <form onSubmit={confirmReauth} className="space-y-3 rounded-2xl border border-warning/30 bg-warning/8 p-4">
                      <p className="text-xs text-foreground/85">
                        Confirm your current password to replace Discord. Your current link stays active until the new
                        account finishes authorizing.
                      </p>
                      <input
                        type="password"
                        value={reauthPassword}
                        onChange={(e) => setReauthPassword(e.target.value)}
                        placeholder="Current password"
                        className={`${inputClass} h-11 text-sm`}
                      />
                      <div className="flex gap-2">
                        <button type="submit" disabled={busy || !reauthPassword} className={`${primaryButton} h-10 text-sm`}>
                          Confirm & continue
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowReauth(false)}
                          className={`${secondaryButton} h-10 w-auto text-sm`}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              ) : (
                <div className="mt-4">
                  <button
                    type="button"
                    onClick={() => {
                      window.location.href = "/api/auth/discord/start?mode=link&next=/account/security"
                    }}
                    className={discordButton}
                  >
                    <DiscordIcon />
                    Link Discord
                  </button>
                </div>
              )}
            </section>

            {/* MFA & Email */}
            <section className={panel}>
              <h2 className="flex items-center gap-2 text-lg font-semibold">
                <Shield className="size-5 text-primary" />
                Authentication & email
              </h2>

              <div className="mt-4 space-y-4">
                <div className="rounded-2xl border border-border bg-background/50 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium">Authenticator app MFA</p>
                      <p className="text-xs text-muted-foreground">
                        {data.user.isStaff ? "Required for staff accounts" : "Optional extra protection"}
                      </p>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        data.user.twoFactorEnabled ? "bg-success/15 text-success" : "bg-foreground/10 text-foreground/75"
                      }`}
                    >
                      {data.user.twoFactorEnabled ? "Enabled" : "Off"}
                    </span>
                  </div>

                  {!data.user.twoFactorEnabled && data.user.hasPassword && !mfaSetup && (
                    <form onSubmit={startMfaEnroll} className="mt-3 flex gap-2">
                      <input
                        type="password"
                        value={mfaPassword}
                        onChange={(e) => setMfaPassword(e.target.value)}
                        placeholder="Password to enable MFA"
                        className={`${inputClass} mt-0 h-10 flex-1 text-sm`}
                      />
                      <button
                        type="submit"
                        disabled={busy || !mfaPassword}
                        className={`${primaryButton} h-10 w-auto px-4 text-sm`}
                      >
                        Enable
                      </button>
                    </form>
                  )}

                  {mfaSetup && (
                    <form onSubmit={confirmMfa} className="mt-3 space-y-3">
                      <div className="flex justify-center rounded-xl bg-foreground p-3">
                        <img src={mfaSetup.qrDataUrl} alt="MFA QR code" className="size-36" />
                      </div>
                      <p className="break-all text-center font-mono text-xs text-muted-foreground">{mfaSetup.manualSecret}</p>
                      <div className="grid grid-cols-2 gap-1 rounded-xl border border-border p-2 font-mono text-[11px]">
                        {mfaSetup.backupCodes.map((c) => (
                          <span key={c}>{c}</span>
                        ))}
                      </div>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={mfaCode}
                        onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                        placeholder="6-digit code"
                        className={`${inputClass} h-10 text-center font-mono tracking-widest`}
                      />
                      <button type="submit" disabled={busy || mfaCode.length !== 6} className={`${primaryButton} h-10 text-sm`}>
                        Verify & activate
                      </button>
                    </form>
                  )}
                </div>

                <form onSubmit={requestEmailChange} className="rounded-2xl border border-border bg-background/50 p-4">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-medium">{data.user.email}</p>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        data.user.emailVerified ? "bg-success/15 text-success" : "bg-warning/15 text-warning"
                      }`}
                    >
                      {data.user.emailVerified ? "Verified" : "Unverified"}
                    </span>
                  </div>
                  <div className="mt-3 flex gap-2">
                    <input
                      type="email"
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      placeholder="New email address"
                      className={`${inputClass} mt-0 h-10 flex-1 text-sm`}
                    />
                    <button
                      type="submit"
                      disabled={busy || !newEmail.trim()}
                      className={`${secondaryButton} h-10 w-auto px-4 text-sm`}
                    >
                      Change
                    </button>
                  </div>
                </form>
              </div>
            </section>

            {/* Active Sessions */}
            <section className={`${panel} lg:col-span-2`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="flex items-center gap-2 text-lg font-semibold">
                  <MonitorSmartphone className="size-5 text-primary" />
                  Active sessions ({data.sessions.length})
                </h2>
                {data.sessions.length > 1 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void revokeOthers()}
                    className={`${secondaryButton} h-9 w-auto px-3.5 text-xs`}
                  >
                    <LogOut className="size-3.5" />
                    Sign out all other sessions
                  </button>
                )}
              </div>

              <ul className="mt-4 divide-y divide-border">
                {data.sessions.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-medium capitalize">
                          {s.authMethod.replaceAll("+", " + ")}
                        </p>
                        {s.isCurrent && (
                          <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary">
                            This device
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {s.ipAddress || "Unknown IP"} · {s.userAgent ? s.userAgent.slice(0, 68) : "Browser session"}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        Started {new Date(s.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void revokeSession(s.id, s.isCurrent)}
                      className={`rounded-full border border-input px-3 py-1 text-xs font-medium hover:bg-destructive/15 hover:text-destructive ${focusRing}`}
                    >
                      {s.isCurrent ? "Sign out" : "Revoke"}
                    </button>
                  </li>
                ))}
              </ul>
            </section>

            {/* Security Notifications & Audit Log */}
            <section className={`${panel} lg:col-span-2`}>
              <h2 className="flex items-center gap-2 text-lg font-semibold">
                <ShieldAlert className="size-5 text-primary" />
                Recent security & notification activity
              </h2>
              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <p className="mb-2 text-xs font-medium text-muted-foreground">Notification deliveries</p>
                  <ul className="space-y-2">
                    {data.notifications.length === 0 && (
                      <li className="text-xs text-muted-foreground">No notification jobs yet.</li>
                    )}
                    {data.notifications.map((n) => (
                      <li key={n.id} className="flex items-center justify-between rounded-xl border border-border bg-background/40 px-3 py-2 text-xs">
                        <div>
                          <p className="font-medium">{n.event_type}</p>
                          <p className="text-muted-foreground">{n.channel} · attempts: {n.attempts}</p>
                        </div>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            n.status === "sent"
                              ? "bg-success/15 text-success"
                              : n.status === "dead_letter"
                                ? "bg-destructive/15 text-destructive"
                                : "bg-warning/15 text-warning"
                          }`}
                        >
                          {n.status}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <p className="mb-2 text-xs font-medium text-muted-foreground">Audit events</p>
                  <ul className="space-y-2">
                    {data.auditLogs.length === 0 && (
                      <li className="text-xs text-muted-foreground">No audit events recorded yet.</li>
                    )}
                    {data.auditLogs.map((l) => (
                      <li key={l.id} className="flex items-center justify-between rounded-xl border border-border bg-background/40 px-3 py-2 text-xs">
                        <span className="font-medium">{l.event_type}</span>
                        <span className="text-muted-foreground">{new Date(l.created_at).toLocaleString()}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  )
}
