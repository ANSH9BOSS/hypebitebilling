import { CheckCircle2, Loader2, Mail, RefreshCw, ShieldCheck } from "lucide-react"
import * as React from "react"
import { DiscordIcon } from "../brand"
import {
  apiJson,
  authClient,
  type MeResponse,
  type PendingDiscordPayload,
} from "../../lib/auth-client"
import {
  discordButton,
  focusRing,
  GlassCard,
  inputClass,
  primaryButton,
  secondaryButton,
  StatusBanner,
} from "./auth-shell"

export function SignupCard({
  nextPath,
  discordConfigured,
  onNavigate,
  onComplete,
}: {
  nextPath: string
  discordConfigured: boolean
  onNavigate: (path: string) => void
  onComplete: () => Promise<void>
}) {
  const [name, setName] = React.useState("")
  const [email, setEmail] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [confirm, setConfirm] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState("")

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    if (!name.trim()) return setError("Enter your name.")
    if (!email.trim()) return setError("Enter your email address.")
    if (password.length < 8) return setError("Password must be at least 8 characters.")
    if (password !== confirm) return setError("Passwords do not match.")

    setBusy(true)
    try {
      const res = await authClient.signUp.email({
        name: name.trim(),
        email: email.trim().toLowerCase(),
        password,
        callbackURL: `${window.location.origin}/onboarding?next=${encodeURIComponent(nextPath)}`,
      })
      if (res.error) {
        setError(res.error.message || "Could not create your account. Try a different email.")
        return
      }
      await onComplete()
      onNavigate(`/onboarding?next=${encodeURIComponent(nextPath)}`)
    } catch {
      setError("Could not reach the server. Please try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <GlassCard
      title="Create your account"
      description="Start with email, then verify and link Discord."
      footer={
        <span>
          Already have an account?{" "}
          <button
            type="button"
            onClick={() => onNavigate(`/login?next=${encodeURIComponent(nextPath)}`)}
            className={`font-medium text-foreground underline-offset-4 hover:underline ${focusRing}`}
          >
            Sign in
          </button>
        </span>
      }
    >
      <form onSubmit={submit} noValidate className="space-y-3.5">
        {error && <StatusBanner tone="error">{error}</StatusBanner>}
        <div>
          <label htmlFor="signup-name" className="text-sm font-medium">
            Name
          </label>
          <input
            id="signup-name"
            type="text"
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Alex Rivera"
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="signup-email" className="text-sm font-medium">
            Email
          </label>
          <input
            id="signup-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="signup-password" className="text-sm font-medium">
            Password
          </label>
          <input
            id="signup-password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="At least 8 characters"
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="signup-confirm" className="text-sm font-medium">
            Confirm password
          </label>
          <input
            id="signup-confirm"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="Repeat your password"
            className={inputClass}
          />
        </div>
        <button type="submit" disabled={busy} className={`${primaryButton} mt-2`}>
          {busy && <Loader2 className="size-4 animate-spin" />}
          Create account
        </button>
      </form>

      <div className="my-4 flex items-center gap-3 text-xs text-foreground/55">
        <span className="h-px flex-1 bg-foreground/15" aria-hidden="true" />
        <span>or</span>
        <span className="h-px flex-1 bg-foreground/15" aria-hidden="true" />
      </div>

      <button
        type="button"
        disabled={!discordConfigured}
        onClick={() => {
          window.location.href = `/api/auth/discord/start?mode=login&next=${encodeURIComponent(nextPath)}`
        }}
        className={discordButton}
      >
        <DiscordIcon />
        Continue with Discord
      </button>
      {!discordConfigured && (
        <p className="mt-2 text-center text-xs text-foreground/60">
          Discord OAuth credentials are not configured on this server yet.
        </p>
      )}
    </GlassCard>
  )
}

export function ForgotPasswordCard({ onNavigate }: { onNavigate: (path: string) => void }) {
  const [email, setEmail] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [submitted, setSubmitted] = React.useState(false)
  const [error, setError] = React.useState("")

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    if (!email.trim()) return setError("Enter your email address.")
    setBusy(true)
    try {
      // Always display the exact same response for known and unknown emails.
      await authClient.requestPasswordReset({
        email: email.trim().toLowerCase(),
        redirectTo: `${window.location.origin}/reset-password`,
      })
      setSubmitted(true)
    } catch {
      setSubmitted(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <GlassCard
      title="Reset your password"
      description="We'll email you a one-time link that expires in 30 minutes."
      footer={
        <button
          type="button"
          onClick={() => onNavigate("/login")}
          className={`font-medium text-foreground underline-offset-4 hover:underline ${focusRing}`}
        >
          Back to sign in
        </button>
      }
    >
      {submitted ? (
        <div className="space-y-4">
          <StatusBanner tone="success">
            If an account exists for that email address, we've sent a password reset link. Check your inbox and spam
            folder.
          </StatusBanner>
          <button type="button" onClick={() => onNavigate("/login")} className={secondaryButton}>
            Return to sign in
          </button>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="space-y-4">
          {error && <StatusBanner tone="error">{error}</StatusBanner>}
          <div>
            <label htmlFor="forgot-email" className="text-sm font-medium">
              Email
            </label>
            <input
              id="forgot-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className={inputClass}
            />
          </div>
          <button type="submit" disabled={busy} className={primaryButton}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            Send reset link
          </button>
        </form>
      )}
    </GlassCard>
  )
}

export function ResetPasswordCard({
  token,
  onNavigate,
}: {
  token: string | null
  onNavigate: (path: string) => void
}) {
  const [password, setPassword] = React.useState("")
  const [confirm, setConfirm] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [done, setDone] = React.useState(false)
  const [error, setError] = React.useState("")

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    if (!token) return setError("This reset link is missing or invalid.")
    if (password.length < 8) return setError("Password must be at least 8 characters.")
    if (password !== confirm) return setError("Passwords do not match.")

    setBusy(true)
    try {
      const res = await authClient.resetPassword({ newPassword: password, token })
      if (res.error) {
        setError(res.error.message || "This reset link has expired or was already used.")
        return
      }
      setDone(true)
    } catch {
      setError("Could not reset your password. Please request a new link.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <GlassCard
      title="Choose a new password"
      description="All existing sessions will be signed out after saving."
      footer={
        <button
          type="button"
          onClick={() => onNavigate("/login")}
          className={`font-medium text-foreground underline-offset-4 hover:underline ${focusRing}`}
        >
          Back to sign in
        </button>
      }
    >
      {done ? (
        <div className="space-y-4">
          <StatusBanner tone="success">
            Your password has been updated and all previous sessions were revoked.
          </StatusBanner>
          <button type="button" onClick={() => onNavigate("/login")} className={primaryButton}>
            Sign in with new password
          </button>
        </div>
      ) : !token ? (
        <div className="space-y-4">
          <StatusBanner tone="error">This reset link is invalid or expired. Request a new one to continue.</StatusBanner>
          <button type="button" onClick={() => onNavigate("/forgot-password")} className={primaryButton}>
            Request new reset link
          </button>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="space-y-4">
          {error && <StatusBanner tone="error">{error}</StatusBanner>}
          <div>
            <label htmlFor="reset-password" className="text-sm font-medium">
              New password
            </label>
            <input
              id="reset-password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="reset-confirm" className="text-sm font-medium">
              Confirm new password
            </label>
            <input
              id="reset-confirm"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="Repeat new password"
              className={inputClass}
            />
          </div>
          <button type="submit" disabled={busy} className={primaryButton}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            Save new password
          </button>
        </form>
      )}
    </GlassCard>
  )
}

export function VerifyEmailCard({
  token,
  nextPath,
  onVerified,
  onNavigate,
}: {
  token: string | null
  nextPath: string
  onVerified: () => Promise<void>
  onNavigate: (path: string) => void
}) {
  const [state, setState] = React.useState<"working" | "ok" | "error">(token ? "working" : "error")
  const [message, setMessage] = React.useState(token ? "" : "Missing verification token.")

  React.useEffect(() => {
    if (!token) return
    let active = true
    ;(async () => {
      try {
        const res = await authClient.verifyEmail({ query: { token } })
        if (!active) return
        if (res.error) {
          setState("error")
          setMessage(res.error.message || "This verification link has expired or was already used.")
          return
        }
        await onVerified()
        setState("ok")
      } catch {
        if (!active) return
        setState("error")
        setMessage("Unable to verify email right now.")
      }
    })()
    return () => {
      active = false
    }
  }, [token])

  return (
    <GlassCard title="Email verification">
      {state === "working" && (
        <div className="flex items-center gap-3 text-sm text-foreground/80">
          <Loader2 className="size-4 animate-spin" />
          Confirming your email address…
        </div>
      )}
      {state === "ok" && (
        <div className="space-y-4">
          <StatusBanner tone="success">Your email address is verified.</StatusBanner>
          <button
            type="button"
            onClick={() => onNavigate(`/onboarding?next=${encodeURIComponent(nextPath)}`)}
            className={primaryButton}
          >
            Continue setup
          </button>
        </div>
      )}
      {state === "error" && (
        <div className="space-y-4">
          <StatusBanner tone="error">{message}</StatusBanner>
          <button type="button" onClick={() => onNavigate("/onboarding")} className={secondaryButton}>
            Back to account setup
          </button>
        </div>
      )}
    </GlassCard>
  )
}

export function DiscordPendingEmailCard({
  pending,
  onNavigate,
  onRefresh,
}: {
  pending: PendingDiscordPayload
  onNavigate: (path: string) => void
  onRefresh: () => Promise<void>
}) {
  const [email, setEmail] = React.useState("")
  const [name, setName] = React.useState(pending.discordUsername)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState("")

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    if (!email.trim()) return setError("Enter your email address.")
    setBusy(true)
    try {
      const res = await apiJson<{ ok?: boolean; next?: string; code?: string; error?: string; email?: string }>(
        "/api/auth/discord/complete-email",
        {
          method: "POST",
          body: JSON.stringify({ email: email.trim().toLowerCase(), name: name.trim() || undefined }),
        }
      )
      if (res.status === 409 && res.data.code === "ACCOUNT_EXISTS_LINK_REQUIRED") {
        onNavigate(
          `/login?link_discord=1&email=${encodeURIComponent(res.data.email ?? email)}&next=${encodeURIComponent(pending.returnTo)}`
        )
        return
      }
      if (!res.ok) {
        setError(res.data.error || "Could not finish Discord signup.")
        return
      }
      await onRefresh()
      onNavigate(res.data.next ?? "/onboarding")
    } catch {
      setError("Could not reach the server. Please try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <GlassCard
      title="Add your email address"
      description={`Discord did not supply a verified email for ${pending.discordUsername}. Enter one to verify and finish setup.`}
      footer={
        <button
          type="button"
          onClick={async () => {
            await apiJson("/api/auth/discord/pending/cancel", { method: "POST" })
            onNavigate("/login")
          }}
          className={`hover:text-foreground ${focusRing}`}
        >
          Cancel Discord sign-in
        </button>
      }
    >
      <form onSubmit={submit} noValidate className="space-y-4">
        {error && <StatusBanner tone="error">{error}</StatusBanner>}
        <div>
          <label htmlFor="discord-email" className="text-sm font-medium">
            Email
          </label>
          <input
            id="discord-email"
            type="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="discord-name" className="text-sm font-medium">
            Display name
          </label>
          <input
            id="discord-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={inputClass}
          />
        </div>
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy && <Loader2 className="size-4 animate-spin" />}
          Continue & send verification email
        </button>
      </form>
    </GlassCard>
  )
}

export function OnboardingCard({
  me,
  nextPath,
  errorCode,
  onRefresh,
  onNavigate,
  onSignOut,
}: {
  me: MeResponse
  nextPath: string
  errorCode: string | null
  onRefresh: () => Promise<void>
  onNavigate: (path: string) => void
  onSignOut: () => Promise<void>
}) {
  const user = me.user!
  const blockers = me.onboardingBlockers ?? []
  const needsEmail = blockers.includes("email_verification")
  const needsDiscord = blockers.includes("discord_link")
  const needsMfaEnroll = blockers.includes("mfa_enrollment")
  const needsMfaVerify = blockers.includes("mfa_verification")

  const [notice, setNotice] = React.useState("")
  const [error, setError] = React.useState(
    errorCode === "discord_already_linked"
      ? "That Discord account is already linked to another HypeBite account."
      : errorCode === "discord_canceled"
        ? "Discord authorization was canceled."
        : errorCode === "discord_not_configured"
          ? "Discord OAuth is not configured on the server yet."
          : ""
  )
  const [busy, setBusy] = React.useState(false)

  // Staff MFA enrollment state
  const [mfaPassword, setMfaPassword] = React.useState("")
  const [mfaSetup, setMfaSetup] = React.useState<{
    qrDataUrl: string
    manualSecret: string
    backupCodes: string[]
  } | null>(null)
  const [mfaCode, setMfaCode] = React.useState("")

  const resendEmail = async () => {
    setBusy(true)
    setError("")
    setNotice("")
    try {
      const res = await authClient.sendVerificationEmail({
        email: user.email,
        callbackURL: `${window.location.origin}/onboarding?next=${encodeURIComponent(nextPath)}`,
      })
      if (res.error) setError(res.error.message || "Could not resend verification email.")
      else setNotice("Verification email queued. Check your inbox.")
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
        setError(res.data.error || "Invalid verification code.")
        return
      }
      await onRefresh()
      setNotice("Authenticator MFA enabled!")
    } finally {
      setBusy(false)
    }
  }

  const retryWelcomeDm = async () => {
    setBusy(true)
    setError("")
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
            : "Discord bot token is not configured yet."
        )
        await onRefresh()
      }
    } finally {
      setBusy(false)
    }
  }

  React.useEffect(() => {
    if (me.onboardingComplete) {
      onNavigate(nextPath)
    }
  }, [me.onboardingComplete, nextPath])

  return (
    <GlassCard
      maxWidth="max-w-md"
      title="Finish account setup"
      description="Complete the required security steps to unlock your HypeBite console."
      footer={
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => void onRefresh()}
            className={`inline-flex items-center gap-1.5 hover:text-foreground ${focusRing}`}
          >
            <RefreshCw className="size-3.5" />
            Refresh status
          </button>
          <button type="button" onClick={() => void onSignOut()} className={`hover:text-foreground ${focusRing}`}>
            Sign out
          </button>
        </div>
      }
    >
      <div className="space-y-3.5">
        {error && <StatusBanner tone="error">{error}</StatusBanner>}
        {notice && <StatusBanner tone="success">{notice}</StatusBanner>}

        {/* Step 1: Verify Email */}
        <div className="rounded-2xl border border-foreground/12 bg-foreground/5 p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {needsEmail ? (
                <Mail className="size-4.5 text-warning" />
              ) : (
                <CheckCircle2 className="size-4.5 text-success" />
              )}
              <div>
                <p className="text-sm font-medium">Verify email address</p>
                <p className="text-xs text-foreground/65">{user.email}</p>
              </div>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                needsEmail ? "bg-warning/15 text-warning" : "bg-success/15 text-success"
              }`}
            >
              {needsEmail ? "Required" : "Done"}
            </span>
          </div>
          {needsEmail && (
            <button type="button" disabled={busy} onClick={() => void resendEmail()} className={`${secondaryButton} mt-3`}>
              Resend verification email
            </button>
          )}
        </div>

        {/* Step 2: Link Discord */}
        <div className="rounded-2xl border border-foreground/12 bg-foreground/5 p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {needsDiscord ? (
                <DiscordIcon className="size-4.5 text-discord" />
              ) : (
                <CheckCircle2 className="size-4.5 text-success" />
              )}
              <div>
                <p className="text-sm font-medium">Link Discord account</p>
                <p className="text-xs text-foreground/65">
                  {me.discord ? me.discord.globalName || me.discord.username : "Used for sign-in & security alerts"}
                </p>
              </div>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                needsDiscord ? "bg-warning/15 text-warning" : "bg-success/15 text-success"
              }`}
            >
              {needsDiscord ? "Required" : "Done"}
            </span>
          </div>
          {needsDiscord ? (
            <div className="mt-3 space-y-2">
              <button
                type="button"
                disabled={!me.providers.discordOAuthConfigured}
                onClick={() => {
                  window.location.href = `/api/auth/discord/start?mode=link&next=${encodeURIComponent(nextPath)}`
                }}
                className={`${discordButton} h-11 text-sm`}
              >
                <DiscordIcon />
                Link Discord
              </button>
              <p className="text-center text-[11px] leading-4 text-foreground/65">
                Continuing with Discord will also request permission to join the HypeBite community server.
              </p>
            </div>
          ) : (
            me.discord &&
            (me.discord.welcomeDmStatus === "failed" ||
              me.discord.welcomeDmStatus === "blocked_fallback_sent" ||
              me.discord.welcomeDmStatus === "not_configured") && (
              <div className="mt-3 flex items-center justify-between gap-2 text-xs text-foreground/75">
                <span>Welcome DM: {me.discord.welcomeDmStatus.replaceAll("_", " ")}</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void retryWelcomeDm()}
                  className="font-medium text-primary underline-offset-4 hover:underline"
                >
                  Retry DM
                </button>
              </div>
            )
          )}
        </div>

        {/* Step 3: Staff Mandatory MFA */}
        {(needsMfaEnroll || needsMfaVerify) && (
          <div className="rounded-2xl border border-foreground/12 bg-foreground/5 p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="size-4.5 text-warning" />
                <div>
                  <p className="text-sm font-medium">Authenticator MFA (Staff)</p>
                  <p className="text-xs text-foreground/65">Mandatory for {user.role} accounts</p>
                </div>
              </div>
              <span className="rounded-full bg-warning/15 px-2.5 py-0.5 text-[11px] font-medium text-warning">
                Required
              </span>
            </div>

            {needsMfaEnroll && !mfaSetup && (
              <form onSubmit={startMfaEnroll} className="mt-3 space-y-2.5">
                <input
                  type="password"
                  placeholder="Confirm your password to enroll MFA"
                  value={mfaPassword}
                  onChange={(e) => setMfaPassword(e.target.value)}
                  className={`${inputClass} h-11 text-sm`}
                />
                <button type="submit" disabled={busy || !mfaPassword} className={`${primaryButton} h-11 text-sm`}>
                  Generate authenticator QR
                </button>
              </form>
            )}

            {mfaSetup && (
              <form onSubmit={confirmMfa} className="mt-3 space-y-3">
                <div className="flex flex-col items-center gap-2 rounded-xl bg-foreground p-3">
                  <img src={mfaSetup.qrDataUrl} alt="Authenticator QR code" className="size-40 rounded" />
                </div>
                <p className="break-all text-center font-mono text-xs text-foreground/75">{mfaSetup.manualSecret}</p>
                <div className="rounded-xl border border-foreground/15 bg-background/50 p-2.5">
                  <p className="mb-1 text-[11px] font-medium text-foreground/70">Save these backup codes:</p>
                  <div className="grid grid-cols-2 gap-1 font-mono text-[11px] text-foreground/85">
                    {mfaSetup.backupCodes.map((c) => (
                      <span key={c}>{c}</span>
                    ))}
                  </div>
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="6-digit code"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  className={`${inputClass} h-11 text-center font-mono tracking-widest`}
                />
                <button type="submit" disabled={busy || mfaCode.length !== 6} className={`${primaryButton} h-11 text-sm`}>
                  Verify & enable MFA
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </GlassCard>
  )
}
