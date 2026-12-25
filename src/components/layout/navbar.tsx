import { Menu, UserRound, X } from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import * as React from "react"
import type { AuthUser } from "../../api"
import { RouteLink } from "../../router"
import { ThemeSwitcher } from "../../theme"
import { HypeBiteWordmark } from "../brand"
import { HB_EASE, HB_SPRING } from "../ui/motion-primitives"

interface NavbarProps {
  pathname: string
  user: AuthUser | null
  invoiceCount: number
}

const NAV_ITEMS = [
  {
    label: "Minecraft",
    to: "/minecraft/budget",
    match: (p: string) => p.startsWith("/minecraft") && p !== "/minecraft/testing",
  },
  {
    label: "Hourly Lab",
    to: "/minecraft/testing",
    match: (p: string) => p === "/minecraft/testing",
  },
  {
    label: "Discord Bots",
    to: "/discord-bots",
    match: (p: string) => p.startsWith("/discord-bots"),
  },
  {
    label: "Games",
    to: "/games",
    match: (p: string) => p.startsWith("/games"),
  },
  {
    label: "VPS",
    to: "/vps",
    match: (p: string) => p.startsWith("/vps"),
  },
]

export function Navbar({ pathname, user, invoiceCount }: NavbarProps) {
  const [mobileOpen, setMobileOpen] = React.useState(false)

  React.useEffect(() => {
    setMobileOpen(false)
  }, [pathname])

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        {/* Brand mark (retains dark backing tile so silver glyph stays high-contrast on Porcelain) */}
        <RouteLink
          to="/"
          className="rounded-lg py-1 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
          aria-label="HypeBite Hosting Home"
        >
          <HypeBiteWordmark compact />
        </RouteLink>

        {/* Primary hosting navigation */}
        <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
          {NAV_ITEMS.map((item) => {
            const active = item.match(pathname)
            return (
              <RouteLink
                key={item.to}
                to={item.to}
                className={`relative whitespace-nowrap shrink-0 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                  active
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {item.label}
                {active && (
                  <motion.span
                    layoutId="nav-active-orbital"
                    className="absolute inset-x-3 -bottom-[17px] h-[2px] bg-foreground"
                    transition={HB_SPRING}
                    aria-hidden="true"
                  />
                )}
              </RouteLink>
            )
          })}
        </nav>

        {/* Right utility cluster: Theme switcher + Account entry */}
        <div className="flex items-center gap-2.5">
          <div className="hidden sm:block">
            <ThemeSwitcher />
          </div>

          {user ? (
            <div className="hidden items-center gap-1.5 sm:flex">
              <RouteLink
                to="/profile"
                className={`inline-flex min-h-9 items-center whitespace-nowrap shrink-0 rounded-lg border px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                  pathname === "/profile"
                    ? "border-silver/50 bg-accent text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                Profile
              </RouteLink>
              <RouteLink
                to="/account/security"
                className={`inline-flex min-h-9 items-center whitespace-nowrap shrink-0 rounded-lg border px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                  pathname === "/account/security"
                    ? "border-silver/50 bg-accent text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                Security
              </RouteLink>
              {user.role === "owner" && (
                <RouteLink
                  to="/admin"
                  className="inline-flex min-h-9 items-center whitespace-nowrap shrink-0 rounded-lg border border-silver/40 bg-accent px-3 text-sm font-semibold text-foreground transition-colors hover:border-silver focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  Admin Panel
                </RouteLink>
              )}
              <RouteLink
                to="/dashboard"
                className="inline-flex min-h-9 items-center gap-2 whitespace-nowrap shrink-0 rounded-lg border border-border bg-card px-3.5 text-sm font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <UserRound className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>Billing</span>
                {invoiceCount > 0 && (
                  <span className="tabular-nums text-xs text-muted-foreground">({invoiceCount})</span>
                )}
              </RouteLink>
            </div>
          ) : (
            <RouteLink
              to="/auth"
              className="hidden min-h-9 items-center whitespace-nowrap shrink-0 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:inline-flex"
            >
              Sign in
            </RouteLink>
          )}

          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? "Close menu" : "Open menu"}
            className="inline-flex size-10 items-center justify-center rounded-lg border border-border bg-card text-foreground md:hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {mobileOpen ? (
              <X className="size-5" aria-hidden="true" />
            ) : (
              <Menu className="size-5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Mobile menu drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <motion.nav
            aria-label="Mobile"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16, ease: HB_EASE }}
            className="border-t border-border bg-background px-4 py-4 md:hidden"
          >
            <div className="flex flex-col gap-1">
              {NAV_ITEMS.map((item) => {
                const active = item.match(pathname)
                return (
                  <RouteLink
                    key={item.to}
                    to={item.to}
                    className={`flex min-h-11 items-center rounded-lg px-3 text-sm font-medium ${
                      active
                        ? "bg-accent text-foreground"
                        : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                    }`}
                  >
                    {item.label}
                  </RouteLink>
                )
              })}
              <RouteLink
                to="/#vds-hosting"
                className="flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-muted-foreground hover:bg-accent/60 hover:text-foreground"
              >
                VDS Hosting
              </RouteLink>
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-border pt-4">
              <span className="text-xs font-medium text-muted-foreground">Theme</span>
              <ThemeSwitcher compact />
            </div>

            <div className="mt-3 flex flex-col gap-2">
              {user ? (
                <>
                  <RouteLink
                    to="/profile"
                    className="flex min-h-11 items-center justify-center rounded-lg border border-border bg-card text-sm font-medium text-foreground"
                  >
                    Profile
                  </RouteLink>
                  <RouteLink
                    to="/account/security"
                    className="flex min-h-11 items-center justify-center rounded-lg border border-border bg-card text-sm font-medium text-foreground"
                  >
                    Security
                  </RouteLink>
                  {user.role === "owner" && (
                    <RouteLink
                      to="/admin"
                      className="flex min-h-11 items-center justify-center rounded-lg border border-silver/45 bg-accent text-sm font-semibold text-foreground"
                    >
                      Admin Panel
                    </RouteLink>
                  )}
                  <RouteLink
                    to="/dashboard"
                    className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-card text-sm font-medium text-foreground"
                  >
                    <UserRound className="size-4" aria-hidden="true" />
                    <span>Billing{invoiceCount > 0 ? ` (${invoiceCount})` : ""}</span>
                  </RouteLink>
                </>
              ) : (
                <RouteLink
                  to="/auth"
                  className="flex min-h-11 items-center justify-center rounded-lg bg-primary text-sm font-medium text-primary-foreground"
                >
                  Sign in
                </RouteLink>
              )}
            </div>
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  )
}
