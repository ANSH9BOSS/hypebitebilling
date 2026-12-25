import { AnimatePresence, motion, MotionConfig } from "motion/react"
import * as React from "react"
import {
  storefrontApi,
  type AuthUser,
  type InvoiceRecord,
  type OrderSelection,
} from "./api"
import { AccountSecurityView } from "./components/auth/account-security"
import {
  DiscordPendingEmailCard,
  ForgotPasswordCard,
  OnboardingCard,
  ResetPasswordCard,
  VerifyEmailCard,
} from "./components/auth/auth-pages"
import { AnnouncementsView } from "./components/dashboard/announcements-view"
import { DashboardOverview } from "./components/dashboard/dashboard-overview"
import { QuotesView } from "./components/dashboard/quotes-view"
import { ServerManagementView, type ServerMgmtTab } from "./components/dashboard/server-management"
import { AddonsMarketplaceView } from "./components/dashboard/addons-view"
import { BetaTesterView } from "./components/dashboard/beta-view"
import { KnowledgeBasePage, ReferralsView } from "./components/dashboard/kb-referrals-views"
import { LegalCenterPage } from "./components/pages/legal-center-page"
import { ServicesView } from "./components/dashboard/services-view"
import { WalletView } from "./components/dashboard/wallet-view"
import { StaffConsoleView } from "./components/dashboard/staff-console-view"
import { TicketsView } from "./components/dashboard/tickets-view"
import { OwnerConsoleView } from "./components/owner/owner-console"
import { AnnouncementsPublicPage } from "./components/pages/announcements-public-page"
import { ContactPage } from "./components/pages/contact-page"
import { PolicyPage } from "./components/pages/policy-page"
import { PricingPage } from "./components/pages/pricing-page"
const AdminApp = React.lazy(() => import("./components/admin/admin-app"))
import { apiJson, sanitizeNextPath, type MeResponse, type PendingDiscordPayload } from "./lib/auth-client"
import { Footer } from "./components/layout/footer"
import { Navbar } from "./components/layout/navbar"
import { AuthPage } from "./components/pages/auth-page"
import { CheckoutPage } from "./components/pages/checkout-page"
import { DiscordBotsPage } from "./components/pages/discord-bots-page"
import { GameDetailPage, GamesDirectoryPage } from "./components/pages/games-page"
import { HourlyLabPage } from "./components/pages/hourly-lab-page"
import { InvoicesPage } from "./components/pages/invoices-page"
import { LandingPage } from "./components/pages/landing-page"
import { MinecraftPage } from "./components/pages/minecraft-page"
import { ProfilePage } from "./components/pages/profile-page"
import { VpsPage } from "./components/pages/vps-page"
import { HoloMosaic } from "./components/ui/holo-mosaic"
import type { MinecraftTierId, VpsCategoryId } from "./catalog/types"
import { useRouter } from "./router"
import { ThemeProvider, useTheme } from "./theme"

function AppBackground() {
  const { resolved } = useTheme()
  const isLight = resolved === "porcelain"

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 bg-background"
    >
      <HoloMosaic
        color={isLight ? "#faf9f6" : "#08080a"}
        metalColor={isLight ? "#8891a4" : "#e8ebf1"}
        spectrum={isLight ? "cool" : "full"}
        tileSize={1}
        gap={0.08}
        scatter={0.3}
        tilt={0.35}
        saturation={isLight ? 0.14 : 0.1}
        intensity={isLight ? 0.65 : 1.1}
        ripple={0.6}
        glitter={isLight ? 0.35 : 0.72}
        sheen={isLight ? 0.4 : 0.68}
        grain={isLight ? 0.05 : 0.07}
        speed={0.45}
        opacity={isLight ? 0.45 : 0.65}
        lightMode={isLight}
        intro={true}
        mouseInteraction={true}
        flipOnClick={true}
      />
    </div>
  )
}

const PENDING_ORDER_KEY = "hb_pending_order_v1"

function loadPendingOrder(): OrderSelection | null {
  if (typeof window === "undefined") return null
  try {
    const raw = window.sessionStorage.getItem(PENDING_ORDER_KEY)
    if (!raw) return null
    return JSON.parse(raw) as OrderSelection
  } catch {
    return null
  }
}

function savePendingOrder(order: OrderSelection | null) {
  if (typeof window === "undefined") return
  try {
    if (order) {
      window.sessionStorage.setItem(PENDING_ORDER_KEY, JSON.stringify(order))
    } else {
      window.sessionStorage.removeItem(PENDING_ORDER_KEY)
    }
  } catch {
    // Ignore restricted sessionStorage contexts
  }
}

export default function App() {
  const { pathname, searchParams, navigate } = useRouter()
  const [user, setUser] = React.useState<AuthUser | null>(null)
  const [meResponse, setMeResponse] = React.useState<MeResponse | null>(null)
  const [pendingDiscord, setPendingDiscord] = React.useState<PendingDiscordPayload | null>(null)
  const [invoices, setInvoices] = React.useState<InvoiceRecord[]>([])
  const [pendingOrder, setPendingOrder] = React.useState<OrderSelection | null>(() =>
    loadPendingOrder()
  )
  const [selectedMinecraftSlug, setSelectedMinecraftSlug] = React.useState<string>("mars")

  const refreshAuthState = React.useCallback(async () => {
    try {
      const sessionUser = await storefrontApi.getSession()
      setUser(sessionUser)
      if (!storefrontApi.isPreviewMode) {
        const meRes = await apiJson<MeResponse>("/api/auth/me")
        if (meRes.ok) setMeResponse(meRes.data)
        const pendingRes = await apiJson<{ pending: PendingDiscordPayload | null }>("/api/auth/discord/pending")
        if (pendingRes.ok) setPendingDiscord(pendingRes.data.pending)
      }
      if (sessionUser) {
        const list = await storefrontApi.listInvoices()
        setInvoices(list)
      } else {
        setInvoices([])
      }
    } catch {
      // Keep unauthenticated clean state on startup error
    }
  }, [])

  // Hydrate auth session and persisted invoices on mount
  React.useEffect(() => {
    void refreshAuthState()
  }, [refreshAuthState])

  const handleSelectOrder = React.useCallback(
    (order: OrderSelection) => {
      setPendingOrder(order)
      savePendingOrder(order)
      navigate("/checkout")
    },
    [navigate]
  )

  const handleInvoiceCreated = React.useCallback((invoice: InvoiceRecord) => {
    setInvoices((prev) => {
      const exists = prev.some((i) => i.id === invoice.id)
      return exists ? prev : [invoice, ...prev]
    })
    setPendingOrder(null)
    savePendingOrder(null)
  }, [])

  const handleAuthComplete = React.useCallback(
    async (signedInUser: AuthUser, destination: string) => {
      setUser(signedInUser)
      try {
        await refreshAuthState()
      } catch {
        // Ignore transient fetch failure during redirect
      }
      navigate(destination, { replace: true })
    },
    [navigate, refreshAuthState]
  )

  const handleSignOut = React.useCallback(async () => {
    await storefrontApi.signOut()
    setUser(null)
    setInvoices([])
    navigate("/")
  }, [navigate])

  const renderRoute = () => {
    if (pathname === "/") {
      return <LandingPage isSignedIn={Boolean(user)} />
    }

    if (
      pathname === "/minecraft" ||
      pathname === "/minecraft/budget" ||
      pathname === "/minecraft/standard" ||
      pathname === "/minecraft/premium"
    ) {
      const tier: MinecraftTierId =
        pathname === "/minecraft/standard"
          ? "standard"
          : pathname === "/minecraft/premium"
            ? "premium"
            : "budget"
      return (
        <MinecraftPage
          tier={tier}
          selectedSlug={selectedMinecraftSlug}
          onSelectedSlugChange={setSelectedMinecraftSlug}
          onTierChange={(nextTier) => navigate(`/minecraft/${nextTier}`)}
          onSelectOrder={handleSelectOrder}
        />
      )
    }

    if (pathname === "/minecraft/testing" || pathname === "/hourly-lab") {
      return <HourlyLabPage onSelectOrder={handleSelectOrder} />
    }

    if (pathname === "/discord-bots" || pathname === "/discord-bot") {
      return <DiscordBotsPage onSelectOrder={handleSelectOrder} />
    }

    if (pathname === "/games") {
      return <GamesDirectoryPage />
    }

    if (pathname.startsWith("/games/")) {
      const slug = pathname.slice("/games/".length).split("/")[0]
      return <GameDetailPage slug={slug} onSelectOrder={handleSelectOrder} />
    }

    if (pathname === "/vps") {
      const categoryParam = searchParams.get("category")
      return (
        <VpsPage
          categoryParam={categoryParam}
          onCategoryChange={(cat: "all" | VpsCategoryId) =>
            navigate(cat === "all" ? "/vps" : `/vps?category=${cat}`)
          }
        />
      )
    }

    if (pathname === "/auth" || pathname === "/login" || pathname === "/signup") {
      return (
        <AuthPage
          user={user}
          pendingOrder={pendingOrder}
          returnTo={searchParams.get("returnTo") ?? searchParams.get("next")}
          onAuthComplete={(nextUser, dest) => void handleAuthComplete(nextUser, dest)}
          onUserUpdated={setUser}
        />
      )
    }

    if (!storefrontApi.isPreviewMode && pathname === "/forgot-password") {
      return (
        <div className="flex min-h-[calc(100vh-8rem)] items-center justify-center px-4 py-12">
          <ForgotPasswordCard onNavigate={(to) => navigate(to)} />
        </div>
      )
    }

    if (!storefrontApi.isPreviewMode && pathname === "/reset-password") {
      return (
        <div className="flex min-h-[calc(100vh-8rem)] items-center justify-center px-4 py-12">
          <ResetPasswordCard token={searchParams.get("token")} onNavigate={(to) => navigate(to)} />
        </div>
      )
    }

    if (!storefrontApi.isPreviewMode && pathname === "/verify-email") {
      return (
        <div className="flex min-h-[calc(100vh-8rem)] items-center justify-center px-4 py-12">
          <VerifyEmailCard
            token={searchParams.get("token")}
            nextPath={sanitizeNextPath(searchParams.get("next") ?? searchParams.get("returnTo"), pendingOrder ? "/checkout" : "/dashboard")}
            onVerified={refreshAuthState}
            onNavigate={(to) => navigate(to)}
          />
        </div>
      )
    }

    if (!storefrontApi.isPreviewMode && pathname === "/onboarding/discord-email" && pendingDiscord?.kind === "needs_email") {
      return (
        <div className="flex min-h-[calc(100vh-8rem)] items-center justify-center px-4 py-12">
          <DiscordPendingEmailCard
            pending={pendingDiscord}
            onNavigate={(to) => navigate(to)}
            onRefresh={refreshAuthState}
          />
        </div>
      )
    }

    if (!storefrontApi.isPreviewMode && pathname === "/onboarding" && meResponse?.authenticated) {
      return (
        <div className="flex min-h-[calc(100vh-8rem)] items-center justify-center px-4 py-12">
          <OnboardingCard
            me={meResponse}
            nextPath={sanitizeNextPath(searchParams.get("next") ?? searchParams.get("returnTo"), pendingOrder ? "/checkout" : "/dashboard")}
            errorCode={searchParams.get("error")}
            onRefresh={refreshAuthState}
            onNavigate={(to) => navigate(to)}
            onSignOut={handleSignOut}
          />
        </div>
      )
    }

    if (!storefrontApi.isPreviewMode && pathname === "/profile") {
      return (
        <ProfilePage
          queryParams={searchParams}
          onNavigate={(to) => navigate(to)}
          onRefreshAuth={refreshAuthState}
        />
      )
    }

    if (!storefrontApi.isPreviewMode && pathname === "/account/security") {
      return (
        <AccountSecurityView
          queryParams={searchParams}
          onNavigate={(to) => navigate(to)}
          onRefreshMe={refreshAuthState}
          onSignOut={handleSignOut}
        />
      )
    }

    if (!storefrontApi.isPreviewMode && (pathname === "/owner" || pathname === "/owner/console")) {
      return (
        <OwnerConsoleView
          pathname={pathname}
          user={user}
          onSignOut={() => void handleSignOut()}
        />
      )
    }

    if (!storefrontApi.isPreviewMode && pathname === "/staff") {
      return (
        <StaffConsoleView
          pathname={pathname}
          user={user}
          onSignOut={() => void handleSignOut()}
        />
      )
    }

    if (pathname === "/announcements" || pathname.startsWith("/announcements/")) {
      const slug = pathname.startsWith("/announcements/") ? decodeURIComponent(pathname.slice("/announcements/".length)) : null
      return <AnnouncementsPublicPage slug={slug} />
    }

    if (pathname === "/offers") {
      return <AnnouncementsPublicPage offersOnly />
    }

    if (pathname === "/contact") {
      return <ContactPage />
    }

    if (pathname === "/terms") {
      return <PolicyPage slug="terms" />
    }

    if (pathname === "/refund-policy") {
      return <PolicyPage slug="refund-policy" />
    }

    if (pathname === "/privacy") {
      return <PolicyPage slug="privacy" />
    }

    if (pathname === "/delivery-policy") {
      return <PolicyPage slug="delivery-policy" />
    }
    if (pathname === "/legal") {
      return <LegalCenterPage slug={null} />
    }
    if (["/sla", "/acceptable-use", "/cookie-policy", "/abuse", "/cancellation-policy", "/affiliate-terms"].includes(pathname)) {
      return <LegalCenterPage slug={pathname.slice(1)} />
    }

    if (pathname === "/pricing") {
      return <PricingPage />
    }

    if (!storefrontApi.isPreviewMode && (pathname === "/admin" || pathname.startsWith("/admin/"))) {
      return (
        <React.Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">Loading HypeBite Admin…</div>}>
          <AdminApp pathname={pathname} user={user} onSignOut={() => void handleSignOut()} />
        </React.Suspense>
      )
    }

    if (pathname === "/checkout") {
      return (
        <CheckoutPage
          order={pendingOrder}
          user={user}
          onRequireAuth={() => navigate("/auth?returnTo=/checkout")}
          onInvoiceCreated={handleInvoiceCreated}
          onClearOrder={() => {
            setPendingOrder(null)
            savePendingOrder(null)
          }}
        />
      )
    }

    if (pathname === "/dashboard") {
      return (
        <DashboardOverview
          pathname={pathname}
          user={user}
          onSignOut={() => void handleSignOut()}
        />
      )
    }

    if (pathname === "/dashboard/wallet") {
      return (
        <WalletView
          pathname={pathname}
          user={user}
          onSignOut={() => void handleSignOut()}
        />
      )
    }

    if (pathname === "/dashboard/addons") {
      return (
        <AddonsMarketplaceView
          pathname={pathname}
          user={user}
          onSignOut={() => void handleSignOut()}
        />
      )
    }

    if (pathname === "/dashboard/referrals") {
      return (
        <ReferralsView
          pathname={pathname}
          user={user}
          onSignOut={() => void handleSignOut()}
        />
      )
    }

    if (pathname === "/dashboard/beta") {
      return (
        <BetaTesterView
          pathname={pathname}
          user={user}
          onSignOut={() => void handleSignOut()}
        />
      )
    }

    if (pathname === "/kb" || pathname.startsWith("/kb/")) {
      const slug = pathname.startsWith("/kb/") ? decodeURIComponent(pathname.slice("/kb/".length)) : null
      return <KnowledgeBasePage slug={slug} />
    }

    if (pathname === "/dashboard/services") {
      return (
        <ServicesView
          pathname={pathname}
          user={user}
          selectedServiceId={null}
          onSignOut={() => void handleSignOut()}
        />
      )
    }

    if (pathname.startsWith("/dashboard/services/")) {
      const rest = pathname.slice("/dashboard/services/".length)
      const [rawId, rawSub] = rest.split("/").filter(Boolean)
      const serviceId = rawId ? decodeURIComponent(rawId) : ""
      const validTabs: Record<string, ServerMgmtTab> = {
        console: "console",
        backups: "backups",
        databases: "databases",
        network: "network",
        subusers: "subusers",
        settings: "settings",
        billing: "billing",
        upgrade: "upgrade",
        downgrade: "downgrade",
        addons: "addons",
        migration: "migration",
        history: "history",
        activity: "activity",
      }
      const activeTab: ServerMgmtTab = rawSub ? validTabs[rawSub] ?? "overview" : "overview"
      return (
        <ServerManagementView
          pathname={pathname}
          user={user}
          serviceId={serviceId}
          activeTab={activeTab}
          onSignOut={() => void handleSignOut()}
        />
      )
    }

    if (pathname === "/dashboard/quotes" || pathname.startsWith("/dashboard/quotes/")) {
      const id = pathname.startsWith("/dashboard/quotes/")
        ? decodeURIComponent(pathname.slice("/dashboard/quotes/".length))
        : null
      return (
        <QuotesView
          pathname={pathname}
          queryParams={searchParams}
          user={user}
          selectedQuoteId={id}
          onNavigate={(to) => navigate(to)}
          onSignOut={() => void handleSignOut()}
        />
      )
    }

    if (pathname === "/dashboard/tickets" || pathname.startsWith("/dashboard/tickets/")) {
      const id = pathname.startsWith("/dashboard/tickets/")
        ? decodeURIComponent(pathname.slice("/dashboard/tickets/".length))
        : null
      return (
        <TicketsView
          pathname={pathname}
          queryParams={searchParams}
          user={user}
          selectedTicketId={id}
          onNavigate={(to) => navigate(to)}
          onSignOut={() => void handleSignOut()}
        />
      )
    }

    if (pathname === "/dashboard/announcements" || pathname.startsWith("/dashboard/announcements/")) {
      const slug = pathname.startsWith("/dashboard/announcements/")
        ? decodeURIComponent(pathname.slice("/dashboard/announcements/".length))
        : null
      return <AnnouncementsPublicPage slug={slug} />
    }

    if (pathname === "/invoices") {
      return (
        <InvoicesPage
          pathname={pathname}
          queryParams={searchParams}
          user={user}
          invoices={invoices}
          onSignOut={() => void handleSignOut()}
        />
      )
    }

    if (pathname.startsWith("/invoices/")) {
      const id = decodeURIComponent(pathname.slice("/invoices/".length))
      return (
        <InvoicesPage
          pathname={pathname}
          queryParams={searchParams}
          user={user}
          invoices={invoices}
          selectedInvoiceId={id}
          onSignOut={() => void handleSignOut()}
        />
      )
    }

    // Fallback: route smoothly to landing page
    return <LandingPage isSignedIn={Boolean(user)} />
  }

  const isAdminRoute = pathname === "/admin" || pathname.startsWith("/admin/")

  return (
    <ThemeProvider>
      <MotionConfig reducedMotion="user">
        {isAdminRoute ? (
          <div className="relative min-h-screen text-foreground">
            {renderRoute()}
          </div>
        ) : (
        <div className="relative flex min-h-screen flex-col text-foreground">
          <AppBackground />

          <Navbar pathname={pathname} user={user} invoiceCount={invoices.length} />

          <main className="relative z-10 flex-1">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={pathname}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              >
                {renderRoute()}
              </motion.div>
            </AnimatePresence>
          </main>

          <div className="relative z-10">
            <Footer />
          </div>
        </div>
        )}
      </MotionConfig>
    </ThemeProvider>
  )
}
