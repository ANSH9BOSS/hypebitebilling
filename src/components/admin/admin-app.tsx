import { AdminRecords } from "./admin-records"
import {
  Activity,
  ArrowLeft,
  BarChart3,
  Bell,
  Box,
  Clock,
  Command,
  Cpu,
  Database,
  FileText,
  Globe,
  HardDrive,
  HeartPulse,
  KeyRound,
  Layers,
  LayoutDashboard,
  LifeBuoy,
  Lock,
  Mail,
  MapPin,
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  ReceiptText,
  RefreshCw,
  Search,
  Server,
  Settings,
  Shield,
  Tag,
  Ticket,
  Users,
  Wallet,
  Webhook,
  X,
} from "lucide-react"
import * as React from "react"
import type { AuthUser } from "../../api"
import { apiJson } from "../../lib/auth-client"
import { RouteLink, useRouter } from "../../router"
import { ThemeSwitcher } from "../../theme"
import { HypeBiteWordmark } from "../brand"
import {
  AdminAnnouncementsManager,
  AdminHeroEditor,
  AdminProductsManager,
  AdminSectionManager,
} from "./cms-catalog-views"
import { AdminLocationsManager, AdminLogsManager } from "./locations-logging-views"
import { AdminCustomersManager } from "./customers-views"
import { AdminTicketsManager } from "./tickets-views"
import { AdminServerCreateWizard } from "./server-create-wizard"
import { AdminAutomationCenterView } from "./automation-center-view"
import { AdminDeploymentMappingsView } from "./deployment-mappings-view"
import { AdminLifecycleSectionView, AdminWalletView } from "./lifecycle-views"
import { AdminModificationsView } from "./modifications-admin-views"
import {
  AdminAdvancedAnalyticsView,
  AdminKbView,
  AdminMaintenanceView,
  AdminReferralsView,
  AdminSlaView,
} from "./platform-modules-views"
import { AdminContactInquiriesView, AdminPoliciesManager } from "./policies-admin-view"
import {
  AdminPterodactylAccountsView,
  AdminPterodactylImportsView,
  AdminPterodactylSyncView,
  AdminPterodactylUnlinkedView,
} from "./pterodactyl-sync-views"
import {
  AdminAutomationView,
  AdminCouponsView,
  AdminIntegrationsView,
  AdminInvoicesView,
  AdminPaymentsView,
  AdminProvisioningView,
  AdminServersView,
  AdminWebsiteSettingsEditor,
} from "./ops-views"
import { AdminBackupsView, AdminReconciliationPanel } from "./ops-readiness-views"
import { AdminBetaView, AdminLaunchControlView, AdminMonitoringView } from "./launch-ops-views"
import { AdminPerformanceView, AdminQueuesView, AdminRbacView } from "./security-rbac-apm-views"

interface NavItem {
  label: string
  to: string
  icon: React.ComponentType<{ className?: string }>
}

interface NavGroup {
  title: string
  items: NavItem[]
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: "Overview",
    items: [
      { label: "Dashboard", to: "/admin", icon: LayoutDashboard },
      { label: "Analytics", to: "/admin/analytics", icon: BarChart3 },
      { label: "Maintenance", to: "/admin/maintenance", icon: Settings },
      { label: "SLA", to: "/admin/sla", icon: Shield },
      { label: "Knowledge Base", to: "/admin/kb", icon: FileText },
      { label: "Referrals", to: "/admin/referrals", icon: Tag },
      { label: "Live Activity", to: "/admin/activity", icon: Activity },
    ],
  },
  {
    title: "Customers",
    items: [
      { label: "All Customers", to: "/admin/customers", icon: Users },
      { label: "Invite Customer", to: "/admin/customers/create", icon: Users },
      { label: "Suspended", to: "/admin/suspended", icon: Lock },
      { label: "Deletions", to: "/admin/deletion-requests", icon: Users },
      { label: "Owner Accounts", to: "/admin/owners", icon: Shield },
    ],
  },
  {
    title: "Commerce",
    items: [
      { label: "Orders", to: "/admin/orders", icon: ReceiptText },
      { label: "Invoices", to: "/admin/invoices", icon: FileText },
      { label: "Payments", to: "/admin/payments", icon: Wallet },
      { label: "Refunds", to: "/admin/refunds", icon: RefreshCw },
      { label: "Coupons", to: "/admin/coupons", icon: Tag },
      { label: "Subscriptions", to: "/admin/subscriptions", icon: Layers },
      { label: "Renewals", to: "/admin/renewals", icon: Clock },
      { label: "Wallet", to: "/admin/wallet", icon: Wallet },
      { label: "Expiring Services", to: "/admin/expiring-services", icon: Clock },
      { label: "Suspended Services", to: "/admin/suspended-services", icon: Lock },
      { label: "Hourly Lab", to: "/admin/hourly-lab", icon: Clock },
      { label: "Background Jobs", to: "/admin/background-jobs", icon: RefreshCw },
      { label: "Upgrades", to: "/admin/upgrades", icon: Layers },
      { label: "Downgrades", to: "/admin/downgrades", icon: Layers },
      { label: "Migrations", to: "/admin/migrations", icon: MapPin },
      { label: "Mod History", to: "/admin/modification-history", icon: Clock },
    ],
  },
  {
    title: "Infrastructure",
    items: [
      { label: "Pterodactyl", to: "/admin/pterodactyl", icon: Server },
      { label: "Panel Accounts", to: "/admin/pterodactyl/accounts", icon: Users },
      { label: "Panel Sync", to: "/admin/pterodactyl/sync", icon: RefreshCw },
      { label: "Unlinked Servers", to: "/admin/pterodactyl/unlinked", icon: Server },
      { label: "Imports & SSO", to: "/admin/pterodactyl/imports", icon: Layers },
      { label: "Locations", to: "/admin/locations", icon: MapPin },
      { label: "Add Location", to: "/admin/locations/create", icon: MapPin },
      { label: "Nodes", to: "/admin/nodes", icon: Cpu },
      { label: "Nests", to: "/admin/nests", icon: Box },
      { label: "Eggs", to: "/admin/eggs", icon: Box },
      { label: "Allocations", to: "/admin/allocations", icon: HardDrive },
      { label: "Mappings", to: "/admin/mappings", icon: Layers },
      { label: "Servers", to: "/admin/servers", icon: Server },
      { label: "Create Server", to: "/admin/servers/create", icon: Server },
      { label: "Provisioning", to: "/admin/provisioning", icon: RefreshCw },
    ],
  },
  {
    title: "Products",
    items: [
      { label: "Products", to: "/admin/products", icon: Box },
      { label: "Categories", to: "/admin/products/categories", icon: Layers },
      { label: "Plans", to: "/admin/products/plans", icon: Layers },
      { label: "Bulk Pricing", to: "/admin/products/pricing", icon: Tag },
      { label: "Add-ons", to: "/admin/products/addons", icon: Box },
      { label: "Import Catalog", to: "/admin/products/import", icon: HardDrive },
      { label: "History", to: "/admin/products/history", icon: Clock },
    ],
  },
  {
    title: "Website",
    items: [
      { label: "Website CMS", to: "/admin/website", icon: Globe },
      { label: "Hero Editor", to: "/admin/website/hero", icon: Globe },
      { label: "Announcements", to: "/admin/website/announcements", icon: Bell },
      { label: "Sections", to: "/admin/website/sections", icon: Layers },
      { label: "Policy Pages", to: "/admin/website/policies", icon: FileText },
      { label: "Branding", to: "/admin/website/branding", icon: Globe },
      { label: "Media", to: "/admin/website/media", icon: HardDrive },
      { label: "SEO", to: "/admin/website/seo", icon: Globe },
    ],
  },
  {
    title: "Support",
    items: [
      { label: "Inbox", to: "/admin/tickets/inbox", icon: Ticket },
      { label: "Contact Forms", to: "/admin/tickets/inquiries", icon: Mail },
      { label: "Departments", to: "/admin/tickets/departments", icon: Layers },
      { label: "Templates", to: "/admin/tickets/templates", icon: FileText },
      { label: "Automation", to: "/admin/tickets/automation", icon: RefreshCw },
      { label: "Analytics", to: "/admin/tickets/analytics", icon: BarChart3 },
    ],
  },
  {
    title: "Integrations",
    items: [
      { label: "Overview", to: "/admin/integrations", icon: Layers },
      { label: "Discord", to: "/admin/discord", icon: MessageSquare },
      { label: "Email / SMTP", to: "/admin/email", icon: Mail },
      { label: "Webhooks", to: "/admin/webhooks", icon: Webhook },
    ],
  },
  {
    title: "Security",
    items: [
      { label: "Security", to: "/admin/security", icon: Lock },
      { label: "RBAC & Roles", to: "/admin/rbac", icon: Shield },
      { label: "Sessions", to: "/admin/sessions", icon: KeyRound },
      { label: "Audit Logs", to: "/admin/logs", icon: FileText },
      { label: "Live Log SSE", to: "/admin/logs/live", icon: Activity },
      { label: "Security Alerts", to: "/admin/alerts", icon: Bell },
      { label: "Log Settings", to: "/admin/logs/settings", icon: Settings },
    ],
  },
  {
    title: "System",
    items: [
      { label: "Automation", to: "/admin/automation", icon: RefreshCw },
      { label: "Backups", to: "/admin/backups", icon: Database },
      { label: "Monitoring", to: "/admin/monitoring", icon: Activity },
      { label: "Performance (P95)", to: "/admin/performance", icon: BarChart3 },
      { label: "Queues & Breakers", to: "/admin/queues", icon: Layers },
      { label: "Private Beta", to: "/admin/beta", icon: Shield },
      { label: "Launch Control", to: "/admin/launch", icon: Shield },
      { label: "System Health", to: "/admin/settings", icon: HeartPulse },
    ],
  },
]

const FLAT_NAV = NAV_GROUPS.flatMap((g) => g.items.map((i) => ({ ...i, group: g.title })))

function inr(paise: number | undefined | null): string {
  if (typeof paise !== "number" || !Number.isFinite(paise)) return "₹0"
  return `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
}

function fmtDate(val: unknown): string {
  if (!val) return "—"
  try {
    return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(String(val)))
  } catch {
    return String(val)
  }
}

function MiniBarChart({ data, valueKey, labelKey }: { data: Array<Record<string, unknown>>; valueKey: string; labelKey: string }) {
  if (!data.length) {
    return (
      <div className="flex h-40 items-center justify-center rounded-xl border border-dashed border-border text-xs text-muted-foreground">
        No verified records in this period yet.
      </div>
    )
  }
  const max = Math.max(1, ...data.map((d) => Number(d[valueKey] ?? 0)))
  return (
    <div className="flex h-40 items-end gap-1.5 rounded-xl border border-border bg-surface-subtle p-4" role="img" aria-label="Analytics chart">
      {data.slice(-24).map((d, i) => {
        const val = Number(d[valueKey] ?? 0)
        const pct = Math.max(4, Math.round((val / max) * 100))
        return (
          <div key={i} className="group flex flex-1 flex-col items-center justify-end gap-1 h-full">
            <div
              title={`${String(d[labelKey] ?? "")}: ${val}`}
              style={{ height: `${pct}%` }}
              className="w-full max-w-[28px] rounded-t-md bg-silver/70 transition-all duration-300 group-hover:bg-foreground"
            />
          </div>
        )
      })}
    </div>
  )
}

function DataTable({ rows, columns }: { rows: Array<Record<string, unknown>>; columns: Array<{ key: string; label: string; render?: (r: Record<string, unknown>) => React.ReactNode }> }) {
  if (!rows.length) {
    return <p className="py-8 text-center text-xs text-muted-foreground">No records found.</p>
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-left text-xs">
        <thead>
          <tr className="border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
            {columns.map((c) => (
              <th key={c.key} className="py-2.5 pr-4 font-semibold">{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r, i) => (
            <tr key={String(r.id ?? r.plan_id ?? i)} className="hover:bg-surface-subtle/60">
              {columns.map((c) => (
                <td key={c.key} className="py-2.5 pr-4 align-middle text-foreground">
                  {c.render ? c.render(r) : String(r[c.key] ?? "—")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function AdminApp({
  pathname,
  user,
  onSignOut,
}: {
  pathname: string
  user: AuthUser | null
  onSignOut: () => void
}) {
  const { navigate } = useRouter()
  const [collapsed, setCollapsed] = React.useState(() => {
    try { return window.localStorage.getItem("hb_admin_sidebar_collapsed") === "1" } catch { return false }
  })
  const [mobileOpen, setMobileOpen] = React.useState(false)
  const [paletteOpen, setPaletteOpen] = React.useState(false)
  const [paletteQuery, setPaletteQuery] = React.useState("")
  const [globalSearch, setGlobalSearch] = React.useState("")
  const [range, setRange] = React.useState<"24h" | "7d" | "30d" | "90d" | "year">("30d")
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [notice, setNotice] = React.useState<string | null>(null)
  const [data, setData] = React.useState<Record<string, unknown>>({})
  const [liveEnabled, setLiveEnabled] = React.useState(true)
  const [liveConnected, setLiveConnected] = React.useState(false)
  const [lastSyncedAt, setLastSyncedAt] = React.useState<string>("")
  const requestNumber = React.useRef(0)
  const liveReloadTimer = React.useRef<number | null>(null)

  // Customer detail route detection
  const customerDetailMatch = pathname.match(/^\/admin\/customers\/([^/]+)$/)
  const customerDetailId = customerDetailMatch && customerDetailMatch[1] !== "create" ? decodeURIComponent(customerDetailMatch[1]) : null

  React.useEffect(() => {
    setMobileOpen(false)
    setPaletteOpen(false)
  }, [pathname])

  React.useEffect(() => {
    try { window.localStorage.setItem("hb_admin_sidebar_collapsed", collapsed ? "1" : "0") } catch {}
  }, [collapsed])

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setPaletteOpen((v) => !v)
      }
      if (e.key === "Escape") {
        setPaletteOpen(false)
        setMobileOpen(false)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const resolveEndpoint = React.useCallback((): string => {
    if (customerDetailId) return `/api/admin/customers/${encodeURIComponent(customerDetailId)}`
    if (pathname === "/admin") return `/api/admin/dashboard?range=${range}`
    if (pathname === "/admin/analytics") return `/api/admin/analytics/full`
    if (pathname === "/admin/maintenance") return `/api/admin/maintenance`
    if (pathname === "/admin/sla") return `/api/admin/sla`
    if (pathname === "/admin/kb") return `/api/admin/kb`
    if (pathname === "/admin/referrals") return `/api/admin/referrals`
    if (pathname === "/admin/logs") return `/api/admin/activity?limit=60`
    if (pathname === "/admin/customers") return `/api/admin/customers${globalSearch ? `?q=${encodeURIComponent(globalSearch)}` : ""}`
    if (pathname.startsWith("/admin/website")) return `/api/admin/website`
    if (pathname.startsWith("/admin/locations")) return `/api/admin/locations`
    if (pathname.startsWith("/admin/logs") || pathname === "/admin/alerts") return `/api/admin/logs`
    if (pathname.startsWith("/admin/customers") || pathname === "/admin/owners" || pathname === "/admin/suspended" || pathname === "/admin/deletion-requests") return `/api/admin/customers`
    if (pathname.startsWith("/admin/tickets")) return `/api/admin/tickets`
    const map: Record<string, string> = {
      "/admin/activity": "/api/admin/activity",
      "/admin/owners": "/api/admin/owners",
      "/admin/orders": "/api/admin/orders",
      "/admin/invoices": "/api/admin/invoices",
      "/admin/payments": "/api/owner/payment-center",
      "/admin/refunds": "/api/admin/refunds",
      "/admin/coupons": "/api/admin/coupons",
      "/admin/subscriptions": "/api/admin/lifecycle/overview",
      "/admin/renewals": "/api/admin/lifecycle/overview",
      "/admin/wallet": "/api/admin/wallet",
      "/admin/expiring-services": "/api/admin/lifecycle/overview",
      "/admin/suspended-services": "/api/admin/lifecycle/overview",
      "/admin/hourly-lab": "/api/admin/lifecycle/overview",
      "/admin/background-jobs": "/api/admin/lifecycle/overview",
      "/admin/upgrades": "/api/admin/modifications/overview",
      "/admin/downgrades": "/api/admin/modifications/overview",
      "/admin/migrations": "/api/admin/modifications/overview",
      "/admin/modification-history": "/api/admin/modifications/overview",
      "/admin/products/addons": "/api/admin/modifications/overview",
      "/admin/products": "/api/admin/plans",
      "/admin/products/categories": "/api/admin/categories",
      "/admin/products/history": "/api/admin/catalog/history",
      "/admin/products/import": "/api/admin/plans",
      "/admin/products/plans": "/api/admin/plans",
      "/admin/products/pricing": "/api/admin/plans",
      "/admin/pricing": "/api/admin/plans",
      "/admin/owners/invite": "/api/admin/owners",
      "/admin/locations": "/api/admin/locations",
      "/admin/pterodactyl": "/api/admin/pterodactyl",
      "/admin/pterodactyl/accounts": "/api/admin/pterodactyl/accounts",
      "/admin/pterodactyl/sync": "/api/admin/pterodactyl/sync",
      "/admin/pterodactyl/unlinked": "/api/admin/pterodactyl/unlinked",
      "/admin/pterodactyl/imports": "/api/admin/pterodactyl/imports",
      "/admin/nodes": "/api/admin/nodes",
      "/admin/nests": "/api/admin/nests",
      "/admin/eggs": "/api/admin/eggs",
      "/admin/allocations": "/api/admin/allocations",
      "/admin/mappings": "/api/admin/mappings",
      "/admin/servers/create": "/api/admin/servers",
      "/admin/servers": "/api/admin/servers",
      "/admin/provisioning": "/api/admin/provisioning",
      "/admin/tickets": "/api/admin/tickets",
      "/admin/discord": "/api/admin/discord",
      "/admin/email": "/api/admin/email",
      "/admin/integrations": "/api/admin/integrations",
      "/admin/webhooks": "/api/admin/webhooks",
      "/admin/security": "/api/admin/security",
      "/admin/sessions": "/api/admin/sessions",
      "/admin/automation": "/api/admin/automation",
      "/admin/backups": "/api/admin/backups",
      "/admin/monitoring": "/api/admin/monitoring",
      "/admin/beta": "/api/admin/beta",
      "/admin/launch": "/api/admin/launch",
      "/admin/settings": "/api/admin/system",
    }
    return map[pathname] ?? ""
  }, [pathname, range, customerDetailId, globalSearch])

  const load = React.useCallback(async (silent = false) => {
    const current = ++requestNumber.current
    if (!resolveEndpoint()) {
      setLoading(false)
      setData({})
      setError("Page not found.")
      return
    }
    if (!silent) setLoading(true)
    if (!silent) setError(null)
    const res = await apiJson<Record<string, unknown>>(resolveEndpoint())
    if (current !== requestNumber.current) return
    if (!res.ok) {
      if (!silent) {
        setError(String((res.data as { error?: string })?.error ?? "Owner MFA verification is required to access the Admin Panel."))
        setData({})
      }
    } else {
      setData(res.data)
      setLastSyncedAt(new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" }))
    }
    if (!silent) setLoading(false)
  }, [resolveEndpoint])

  React.useEffect(() => {
    if (user?.role === "owner") void load(false)
    else setLoading(false)
  }, [user, load])

  // Global real-time SSE auto-updater (silent, zero flicker, pauses auto-reload on form-heavy views!)
  const AUTO_REFRESH_ROUTES = new Set([
    "/admin", "/admin/analytics", "/admin/activity", "/admin/invoices", "/admin/orders",
    "/admin/payments", "/admin/servers", "/admin/provisioning", "/admin/sessions",
    "/admin/security", "/admin/webhooks", "/admin/discord", "/admin/email", "/admin/integrations",
    "/admin/nodes", "/admin/backups", "/admin/settings",
  ])
  React.useEffect(() => {
    if (user?.role !== "owner" || !liveEnabled) {
      setLiveConnected(false)
      return
    }
    const es = new EventSource("/api/admin/logs/live", { withCredentials: true })
    es.addEventListener("connected", () => setLiveConnected(true))
    es.addEventListener("log", () => {
      if (!AUTO_REFRESH_ROUTES.has(pathname)) return
      if (liveReloadTimer.current) window.clearTimeout(liveReloadTimer.current)
      liveReloadTimer.current = window.setTimeout(() => { void load(true) }, 600)
    })
    es.onerror = () => setLiveConnected(false)
    const fallback = window.setInterval(() => {
      if (AUTO_REFRESH_ROUTES.has(pathname)) void load(true)
    }, 15_000)
    return () => {
      es.close()
      setLiveConnected(false)
      window.clearInterval(fallback)
      if (liveReloadTimer.current) window.clearTimeout(liveReloadTimer.current)
    }
  }, [user?.role, liveEnabled, load, pathname])

  const mutate = async (url: string, method: "POST" | "PUT" | "PATCH" | "DELETE", body?: unknown, msg = "Saved.") => {
    setNotice(null)
    setError(null)
    const res = await apiJson(url, {
      method,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    if (!res.ok) {
      setError(String((res.data as { error?: string })?.error ?? "Action failed."))
      return false
    }
    setNotice(msg)
    await load()
    return true
  }

  // Strict Owner gate in UI (backend independently enforces on every /api/admin/* call!)
  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 text-center">
          <HypeBiteWordmark />
          <h1 className="mt-6 text-xl font-semibold text-foreground">HypeBite Admin Panel</h1>
          <p className="mt-2 text-sm text-muted-foreground">Sign in with an Owner account and authenticator MFA to continue.</p>
          <RouteLink to={`/auth?returnTo=${encodeURIComponent(pathname)}`} className="mt-6 inline-flex h-11 w-full items-center justify-center rounded-xl bg-primary text-sm font-semibold text-primary-foreground">
            Owner sign in
          </RouteLink>
        </div>
      </div>
    )
  }

  if (user.role !== "owner") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <div className="w-full max-w-md rounded-2xl border border-destructive/40 bg-card p-8 text-center">
          <Lock className="mx-auto size-8 text-destructive" aria-hidden="true" />
          <h1 className="mt-4 text-xl font-semibold text-foreground">Restricted Area</h1>
          <p className="mt-2 text-sm text-muted-foreground">The Admin Panel is restricted to verified Owner accounts.</p>
          <RouteLink to="/dashboard" className="mt-6 inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground">
            <ArrowLeft className="size-4" aria-hidden="true" />
            <span>Return to Customer Panel</span>
          </RouteLink>
        </div>
      </div>
    )
  }

  const activeLabel = customerDetailId
    ? "Customer Detail"
    : FLAT_NAV.find((n) => n.to === pathname)?.label ?? "Dashboard"

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center justify-between border-b border-border px-3">
        {!collapsed && (
          <RouteLink to="/admin" className="flex items-center gap-2">
            <HypeBiteWordmark compact />
            <span className="rounded bg-accent px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-silver">Admin</span>
          </RouteLink>
        )}
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="hidden rounded-lg p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground lg:inline-flex"
        >
          {collapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-3 space-y-4">
        {NAV_GROUPS.map((g) => (
          <div key={g.title}>
            {!collapsed && (
              <p className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                {g.title}
              </p>
            )}
            <nav className="space-y-0.5">
              {g.items.map((item) => {
                const Icon = item.icon
                const active = pathname === item.to || (item.to === "/admin/customers" && Boolean(customerDetailId))
                return (
                  <RouteLink
                    key={item.to}
                    to={item.to}
                    title={collapsed ? item.label : undefined}
                    className={`flex min-h-8 items-center gap-2.5 rounded-lg px-2.5 text-xs font-medium transition-colors ${
                      active
                        ? "bg-accent text-foreground border border-silver/35"
                        : "text-muted-foreground hover:bg-surface-subtle hover:text-foreground border border-transparent"
                    }`}
                  >
                    <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </RouteLink>
                )
              })}
            </nav>
          </div>
        ))}
      </div>

      <div className="border-t border-border p-2.5 space-y-1.5">
        <RouteLink
          to="/dashboard"
          className="flex min-h-9 items-center justify-center gap-2 rounded-lg border border-border bg-surface-subtle px-2.5 text-xs font-semibold text-foreground hover:border-silver/50"
        >
          <ArrowLeft className="size-3.5 shrink-0" aria-hidden="true" />
          {!collapsed && <span>Return to Customer Panel</span>}
        </RouteLink>
        {!collapsed && (
          <button type="button" onClick={onSignOut} className="w-full rounded-lg px-2.5 py-1.5 text-left text-[11px] text-muted-foreground hover:bg-surface-subtle hover:text-foreground">
            Sign out ({user.email})
          </button>
        )}
      </div>
    </div>
  )

  const filteredPalette = FLAT_NAV.filter((n) =>
    `${n.group} ${n.label}`.toLowerCase().includes(paletteQuery.trim().toLowerCase())
  )

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      {/* Desktop collapsible sidebar */}
      <aside className={`hidden shrink-0 border-r border-border bg-card transition-all duration-200 lg:block ${collapsed ? "w-14" : "w-60"}`}>
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true">
          <button type="button" onClick={() => setMobileOpen(false)} aria-label="Close admin menu" className="fixed inset-0 bg-black/60 backdrop-blur-sm" />
          <div className="relative z-10 w-64 max-w-[85vw] border-r border-border bg-card">{sidebarContent}</div>
        </div>
      )}

      {/* Main wide workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border bg-card/90 px-4 backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-3">
            <button type="button" onClick={() => setMobileOpen(true)} aria-label="Open menu" className="rounded-lg border border-border p-1.5 lg:hidden">
              <Menu className="size-4" />
            </button>
            <div className="min-w-0 text-xs">
              <span className="text-muted-foreground">Admin</span>
              <span className="mx-1.5 text-muted-foreground">/</span>
              <span className="truncate font-semibold text-foreground">{activeLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="hidden h-8 items-center gap-2 rounded-lg border border-border bg-background px-3 text-xs text-muted-foreground hover:border-silver/45 sm:inline-flex"
            >
              <Search className="size-3.5" aria-hidden="true" />
              <span>Search or jump…</span>
              <kbd className="rounded border border-border bg-card px-1.5 py-0.5 text-[10px]">Ctrl K</kbd>
            </button>
            <button
              type="button"
              onClick={() => setLiveEnabled((v) => !v)}
              title={liveEnabled ? "Live SSE updates active (click to pause)" : "Live updates paused (click to resume)"}
              className={`hidden h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium sm:inline-flex ${
                liveEnabled && liveConnected
                  ? "border-success/35 bg-success/10 text-success"
                  : liveEnabled
                    ? "border-warning/35 bg-warning/10 text-warning"
                    : "border-border bg-background text-muted-foreground"
              }`}
            >
              <span className={`size-1.5 rounded-full ${liveEnabled && liveConnected ? "bg-success animate-pulse" : liveEnabled ? "bg-warning" : "bg-muted-foreground"}`} />
              <span>{liveEnabled ? (liveConnected ? "Live" : "Syncing") : "Paused"}</span>
              {lastSyncedAt && <span className="font-mono text-[10px] opacity-80">{lastSyncedAt}</span>}
            </button>
            <button type="button" onClick={() => void load()} aria-label="Refresh view" className="rounded-lg border border-border bg-background p-1.5 hover:border-silver/45">
              <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <ThemeSwitcher compact />
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1600px] flex-1 p-4 sm:p-6 space-y-5">
          {notice && (
            <div className="flex items-center justify-between rounded-xl border border-success/35 bg-success/10 px-4 py-2.5 text-xs text-success">
              <span>{notice}</span>
              <button type="button" onClick={() => setNotice(null)}><X className="size-3.5" /></button>
            </div>
          )}
          {error && (
            <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-xs text-destructive">
              {error}
            </div>
          )}

          {loading ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
                <div key={i} className="h-24 animate-pulse rounded-2xl border border-border bg-card" />
              ))}
            </div>
          ) : pathname === "/admin" ? (() => {
            const m = (data.metrics as Record<string, number> | undefined) ?? {}
            const inf = (data.infrastructure as Record<string, number> | undefined) ?? {}
            const h = (data.health as Record<string, unknown> | undefined) ?? {}
            const charts = (data.charts as { revenue?: Array<Record<string, unknown>>; signups?: Array<Record<string, unknown>> } | undefined) ?? {}
            return (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h1 className="text-xl font-semibold tracking-tight text-foreground">Owner Control Center</h1>
                    <p className="text-xs text-muted-foreground">Live PostgreSQL, Cashfree, Discord &amp; local Pterodactyl bridge telemetry.</p>
                  </div>
                  <div className="flex gap-1 rounded-xl border border-border bg-card p-1">
                    {(["24h", "7d", "30d", "90d", "year"] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setRange(r)}
                        className={`rounded-lg px-2.5 py-1 text-xs font-medium ${range === r ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {[
                    ["Production Revenue (Today)", inr(m.todayRevenuePaise)],
                    ["Production Revenue (Month)", inr(m.monthlyRevenuePaise)],
                    ["Lifetime Verified Revenue", inr(m.lifetimeRevenuePaise)],
                    ["Total Customers", String(m.totalCustomers ?? 0)],
                    ["Active Services", `${m.activeServices ?? 0} (${m.suspendedServices ?? 0} susp)`],
                    ["Pending Invoices", String(m.pendingInvoices ?? 0)],
                    ["Open Tickets", String(m.openTickets ?? 0)],
                    ["Free Allocations / Nodes", `${inf.free_allocations ?? 0}/${inf.total_allocations ?? 0} · ${inf.nodes_count ?? 0} nodes`],
                  ].map(([lbl, val]) => (
                    <div key={lbl} className="rounded-2xl border border-border bg-card p-4">
                      <p className="text-[11px] font-medium text-muted-foreground">{lbl}</p>
                      <p className="mt-1.5 text-xl font-semibold tracking-tight text-foreground">{val}</p>
                    </div>
                  ))}
                </div>

                <div className="grid gap-4 lg:grid-cols-2">
                  <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
                    <h2 className="text-sm font-semibold text-foreground">Verified Production Revenue ({range})</h2>
                    <MiniBarChart data={charts.revenue ?? []} valueKey="valuePaise" labelKey="label" />
                  </div>
                  <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
                    <h2 className="text-sm font-semibold text-foreground">Customer Signups ({range})</h2>
                    <MiniBarChart data={charts.signups ?? []} valueKey="count" labelKey="label" />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 text-xs">
                  {[
                    ["PostgreSQL", h.database ? "Online" : "Down"],
                    ["Pterodactyl Bridge", h.pterodactylBridge ? "Connected" : "Offline"],
                    ["Discord Bot", h.discordBot ? "Configured" : "Unset"],
                    ["Email Sender", h.email ? "Configured" : "Unset"],
                    ["Cashfree", `${String(h.cashfreeMode ?? "sandbox")} (${h.cashfreeLiveLatch ? "LIVE" : "SAFE"})`],
                  ].map(([name, status]) => (
                    <div key={name} className="flex items-center justify-between rounded-xl border border-border bg-card px-4 py-3">
                      <span className="text-muted-foreground">{name}</span>
                      <span className="font-mono font-semibold text-foreground">{status}</span>
                    </div>
                  ))}
                </div>
              </div>
            )
          })() : pathname === "/admin/nodes" ? (
            <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <h1 className="text-base font-semibold text-foreground">Pterodactyl Nodes</h1>
                <button type="button" onClick={() => void mutate("/api/owner/infrastructure/sync", "POST", {}, "Synced live infrastructure from local bridge.")} className="h-9 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground">Sync Now</button>
              </div>
              <DataTable
                rows={(data.items as Array<Record<string, unknown>>) ?? []}
                columns={[
                  { key: "id", label: "ID" },
                  { key: "name", label: "Node" },
                  { key: "server_count", label: "Servers" },
                  { key: "free_allocations", label: "Free Allocs", render: (r) => `${r.free_allocations} / ${r.total_allocations}` },
                  { key: "allocated_memory_mb", label: "RAM Used / Max", render: (r) => `${Math.round(Number(r.allocated_memory_mb)/1024)}G / ${Math.round(Number(r.effective_max_memory_mb)/1024)}G` },
                  { key: "maintenance_mode", label: "Status", render: (r) => (r.maintenance_mode ? "Maintenance" : "Available") },
                ]}
              />
            </div>
          ) : pathname === "/admin/sessions" ? (
            <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
              <h1 className="text-base font-semibold text-foreground">Active Sessions</h1>
              <DataTable
                rows={(data.items as Array<Record<string, unknown>>) ?? []}
                columns={[
                  { key: "email", label: "User" },
                  { key: "role", label: "Role" },
                  { key: "ipAddress", label: "IP" },
                  { key: "createdAt", label: "Started", render: (r) => fmtDate(r.createdAt) },
                  { key: "id", label: "Action", render: (r) => <button type="button" onClick={() => void mutate(`/api/admin/sessions/${encodeURIComponent(String(r.id))}`, "DELETE", undefined, "Session revoked.")} className="rounded border border-destructive/35 px-2 py-1 text-[11px] text-destructive">Revoke</button> },
                ]}
              />
            </div>
          ) : pathname === "/admin/wallet" ? (
            <AdminWalletView onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/subscriptions" ? (
            <AdminLifecycleSectionView mode="subscriptions" onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/renewals" ? (
            <AdminLifecycleSectionView mode="renewals" onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/expiring-services" ? (
            <AdminLifecycleSectionView mode="expiring" onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/suspended-services" ? (
            <AdminLifecycleSectionView mode="suspended" onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/hourly-lab" ? (
            <AdminLifecycleSectionView mode="hourly" onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/background-jobs" ? (
            <AdminLifecycleSectionView mode="jobs" onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/upgrades" ? (
            <AdminModificationsView mode="upgrades" onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/downgrades" ? (
            <AdminModificationsView mode="downgrades" onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/migrations" ? (
            <AdminModificationsView mode="migrations" onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/modification-history" ? (
            <AdminModificationsView mode="history" onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/analytics" ? (
            <AdminAdvancedAnalyticsView onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/maintenance" ? (
            <AdminMaintenanceView onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/sla" ? (
            <AdminSlaView onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/kb" ? (
            <AdminKbView onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/referrals" ? (
            <AdminReferralsView onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/products/addons" ? (
            <AdminModificationsView mode="addons" onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/pterodactyl/accounts" ? (
            <AdminPterodactylAccountsView onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/pterodactyl/sync" ? (
            <AdminPterodactylSyncView onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/pterodactyl/unlinked" ? (
            <AdminPterodactylUnlinkedView onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/pterodactyl/imports" ? (
            <AdminPterodactylImportsView onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname.startsWith("/admin/locations") ? (
            <AdminLocationsManager pathname={pathname} onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname.startsWith("/admin/logs") || pathname === "/admin/alerts" ? (
            <AdminLogsManager pathname={pathname} onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname.startsWith("/admin/customers") ||
            pathname === "/admin/owners" ||
            pathname === "/admin/owners/invite" ||
            pathname === "/admin/suspended" ||
            pathname === "/admin/deletion-requests" ? (
            <AdminCustomersManager key={pathname} pathname={pathname} onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/servers/create" ? (
            <AdminServerCreateWizard onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/servers" ? (
            <AdminServersView data={data} reload={load} onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/provisioning" ? (
            <AdminProvisioningView data={data} reload={load} onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/coupons" ? (
            <AdminCouponsView data={data} reload={load} onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/mappings" ? (
            <AdminDeploymentMappingsView onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/backups" ? (
            <AdminBackupsView onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/monitoring" ? (
            <AdminMonitoringView onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/rbac" ? (
            <AdminRbacView onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/performance" ? (
            <AdminPerformanceView onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/queues" ? (
            <AdminQueuesView onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/beta" ? (
            <AdminBetaView onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/launch" ? (
            <AdminLaunchControlView onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/payments" ? (
            <>
              <AdminPaymentsView data={data} reload={load} onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
              <AdminReconciliationPanel onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
            </>
          ) : pathname === "/admin/invoices" || pathname === "/admin/orders" ? (
            <AdminInvoicesView data={data} title={activeLabel} />
          ) : pathname === "/admin/integrations" || pathname === "/admin/discord" || pathname === "/admin/email" ? (
            <AdminIntegrationsView data={data} ownerEmail={user.email} onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/automation" ? (
            <AdminAutomationCenterView onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/website/seo" ? (
            <AdminWebsiteSettingsEditor settingKey="seo" data={data} reload={load} onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/website/branding" ? (
            <AdminWebsiteSettingsEditor settingKey="social" data={data} reload={load} onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/tickets/inquiries" ? (
            <AdminContactInquiriesView onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname.startsWith("/admin/tickets") ? (
            <AdminTicketsManager pathname={pathname} onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/website/policies" ? (
            <AdminPoliciesManager onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/website/hero" ? (
            <AdminHeroEditor onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/website/announcements" ? (
            <AdminAnnouncementsManager onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname === "/admin/website/sections" ? (
            <AdminSectionManager onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : pathname.startsWith("/admin/products") || pathname === "/admin/pricing" ? (
            <AdminProductsManager key={pathname} pathname={pathname} data={data} reload={load} onNotify={(m, isErr) => (isErr ? setError(m) : setNotice(m))} />
          ) : (
            <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h1 className="text-base font-semibold text-foreground">{activeLabel}</h1>
                {pathname === "/admin/payments" && (
                  <a href="/api/owner/payment-center/export.csv" className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium">Export CSV</a>
                )}
                {pathname === "/admin/pterodactyl" && (
                  <button type="button" onClick={() => void mutate("/api/owner/infrastructure/sync", "POST", {}, "Infrastructure synced.")} className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground">Test &amp; Sync Bridge</button>
                )}
              </div>
              <AdminRecords key={pathname} value={pathname === "/admin/website/seo" || pathname === "/admin/website/branding"
                ? (data.settings as Record<string, unknown>)?.[pathname.split("/").pop()!] : data} />
            </div>
          )}
        </main>
      </div>

      {/* Ctrl+K Command Palette */}
      {paletteOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-4 pt-24 backdrop-blur-sm" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-2xl border border-border bg-card shadow-2xl overflow-hidden">
            <div className="flex items-center gap-2 border-b border-border px-4 py-3">
              <Command className="size-4 text-muted-foreground" />
              <input
                autoFocus
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                placeholder="Jump to any admin section…"
                className="flex-1 bg-transparent text-sm text-foreground focus:outline-none"
              />
              <button type="button" onClick={() => setPaletteOpen(false)}><X className="size-4 text-muted-foreground" /></button>
            </div>
            <ul className="max-h-72 overflow-y-auto p-2">
              {filteredPalette.map((item) => {
                const Icon = item.icon
                return (
                  <li key={item.to}>
                    <button
                      type="button"
                      onClick={() => { navigate(item.to); setPaletteOpen(false); setPaletteQuery("") }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs hover:bg-accent"
                    >
                      <Icon className="size-3.5 text-muted-foreground" />
                      <span className="font-medium text-foreground">{item.label}</span>
                      <span className="ml-auto text-[10px] text-muted-foreground">{item.group}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        </div>
      )}
    </div>
  )
}
