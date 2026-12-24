/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * HypeBite Hosting — Authentication & Account Security Console
 * Preserves the frosted-glass Split Field by @renderloop (https://21st.dev/@renderloop/components/split-field).
 */

import { AnimatePresence, motion, MotionConfig, useReducedMotion } from "motion/react"
import * as React from "react"
import { AccountSecurityView } from "./components/auth/account-security"
import {
  DiscordPendingEmailCard,
  ForgotPasswordCard,
  OnboardingCard,
  ResetPasswordCard,
  SignupCard,
  VerifyEmailCard,
} from "./components/auth/auth-pages"
import { StatusBanner } from "./components/auth/auth-shell"
import { ProtectedSubView } from "./components/auth/role-views"
import { DiscordIcon, HypeBiteWordmark } from "./components/brand"
import { DashboardPreview } from "./components/dashboard-preview"
import { SplitField } from "./components/ui/split-field"
import {
  apiJson,
  authClient,
  MOCK_AUTH_ENABLED,
  sanitizeNextPath,
  type MeResponse,
  type PendingDiscordPayload,
} from "./lib/auth-client"

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
const discordButton = `flex h-12 w-full items-center justify-center gap-2.5 rounded-xl bg-discord px-4 text-[15px] font-medium text-discord-foreground shadow-[inset_0_1px_0_0_rgb(255_255_255/0.2)] transition-[filter,transform,opacity] duration-200 hover:brightness-110 active:brightness-95 disabled:pointer-events-none disabled:opacity-65 whitespace-nowrap ${focusRing}`

function usePathname() {
  const [loc, setLoc] = React.useState(() => ({
    pathname: window.location.pathname,
    search: window.location.search,
  }))

  React.useEffect(() => {
    const onPop = () => setLoc({ pathname: window.location.pathname, search: window.location.search })
    window.addEventListener("popstate", onPop)
    return () => window.removeEventListener("popstate", onPop)
  }, [])

  const navigate = React.useCallback((to: string, replace = false) => {
    const url = new URL(to, window.location.origin)
    const target = `${url.pathname}${url.search}${url.hash}`
    if (replace) window.history.replaceState(null, "", target)
    else window.history.pushState(null, "", target)
    setLoc({ pathname: url.pathname, search: url.search })
  }, [])

  return { ...loc, navigate }
}

const DISCORD_ERRORS: Record<string, string> = {
  discord_canceled: "Discord sign-in was canceled.",
  discord_invalid_state: "Discord sign-in expired. Please try again.",
  discord_exchange_failed: "Could not complete Discord sign-in. Try again.",
  discord_not_configured: "Discord OAuth credentials are not configured on this server yet.",
  discord_conflict: "That Discord account is already linked to a different HypeBite account.",
  discord_signup_failed: "Could not create your account with Discord. Please try again.",
  discord_unavailable: "Discord sign-in is temporarily unavailable.",
}

export default function App() {
  const reduced = useReducedMotion()
  const { pathname, search, navigate } = usePathname()
  const query = React.useMemo(() => new URLSearchParams(search), [search])
  const nextPath = sanitizeNextPath(query.get("next"), "/dashboard")

  const [me, setMe] = React.useState<MeResponse | null>(null)
  const [loadingMe, setLoadingMe] = React.useState(!MOCK_AUTH_ENABLED)
  const [pendingDiscord, setPendingDiscord] = React.useState<PendingDiscordPayload | null>(null)
  const [mockSignedIn, setMockSignedIn] = React.useState(false)
  const [round, setRound] = React.useState(0)
  const [shown, setShown] = React.useState(true)
  const [notice, setNotice] = React.useState("")
  const noticeTimer = React.useRef<ReturnType<typeof setTimeout>>(undefined)

  const say = (text: string) => {
    setNotice(text)
    clearTimeout(noticeTimer.current)
    noticeTimer.current = setTimeout(() => setNotice(""), 3200)
  }

  React.useEffect(() => () => clearTimeout(noticeTimer.current), [])

  const refreshMe = React.useCallback(async () => {
    if (MOCK_AUTH_ENABLED) return
    const res = await apiJson<MeResponse>("/api/auth/me")
    if (res.ok) setMe(res.data)
    setLoadingMe(false)
  }, [])

  const refreshPendingDiscord = React.useCallback(async () => {
    if (MOCK_AUTH_ENABLED) return
    const res = await apiJson<{ pending: PendingDiscordPayload | null }>("/api/auth/discord/pending")
    if (res.ok) setPendingDiscord(res.data.pending)
  }, [])

  React.useEffect(() => {
    void refreshMe()
    void refreshPendingDiscord()
  }, [refreshMe, refreshPendingDiscord])

  const signedIn = MOCK_AUTH_ENABLED ? mockSignedIn : Boolean(me?.authenticated && me?.onboardingComplete)

  const handleSignOut = React.useCallback(async () => {
    if (MOCK_AUTH_ENABLED) {
      setShown(false)
      setRound((r) => r + 1)
      setMockSignedIn(false)
      requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)))
      return
    }
    await authClient.signOut()
    setShown(false)
    setRound((r) => r + 1)
    await refreshMe()
    navigate("/login", true)
    requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)))
  }, [navigate, refreshMe])

  // Route guards once session state is loaded
  React.useEffect(() => {
    if (MOCK_AUTH_ENABLED || loadingMe || !me) return
    if (pathname === "/") {
      if (me.authenticated) {
        navigate(me.onboardingComplete ? nextPath : `/onboarding?next=${encodeURIComponent(nextPath)}`, true)
      }
      return
    }
    if ((pathname === "/dashboard" || pathname === "/checkout" || pathname === "/staff" || pathname === "/admin") && !me.authenticated) {
      navigate(`/login?next=${encodeURIComponent(pathname + search)}`, true)
      return
    }
    if (
      (pathname === "/dashboard" || pathname === "/checkout" || pathname === "/staff" || pathname === "/admin") &&
      me.authenticated &&
      !me.onboardingComplete
    ) {
      navigate(`/onboarding?next=${encodeURIComponent(pathname + search)}`, true)
      return
    }
    if (pathname === "/account/security" && !me.authenticated) {
      navigate(`/login?next=${encodeURIComponent("/account/security")}`, true)
    }
  }, [loadingMe, me, pathname, search, nextPath, navigate])

  const finishAuthNavigation = React.useCallback(async () => {
    if (MOCK_AUTH_ENABLED) {
      setMockSignedIn(true)
      return
    }
    const res = await apiJson<MeResponse>("/api/auth/me")
    if (res.ok) setMe(res.data)

    // If the user came from Discord matching an existing account, explicitly link now that they authenticated.
    if (query.get("link_discord") === "1" || pendingDiscord?.kind === "match_existing") {
      const linkRes = await apiJson<{ ok?: boolean; next?: string; error?: string }>("/api/auth/discord/link-existing", {
        method: "POST",
      })
      await refreshPendingDiscord()
      await refreshMe()
      if (linkRes.ok) {
        say("Discord account linked!")
        navigate(linkRes.data.next ?? nextPath)
        return
      }
      if (linkRes.data.error) say(linkRes.data.error)
    }

    if (res.ok && res.data.authenticated) {
      if (res.data.onboardingComplete) {
        navigate(nextPath)
      } else {
        navigate(`/onboarding?next=${encodeURIComponent(nextPath)}`)
      }
    }
  }, [nextPath, navigate, pendingDiscord, query, refreshMe, refreshPendingDiscord])

  // Dedicated full-page authenticated views
  if (!MOCK_AUTH_ENABLED && pathname === "/account/security" && me?.authenticated) {
    return (
      <MotionConfig reducedMotion="user">
        <AccountSecurityView
          queryParams={query}
          onNavigate={navigate}
          onRefreshMe={refreshMe}
          onSignOut={handleSignOut}
        />
      </MotionConfig>
    )
  }

  if (!MOCK_AUTH_ENABLED && signedIn && (pathname === "/checkout" || pathname === "/staff" || pathname === "/admin")) {
    const endpoint =
      pathname === "/checkout"
        ? "/api/billing/checkout-preview"
        : pathname === "/staff"
          ? "/api/staff/overview"
          : "/api/admin/audit-logs"
    const title = pathname === "/checkout" ? "Checkout preview" : pathname === "/staff" ? "Staff overview" : "Admin audit logs"
    return (
      <MotionConfig reducedMotion="user">
        <ProtectedSubView title={title} endpoint={endpoint} onNavigate={navigate} />
      </MotionConfig>
    )
  }

  const isDiscordMfaRedirect = query.get("mfa") === "1" && Boolean(query.get("email"))
  const isDiscordLinkMatch = query.get("link_discord") === "1" || pendingDiscord?.kind === "match_existing"
  const loginErrorParam = query.get("error")
  const loginBannerText = loginErrorParam ? DISCORD_ERRORS[loginErrorParam] : undefined
  const discordConfigured = MOCK_AUTH_ENABLED ? true : Boolean(me?.providers?.discordOAuthConfigured)

  // Decide which frosted-glass card sits centered over the blurred HypeBite backdrop
  let overlayContent: React.ReactNode = null

  if (!MOCK_AUTH_ENABLED && pathname === "/signup") {
    overlayContent = (
      <SignupCard
        nextPath={nextPath}
        discordConfigured={discordConfigured}
        onNavigate={navigate}
        onComplete={refreshMe}
      />
    )
  } else if (!MOCK_AUTH_ENABLED && pathname === "/forgot-password") {
    overlayContent = <ForgotPasswordCard onNavigate={navigate} />
  } else if (!MOCK_AUTH_ENABLED && pathname === "/reset-password") {
    overlayContent = <ResetPasswordCard token={query.get("token")} onNavigate={navigate} />
  } else if (!MOCK_AUTH_ENABLED && pathname === "/verify-email") {
    overlayContent = (
      <VerifyEmailCard token={query.get("token")} nextPath={nextPath} onVerified={refreshMe} onNavigate={navigate} />
    )
  } else if (!MOCK_AUTH_ENABLED && pathname === "/onboarding/discord-email" && pendingDiscord?.kind === "needs_email") {
    overlayContent = (
      <DiscordPendingEmailCard
        pending={pendingDiscord}
        onNavigate={navigate}
        onRefresh={async () => {
          await refreshPendingDiscord()
          await refreshMe()
        }}
      />
    )
  } else if (!MOCK_AUTH_ENABLED && pathname === "/onboarding" && me?.authenticated) {
    overlayContent = (
      <OnboardingCard
        me={me}
        nextPath={nextPath}
        errorCode={query.get("error")}
        onRefresh={refreshMe}
        onNavigate={navigate}
        onSignOut={handleSignOut}
      />
    )
  } else {
    overlayContent = (
      <SplitField
        key={`${round}-${isDiscordMfaRedirect ? "mfa" : "login"}`}
        glass
        length={6}
        defaultEmail={query.get("email") ?? ""}
        emailReadOnly={isDiscordLinkMatch && Boolean(query.get("email"))}
        startAtCode={
          isDiscordMfaRedirect
            ? {
                email: query.get("email") ?? "",
                codeDescription: "Enter the 6-digit code from your authenticator app to complete Discord sign-in.",
              }
            : null
        }
        className={signedIn || !shown ? "scale-[0.98] opacity-0 blur-[6px]" : ""}
        logo={<HypeBiteWordmark />}
        banner={
          isDiscordLinkMatch ? (
            <StatusBanner tone="info">
              We found an existing HypeBite account for this email. Sign in below to explicitly link{" "}
              <strong>{pendingDiscord?.discordUsername ?? "your Discord account"}</strong>.
            </StatusBanner>
          ) : loginBannerText ? (
            <StatusBanner tone="error">{loginBannerText}</StatusBanner>
          ) : undefined
        }
        copy={{
          title: isDiscordLinkMatch ? "Confirm your account" : "Sign in to HypeBite",
          description: isDiscordLinkMatch
            ? "Authenticate to link your Discord profile."
            : "All your servers in one console.",
          codeDescription: "Enter the 6-digit code from your authenticator app.",
          wrongPassword: "Invalid email or password. Try again.",
        }}
        onPassword={async ({ email, password }) => {
          if (MOCK_AUTH_ENABLED) {
            await wait(160)
            return password === "wrong"
              ? { status: "denied", message: "Invalid email or password. Try again." }
              : { status: "mfa" }
          }

          try {
            const res = await authClient.signIn.email({ email, password })
            if (res.error) {
              return {
                status: "denied",
                message:
                  res.error.status === 429
                    ? "Too many sign-in attempts. Please wait a minute and try again."
                    : "Invalid email or password. Try again.",
              }
            }
            const data = res.data as { twoFactorRedirect?: boolean } | null
            if (data?.twoFactorRedirect) {
              return {
                status: "mfa",
                codeDescription: "Enter the 6-digit code from your authenticator app.",
              }
            }
            return { status: "complete" }
          } catch {
            return { status: "denied", message: "Unable to reach the authentication server." }
          }
        }}
        onCode={async (code) => {
          if (MOCK_AUTH_ENABLED) {
            await wait(260)
            return !/^0+$/.test(code)
          }

          if (isDiscordMfaRedirect) {
            const res = await apiJson<{ ok?: boolean; error?: string }>("/api/account/mfa/verify-pending", {
              method: "POST",
              body: JSON.stringify({ code }),
            })
            return res.ok ? true : { ok: false, message: res.data.error || "That code did not match. Try again." }
          }

          const res = await authClient.twoFactor.verifyTotp({ code })
          if (res.error) {
            return { ok: false, message: res.error.message || "That code did not match. Try again." }
          }
          return true
        }}
        onForgot={() => {
          if (MOCK_AUTH_ENABLED) say("Reset link sent. Check your email.")
          else navigate("/forgot-password")
        }}
        onDone={() => {
          void finishAuthNavigation()
        }}
        secondaryAction={
          !isDiscordLinkMatch ? (
            <button
              type="button"
              disabled={!MOCK_AUTH_ENABLED && !discordConfigured}
              onClick={() => {
                if (MOCK_AUTH_ENABLED) say("Mock mode: Discord sign-in connects in real mode.")
                else window.location.href = `/api/auth/discord/start?mode=login&next=${encodeURIComponent(nextPath)}`
              }}
              className={discordButton}
            >
              <DiscordIcon />
              Continue with Discord
            </button>
          ) : undefined
        }
        footer={
          <span>
            New here?{" "}
            <button
              type="button"
              onClick={() => {
                if (MOCK_AUTH_ENABLED) say("Mock mode: Create account connects in real mode.")
                else navigate(`/signup?next=${encodeURIComponent(nextPath)}`)
              }}
              className={`relative rounded-sm font-medium text-foreground underline-offset-4 before:absolute before:-inset-x-2 before:-inset-y-3.5 before:content-[''] hover:underline ${focusRing}`}
            >
              Create an account
            </button>
          </span>
        }
      />
    )
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative h-dvh min-h-[680px] w-full overflow-hidden bg-background">
        {/* Blurred hosting backdrop behind the frosted-glass auth card */}
        <motion.div
          inert={!signedIn}
          className={`h-full ${signedIn ? "overflow-y-auto" : "overflow-hidden"}`}
          initial={false}
          animate={{
            filter: signedIn
              ? "brightness(1) saturate(1) blur(0px)"
              : "brightness(0.78) saturate(1.2) blur(10px)",
          }}
          transition={{
            duration: reduced ? 0 : 0.6,
            delay: reduced || !signedIn ? 0 : 0.1,
            ease: [0.22, 1, 0.36, 1],
          }}
        >
          <DashboardPreview
            locked={!signedIn}
            onSignOut={() => void handleSignOut()}
            onNavigate={MOCK_AUTH_ENABLED ? undefined : navigate}
            isStaff={Boolean(me?.user?.isStaff)}
            userLabel={me?.user?.email}
          />
        </motion.div>

        {/* Subtle top toast */}
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed inset-x-0 top-4 z-30 flex justify-center px-4"
        >
          <AnimatePresence>
            {notice && (
              <motion.p
                key={notice}
                className="rounded-full border border-border bg-popover px-4 py-2 text-sm text-popover-foreground shadow-[0_12px_32px_-12px_rgb(0_0_0/0.6)]"
                initial={{ opacity: 0, y: reduced ? 0 : -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: reduced ? 0 : -6 }}
                transition={{ duration: reduced ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] }}
              >
                {notice}
              </motion.p>
            )}
          </AnimatePresence>
        </div>

        {/* Centered Frosted-Glass Card (no opacity on parent so backdrop-filter works cleanly) */}
        <div
          inert={signedIn}
          className={`fixed inset-0 z-20 flex items-center justify-center overflow-y-auto px-4 py-8 ${
            signedIn ? "pointer-events-none" : ""
          }`}
        >
          {overlayContent}
        </div>
      </div>
    </MotionConfig>
  )
}
