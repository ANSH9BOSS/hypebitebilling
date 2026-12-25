import { AlertCircle, ArrowLeft, CheckCircle2, MailCheck } from "lucide-react"
import * as React from "react"
import { storefrontApi, type AuthUser, type NextAuthStep, type OrderSelection } from "../../api"
import { STUDIO_SCENES } from "../../catalog/assets"
import { formatINR, getCycleSuffix } from "../../catalog/pricing"
import { RouteLink } from "../../router"
import { DiscordIcon, HypeBiteMark } from "../brand"
import { SplitField } from "../ui/split-field"

interface AuthPageProps {
  user: AuthUser | null
  pendingOrder: OrderSelection | null
  returnTo: string | null
  onAuthComplete: (user: AuthUser, destination: string) => void
  onUserUpdated: (user: AuthUser) => void
}

type AuthView = "signin" | "signup" | "verify_email" | "link_discord"

function orderLabel(order: OrderSelection): string {
  if (order.kind === "minecraft") {
    return `Minecraft ${order.tier[0].toUpperCase()}${order.tier.slice(1)} · ${order.planName} (${order.ramGb} GB)`
  }
  if (order.kind === "hourly-lab") {
    return `Hourly Lab · ${order.planName} (${order.ramGb} GB × ${order.hours}h)`
  }
  if (order.kind === "discord-bot") {
    return `Discord Bot · ${order.planName}`
  }
  return `${order.gameName} · ${order.planName}`
}

function orderPriceText(order: OrderSelection): string {
  if (order.kind === "hourly-lab") {
    return `${formatINR(order.unitPricePaise)} total`
  }
  return `${formatINR(order.unitPricePaise)}${getCycleSuffix(order.cycle)}`
}

function queryErrorNotice(code: string | null): { title: string; body: string } | null {
  switch (code) {
    case "account_suspended":
      return {
        title: "Account suspended",
        body: "This HypeBite account has been suspended and cannot sign in. Contact support if you believe this is a mistake.",
      }
    case "discord_canceled":
      return {
        title: "Discord sign-in cancelled",
        body: "You cancelled the Discord authorization request. Try again when ready.",
      }
    case "discord_invalid_state":
      return {
        title: "Sign-in session expired",
        body: "Your Discord sign-in link expired. Please try continuing with Discord again.",
      }
    case "discord_exchange_failed":
    case "discord_unavailable":
      return {
        title: "Discord sign-in unavailable",
        body: "We could not complete sign-in with Discord right now. Please try again shortly.",
      }
    case "discord_not_configured":
      return {
        title: "Discord sign-in unavailable",
        body: "Discord sign-in is not configured on this server.",
      }
    case "discord_conflict":
    case "discord_already_linked":
      return {
        title: "Discord account already linked",
        body: "This Discord account is already linked to another HypeBite account.",
      }
    case "discord_signup_failed":
    case "discord_link_failed":
      return {
        title: "Discord sign-in failed",
        body: "We could not finish creating or linking your Discord account. Please try again.",
      }
    case "discord_account_mismatch":
      return {
        title: "Wrong Discord account",
        body: "Please authorize the same Discord account linked to your HypeBite profile.",
      }
    default:
      return null
  }
}

export function AuthPage({
  user,
  pendingOrder,
  returnTo,
  onAuthComplete,
  onUserUpdated,
}: AuthPageProps) {
  const destination = returnTo || (pendingOrder ? "/checkout" : "/dashboard")

  const initialView = (): AuthView => {
    if (user && !user.emailVerified) return "verify_email"
    if (user && !user.discord) return "link_discord"
    return "signin"
  }

  const [urlParamsSnapshot] = React.useState(() => {
    if (typeof window === "undefined") {
      return {
        error: null as string | null,
        mfa: false,
        otp: false,
        linkDiscord: false,
        email: "",
      }
    }
    const sp = new URLSearchParams(window.location.search)
    return {
      error: sp.get("error"),
      mfa: sp.get("mfa") === "1",
      otp: sp.get("otp") === "1",
      linkDiscord: sp.get("link_discord") === "1",
      email: sp.get("email") ?? "",
    }
  })
  const [urlNotice, setUrlNotice] = React.useState<{ title: string; body: string } | null>(() =>
    queryErrorNotice(urlParamsSnapshot.error)
  )
  const [challengeExpired, setChallengeExpired] = React.useState(false)
  const initialDiscordMfa = !storefrontApi.isPreviewMode && urlParamsSnapshot.mfa
  const initialDiscordOtp = !storefrontApi.isPreviewMode && urlParamsSnapshot.otp
  const initialLinkDiscord = !storefrontApi.isPreviewMode && urlParamsSnapshot.linkDiscord

  const [view, setView] = React.useState<AuthView>(initialView)
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)

  // Signup state
  const [signupName, setSignupName] = React.useState("")
  const [signupEmail, setSignupEmail] = React.useState("")
  const [signupPassword, setSignupPassword] = React.useState("")

  // Email verification state
  const [emailCode, setEmailCode] = React.useState("")
  const [codeMode, setCodeMode] = React.useState<"totp" | "discord_mfa" | "email_otp">(
    initialDiscordMfa ? "discord_mfa" : initialDiscordOtp ? "email_otp" : "totp"
  )
  const [maskedEmail, setMaskedEmail] = React.useState<string>(
    initialDiscordOtp || initialDiscordMfa ? urlParamsSnapshot.email : ""
  )
  const [resendMessage, setResendMessage] = React.useState<string | null>(null)

  // Discord username input (preview convenience only)
  const [discordHandle, setDiscordHandle] = React.useState("")

  const pendingUserRef = React.useRef<AuthUser | null>(user)
  const codeModeRef = React.useRef<"totp" | "discord_mfa" | "email_otp">(
    initialDiscordMfa ? "discord_mfa" : initialDiscordOtp ? "email_otp" : "totp"
  )

  const startAtCode = React.useMemo(() => {
    if (challengeExpired) return null
    if (initialDiscordMfa) {
      return {
        email: urlParamsSnapshot.email,
        codeDescription:
          "Enter the 6-digit code from your authenticator app to finish signing in with Discord.",
      }
    }
    if (initialDiscordOtp) {
      return {
        email: urlParamsSnapshot.email,
        codeDescription: `Enter the 6-digit verification code sent to ${maskedEmail || urlParamsSnapshot.email || "your email"} to finish signing in with Discord.`,
      }
    }
    return null
  }, [challengeExpired, initialDiscordMfa, initialDiscordOtp, maskedEmail, urlParamsSnapshot.email])

  // Verify live server-side pending challenge cookie when arriving from Discord callback (?mfa=1 / ?otp=1)
  React.useEffect(() => {
    if (storefrontApi.isPreviewMode) return
    if (initialDiscordMfa) {
      void fetch("/api/account/mfa/pending", { credentials: "include" })
        .then((r) => r.json())
        .then((data: { pending?: boolean; error?: string; email?: string }) => {
          if (!data.pending) {
            setChallengeExpired(true)
            codeModeRef.current = "totp"
            setCodeMode("totp")
            setUrlNotice(
              data.error === "account_suspended"
                ? queryErrorNotice("account_suspended")
                : {
                    title: "Verification session expired",
                    body: "Your Discord verification session expired. Please click Continue with Discord again.",
                  }
            )
          } else if (data.email) {
            setMaskedEmail(data.email)
          }
        })
        .catch(() => undefined)
    } else if (initialDiscordOtp) {
      void fetch("/api/auth/otp/pending", { credentials: "include" })
        .then((r) => r.json())
        .then((data: { pending?: boolean; maskedEmail?: string }) => {
          if (!data.pending) {
            setChallengeExpired(true)
            codeModeRef.current = "totp"
            setCodeMode("totp")
            setUrlNotice({
              title: "Verification code expired",
              body: "Your Discord email verification session expired. Please click Continue with Discord again.",
            })
          } else if (data.maskedEmail) {
            setMaskedEmail(data.maskedEmail)
          }
        })
        .catch(() => undefined)
    }
  }, [initialDiscordMfa, initialDiscordOtp])

  const routeStep = React.useCallback(
    (nextUser: AuthUser, nextStep: NextAuthStep) => {
      pendingUserRef.current = nextUser
      onUserUpdated(nextUser)
      if (nextStep === "verify_email") {
        setView("verify_email")
      } else if (nextStep === "link_discord") {
        setView("link_discord")
      } else if (nextStep === "signed_in") {
        onAuthComplete(nextUser, destination)
      }
    },
    [destination, onAuthComplete, onUserUpdated]
  )

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const res = await storefrontApi.signUp({
        name: signupName,
        email: signupEmail,
        password: signupPassword,
      })
      routeStep(res.user, res.nextStep)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create account.")
    } finally {
      setBusy(false)
    }
  }

  const handleVerifyEmail = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const res = await storefrontApi.verifyEmail(emailCode)
      routeStep(res.user, res.nextStep)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid verification code.")
    } finally {
      setBusy(false)
    }
  }

  const handleLinkDiscord = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const res = await storefrontApi.linkDiscord(
        storefrontApi.isPreviewMode && discordHandle.trim()
          ? { username: discordHandle.trim() }
          : undefined
      )
      routeStep(res.user, res.nextStep)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Discord linking failed. Try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative flex min-h-[calc(100vh-4rem)] items-center justify-center overflow-hidden px-4 py-12 sm:px-6">
      {/* Theme-aware server-rack glass backdrop */}
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <img
          src={STUDIO_SCENES.heroRack}
          alt=""
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover object-center opacity-15 blur-[2px] dark:opacity-25"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-background/80 via-background/85 to-background" />
      </div>

      <div className="relative z-10 w-full max-w-[440px]">
        <div className="mb-5 flex items-center justify-between gap-3">
          <RouteLink
            to={pendingOrder ? pendingOrder.sourceRoute : "/"}
            className="inline-flex min-h-9 items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            <span>{pendingOrder ? "Back to plan selection" : "Back to HypeBite"}</span>
          </RouteLink>

          <RouteLink
            to={pendingOrder ? pendingOrder.sourceRoute : "/"}
            className="inline-flex min-h-9 items-center rounded-lg border border-border bg-card/80 px-3.5 text-xs font-medium text-silver transition-colors hover:border-silver/50 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Skip
          </RouteLink>
        </div>

        {/* Preserved pending order banner carried into sign-in */}
        {pendingOrder && (
          <div className="mb-4 rounded-xl border border-silver/25 bg-card/90 px-4 py-3 text-xs backdrop-blur-md">
            <div className="font-semibold uppercase tracking-[0.12em] text-silver/80">
              Selected Order Preserved
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 text-sm text-foreground">
              <span className="truncate font-medium">{orderLabel(pendingOrder)}</span>
              <span className="shrink-0 font-mono font-semibold tabular-nums">
                {orderPriceText(pendingOrder)}
              </span>
            </div>
          </div>
        )}

        {view === "signin" && (
          <SplitField
            key={challengeExpired ? "expired" : initialDiscordMfa ? "discord-mfa" : initialDiscordOtp ? "discord-otp" : "signin"}
            glass
            logo={<HypeBiteMark className="size-10" />}
            defaultEmail={initialLinkDiscord ? urlParamsSnapshot.email : ""}
            emailReadOnly={initialLinkDiscord && Boolean(urlParamsSnapshot.email)}
            startAtCode={startAtCode}
            banner={
              urlNotice ? (
                <div
                  role="alert"
                  className="mb-4 flex items-start gap-2.5 rounded-xl border border-destructive/45 bg-destructive/10 px-3.5 py-3 text-left text-xs text-destructive"
                >
                  <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="font-semibold">{urlNotice.title}</p>
                    <p className="mt-0.5 leading-snug opacity-90">{urlNotice.body}</p>
                  </div>
                </div>
              ) : initialLinkDiscord ? (
                <div
                  role="status"
                  className="mb-4 flex items-start gap-2.5 rounded-xl border border-silver/35 bg-surface-subtle px-3.5 py-3 text-left text-xs text-foreground"
                >
                  <DiscordIcon className="mt-0.5 size-4 shrink-0 text-discord" />
                  <div>
                    <p className="font-semibold">Link Discord to your account</p>
                    <p className="mt-0.5 leading-snug text-muted-foreground">
                      An account already exists for {urlParamsSnapshot.email || "this email"}. Sign in below to confirm linking your Discord account.
                    </p>
                  </div>
                </div>
              ) : undefined
            }
            copy={{
              title: "Sign in to HypeBite",
              description: pendingOrder
                ? "Sign in to issue your invoice and keep your selected plan."
                : "Access your invoices and hosting account.",
              codeTitle:
                codeMode === "email_otp" ? "Email verification code" : "Two-step verification",
              codeDescription:
                codeMode === "email_otp"
                  ? `Enter the 6-digit verification code sent to ${maskedEmail || "your email"}.`
                  : "Enter the 6-digit code from your authenticator app.",
              resend: "Resend code",
            }}
            onForgot={
              !storefrontApi.isPreviewMode
                ? () => {
                    window.location.href = "/forgot-password"
                  }
                : undefined
            }
            onResend={
              codeMode === "email_otp"
                ? () => {
                    setError(null)
                    setResendMessage(null)
                    void storefrontApi
                      .resendEmailOtp()
                      .then((r) => {
                        setResendMessage(
                          `A new 6-digit code was sent to ${r.maskedEmail || maskedEmail || "your email"}.`
                        )
                      })
                      .catch((err) => {
                        setError(err instanceof Error ? err.message : "Could not resend code yet.")
                      })
                  }
                : undefined
            }
            onBackToPassword={() => {
              setError(null)
              setResendMessage(null)
              setChallengeExpired(true)
              if (codeModeRef.current === "email_otp") {
                void storefrontApi.cancelEmailOtp()
              }
              codeModeRef.current = "totp"
              setCodeMode("totp")
              if (typeof window !== "undefined") {
                const sp = new URLSearchParams(window.location.search)
                sp.delete("mfa")
                sp.delete("otp")
                const qs = sp.toString()
                window.history.replaceState({}, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`)
              }
            }}
            onPassword={async ({ email, password }) => {
              setError(null)
              setResendMessage(null)
              try {
                const res = await storefrontApi.signIn({ email, password })
                pendingUserRef.current = res.user
                onUserUpdated(res.user)
                if (res.nextStep === "verify_mfa") {
                  codeModeRef.current = "totp"
                  setCodeMode("totp")
                  setMaskedEmail(res.maskedEmail ?? "")
                  return {
                    status: "mfa",
                    codeDescription: storefrontApi.isPreviewMode
                      ? "Staff verification required. Enter any 6-digit code in preview mode."
                      : "Enter the 6-digit code from your authenticator app.",
                  }
                }
                if (res.nextStep === "verify_email_otp") {
                  codeModeRef.current = "email_otp"
                  setCodeMode("email_otp")
                  const target = res.maskedEmail ?? email
                  setMaskedEmail(target)
                  return {
                    status: "mfa",
                    codeDescription: `We sent a 6-digit verification code to ${target}. Enable Authenticator 2FA in Security anytime.`,
                  }
                }
                if (res.nextStep === "verify_email") {
                  setView("verify_email")
                  return { status: "complete" }
                }
                if (res.nextStep === "link_discord") {
                  setView("link_discord")
                  return { status: "complete" }
                }
                return { status: "complete" }
              } catch (err) {
                return {
                  status: "denied",
                  message: err instanceof Error ? err.message : "Sign in failed.",
                }
              }
            }}
            onCode={async (code) => {
              setError(null)
              setResendMessage(null)
              try {
                const res =
                  codeModeRef.current === "email_otp"
                    ? await storefrontApi.verifyEmailOtp(code)
                    : codeModeRef.current === "discord_mfa"
                      ? await storefrontApi.verifyPendingMfa(code)
                      : await storefrontApi.verifyMfa(code)
                pendingUserRef.current = res.user
                onUserUpdated(res.user)
                return { ok: true }
              } catch (err) {
                return {
                  ok: false,
                  message: err instanceof Error ? err.message : "Invalid code.",
                }
              }
            }}
            onDone={() => {
              const latest = pendingUserRef.current
              if (!latest) return
              if (initialLinkDiscord && !storefrontApi.isPreviewMode) {
                void fetch("/api/auth/discord/link-existing", {
                  method: "POST",
                  credentials: "include",
                  headers: { "Content-Type": "application/json" },
                })
                  .then(async (r) => {
                    const data = (await r.json().catch(() => ({}))) as { ok?: boolean; next?: string; error?: string }
                    if (!r.ok) {
                      setError(data.error ?? "Could not link Discord account.")
                      return
                    }
                    const refreshed = (await storefrontApi.getSession()) ?? latest
                    onAuthComplete(refreshed, data.next || destination)
                  })
                  .catch(() => {
                    setError("Could not link Discord account. Please try again.")
                  })
                return
              }
              if (!latest.emailVerified) {
                setView("verify_email")
                return
              }
              if (!latest.discord) {
                setView("link_discord")
                return
              }
              onAuthComplete(latest, destination)
            }}
            secondaryAction={
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={async () => {
                    setError(null)
                    if (!storefrontApi.isPreviewMode) {
                      window.location.href = `/api/auth/discord/start?mode=login&next=${encodeURIComponent(destination)}`
                      return
                    }
                    setBusy(true)
                    try {
                      const res = await storefrontApi.signIn({
                        email: "discord.member@hypebite.host",
                        password: "discord-oauth-session",
                      })
                      routeStep(res.user, res.nextStep)
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Discord sign-in failed.")
                    } finally {
                      setBusy(false)
                    }
                  }}
                  disabled={busy}
                  className="flex min-h-11 w-full items-center justify-center gap-2.5 rounded-xl bg-discord px-4 text-sm font-semibold text-discord-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
                >
                  <DiscordIcon className="size-4" />
                  <span>
                    {storefrontApi.isPreviewMode
                      ? "Continue with Discord (Preview)"
                      : "Continue with Discord"}
                  </span>
                </button>
                <p className="text-center text-[11px] leading-4 text-muted-foreground">
                  Continuing with Discord will also request permission to join the HypeBite community server.
                </p>
              </div>
            }
            footer={
              <div className="space-y-2.5 text-center text-xs text-muted-foreground">
                {error && (
                  <p role="alert" className="text-destructive">
                    {error}
                  </p>
                )}
                {resendMessage && (
                  <p className="text-success">
                    {resendMessage}
                  </p>
                )}
                <p>
                  New to HypeBite?{" "}
                  <button
                    type="button"
                    onClick={() => {
                      setError(null)
                      setView("signup")
                    }}
                    className="font-medium text-foreground underline underline-offset-4 hover:text-silver"
                  >
                    Create account
                  </button>
                  <span className="mx-2 text-border" aria-hidden="true">
                    ·
                  </span>
                  <RouteLink
                    to={pendingOrder ? pendingOrder.sourceRoute : "/"}
                    className="font-medium text-silver underline underline-offset-4 hover:text-foreground"
                  >
                    Skip for now
                  </RouteLink>
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Already have a HypeBite Panel account? Sign in above, then connect it securely in{" "}
                  <a href="https://panel.hypebite.host/hypebite/link" target="_blank" rel="noopener noreferrer" className="underline text-silver hover:text-foreground">
                    Services → Link Existing Panel Account
                  </a>
                  .
                </p>
                {storefrontApi.isPreviewMode && (
                  <p className="text-[11px] text-muted-foreground/80">
                    Preview mode: enter any valid email and password to continue.
                  </p>
                )}
              </div>
            }
          />
        )}

        {view === "signup" && (
          <div className="rounded-2xl border border-border bg-card/90 p-7 backdrop-blur-md">
            <HypeBiteMark className="size-10" />
            <h1 className="mt-4 text-2xl font-semibold tracking-[-0.02em] text-foreground">
              Create your account
            </h1>
            <p className="mt-1.5 text-sm text-muted-foreground">
              Verify your email and link Discord to receive invoice receipts and server updates.
            </p>

            {error && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSignUp} className="mt-5 space-y-4">
              <div>
                <label htmlFor="signup-name" className="text-xs font-medium text-muted-foreground">
                  Full name
                </label>
                <input
                  id="signup-name"
                  type="text"
                  required
                  value={signupName}
                  onChange={(e) => setSignupName(e.target.value)}
                  placeholder="Alex Sharma"
                  autoComplete="name"
                  className="mt-1.5 h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm text-foreground placeholder:text-muted-foreground/60 focus-visible:outline-2 focus-visible:outline-ring"
                />
              </div>
              <div>
                <label htmlFor="signup-email" className="text-xs font-medium text-muted-foreground">
                  Email
                </label>
                <input
                  id="signup-email"
                  type="email"
                  required
                  value={signupEmail}
                  onChange={(e) => setSignupEmail(e.target.value)}
                  placeholder="you@example.com"
                  autoComplete="email"
                  className="mt-1.5 h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm text-foreground placeholder:text-muted-foreground/60 focus-visible:outline-2 focus-visible:outline-ring"
                />
              </div>
              <div>
                <label
                  htmlFor="signup-password"
                  className="text-xs font-medium text-muted-foreground"
                >
                  Password
                </label>
                <input
                  id="signup-password"
                  type="password"
                  required
                  minLength={6}
                  value={signupPassword}
                  onChange={(e) => setSignupPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  autoComplete="new-password"
                  className="mt-1.5 h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm text-foreground placeholder:text-muted-foreground/60 focus-visible:outline-2 focus-visible:outline-ring"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="flex min-h-11 w-full items-center justify-center rounded-xl bg-primary text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
              >
                {busy ? "Creating account..." : "Continue"}
              </button>
            </form>

            <p className="mt-5 text-center text-xs text-muted-foreground">
              Already have an account?{" "}
              <button
                type="button"
                onClick={() => {
                  setError(null)
                  setView("signin")
                }}
                className="font-medium text-foreground underline underline-offset-4 hover:text-silver"
              >
                Sign in
              </button>
            </p>
            <p className="mt-2.5 text-center text-[11px] text-muted-foreground">
              Already have a HypeBite Panel account? Create your billing account with the same verified email, then link it in{" "}
              <a href="https://panel.hypebite.host/hypebite/link" target="_blank" rel="noopener noreferrer" className="underline text-silver hover:text-foreground">
                Services → Link Existing Panel Account
              </a>
              .
            </p>
          </div>
        )}

        {view === "verify_email" && (
          <div className="rounded-2xl border border-border bg-card/90 p-7 backdrop-blur-md">
            <div className="inline-flex size-11 items-center justify-center rounded-xl border border-border bg-background text-silver">
              <MailCheck className="size-5" aria-hidden="true" />
            </div>
            <h1 className="mt-4 text-2xl font-semibold tracking-[-0.02em] text-foreground">
              Verify your email
            </h1>
            <p className="mt-1.5 text-sm text-muted-foreground">
              Enter the 6-digit verification code sent to{" "}
              <span className="font-medium text-foreground">
                {pendingUserRef.current?.email ?? signupEmail}
              </span>
              .
            </p>
            {storefrontApi.isPreviewMode && (
              <p className="mt-2 text-xs text-silver/80">
                Preview mode: enter any 6 digits (e.g. 123456).
              </p>
            )}

            {error && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleVerifyEmail} className="mt-5 space-y-4">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={emailCode}
                onChange={(e) => setEmailCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="000000"
                aria-label="6-digit email verification code"
                className="h-12 w-full rounded-xl border border-input bg-background text-center font-mono text-xl tracking-[0.4em] text-foreground tabular-nums placeholder:text-muted-foreground/40 focus-visible:outline-2 focus-visible:outline-ring"
              />
              <button
                type="submit"
                disabled={busy || emailCode.length !== 6}
                className="flex min-h-11 w-full items-center justify-center rounded-xl bg-primary text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {busy ? "Verifying..." : "Verify email"}
              </button>
            </form>
          </div>
        )}

        {view === "link_discord" && (
          <div className="rounded-2xl border border-border bg-card/90 p-7 backdrop-blur-md">
            <div className="inline-flex size-11 items-center justify-center rounded-xl bg-discord/20 text-discord">
              <DiscordIcon className="size-6" />
            </div>
            <h1 className="mt-4 text-2xl font-semibold tracking-[-0.02em] text-foreground">
              Link Discord to continue
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
              HypeBite requires a linked Discord account before invoicing so we can deliver invoice
              notifications and match ticket support.
            </p>

            <div className="mt-4 flex items-center gap-2 text-xs text-success">
              <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
              <span>Email verified: {pendingUserRef.current?.email ?? user?.email}</span>
            </div>

            {error && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleLinkDiscord} className="mt-5 space-y-4">
              {storefrontApi.isPreviewMode && (
                <div>
                  <label
                    htmlFor="discord-handle"
                    className="text-xs font-medium text-muted-foreground"
                  >
                    Discord handle (preview)
                  </label>
                  <input
                    id="discord-handle"
                    type="text"
                    value={discordHandle}
                    onChange={(e) => setDiscordHandle(e.target.value)}
                    placeholder="yourhandle"
                    className="mt-1.5 h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm text-foreground placeholder:text-muted-foreground/60 focus-visible:outline-2 focus-visible:outline-ring"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="flex min-h-11 w-full items-center justify-center gap-2.5 rounded-xl bg-discord text-sm font-semibold text-discord-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
              >
                <DiscordIcon className="size-4" />
                <span>{busy ? "Linking Discord..." : "Link Discord account"}</span>
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  )
}
