import {
  Bell,
  BookOpen,
  FileText,
  Gift,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Megaphone,
  Menu,
  Package,
  Plus,
  ReceiptText,
  Server,
  Shield,
  ShieldAlert,
  User,
  Wallet,
  X,
} from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { RouteLink } from "../../router"

function NotificationBell({ enabled }: { enabled: boolean }) {
  const [open, setOpen] = React.useState(false)
  const [unread, setUnread] = React.useState(0)
  const [items, setItems] = React.useState<Array<{ id: string; title: string; body: string; href: string; read_at: string | null; created_at: string }>>([])

  const load = React.useCallback(async () => {
    const r = await apiJson<{ items: typeof items; unreadCount: number }>("/api/notifications")
    if (r.ok) {
      setItems(r.data.items ?? [])
      setUnread(Number(r.data.unreadCount ?? 0))
    }
  }, [])

  React.useEffect(() => {
    if (!enabled) return
    void load()
    const es = new EventSource("/api/notifications/stream", { withCredentials: true })
    es.addEventListener("notification", (ev) => {
      try {
        const n = JSON.parse((ev as MessageEvent).data) as { id: string; title: string; body: string; href: string; read_at: string | null; created_at: string }
        if (!n?.id) return
        setItems((prev) => {
          if (prev.some((x) => x.id === n.id)) return prev
          if (!n.read_at) setUnread((c) => c + 1)
          return [n, ...prev].slice(0, 30)
        })
      } catch {}
    })
    return () => es.close()
  }, [enabled, load])

  if (!enabled) return null
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => { setOpen((v) => !v); if (!open) void load() }}
        aria-label="Notifications"
        className="relative inline-flex size-10 items-center justify-center rounded-xl border border-border bg-card text-foreground hover:border-silver/45"
      >
        <Bell className="size-4" aria-hidden="true" />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 flex min-w-4 h-4 items-center justify-center rounded-full bg-warning px-1 text-[10px] font-bold text-black">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-2 w-80 max-w-[90vw] rounded-2xl border border-border bg-card p-3 shadow-2xl">
          <div className="mb-2 flex items-center justify-between px-1 text-xs">
            <strong className="text-foreground">Notifications ({unread})</strong>
            {unread > 0 && (
              <button
                type="button"
                onClick={async () => { await apiJson("/api/notifications/read-all", { method: "POST" }); setUnread(0); void load() }}
                className="text-[11px] text-silver hover:text-foreground"
              >
                Mark all read
              </button>
            )}
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-border text-xs">
            {items.length === 0 ? (
              <p className="py-6 text-center text-muted-foreground">No notifications yet.</p>
            ) : (
              items.slice(0, 12).map((n) => (
                <RouteLink
                  key={n.id}
                  to={n.href || "/dashboard"}
                  onClick={() => {
                    setOpen(false)
                    if (!n.read_at) {
                      const prevItems = items
                      const prevUnread = unread
                      setUnread((c) => Math.max(0, c - 1))
                      setItems((arr) =>
                        arr.map((it) => (it.id === n.id ? { ...it, read_at: new Date().toISOString() } : it))
                      )
                      void apiJson(`/api/notifications/${encodeURIComponent(n.id)}/read`, { method: "POST" }).then((res) => {
                        if (!res.ok) {
                          setItems(prevItems)
                          setUnread(prevUnread)
                        }
                      })
                    }
                  }}
                  className={`block py-2.5 px-1.5 rounded-lg hover:bg-surface-subtle ${n.read_at ? "opacity-70" : ""}`}
                >
                  <p className="font-semibold text-foreground">{n.title}</p>
                  <p className="text-[11px] text-muted-foreground line-clamp-2">{n.body}</p>
                </RouteLink>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export interface DashboardShellUser {
  id: string
  name: string
  email: string
  image?: string | null
  role?: string
  isStaff?: boolean
}

interface NavItem {
  label: string
  to: string
  icon: React.ComponentType<{ className?: string }>
  match: (pathname: string) => boolean
  badge?: number
}

export function DashboardShell({
  pathname,
  user,
  onboardingComplete = true,
  title,
  subtitle,
  actions,
  onSignOut,
  children,
}: {
  pathname: string
  user: DashboardShellUser | null
  onboardingComplete?: boolean
  title?: string
  subtitle?: string
  actions?: React.ReactNode
  onSignOut?: () => void
  children: React.ReactNode
}) {
  const [drawerOpen, setDrawerOpen] = React.useState(false)

  React.useEffect(() => {
    setDrawerOpen(false)
  }, [pathname])

  React.useEffect(() => {
    if (!drawerOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [drawerOpen])

  const navItems: NavItem[] = [
    { label: "Overview", to: "/dashboard", icon: LayoutDashboard, match: (p) => p === "/dashboard" },
    {
      label: "Services",
      to: "/dashboard/services",
      icon: Server,
      match: (p) => p.startsWith("/dashboard/services"),
    },
    {
      label: "Invoices",
      to: "/invoices",
      icon: FileText,
      match: (p) => p.startsWith("/invoices"),
    },
    {
      label: "Wallet",
      to: "/dashboard/wallet",
      icon: Wallet,
      match: (p) => p.startsWith("/dashboard/wallet"),
    },
    {
      label: "Add-ons",
      to: "/dashboard/addons",
      icon: Package,
      match: (p) => p.startsWith("/dashboard/addons"),
    },
    {
      label: "Referrals",
      to: "/dashboard/referrals",
      icon: Gift,
      match: (p) => p.startsWith("/dashboard/referrals"),
    },
    {
      label: "Help / KB",
      to: "/kb",
      icon: BookOpen,
      match: (p) => p.startsWith("/kb"),
    },
    {
      label: "Quotes",
      to: "/dashboard/quotes",
      icon: ReceiptText,
      match: (p) => p.startsWith("/dashboard/quotes"),
    },
    {
      label: "Support",
      to: "/dashboard/tickets",
      icon: LifeBuoy,
      match: (p) => p.startsWith("/dashboard/tickets"),
    },
  ]

  const accountItems: NavItem[] = [
    { label: "Profile", to: "/profile", icon: User, match: (p) => p === "/profile" },
    { label: "Security", to: "/account/security", icon: Shield, match: (p) => p === "/account/security" },
    ...(user?.role === "owner"
      ? [{ label: "Admin Panel", to: "/admin", icon: ShieldAlert, match: (p: string) => p.startsWith("/admin") || p.startsWith("/owner") || p.startsWith("/staff") }]
      : []),
  ]

  const initials = (user?.name || user?.email || "HB")
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("") || "HB"

  const renderNavContent = () => (
    <div className="flex h-full flex-col">
      {user && (
        <RouteLink
          to="/profile"
          className="mb-5 flex items-center gap-3 rounded-xl border border-border bg-surface-subtle p-3 transition-colors hover:border-silver/45"
        >
          {user.image ? (
            <img
              src={user.image}
              alt=""
              className="size-10 shrink-0 rounded-full border border-border object-cover"
            />
          ) : (
            <div className="flex size-10 shrink-0 items-center justify-center rounded-full border border-border bg-background text-xs font-semibold text-foreground">
              {initials}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-foreground">{user.name || "Account"}</p>
            <p className="truncate text-xs text-muted-foreground">
              {onboardingComplete ? "Account ready" : "Setup needed"}
            </p>
          </div>
        </RouteLink>
      )}

      <RouteLink
        to="/minecraft"
        className="mb-5 inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90"
      >
        <Plus className="size-4" aria-hidden="true" />
        <span>Order new service</span>
      </RouteLink>

      <nav aria-label="Dashboard navigation" className="space-y-1">
        {navItems.map((item) => {
          const active = item.match(pathname)
          const Icon = item.icon
          return (
            <RouteLink
              key={item.to}
              to={item.to}
              className={`flex min-h-10 items-center gap-3 rounded-xl border px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                active
                  ? "border-silver/45 bg-accent text-foreground"
                  : "border-transparent text-muted-foreground hover:bg-surface-subtle hover:text-foreground"
              }`}
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{item.label}</span>
            </RouteLink>
          )
        })}
      </nav>

      <div className="mt-6 border-t border-border pt-4">
        <p className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Account
        </p>
        <nav aria-label="Account navigation" className="space-y-1">
          {accountItems.map((item) => {
            const active = item.match(pathname)
            const Icon = item.icon
            return (
              <RouteLink
                key={item.to}
                to={item.to}
                className={`flex min-h-10 items-center gap-3 rounded-xl border px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                  active
                    ? "border-silver/45 bg-accent text-foreground"
                    : "border-transparent text-muted-foreground hover:bg-surface-subtle hover:text-foreground"
                }`}
              >
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </RouteLink>
            )
          })}
        </nav>
      </div>

      {onSignOut && (
        <div className="mt-auto pt-6">
          <button
            type="button"
            onClick={onSignOut}
            className="flex min-h-10 w-full items-center gap-3 rounded-xl border border-transparent px-3 text-sm font-medium text-muted-foreground transition-colors hover:border-border hover:bg-surface-subtle hover:text-foreground"
          >
            <LogOut className="size-4 shrink-0" aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>
      )}
    </div>
  )

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 print:max-w-none print:p-0">
      {/* Mobile drawer toggle bar */}
      <div className="mb-4 flex items-center justify-between gap-3 lg:hidden print:hidden">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-expanded={drawerOpen}
          aria-controls="hb-dashboard-drawer"
          className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border bg-card px-3.5 text-sm font-medium text-foreground"
        >
          <Menu className="size-4" aria-hidden="true" />
          <span>Dashboard menu</span>
        </button>
        <RouteLink
          to="/minecraft"
          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-primary px-3.5 text-sm font-semibold text-primary-foreground"
        >
          <Plus className="size-4" aria-hidden="true" />
          <span>Order</span>
        </RouteLink>
      </div>

      {/* Mobile slide-over drawer */}
      {drawerOpen && (
        <div
          id="hb-dashboard-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Dashboard navigation drawer"
          className="fixed inset-0 z-50 flex lg:hidden print:hidden"
        >
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setDrawerOpen(false)}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm"
          />
          <div className="relative z-10 flex w-72 max-w-[85vw] flex-col border-r border-border bg-card p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-[0.14em] text-silver">HypeBite</span>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close drawer"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
            {renderNavContent()}
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[248px_minmax(0,1fr)] print:block">
        <aside className="hidden lg:block print:hidden">
          <div className="sticky top-24 rounded-2xl border border-border bg-card p-4">
            {renderNavContent()}
          </div>
        </aside>

        <section className="min-w-0">
          {(title || actions) && (
            <div className="mb-6 flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-end sm:justify-between print:hidden">
              <div>
                {title && (
                  <h1 className="text-2xl font-semibold tracking-[-0.02em] text-foreground sm:text-3xl">
                    {title}
                  </h1>
                )}
                {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <NotificationBell enabled={Boolean(user)} />
                {actions}
              </div>
            </div>
          )}
          {children}
        </section>
      </div>
    </div>
  )
}
