import {
  Activity,
  AlertTriangle,
  Archive,
  ArrowLeft,
  Check,
  Copy,
  CreditCard,
  Database,
  Download,
  ExternalLink,
  HardDrive,
  Network,
  Play,
  Power,
  RefreshCw,
  RotateCcw,
  Send,
  Settings,
  Square,
  Terminal,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { openPterodactylSso } from "../../lib/pterodactyl-sso"
import { RouteLink } from "../../router"
import { DashboardShell, type DashboardShellUser } from "./dashboard-shell"
import { ServerModificationTab } from "./server-modifications-tabs"

export type ServerMgmtTab =
  | "overview"
  | "console"
  | "backups"
  | "databases"
  | "network"
  | "subusers"
  | "settings"
  | "billing"
  | "upgrade"
  | "downgrade"
  | "addons"
  | "migration"
  | "history"
  | "activity"

interface ServiceOverview {
  id: string
  name: string
  identifier: string | null
  connectionAddress: string | null
  softwareName: string | null
  softwareVersion: string | null
  location: string
  nodeId: number | null
  panelUrl: string | null
  billingStatus: string
  provisioningStatus: string
  runtimeStatus: string
  suspensionReasonType: string
  planId: string
  productKind: string
  billingCycle: string | null
  renewalAt: string | null
  expiresAt: string | null
  renewalPricePaise: number | null
  autoRenewEnabled: boolean
  renewalMode: string
  scheduledDowngradePlanId: string | null
  scheduledCancelAt: string | null
  specs: Record<string, unknown>
  isComplimentary: boolean
  claimedUnbilled: boolean
  lastSyncedAt: string | null
}

interface LiveResources {
  currentState: string
  isSuspended: boolean
  cpuAbsolute: number
  memoryBytes: number
  diskBytes: number
  networkRxBytes: number
  networkTxBytes: number
  uptimeMs: number
}

interface ResourceSample {
  cpu: number
  memMb: number
  diskMb: number
  rxMb: number
  txMb: number
}

interface OpenInvoice {
  id: string
  invoice_number: string
  amount_due_paise: number
  status: string
  due_at: string | null
}

interface BackupItem {
  uuid: string
  name: string
  bytes: number
  is_successful: boolean
  is_locked: boolean
  created_at: string
}

interface DatabaseItem {
  id: string
  name: string
  username: string
  connections_from: string
  host: { address: string; port: number }
}

interface AllocationItem {
  id: number
  ip: string
  ip_alias: string | null
  port: number
  notes: string | null
  is_default: boolean
}

interface SubuserItem {
  uuid: string
  username: string
  email: string
  "2fa_enabled": boolean
  permissions: string[]
}

interface BillingTabData {
  invoices: Array<{
    id: string
    invoice_number: string
    amount_due_paise: number
    status: string
    status_label?: string
    due_at: string | null
    created_at: string
  }>
  planChanges: Array<{
    id: string
    kind: string
    from_plan_id: string
    to_plan_id: string
    to_billing_cycle: string | null
    prorated_paise: number
    status: string
    effective_at: string | null
    created_at: string
  }>
  migrations: Array<{
    id: string
    from_location: string
    to_location: string
    reason: string
    status: string
    review_reason: string | null
    created_at: string
  }>
}

interface ActivityItem {
  id: string
  action: string
  summary: string
  created_at: string
}

interface CatalogPlanOption {
  id: string
  name: string
  ramGb: number
  monthlyPriceInr?: number
  monthlyPricePaise?: number
}

const TABS: Array<{ id: ServerMgmtTab; label: string; suffix: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "overview", label: "Overview", suffix: "", icon: HardDrive },
  { id: "console", label: "Console", suffix: "/console", icon: Terminal },
  { id: "backups", label: "Backups", suffix: "/backups", icon: Archive },
  { id: "databases", label: "Databases", suffix: "/databases", icon: Database },
  { id: "network", label: "Network", suffix: "/network", icon: Network },
  { id: "subusers", label: "Subusers", suffix: "/subusers", icon: Users },
  { id: "settings", label: "Settings", suffix: "/settings", icon: Settings },
  { id: "billing", label: "Billing", suffix: "/billing", icon: CreditCard },
  { id: "upgrade", label: "Upgrade", suffix: "/upgrade", icon: HardDrive },
  { id: "downgrade", label: "Downgrade", suffix: "/downgrade", icon: HardDrive },
  { id: "addons", label: "Add-ons", suffix: "/addons", icon: Database },
  { id: "migration", label: "Migration", suffix: "/migration", icon: Network },
  { id: "history", label: "Mod History", suffix: "/history", icon: Activity },
  { id: "activity", label: "Activity", suffix: "/activity", icon: Activity },
]

const SUBUSER_PERMISSIONS = [
  "control.console",
  "control.start",
  "control.stop",
  "control.restart",
  "file.read",
  "file.update",
  "backup.create",
  "backup.read",
  "database.read",
  "allocation.read",
]

function formatInrPaise(paise: number | null | undefined): string {
  if (typeof paise !== "number" || !Number.isFinite(paise)) return "—"
  return `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  const units = ["B", "KB", "MB", "GB", "TB"]
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  return `${(bytes / Math.pow(1024, idx)).toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`
}

function formatUptime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "—"
  const totalSec = Math.floor(ms / 1000)
  const d = Math.floor(totalSec / 86400)
  const h = Math.floor((totalSec % 86400) / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  if (d > 0) return `${d}d ${h}h ${m}m`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—"
  try {
    return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso))
  } catch {
    return iso
  }
}

function formatCountdown(iso: string | null | undefined): string {
  if (!iso) return "—"
  const diff = new Date(iso).getTime() - Date.now()
  if (diff <= 0) return "Expired"
  const days = Math.floor(diff / 86400e3)
  const hours = Math.floor((diff % 86400e3) / 3600e3)
  if (days > 0) return `${days}d ${hours}h left`
  const mins = Math.floor((diff % 3600e3) / 60e3)
  return `${hours}h ${mins}m left`
}

function errMsg(res: { data: unknown }, fallback: string): string {
  const d = res.data as { error?: string; message?: string } | null | undefined
  return (typeof d?.error === "string" && d.error) || (typeof d?.message === "string" && d.message) || fallback
}

function labelForStatus(value: string): string {
  return value.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
}

function statusBadgeClass(value: string): string {
  switch (value) {
    case "running":
    case "online":
    case "active":
    case "ready":
    case "paid":
      return "border-success/35 bg-success/10 text-success"
    case "suspended":
    case "terminated":
    case "provisioning_failed":
    case "failed":
    case "overdue":
    case "expired":
      return "border-destructive/35 bg-destructive/10 text-destructive"
    case "installing":
    case "queued":
    case "starting":
    case "stopping":
    case "awaiting_payment":
    case "pending_cancellation":
    case "pending_payment":
      return "border-warning/35 bg-warning/10 text-warning"
    default:
      return "border-border bg-surface-subtle text-muted-foreground"
  }
}

function Sparkline({
  label,
  value,
  unit,
  points,
  maxHint,
}: {
  label: string
  value: string
  unit?: string
  points: number[]
  maxHint?: number
}) {
  const width = 220
  const height = 56
  const maxVal = Math.max(maxHint ?? 1, ...points, 1)
  const polyline =
    points.length > 1
      ? points
          .map((p, i) => {
            const x = (i / (points.length - 1)) * width
            const y = height - Math.min(1, Math.max(0, p / maxVal)) * (height - 8) - 4
            return `${x.toFixed(1)},${y.toFixed(1)}`
          })
          .join(" ")
      : ""

  return (
    <div className="rounded-xl border border-border bg-surface-subtle p-4">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        <span className="font-mono text-sm font-semibold text-foreground">
          {value}
          {unit ? <span className="ml-1 text-[11px] font-normal text-muted-foreground">{unit}</span> : null}
        </span>
      </div>
      <div className="mt-3 h-14 w-full">
        {points.length > 1 ? (
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="h-full w-full overflow-visible"
            role="img"
            aria-label={`${label} live usage graph`}
          >
            <polyline
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="text-silver transition-all duration-300"
              points={polyline}
            />
          </svg>
        ) : (
          <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-border text-[11px] text-muted-foreground">
            {points.length === 1 ? "Collecting next sample…" : "Waiting for live telemetry"}
          </div>
        )}
      </div>
    </div>
  )
}

function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  danger,
  busy,
  onClose,
  onConfirm,
  children,
}: {
  open: boolean
  title: string
  description: string
  confirmLabel: string
  danger?: boolean
  busy?: boolean
  onClose: () => void
  onConfirm: () => void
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
      aria-labelledby="hb-confirm-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <button
        type="button"
        aria-label="Close dialog"
        onClick={onClose}
        className="fixed inset-0 bg-black/65 backdrop-blur-sm"
      />
      <div className="relative z-10 w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <h2 id="hb-confirm-title" className="text-lg font-semibold text-foreground">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">{description}</p>
        {children && <div className="mt-4">{children}</div>}
        <div className="mt-6 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="h-9 rounded-xl border border-border bg-background px-4 text-xs font-medium text-foreground hover:border-silver/45"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`h-9 rounded-xl px-4 text-xs font-semibold transition-opacity disabled:opacity-50 ${
              danger
                ? "bg-destructive text-destructive-foreground"
                : "bg-primary text-primary-foreground"
            }`}
          >
            {busy ? "Working…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

export function ServerManagementView({
  pathname,
  user,
  serviceId,
  activeTab,
  onSignOut,
}: {
  pathname: string
  user: DashboardShellUser | null
  serviceId: string
  activeTab: ServerMgmtTab
  onSignOut: () => void
}) {
  const basePath = `/dashboard/services/${encodeURIComponent(serviceId)}`

  const [service, setService] = React.useState<ServiceOverview | null>(null)
  const [live, setLive] = React.useState<LiveResources | null>(null)
  const [liveUnavailable, setLiveUnavailable] = React.useState<string | null>(null)
  const [openInvoices, setOpenInvoices] = React.useState<OpenInvoice[]>([])
  const [samples, setSamples] = React.useState<ResourceSample[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [feedback, setFeedback] = React.useState<{ kind: "ok" | "err"; text: string } | null>(null)
  const [busyAction, setBusyAction] = React.useState<string | null>(null)
  const [copiedAddr, setCopiedAddr] = React.useState(false)

  // Console state
  const [wsState, setWsState] = React.useState<"idle" | "connecting" | "connected" | "reconnecting" | "unavailable">("idle")
  const [wsError, setWsError] = React.useState<string | null>(null)
  const [wsAttempt, setWsAttempt] = React.useState(0)
  const [consoleLines, setConsoleLines] = React.useState<string[]>([])
  const [command, setCommand] = React.useState("")
  const wsRef = React.useRef<WebSocket | null>(null)
  const logEndRef = React.useRef<HTMLDivElement | null>(null)

  // Tab data
  const [backups, setBackups] = React.useState<{ items: BackupItem[]; configured: boolean; limit: number } | null>(null)
  const [newBackupName, setNewBackupName] = React.useState("")
  const [restoreTarget, setRestoreTarget] = React.useState<BackupItem | null>(null)
  const [restoreTruncate, setRestoreTruncate] = React.useState(false)

  const [databases, setDatabases] = React.useState<{ items: DatabaseItem[]; configured: boolean; limit: number } | null>(null)
  const [newDbName, setNewDbName] = React.useState("")
  const [deleteDbTarget, setDeleteDbTarget] = React.useState<DatabaseItem | null>(null)

  const [network, setNetwork] = React.useState<{ items: AllocationItem[]; configured: boolean; connectionAddress: string | null } | null>(null)
  const [subusers, setSubusers] = React.useState<{ items: SubuserItem[]; configured: boolean } | null>(null)
  const [inviteEmail, setInviteEmail] = React.useState("")
  const [invitePerms, setInvitePerms] = React.useState<string[]>(["control.console", "control.start", "control.stop", "control.restart"])

  const [renameValue, setRenameValue] = React.useState("")
  const [startupKey, setStartupKey] = React.useState("")
  const [startupValue, setStartupValue] = React.useState("")
  const [migrationLoc, setMigrationLoc] = React.useState<"Delhi" | "Mumbai" | "Noida">("Mumbai")
  const [migrationReason, setMigrationReason] = React.useState("")
  const [reinstallOpen, setReinstallOpen] = React.useState(false)
  const [reinstallAck, setReinstallAck] = React.useState(false)

  const [billingData, setBillingData] = React.useState<BillingTabData | null>(null)
  const [catalogPlans, setCatalogPlans] = React.useState<CatalogPlanOption[]>([])
  const [targetPlanId, setTargetPlanId] = React.useState("")
  const [targetCycle, setTargetCycle] = React.useState<"weekly" | "monthly" | "yearly">("monthly")
  const [cancelOpen, setCancelOpen] = React.useState(false)

  const [activity, setActivity] = React.useState<{ items: ActivityItem[]; page: number; total: number } | null>(null)

  const loadOverview = React.useCallback(async () => {
    setError(null)
    const res = await apiJson<{
      service: ServiceOverview
      liveResources: LiveResources | null
      liveUnavailableReason: string | null
      openInvoices: OpenInvoice[]
    }>(`/api/services/${encodeURIComponent(serviceId)}/overview`)
    if (!res.ok) {
      setError(res.status === 404 ? "Service not found on your account." : errMsg(res, "Unable to load service."))
      setService(null)
      setLoading(false)
      return
    }
    setService(res.data.service)
    setLive(res.data.liveResources)
    setLiveUnavailable(res.data.liveUnavailableReason)
    setOpenInvoices(res.data.openInvoices ?? [])
    setRenameValue((prev) => prev || res.data.service.name)
    if (res.data.liveResources) {
      const r = res.data.liveResources
      setSamples((prev) => [
        ...prev.slice(-23),
        {
          cpu: r.cpuAbsolute,
          memMb: r.memoryBytes / (1024 * 1024),
          diskMb: r.diskBytes / (1024 * 1024),
          rxMb: r.networkRxBytes / (1024 * 1024),
          txMb: r.networkTxBytes / (1024 * 1024),
        },
      ])
    }
    setLoading(false)
  }, [serviceId])

  React.useEffect(() => {
    if (!user) {
      setLoading(false)
      return
    }
    setLoading(true)
    void loadOverview()
  }, [user, loadOverview])

  // Real-time resource polling on overview when linked and live telemetry is active
  React.useEffect(() => {
    if (!user || activeTab !== "overview" || !service?.identifier || liveUnavailable) return
    const timer = window.setInterval(() => {
      void loadOverview()
    }, 10000)
    return () => window.clearInterval(timer)
  }, [user, activeTab, service?.identifier, liveUnavailable, loadOverview])

  const loadTabData = React.useCallback(async (page = 1) => {
    if (!user || !serviceId) return
    if (activeTab === "backups") {
      const r = await apiJson<{ items: BackupItem[]; configured: boolean; limit: number }>(`/api/services/${encodeURIComponent(serviceId)}/backups`)
      if (r.ok) setBackups(r.data)
    } else if (activeTab === "databases") {
      const r = await apiJson<{ items: DatabaseItem[]; configured: boolean; limit: number }>(`/api/services/${encodeURIComponent(serviceId)}/databases`)
      if (r.ok) setDatabases(r.data)
    } else if (activeTab === "network") {
      const r = await apiJson<{ items: AllocationItem[]; configured: boolean; connectionAddress: string | null }>(`/api/services/${encodeURIComponent(serviceId)}/network`)
      if (r.ok) setNetwork(r.data)
    } else if (activeTab === "subusers") {
      const r = await apiJson<{ items: SubuserItem[]; configured: boolean }>(`/api/services/${encodeURIComponent(serviceId)}/subusers`)
      if (r.ok) setSubusers(r.data)
    } else if (activeTab === "billing") {
      const [bRes, cRes] = await Promise.all([
        apiJson<BillingTabData>(`/api/services/${encodeURIComponent(serviceId)}/billing`),
        apiJson<{ minecraftPlans?: CatalogPlanOption[] }>("/api/catalog"),
      ])
      if (bRes.ok) setBillingData(bRes.data)
      if (cRes.ok && cRes.data.minecraftPlans) {
        setCatalogPlans(cRes.data.minecraftPlans)
        if (!targetPlanId && cRes.data.minecraftPlans[0]) setTargetPlanId(cRes.data.minecraftPlans[0].id)
      }
    } else if (activeTab === "activity") {
      const r = await apiJson<{ items: ActivityItem[]; page: number; total: number }>(`/api/services/${encodeURIComponent(serviceId)}/activity?page=${page}&limit=20`)
      if (r.ok) setActivity(r.data)
    }
  }, [user, serviceId, activeTab, targetPlanId])

  React.useEffect(() => {
    void loadTabData(1)
  }, [loadTabData])

  // WebSocket console with bounded exponential backoff reconnect (max 5 retries)
  React.useEffect(() => {
    if (!user || activeTab !== "console" || !service?.identifier) return
    let cancelled = false
    let retryTimer: number | null = null
    let attempts = 0
    const MAX_RETRIES = 5

    const connect = async () => {
      if (cancelled) return
      setWsState(attempts === 0 ? "connecting" : "reconnecting")
      setWsAttempt(attempts)
      setWsError(null)
      const ticket = await apiJson<{ socket: string; token: string }>(`/api/services/${encodeURIComponent(serviceId)}/console/ws`)
      if (cancelled) return
      if (!ticket.ok) {
        setWsState("unavailable")
        setWsError(errMsg(ticket, "Console WebSocket is unavailable."))
        return
      }
      try {
        const ws = new WebSocket(ticket.data.socket)
        wsRef.current = ws
        ws.onopen = () => {
          attempts = 0
          setWsState("connected")
          ws.send(JSON.stringify({ event: "auth", args: [ticket.data.token] }))
        }
        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data)) as { event?: string; args?: string[] }
            if (msg.event === "console output" && msg.args?.[0]) {
              setConsoleLines((prev) => [...prev.slice(-299), String(msg.args![0])])
            }
          } catch {
            // ignore non-JSON frame
          }
        }
        ws.onclose = () => {
          if (cancelled) return
          if (attempts < MAX_RETRIES) {
            attempts += 1
            const delay = Math.min(16000, 1000 * Math.pow(2, attempts - 1))
            setWsState("reconnecting")
            setWsAttempt(attempts)
            retryTimer = window.setTimeout(() => void connect(), delay)
          } else {
            setWsState("unavailable")
            setWsError("Disconnected after maximum reconnection attempts.")
          }
        }
        ws.onerror = () => {
          ws.close()
        }
      } catch {
        setWsState("unavailable")
        setWsError("Browser could not establish a WebSocket connection.")
      }
    }

    void connect()
    return () => {
      cancelled = true
      if (retryTimer) window.clearTimeout(retryTimer)
      if (wsRef.current) {
        wsRef.current.close()
        wsRef.current = null
      }
    }
  }, [user, activeTab, service?.identifier, serviceId])

  React.useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [consoleLines])

  const sendPower = async (signal: "start" | "stop" | "restart" | "kill") => {
    setBusyAction(`power-${signal}`)
    setFeedback(null)
    const r = await apiJson<{ ok: boolean }>(`/api/services/${encodeURIComponent(serviceId)}/power`, {
      method: "POST",
      body: JSON.stringify({ signal }),
    })
    setBusyAction(null)
    setFeedback(r.ok ? { kind: "ok", text: `Sent ${signal} signal to server.` } : { kind: "err", text: errMsg(r, "Power action failed.") })
    if (r.ok) void loadOverview()
  }

  const handleCopyAddress = async () => {
    if (!service?.connectionAddress) return
    try {
      await navigator.clipboard.writeText(service.connectionAddress)
      setCopiedAddr(true)
      window.setTimeout(() => setCopiedAddr(false), 1800)
    } catch {
      setFeedback({ kind: "err", text: "Clipboard permission denied." })
    }
  }

  const sendCommand = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!command.trim()) return
    setBusyAction("cmd")
    const r = await apiJson(`/api/services/${encodeURIComponent(serviceId)}/console/command`, {
      method: "POST",
      body: JSON.stringify({ command: command.trim() }),
    })
    setBusyAction(null)
    if (r.ok) {
      setConsoleLines((prev) => [...prev.slice(-299), `> ${command.trim()}`])
      setCommand("")
    } else {
      setFeedback({ kind: "err", text: errMsg(r, "Command failed.") })
    }
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <RouteLink
          to={`/auth?returnTo=${encodeURIComponent(pathname)}`}
          className="inline-flex h-11 items-center rounded-xl bg-primary px-6 text-sm font-semibold text-primary-foreground"
        >
          Sign in to manage server
        </RouteLink>
      </div>
    )
  }

  return (
    <DashboardShell
      pathname={pathname}
      user={user}
      title={service?.name ?? "Server management"}
      subtitle={
        service
          ? `${service.location}${service.identifier ? ` · ${service.identifier}` : ""}`
          : "Loading server details…"
      }
      onSignOut={onSignOut}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {service?.panelUrl && (
            <button
              type="button"
              onClick={() => {
                void openPterodactylSso(service.id).then((r) => {
                  if (!r.ok && r.fallbackUrl) window.open(r.fallbackUrl, "_blank", "noopener,noreferrer")
                })
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground"
            >
              <span>Open Panel</span>
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              void loadOverview()
              void loadTabData(1)
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 text-xs font-medium text-foreground hover:border-silver/45"
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      }
    >
      <RouteLink
        to="/dashboard/services"
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        <span>Back to services</span>
      </RouteLink>

      {/* Sub-route navigation tabs — wraps cleanly with zero clipped tabs or scrollbar */}
      <nav
        aria-label="Server management sections"
        className="mb-6 flex flex-wrap gap-1 rounded-2xl border border-border bg-card p-1.5"
      >
        {TABS.map((t) => {
          const Icon = t.icon
          const isActive = activeTab === t.id
          return (
            <RouteLink
              key={t.id}
              to={`${basePath}${t.suffix}`}
              className={`inline-flex min-h-9 shrink-0 items-center gap-2 rounded-xl border px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                isActive
                  ? "border-silver/45 bg-accent text-foreground"
                  : "border-transparent text-muted-foreground hover:bg-surface-subtle hover:text-foreground"
              }`}
            >
              <Icon className="size-3.5" aria-hidden="true" />
              <span>{t.label}</span>
            </RouteLink>
          )
        })}
      </nav>

      {feedback && (
        <div
          role="status"
          className={`mb-5 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
            feedback.kind === "ok"
              ? "border-success/35 bg-success/10 text-success"
              : "border-destructive/35 bg-destructive/10 text-destructive"
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} aria-label="Dismiss notice">
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {loading ? (
        <div className="space-y-4">
          <div className="h-32 animate-pulse rounded-2xl border border-border bg-card" />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-28 animate-pulse rounded-2xl border border-border bg-card" />
            ))}
          </div>
        </div>
      ) : error || !service ? (
        <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-6 text-sm text-foreground">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="size-5 text-destructive" aria-hidden="true" />
            <p>{error ?? "Service not found."}</p>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Suspension warning banner */}
          {service.suspensionReasonType !== "none" && (
            <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-foreground">
              <p className="font-semibold text-destructive">
                Server suspended ({labelForStatus(service.suspensionReasonType)})
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {service.suspensionReasonType === "abuse" || service.suspensionReasonType === "owner_restriction"
                  ? "This restriction requires Owner review. Paying an invoice will not automatically reactivate this server."
                  : service.suspensionReasonType === "hourly_expired"
                    ? "Your Hourly Lab session reached its purchased end time and was paused."
                    : "Resolve the outstanding billing balance to restore access."}
              </p>
            </div>
          )}

          {/* OVERVIEW */}
          {activeTab === "overview" && (
            <>
              <div className="rounded-2xl border border-border bg-card p-6">
                <div className="flex flex-col gap-4 border-b border-border pb-5 lg:flex-row lg:items-start lg:justify-between">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${statusBadgeClass(service.runtimeStatus)}`}>
                        Runtime: {labelForStatus(service.runtimeStatus)}
                      </span>
                      <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${statusBadgeClass(service.billingStatus)}`}>
                        Billing: {labelForStatus(service.billingStatus)}
                      </span>
                      <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${statusBadgeClass(service.provisioningStatus)}`}>
                        Provisioning: {labelForStatus(service.provisioningStatus)}
                      </span>
                    </div>
                    <h2 className="text-xl font-semibold text-foreground">{service.name}</h2>
                    {service.connectionAddress ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="rounded-lg border border-border bg-surface-subtle px-2.5 py-1 font-mono text-xs text-foreground">
                          {service.connectionAddress}
                        </code>
                        <button
                          type="button"
                          onClick={() => void handleCopyAddress()}
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-border bg-background px-2 text-[11px] font-medium text-foreground hover:border-silver/45"
                        >
                          {copiedAddr ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
                          <span>{copiedAddr ? "Copied" : "Copy"}</span>
                        </button>
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">Connection address assigned after provisioning.</p>
                    )}
                  </div>

                  {/* Quick power controls */}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={!service.identifier || service.suspensionReasonType !== "none" || Boolean(busyAction)}
                      onClick={() => void sendPower("start")}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-success/15 px-3 text-xs font-semibold text-success border border-success/35 disabled:opacity-45"
                    >
                      <Play className="size-3.5" aria-hidden="true" />
                      <span>Start</span>
                    </button>
                    <button
                      type="button"
                      disabled={!service.identifier || Boolean(busyAction)}
                      onClick={() => void sendPower("restart")}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-warning/35 bg-warning/10 px-3 text-xs font-semibold text-warning disabled:opacity-45"
                    >
                      <RotateCcw className="size-3.5" aria-hidden="true" />
                      <span>Restart</span>
                    </button>
                    <button
                      type="button"
                      disabled={!service.identifier || Boolean(busyAction)}
                      onClick={() => void sendPower("stop")}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-background px-3 text-xs font-semibold text-foreground disabled:opacity-45"
                    >
                      <Square className="size-3.5" aria-hidden="true" />
                      <span>Stop</span>
                    </button>
                    <button
                      type="button"
                      disabled={!service.identifier || Boolean(busyAction)}
                      onClick={() => void sendPower("kill")}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-destructive/35 bg-destructive/10 px-3 text-xs font-semibold text-destructive disabled:opacity-45"
                    >
                      <Power className="size-3.5" aria-hidden="true" />
                      <span>Force stop</span>
                    </button>
                  </div>
                </div>

                <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <dt className="text-xs text-muted-foreground">Software & version</dt>
                    <dd className="mt-1 font-medium text-foreground">
                      {service.softwareName ? `${service.softwareName}${service.softwareVersion ? ` ${service.softwareVersion}` : ""}` : "Not assigned"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Location & node</dt>
                    <dd className="mt-1 font-medium text-foreground">
                      {service.location}
                      {service.nodeId ? ` · Node #${service.nodeId}` : ""}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Next renewal / expiry</dt>
                    <dd className="mt-1 font-medium text-foreground">
                      {service.expiresAt
                        ? `${formatDate(service.expiresAt)} (${formatCountdown(service.expiresAt)})`
                        : service.renewalAt
                          ? `${formatDate(service.renewalAt)} (${formatCountdown(service.renewalAt)})`
                          : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Auto-renew & uptime</dt>
                    <dd className="mt-1 font-medium text-foreground">
                      {service.autoRenewEnabled ? "Enabled" : "Manual"} · {live ? formatUptime(live.uptimeMs) : "—"}
                    </dd>
                  </div>
                </dl>
              </div>

              {/* Live metrics (real telemetry only) */}
              <div className="rounded-2xl border border-border bg-card p-6">
                <div className="mb-4 flex items-center justify-between gap-3">
                  <h3 className="text-sm font-semibold text-foreground">Live resource consumption</h3>
                  <span className="text-[11px] text-muted-foreground">
                    {live ? "Live Pterodactyl telemetry (10s interval)" : "Telemetry unavailable"}
                  </span>
                </div>
                {liveUnavailable && !live ? (
                  <p className="rounded-xl border border-border bg-surface-subtle p-4 text-xs text-muted-foreground">
                    {liveUnavailable}
                  </p>
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <Sparkline
                      label="CPU"
                      value={live ? live.cpuAbsolute.toFixed(1) : "—"}
                      unit="%"
                      points={samples.map((s) => s.cpu)}
                      maxHint={Number(service.specs?.cpu ?? 100)}
                    />
                    <Sparkline
                      label="Memory"
                      value={live ? formatBytes(live.memoryBytes) : "—"}
                      points={samples.map((s) => s.memMb)}
                      maxHint={Number(service.specs?.memoryMb ?? (service.specs?.ramGb ? Number(service.specs.ramGb) * 1024 : 1024))}
                    />
                    <Sparkline
                      label="Disk"
                      value={live ? formatBytes(live.diskBytes) : "—"}
                      points={samples.map((s) => s.diskMb)}
                      maxHint={Number(service.specs?.diskMb ?? 10240)}
                    />
                    <Sparkline
                      label="Network RX"
                      value={live ? formatBytes(live.networkRxBytes) : "—"}
                      points={samples.map((s) => s.rxMb)}
                    />
                  </div>
                )}
              </div>

              {/* Purchased resource limits & outstanding invoices */}
              <div className="grid gap-6 lg:grid-cols-2">
                <div className="rounded-2xl border border-border bg-card p-6">
                  <h3 className="text-sm font-semibold text-foreground">Purchased resource limits</h3>
                  {(() => {
                    const raw = service.specs ?? {}
                    const hiddenKeys = new Set([
                      "overrides",
                      "customMode",
                      "createdByOwner",
                      "complimentary",
                      "eggId",
                      "nestId",
                      "nodeId",
                      "reason",
                    ])
                    const formatSpec = (k: string, v: unknown): [string, string] | null => {
                      if (v == null || v === "" || hiddenKeys.has(k)) return null
                      if (typeof v === "object") return null
                      if (k === "memoryMb") return ["RAM", `${Math.round(Number(v) / 1024 * 10) / 10} GB`]
                      if (k === "diskMb") return ["Storage", `${Math.round(Number(v) / 1024 * 10) / 10} GB NVMe`]
                      if (k === "cpuPercent") return ["CPU", `${Number(v)}%`]
                      if (k === "ramGb") return ["RAM", `${Number(v)} GB`]
                      if (k === "storageGb") return ["Storage", `${Number(v)} GB NVMe`]
                      if (k === "backups") return ["Backups", `${Number(v)}`]
                      if (k === "databases") return ["Databases", `${Number(v)}`]
                      if (k === "ports") return ["Ports", `${Number(v)}`]
                      if (k === "billingCycle") return ["Billing cycle", String(v)]
                      if (k === "serviceType") return ["Service type", String(v).replace(/_/g, " ")]
                      if (k === "eggName") return ["Software", String(v)]
                      return [k.replace(/([A-Z])/g, " $1").replace(/_/g, " ").trim(), String(v)]
                    }
                    const items = Object.entries(raw)
                      .map(([k, v]) => formatSpec(k, v))
                      .filter((x): x is [string, string] => x !== null)
                    if (items.length === 0) {
                      return <p className="mt-3 text-xs text-muted-foreground">No resource specs recorded for this service.</p>
                    }
                    return (
                      <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
                        {items.map(([label, val]) => (
                          <div key={label} className="rounded-xl border border-border bg-surface-subtle p-3">
                            <dt className="capitalize text-muted-foreground">{label}</dt>
                            <dd className="mt-1 font-mono font-medium text-foreground">{val}</dd>
                          </div>
                        ))}
                      </dl>
                    )
                  })()}
                </div>

                <div className="rounded-2xl border border-border bg-card p-6">
                  <h3 className="text-sm font-semibold text-foreground">Outstanding invoices</h3>
                  {openInvoices.length === 0 ? (
                    <p className="mt-3 text-xs text-muted-foreground">No unpaid invoices for this server.</p>
                  ) : (
                    <ul className="mt-3 space-y-2.5">
                      {openInvoices.map((inv) => (
                        <li
                          key={inv.id}
                          className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-subtle p-3 text-xs"
                        >
                          <div>
                            <p className="font-mono font-semibold text-foreground">{inv.invoice_number}</p>
                            <p className="text-muted-foreground">Due {formatDate(inv.due_at)}</p>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="font-semibold text-foreground">{formatInrPaise(inv.amount_due_paise)}</span>
                            <RouteLink
                              to={`/invoices/${encodeURIComponent(inv.id)}`}
                              className="rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground"
                            >
                              Pay
                            </RouteLink>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </>
          )}

          {/* CONSOLE */}
          {activeTab === "console" && (
            <div className="rounded-2xl border border-border bg-card p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-foreground">Live console</h2>
                  <p className="text-xs text-muted-foreground">
                    Stream status:{" "}
                    <span className="font-medium text-foreground capitalize">
                      {wsState === "reconnecting" ? `Reconnecting (${wsAttempt}/5)…` : wsState}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setConsoleLines([])}
                  className="h-8 rounded-lg border border-border bg-background px-3 text-xs font-medium text-foreground"
                >
                  Clear output
                </button>
              </div>

              {(!service.identifier || wsState === "unavailable") && (
                <div className="mb-4 rounded-xl border border-warning/35 bg-warning/10 p-3.5 text-xs text-warning">
                  {wsError ||
                    (!service.identifier
                      ? "Server is not linked to Pterodactyl yet."
                      : "Live WebSocket stream is unavailable.")}
                </div>
              )}

              <div
                aria-label="Console output"
                className="h-80 overflow-y-auto rounded-xl border border-border bg-background p-4 font-mono text-xs leading-relaxed text-foreground sm:h-96"
              >
                {consoleLines.length === 0 ? (
                  <p className="text-muted-foreground">No console output received yet.</p>
                ) : (
                  consoleLines.map((line, i) => (
                    <div key={i} className="whitespace-pre-wrap break-words">
                      {line}
                    </div>
                  ))
                )}
                <div ref={logEndRef} />
              </div>

              <form onSubmit={(e) => void sendCommand(e)} className="mt-4 flex gap-2">
                <label htmlFor="hb-console-cmd" className="sr-only">
                  Server console command
                </label>
                <input
                  id="hb-console-cmd"
                  type="text"
                  value={command}
                  onChange={(e) => setCommand(e.target.value)}
                  disabled={!service.identifier || busyAction === "cmd"}
                  placeholder="Enter a server command…"
                  className="h-10 flex-1 rounded-xl border border-border bg-background px-3.5 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-silver focus:outline-none disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={!service.identifier || !command.trim() || busyAction === "cmd"}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-50"
                >
                  <Send className="size-3.5" aria-hidden="true" />
                  <span>Send</span>
                </button>
              </form>
            </div>
          )}

          {/* BACKUPS */}
          {activeTab === "backups" && (
            <div className="rounded-2xl border border-border bg-card p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
                <div>
                  <h2 className="text-base font-semibold text-foreground">Backups</h2>
                  <p className="text-xs text-muted-foreground">
                    Plan allowance: {backups?.items.length ?? 0} / {backups?.limit ?? Number(service.specs?.backups ?? 0)}
                  </p>
                </div>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault()
                    setBusyAction("backup-create")
                    const r = await apiJson(`/api/services/${encodeURIComponent(serviceId)}/backups`, {
                      method: "POST",
                      body: JSON.stringify(newBackupName.trim() ? { name: newBackupName.trim() } : {}),
                    })
                    setBusyAction(null)
                    if (r.ok) {
                      setNewBackupName("")
                      setFeedback({ kind: "ok", text: "Backup creation started." })
                      void loadTabData(1)
                    } else {
                      setFeedback({ kind: "err", text: errMsg(r, "Could not create backup.") })
                    }
                  }}
                  className="flex flex-wrap gap-2"
                >
                  <input
                    type="text"
                    value={newBackupName}
                    onChange={(e) => setNewBackupName(e.target.value)}
                    placeholder="Backup label (optional)"
                    className="h-9 rounded-xl border border-border bg-background px-3 text-xs text-foreground"
                  />
                  <button
                    type="submit"
                    disabled={!backups?.configured || busyAction === "backup-create"}
                    className="h-9 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
                  >
                    Create backup
                  </button>
                </form>
              </div>
              {!backups?.configured ? (
                <p className="mt-4 text-xs text-muted-foreground">
                  Backups appear once this server is linked to Pterodactyl with a configured client key.
                </p>
              ) : backups.items.length === 0 ? (
                <p className="mt-4 text-xs text-muted-foreground">No backups yet.</p>
              ) : (
                <ul className="mt-4 space-y-2.5">
                  {backups.items.map((b) => (
                    <li key={b.uuid} className="flex flex-col gap-3 rounded-xl border border-border bg-surface-subtle p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="text-sm font-medium text-foreground">{b.name || b.uuid}</p>
                        <p className="text-xs text-muted-foreground">
                          {formatBytes(b.bytes)} · {formatDate(b.created_at)} · {b.is_successful ? "Completed" : "In progress / failed"}
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            const r = await apiJson<{ url: string }>(`/api/services/${encodeURIComponent(serviceId)}/backups/${encodeURIComponent(b.uuid)}/download`)
                            if (r.ok && r.data.url) window.open(r.data.url, "_blank", "noopener,noreferrer")
                            else setFeedback({ kind: "err", text: errMsg(r, "Download unavailable.") })
                          }}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-3 text-xs font-medium text-foreground"
                        >
                          <Download className="size-3.5" aria-hidden="true" />
                          <span>Download</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRestoreTruncate(false)
                            setRestoreTarget(b)
                          }}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-warning/35 bg-warning/10 px-3 text-xs font-medium text-warning"
                        >
                          <RotateCcw className="size-3.5" aria-hidden="true" />
                          <span>Restore</span>
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* DATABASES */}
          {activeTab === "databases" && (
            <div className="rounded-2xl border border-border bg-card p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
                <div>
                  <h2 className="text-base font-semibold text-foreground">Databases</h2>
                  <p className="text-xs text-muted-foreground">
                    Plan allowance: {databases?.items.length ?? 0} / {databases?.limit ?? Number(service.specs?.databases ?? 0)}
                  </p>
                </div>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault()
                    if (!newDbName.trim()) return
                    setBusyAction("db-create")
                    const r = await apiJson(`/api/services/${encodeURIComponent(serviceId)}/databases`, {
                      method: "POST",
                      body: JSON.stringify({ database: newDbName.trim() }),
                    })
                    setBusyAction(null)
                    if (r.ok) {
                      setNewDbName("")
                      setFeedback({ kind: "ok", text: "Database created." })
                      void loadTabData(1)
                    } else {
                      setFeedback({ kind: "err", text: errMsg(r, "Could not create database.") })
                    }
                  }}
                  className="flex flex-wrap gap-2"
                >
                  <input
                    type="text"
                    value={newDbName}
                    onChange={(e) => setNewDbName(e.target.value)}
                    placeholder="db_name"
                    className="h-9 rounded-xl border border-border bg-background px-3 font-mono text-xs text-foreground"
                  />
                  <button
                    type="submit"
                    disabled={!databases?.configured || busyAction === "db-create"}
                    className="h-9 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
                  >
                    Create database
                  </button>
                </form>
              </div>
              {!databases?.configured ? (
                <p className="mt-4 text-xs text-muted-foreground">
                  Databases appear once this server is linked to Pterodactyl with a configured client key.
                </p>
              ) : databases.items.length === 0 ? (
                <p className="mt-4 text-xs text-muted-foreground">No databases created yet.</p>
              ) : (
                <ul className="mt-4 space-y-2.5">
                  {databases.items.map((db) => (
                    <li key={db.id} className="flex flex-col gap-3 rounded-xl border border-border bg-surface-subtle p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="space-y-0.5 text-xs">
                        <p className="font-mono text-sm font-semibold text-foreground">{db.name}</p>
                        <p className="text-muted-foreground">
                          Host: {db.host?.address}:{db.host?.port} · User: {db.username} · Remote: {db.connections_from}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setDeleteDbTarget(db)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-destructive/35 bg-destructive/10 px-3 text-xs font-medium text-destructive"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                        <span>Delete</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* NETWORK */}
          {activeTab === "network" && (
            <div className="rounded-2xl border border-border bg-card p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
                <div>
                  <h2 className="text-base font-semibold text-foreground">Network & ports</h2>
                  <p className="text-xs text-muted-foreground">
                    Primary address: <span className="font-mono text-foreground">{network?.connectionAddress || "Not assigned"}</span>
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!network?.configured || busyAction === "alloc-add"}
                  onClick={async () => {
                    setBusyAction("alloc-add")
                    const r = await apiJson(`/api/services/${encodeURIComponent(serviceId)}/network`, { method: "POST" })
                    setBusyAction(null)
                    setFeedback(r.ok ? { kind: "ok", text: "Additional port allocation created." } : { kind: "err", text: errMsg(r, "Could not add port.") })
                    if (r.ok) void loadTabData(1)
                  }}
                  className="h-9 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
                >
                  Add port
                </button>
              </div>
              {!network?.configured ? (
                <p className="mt-4 text-xs text-muted-foreground">
                  Port management requires a live Pterodactyl connection.
                </p>
              ) : network.items.length === 0 ? (
                <p className="mt-4 text-xs text-muted-foreground">No allocations returned.</p>
              ) : (
                <ul className="mt-4 space-y-2.5">
                  {network.items.map((a) => (
                    <li key={a.id} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-subtle p-4 text-xs">
                      <span className="font-mono text-sm text-foreground">
                        {a.ip_alias || a.ip}:{a.port}
                      </span>
                      <span className={`rounded-full border px-2 py-0.5 text-[11px] ${a.is_default ? "border-success/35 bg-success/10 text-success" : "border-border text-muted-foreground"}`}>
                        {a.is_default ? "Primary" : "Additional"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* SUBUSERS */}
          {activeTab === "subusers" && (
            <div className="space-y-6 rounded-2xl border border-border bg-card p-6">
              <div>
                <h2 className="text-base font-semibold text-foreground">Subusers</h2>
                <p className="text-xs text-muted-foreground">Invite teammates with scoped panel permissions.</p>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault()
                  if (!inviteEmail.trim() || invitePerms.length === 0) return
                  setBusyAction("sub-invite")
                  const r = await apiJson(`/api/services/${encodeURIComponent(serviceId)}/subusers`, {
                    method: "POST",
                    body: JSON.stringify({ email: inviteEmail.trim(), permissions: invitePerms }),
                  })
                  setBusyAction(null)
                  if (r.ok) {
                    setInviteEmail("")
                    setFeedback({ kind: "ok", text: "Subuser invitation sent." })
                    void loadTabData(1)
                  } else {
                    setFeedback({ kind: "err", text: errMsg(r, "Could not invite subuser.") })
                  }
                }}
                className="space-y-3 rounded-xl border border-border bg-surface-subtle p-4"
              >
                <div className="flex flex-wrap gap-2">
                  <input
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="teammate@example.com"
                    className="h-9 flex-1 rounded-xl border border-border bg-background px-3 text-xs text-foreground"
                  />
                  <button
                    type="submit"
                    disabled={!subusers?.configured || busyAction === "sub-invite"}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
                  >
                    <UserPlus className="size-3.5" aria-hidden="true" />
                    <span>Invite</span>
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {SUBUSER_PERMISSIONS.map((perm) => {
                    const checked = invitePerms.includes(perm)
                    return (
                      <label key={perm} className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1 text-[11px] font-mono text-foreground">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setInvitePerms((prev) =>
                              checked ? prev.filter((p) => p !== perm) : [...prev, perm]
                            )
                          }
                        />
                        {perm}
                      </label>
                    )
                  })}
                </div>
              </form>

              {!subusers?.configured ? (
                <p className="text-xs text-muted-foreground">Subuser management requires a live Pterodactyl connection.</p>
              ) : subusers.items.length === 0 ? (
                <p className="text-xs text-muted-foreground">No subusers invited yet.</p>
              ) : (
                <ul className="space-y-2.5">
                  {subusers.items.map((su) => (
                    <li key={su.uuid} className="flex flex-col gap-3 rounded-xl border border-border bg-surface-subtle p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="text-xs">
                        <p className="text-sm font-medium text-foreground">{su.email}</p>
                        <p className="text-muted-foreground">
                          {su.username} · {su.permissions.length} permission(s) · 2FA {su["2fa_enabled"] ? "on" : "off"}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          const r = await apiJson(`/api/services/${encodeURIComponent(serviceId)}/subusers/${encodeURIComponent(su.uuid)}`, { method: "DELETE" })
                          setFeedback(r.ok ? { kind: "ok", text: "Subuser removed." } : { kind: "err", text: errMsg(r, "Removal failed.") })
                          if (r.ok) void loadTabData(1)
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-destructive/35 bg-destructive/10 px-3 text-xs font-medium text-destructive"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                        <span>Remove</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* SETTINGS */}
          {activeTab === "settings" && (
            <div className="space-y-6">
              <div className="grid gap-6 lg:grid-cols-2">
                <form
                  onSubmit={async (e) => {
                    e.preventDefault()
                    setBusyAction("rename")
                    const r = await apiJson(`/api/services/${encodeURIComponent(serviceId)}/settings`, {
                      method: "PATCH",
                      body: JSON.stringify({ name: renameValue.trim() }),
                    })
                    setBusyAction(null)
                    setFeedback(r.ok ? { kind: "ok", text: "Server name updated." } : { kind: "err", text: errMsg(r, "Update failed.") })
                    if (r.ok) void loadOverview()
                  }}
                  className="rounded-2xl border border-border bg-card p-6"
                >
                  <h2 className="text-base font-semibold text-foreground">Rename server</h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Software: {service.softwareName || "Unassigned"} {service.softwareVersion || ""}
                  </p>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    className="mt-3 h-10 w-full rounded-xl border border-border bg-background px-3.5 text-sm text-foreground"
                  />
                  <button
                    type="submit"
                    disabled={busyAction === "rename"}
                    className="mt-3 h-9 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground"
                  >
                    Save name
                  </button>
                </form>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault()
                    if (!startupKey.trim()) return
                    setBusyAction("startup")
                    const r = await apiJson(`/api/services/${encodeURIComponent(serviceId)}/settings`, {
                      method: "PATCH",
                      body: JSON.stringify({ startupKey: startupKey.trim(), startupValue }),
                    })
                    setBusyAction(null)
                    setFeedback(r.ok ? { kind: "ok", text: "Startup variable updated." } : { kind: "err", text: errMsg(r, "Update failed.") })
                  }}
                  className="rounded-2xl border border-border bg-card p-6"
                >
                  <h2 className="text-base font-semibold text-foreground">Startup variable</h2>
                  <div className="mt-3 space-y-2">
                    <input
                      type="text"
                      value={startupKey}
                      onChange={(e) => setStartupKey(e.target.value)}
                      placeholder="SERVER_JARFILE"
                      className="h-9 w-full rounded-xl border border-border bg-background px-3 font-mono text-xs text-foreground"
                    />
                    <input
                      type="text"
                      value={startupValue}
                      onChange={(e) => setStartupValue(e.target.value)}
                      placeholder="server.jar"
                      className="h-9 w-full rounded-xl border border-border bg-background px-3 font-mono text-xs text-foreground"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!service.identifier || busyAction === "startup"}
                    className="mt-3 h-9 rounded-xl border border-border bg-background px-4 text-xs font-semibold text-foreground disabled:opacity-50"
                  >
                    Update variable
                  </button>
                </form>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault()
                  setBusyAction("migrate")
                  const r = await apiJson(`/api/services/${encodeURIComponent(serviceId)}/migrations`, {
                    method: "POST",
                    body: JSON.stringify({ toLocation: migrationLoc, reason: migrationReason }),
                  })
                  setBusyAction(null)
                  if (r.ok) {
                    setMigrationReason("")
                    setFeedback({ kind: "ok", text: "Location migration request submitted for Owner review." })
                  } else {
                    setFeedback({ kind: "err", text: errMsg(r, "Migration request failed.") })
                  }
                }}
                className="rounded-2xl border border-border bg-card p-6"
              >
                <h2 className="text-base font-semibold text-foreground">Request location migration</h2>
                <p className="mt-1 text-xs text-muted-foreground">Current location: {service.location}</p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <select
                    value={migrationLoc}
                    onChange={(e) => setMigrationLoc(e.target.value as "Delhi" | "Mumbai" | "Noida")}
                    className="h-10 rounded-xl border border-border bg-background px-3 text-sm text-foreground"
                  >
                    {(["Delhi", "Mumbai", "Noida"] as const).filter((l) => l !== service.location).map((loc) => (
                      <option key={loc} value={loc}>{loc}</option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={migrationReason}
                    onChange={(e) => setMigrationReason(e.target.value)}
                    placeholder="Reason (optional)"
                    className="h-10 rounded-xl border border-border bg-background px-3 text-sm text-foreground"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busyAction === "migrate"}
                  className="mt-3 h-9 rounded-xl border border-border bg-background px-4 text-xs font-semibold text-foreground"
                >
                  Submit request
                </button>
              </form>

              {/* Danger zone */}
              <div className="rounded-2xl border border-destructive/40 bg-destructive/5 p-6">
                <h2 className="text-base font-semibold text-destructive">Danger zone — Reinstall server</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Reinstalling overwrites server startup files and may delete existing worlds, plugins, or configuration data. Requires recent authentication.
                </p>
                <button
                  type="button"
                  disabled={!service.identifier}
                  onClick={() => {
                    setReinstallAck(false)
                    setReinstallOpen(true)
                  }}
                  className="mt-4 h-9 rounded-xl border border-destructive/45 bg-destructive/10 px-4 text-xs font-semibold text-destructive disabled:opacity-45"
                >
                  Reinstall server
                </button>
              </div>
            </div>
          )}

          {/* BILLING */}
          {activeTab === "billing" && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-border bg-card p-6">
                <h2 className="text-base font-semibold text-foreground">Change plan or billing cycle</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Upgrades calculate prorated INR charges on the server and apply only after verified payment. Downgrades are scheduled for your next billing cycle.
                </p>
                <div className="mt-4 grid gap-3 sm:grid-cols-3">
                  <select
                    value={targetPlanId}
                    onChange={(e) => setTargetPlanId(e.target.value)}
                    className="h-10 rounded-xl border border-border bg-background px-3 text-xs text-foreground"
                  >
                    {catalogPlans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.ramGb} GB)
                      </option>
                    ))}
                  </select>
                  <select
                    value={targetCycle}
                    onChange={(e) => setTargetCycle(e.target.value as "weekly" | "monthly" | "yearly")}
                    className="h-10 rounded-xl border border-border bg-background px-3 text-xs text-foreground"
                  >
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                    <option value="yearly">Yearly</option>
                  </select>
                  <button
                    type="button"
                    disabled={!targetPlanId || busyAction === "plan-change"}
                    onClick={async () => {
                      setBusyAction("plan-change")
                      const r = await apiJson<{ proratedPaise?: number; planChange?: { kind: string } }>(
                        `/api/services/${encodeURIComponent(serviceId)}/plan-change`,
                        {
                          method: "POST",
                          body: JSON.stringify({ toPlanId: targetPlanId, cycle: targetCycle }),
                        }
                      )
                      setBusyAction(null)
                      if (r.ok) {
                        setFeedback({
                          kind: "ok",
                          text:
                            r.data.planChange?.kind === "upgrade"
                              ? `Upgrade queued (${formatInrPaise(r.data.proratedPaise)} prorated). Applies after verified payment.`
                              : "Downgrade scheduled for next billing cycle.",
                        })
                        void loadTabData(1)
                      } else {
                        setFeedback({ kind: "err", text: errMsg(r, "Plan change failed.") })
                      }
                    }}
                    className="h-10 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-50"
                  >
                    Request plan change
                  </button>
                </div>
                {service.scheduledDowngradePlanId && (
                  <p className="mt-3 text-xs text-warning">
                    Scheduled downgrade to <span className="font-mono">{service.scheduledDowngradePlanId}</span> at next renewal.
                  </p>
                )}
              </div>

              <div className="rounded-2xl border border-border bg-card p-6">
                <h3 className="text-sm font-semibold text-foreground">Service invoices</h3>
                {!billingData || billingData.invoices.length === 0 ? (
                  <p className="mt-3 text-xs text-muted-foreground">No invoices linked to this server.</p>
                ) : (
                  <ul className="mt-3 space-y-2.5">
                    {billingData.invoices.map((inv) => (
                      <li key={inv.id} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-subtle p-3 text-xs">
                        <div>
                          <RouteLink to={`/invoices/${encodeURIComponent(inv.id)}`} className="font-mono font-semibold text-foreground hover:underline">
                            {inv.invoice_number}
                          </RouteLink>
                          <p className="text-muted-foreground">{formatDate(inv.created_at)}</p>
                        </div>
                        <div className="flex items-center gap-2.5">
                          <span className={`rounded-full border px-2 py-0.5 text-[11px] ${statusBadgeClass(inv.status)}`}>
                            {inv.status_label || labelForStatus(inv.status)}
                          </span>
                          <span className="font-semibold text-foreground">{formatInrPaise(inv.amount_due_paise)}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-2xl border border-destructive/40 bg-destructive/5 p-6">
                <h3 className="text-sm font-semibold text-destructive">Cancel service</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  {service.scheduledCancelAt
                    ? `Cancellation is already scheduled for ${formatDate(service.scheduledCancelAt)}.`
                    : "Schedule cancellation for the end of your current term and turn off auto-renew. Requires recent authentication."}
                </p>
                {!service.scheduledCancelAt && (
                  <button
                    type="button"
                    onClick={() => setCancelOpen(true)}
                    className="mt-3 h-9 rounded-xl border border-destructive/45 bg-destructive/10 px-4 text-xs font-semibold text-destructive"
                  >
                    Schedule cancellation
                  </button>
                )}
              </div>
            </div>
          )}

          {(activeTab === "upgrade" || activeTab === "downgrade" || activeTab === "addons" || activeTab === "migration" || activeTab === "history") && (
            <ServerModificationTab serviceId={serviceId} mode={activeTab} onChanged={() => void loadOverview()} />
          )}

          {/* ACTIVITY */}
          {activeTab === "activity" && (
            <div className="rounded-2xl border border-border bg-card p-6">
              <h2 className="text-base font-semibold text-foreground">Service activity</h2>
              {!activity || activity.items.length === 0 ? (
                <p className="mt-4 text-xs text-muted-foreground">No recorded activity yet.</p>
              ) : (
                <>
                  <ul className="mt-4 divide-y divide-border">
                    {activity.items.map((item) => (
                      <li key={item.id} className="flex flex-col gap-1 py-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <span className="font-mono text-[11px] text-silver">{item.action}</span>
                          <p className="mt-0.5 text-sm text-foreground">{item.summary}</p>
                        </div>
                        <span className="shrink-0 text-muted-foreground">{formatDate(item.created_at)}</span>
                      </li>
                    ))}
                  </ul>
                  {activity.total > 20 && (
                    <div className="mt-4 flex items-center justify-between text-xs">
                      <button
                        type="button"
                        disabled={activity.page <= 1}
                        onClick={() => void loadTabData(activity.page - 1)}
                        className="h-8 rounded-lg border border-border bg-background px-3 disabled:opacity-45"
                      >
                        Previous
                      </button>
                      <span className="text-muted-foreground">
                        Page {activity.page} · {activity.total} events
                      </span>
                      <button
                        type="button"
                        disabled={activity.page * 20 >= activity.total}
                        onClick={() => void loadTabData(activity.page + 1)}
                        className="h-8 rounded-lg border border-border bg-background px-3 disabled:opacity-45"
                      >
                        Next
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Restore Backup Dialog */}
      <ConfirmDialog
        open={Boolean(restoreTarget)}
        title="Restore backup"
        description={`Restoring "${restoreTarget?.name || ""}" may overwrite current server files. This action requires recent authentication.`}
        confirmLabel="Restore backup"
        danger
        busy={busyAction === "restore"}
        onClose={() => setRestoreTarget(null)}
        onConfirm={async () => {
          if (!restoreTarget) return
          setBusyAction("restore")
          const r = await apiJson(
            `/api/services/${encodeURIComponent(serviceId)}/backups/${encodeURIComponent(restoreTarget.uuid)}/restore`,
            { method: "POST", body: JSON.stringify({ confirm: true, truncate: restoreTruncate }) }
          )
          setBusyAction(null)
          setRestoreTarget(null)
          setFeedback(r.ok ? { kind: "ok", text: "Backup restore initiated." } : { kind: "err", text: errMsg(r, "Restore failed.") })
        }}
      >
        <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
          <input
            type="checkbox"
            checked={restoreTruncate}
            onChange={(e) => setRestoreTruncate(e.target.checked)}
          />
          Delete existing files before restoring (full clean restore)
        </label>
      </ConfirmDialog>

      {/* Delete Database Dialog */}
      <ConfirmDialog
        open={Boolean(deleteDbTarget)}
        title="Delete database"
        description={`Permanently delete "${deleteDbTarget?.name || ""}" and all tables inside it? This cannot be undone.`}
        confirmLabel="Delete database"
        danger
        busy={busyAction === "db-del"}
        onClose={() => setDeleteDbTarget(null)}
        onConfirm={async () => {
          if (!deleteDbTarget) return
          setBusyAction("db-del")
          const r = await apiJson(
            `/api/services/${encodeURIComponent(serviceId)}/databases/${encodeURIComponent(deleteDbTarget.id)}`,
            { method: "DELETE" }
          )
          setBusyAction(null)
          setDeleteDbTarget(null)
          setFeedback(r.ok ? { kind: "ok", text: "Database deleted." } : { kind: "err", text: errMsg(r, "Delete failed.") })
          if (r.ok) void loadTabData(1)
        }}
      />

      {/* Reinstall Dialog */}
      <ConfirmDialog
        open={reinstallOpen}
        title="Reinstall server"
        description="Reinstalling replaces server startup files and can cause permanent data loss. Back up your files before continuing."
        confirmLabel="Confirm reinstall"
        danger
        busy={busyAction === "reinstall"}
        onClose={() => setReinstallOpen(false)}
        onConfirm={async () => {
          if (!reinstallAck) {
            setFeedback({ kind: "err", text: "Check the confirmation box to proceed with reinstall." })
            return
          }
          setBusyAction("reinstall")
          const r = await apiJson(`/api/services/${encodeURIComponent(serviceId)}/reinstall`, {
            method: "POST",
            body: JSON.stringify({ confirm: true }),
          })
          setBusyAction(null)
          setReinstallOpen(false)
          setFeedback(r.ok ? { kind: "ok", text: "Reinstallation started." } : { kind: "err", text: errMsg(r, "Reinstall failed.") })
          if (r.ok) void loadOverview()
        }}
      >
        <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
          <input
            type="checkbox"
            checked={reinstallAck}
            onChange={(e) => setReinstallAck(e.target.checked)}
          />
          I understand this may erase existing server data.
        </label>
      </ConfirmDialog>

      {/* Cancel Service Dialog */}
      <ConfirmDialog
        open={cancelOpen}
        title="Schedule cancellation"
        description="Auto-renew will be disabled and this service will be scheduled to stop at the end of your current term."
        confirmLabel="Schedule cancellation"
        danger
        busy={busyAction === "cancel"}
        onClose={() => setCancelOpen(false)}
        onConfirm={async () => {
          setBusyAction("cancel")
          const r = await apiJson(`/api/services/${encodeURIComponent(serviceId)}/cancel`, { method: "POST" })
          setBusyAction(null)
          setCancelOpen(false)
          setFeedback(r.ok ? { kind: "ok", text: "Cancellation scheduled." } : { kind: "err", text: errMsg(r, "Cancellation failed.") })
          if (r.ok) void loadOverview()
        }}
      />
    </DashboardShell>
  )
}
