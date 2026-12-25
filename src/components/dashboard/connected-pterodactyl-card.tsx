import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  RefreshCw,
  Server,
  ShieldAlert,
  Sparkles,
} from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { openPterodactylSso } from "../../lib/pterodactyl-sso"

interface PteroAccountPayload {
  linked: boolean
  account: {
    id: string
    pterodactyl_user_id: number
    pterodactyl_username: string
    pterodactyl_email: string
    linked_via: string
    last_synced_at: string | null
    sync_status: string
    sync_error: string | null
  } | null
  servers: Array<{
    id: string
    service_name: string
    pterodactyl_server_identifier: string | null
    location: string
    connection_address: string | null
    billing_status: string
    claimed_unbilled: boolean
  }>
  requests: Array<{
    id: string
    server_identifier: string | null
    notes: string
    status: string
    review_reason: string | null
    created_at: string
  }>
  panelUrl: string
  linkGuideUrl: string
  resetPasswordUrl: string
}

function fmtTime(val: string | null): string {
  if (!val) return "Never"
  try {
    return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(val))
  } catch {
    return val
  }
}

export function ConnectedPterodactylCard({ onSynced }: { onSynced?: () => void }) {
  const [data, setData] = React.useState<PteroAccountPayload | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [busy, setBusy] = React.useState<string | null>(null)
  const [notice, setNotice] = React.useState<{ text: string; err?: boolean } | null>(null)
  const [showLink, setShowLink] = React.useState(false)
  const [showImport, setShowImport] = React.useState(false)
  const [showPasswordForm, setShowPasswordForm] = React.useState(false)
  const [panelPassword, setPanelPassword] = React.useState("")
  const [panelPasswordConfirm, setPanelPasswordConfirm] = React.useState("")
  const [showPasswordText, setShowPasswordText] = React.useState(false)
  const [linkCode, setLinkCode] = React.useState("")
  const [importIdent, setImportIdent] = React.useState("")
  const [importNotes, setImportNotes] = React.useState("")
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null)

  const generateStrongPassword = () => {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%"
    const bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    const generated = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("")
    setPanelPassword(generated)
    setPanelPasswordConfirm(generated)
    setShowPasswordText(true)
    setNotice(null)
  }

  const handleSetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (panelPassword.length < 8) {
      setNotice({ text: "Panel password must be at least 8 characters.", err: true })
      return
    }
    if (!/[A-Za-z]/.test(panelPassword) || !/[0-9]/.test(panelPassword)) {
      setNotice({ text: "Include at least one letter and one number.", err: true })
      return
    }
    if (panelPassword !== panelPasswordConfirm) {
      setNotice({ text: "Passwords do not match.", err: true })
      return
    }
    setBusy("password")
    setNotice(null)
    const r = await apiJson<{ ok: boolean; username?: string; email?: string; error?: string }>(
      "/api/pterodactyl/password",
      {
        method: "POST",
        body: JSON.stringify({
          password: panelPassword,
          confirmPassword: panelPasswordConfirm,
        }),
      }
    )
    setBusy(null)
    if (!r.ok) {
      setNotice({ text: r.data?.error || "Could not update panel password.", err: true })
      return
    }
    setPanelPassword("")
    setPanelPasswordConfirm("")
    setShowPasswordText(false)
    setShowPasswordForm(false)
    setNotice({
      text: `Panel password updated! Sign in at ${data?.panelUrl.replace(/^https?:\/\//, "")} with ${r.data.email || data?.account?.pterodactyl_email} and your new password.`,
    })
  }

  const copyValue = (key: string, value: string) => {
    void navigator.clipboard?.writeText(value).then(() => {
      setCopiedKey(key)
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1600)
    })
  }

  const load = React.useCallback(async () => {
    setLoading(true)
    const r = await apiJson<PteroAccountPayload>("/api/pterodactyl/account")
    if (r.ok) setData(r.data)
    setLoading(false)
  }, [])

  React.useEffect(() => {
    void load()
  }, [load])

  const handleOpenPanel = async (serviceId?: string) => {
    setBusy(serviceId ? `sso:${serviceId}` : "sso")
    setNotice(null)
    const res = await openPterodactylSso(serviceId)
    setBusy(null)
    if (!res.ok) {
      setNotice({
        text: `${res.error || "Could not open SSO."} You can sign in directly at the panel.`,
        err: true,
      })
    }
  }

  const handleSync = async () => {
    setBusy("sync")
    setNotice(null)
    const r = await apiJson<{ ok: boolean; serversSeen?: number; serversImported?: number; serversUpdated?: number; error?: string }>(
      "/api/pterodactyl/sync",
      { method: "POST" }
    )
    setBusy(null)
    if (!r.ok) {
      setNotice({ text: r.data?.error || "Synchronization failed.", err: true })
      return
    }
    setNotice({
      text: `Synchronized ${r.data.serversSeen ?? 0} server(s) (${r.data.serversImported ?? 0} imported, ${r.data.serversUpdated ?? 0} updated).`,
    })
    await load()
    onSynced?.()
  }

  const handleClaim = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy("claim")
    setNotice(null)
    const r = await apiJson<{ ok: boolean; error?: string; sync?: { serversImported: number } }>(
      "/api/pterodactyl/link/claim",
      { method: "POST", body: JSON.stringify({ code: linkCode.trim() }) }
    )
    setBusy(null)
    if (!r.ok) {
      setNotice({ text: r.data?.error || "Could not verify linking code.", err: true })
      return
    }
    setLinkCode("")
    setShowLink(false)
    setNotice({
      text: `Panel account linked! ${r.data.sync?.serversImported ?? 0} existing server(s) synchronized.`,
    })
    await load()
    onSynced?.()
  }

  const handleImportRequest = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy("import")
    setNotice(null)
    const r = await apiJson<{ ok: boolean; error?: string }>("/api/pterodactyl/import-request", {
      method: "POST",
      body: JSON.stringify({ serverIdentifier: importIdent.trim() || undefined, notes: importNotes.trim() }),
    })
    setBusy(null)
    if (!r.ok) {
      setNotice({ text: r.data?.error || "Could not submit request.", err: true })
      return
    }
    setImportIdent("")
    setImportNotes("")
    setShowImport(false)
    setNotice({ text: "Missing server import request submitted for owner review." })
    await load()
  }

  if (loading || !data) {
    return <div className="mb-5 h-28 animate-pulse rounded-2xl border border-border bg-card" />
  }

  return (
    <section className="mb-6 rounded-2xl border border-border bg-card p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border bg-surface-subtle text-silver">
            <Server className="size-5" aria-hidden="true" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-foreground">Connected Pterodactyl Account</h2>
              {data.linked ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-success/35 bg-success/10 px-2.5 py-0.5 text-[11px] font-medium text-success">
                  <CheckCircle2 className="size-3" aria-hidden="true" />
                  Connected
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-warning/35 bg-warning/10 px-2.5 py-0.5 text-[11px] font-medium text-warning">
                  <ShieldAlert className="size-3" aria-hidden="true" />
                  Not linked
                </span>
              )}
            </div>
            {data.linked && data.account ? (
              <p className="mt-1 text-xs text-muted-foreground">
                <strong className="text-foreground">{data.account.pterodactyl_username}</strong> ·{" "}
                {data.account.pterodactyl_email} · {data.servers.length} linked server(s) · Last sync{" "}
                {fmtTime(data.account.last_synced_at)}
              </p>
            ) : (
              <p className="mt-1 text-xs text-muted-foreground">
                Already have a HypeBite Panel account? Link it securely with a one-time code to sync your existing servers and enable single sign-on.
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {data.linked ? (
            <>
              <button
                type="button"
                onClick={() => void handleOpenPanel()}
                disabled={busy === "sso"}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground"
              >
                <ExternalLink className="size-3.5" aria-hidden="true" />
                {busy === "sso" ? "Opening…" : "Open Control Panel"}
              </button>
              <button
                type="button"
                onClick={() => void handleSync()}
                disabled={busy === "sync"}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-background px-3 text-xs font-medium text-foreground"
              >
                <RefreshCw className={`size-3.5 ${busy === "sync" ? "animate-spin" : ""}`} aria-hidden="true" />
                Synchronize Now
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowPasswordForm((v) => !v)
                  setShowImport(false)
                  setNotice(null)
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-background px-3 text-xs font-medium text-foreground hover:border-silver/45"
              >
                <KeyRound className="size-3.5" aria-hidden="true" />
                Set / Reset Panel Password
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setShowLink((v) => !v)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground"
            >
              <Link2 className="size-3.5" aria-hidden="true" />
              Link Existing Panel Account
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowImport((v) => !v)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-background px-3 text-xs font-medium text-foreground"
          >
            Request Missing Server Import
          </button>
        </div>
      </div>

      {data.linked && data.account && (
        <div className="grid gap-2.5 rounded-xl border border-border bg-background p-3.5 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-card px-3 py-2">
            <div className="min-w-0">
              <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Panel Email</p>
              <p className="mt-0.5 truncate font-mono text-[12px] font-medium text-foreground">{data.account.pterodactyl_email}</p>
            </div>
            <button
              type="button"
              onClick={() => copyValue("email", data.account!.pterodactyl_email)}
              aria-label="Copy panel email"
              className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-surface-subtle hover:text-foreground"
            >
              {copiedKey === "email" ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
            </button>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-card px-3 py-2">
            <div className="min-w-0">
              <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Panel Username</p>
              <p className="mt-0.5 truncate font-mono text-[12px] font-medium text-foreground">{data.account.pterodactyl_username}</p>
            </div>
            <button
              type="button"
              onClick={() => copyValue("username", data.account!.pterodactyl_username)}
              aria-label="Copy panel username"
              className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-surface-subtle hover:text-foreground"
            >
              {copiedKey === "username" ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
            </button>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-card px-3 py-2">
            <div className="min-w-0">
              <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Panel URL</p>
              <p className="mt-0.5 truncate font-mono text-[12px] font-medium text-foreground">{data.panelUrl.replace(/^https?:\/\//, "")}</p>
            </div>
            <button
              type="button"
              onClick={() => copyValue("url", data.panelUrl)}
              aria-label="Copy panel URL"
              className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-surface-subtle hover:text-foreground"
            >
              {copiedKey === "url" ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-card px-3 py-2">
            <div className="min-w-0">
              <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Password</p>
              <p className="mt-0.5 whitespace-nowrap text-[11px] text-muted-foreground">Encrypted · not stored</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowPasswordForm((v) => !v)
                setShowImport(false)
                setNotice(null)
              }}
              className="shrink-0 rounded-md border border-border bg-surface-subtle px-2 py-1 text-[10px] font-semibold text-foreground hover:border-silver/45"
            >
              Set / Reset
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs ${
            notice.err
              ? "border-destructive/40 bg-destructive/10 text-destructive"
              : "border-success/40 bg-success/10 text-success"
          }`}
        >
          {notice.text}
        </div>
      )}

      {showLink && (
        <form onSubmit={handleClaim} className="rounded-xl border border-border bg-background p-4 space-y-3 text-xs">
          <p className="text-muted-foreground">
            1. Open{" "}
            <a href={data.linkGuideUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-foreground underline">
              panel.hypebite.host/hypebite/link
            </a>{" "}
            while signed into your existing Pterodactyl account (same verified email).<br />
            2. Generate a one-time code and paste it below within 3 minutes.
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              value={linkCode}
              onChange={(e) => setLinkCode(e.target.value)}
              placeholder="Paste 48-character one-time linking code"
              required
              className="h-9 min-w-[260px] flex-1 rounded-xl border border-input bg-card px-3 font-mono text-xs text-foreground"
            />
            <button
              type="submit"
              disabled={busy === "claim"}
              className="h-9 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground"
            >
              {busy === "claim" ? "Verifying…" : "Verify & Link"}
            </button>
          </div>
        </form>
      )}

      {showPasswordForm && data.linked && data.account && (
        <form onSubmit={handleSetPassword} className="rounded-xl border border-border bg-background p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-semibold text-foreground">Set your Pterodactyl Panel Password</h3>
              <p className="mt-0.5 text-muted-foreground">
                Updates <strong className="font-mono text-foreground">{data.account.pterodactyl_email}</strong> directly on the panel — no reset email required. We never store your plaintext password.
              </p>
            </div>
            <button
              type="button"
              onClick={generateStrongPassword}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-[11px] font-medium text-foreground hover:border-silver/45"
            >
              <Sparkles className="size-3.5" aria-hidden="true" />
              Generate password
            </button>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div className="relative">
              <input
                type={showPasswordText ? "text" : "password"}
                value={panelPassword}
                onChange={(e) => setPanelPassword(e.target.value)}
                placeholder="New password (min 8 chars, letter + number)"
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                required
                className="h-9 w-full rounded-xl border border-input bg-card pl-3 pr-16 font-mono text-xs text-foreground"
              />
              <div className="absolute right-1.5 top-1.5 flex items-center gap-0.5">
                {panelPassword && (
                  <button
                    type="button"
                    onClick={() => copyValue("newpass", panelPassword)}
                    aria-label="Copy new password"
                    className="rounded-md p-1 text-muted-foreground hover:text-foreground"
                  >
                    {copiedKey === "newpass" ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowPasswordText((v) => !v)}
                  aria-label={showPasswordText ? "Hide password" : "Show password"}
                  className="rounded-md p-1 text-muted-foreground hover:text-foreground"
                >
                  {showPasswordText ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                </button>
              </div>
            </div>
            <input
              type={showPasswordText ? "text" : "password"}
              value={panelPasswordConfirm}
              onChange={(e) => setPanelPasswordConfirm(e.target.value)}
              placeholder="Confirm new password"
              autoComplete="new-password"
              minLength={8}
              maxLength={128}
              required
              className="h-9 w-full rounded-xl border border-input bg-card px-3 font-mono text-xs text-foreground"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">
              Copy your password before saving if you generated one.
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowPasswordForm(false)
                  setPanelPassword("")
                  setPanelPasswordConfirm("")
                  setShowPasswordText(false)
                }}
                className="h-8 rounded-lg border border-border px-3 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy === "password"}
                className="h-8 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-50"
              >
                {busy === "password" ? "Saving…" : "Save Panel Password"}
              </button>
            </div>
          </div>
        </form>
      )}

      {showImport && (
        <form onSubmit={handleImportRequest} className="rounded-xl border border-border bg-background p-4 space-y-3 text-xs">
          <p className="text-muted-foreground">
            Missing an existing server on your dashboard? Submit a request and our team will verify ownership and attach it.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              value={importIdent}
              onChange={(e) => setImportIdent(e.target.value)}
              placeholder="Server ID or short code (optional)"
              className="h-9 rounded-xl border border-input bg-card px-3 text-xs text-foreground"
            />
            <input
              value={importNotes}
              onChange={(e) => setImportNotes(e.target.value)}
              placeholder="Notes (server name, email used, etc.)"
              className="h-9 rounded-xl border border-input bg-card px-3 text-xs text-foreground"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowImport(false)} className="h-8 rounded-lg border border-border px-3 text-xs">
              Cancel
            </button>
            <button type="submit" disabled={busy === "import"} className="h-8 rounded-lg bg-primary px-3.5 text-xs font-semibold text-primary-foreground">
              {busy === "import" ? "Submitting…" : "Submit Request"}
            </button>
          </div>
        </form>
      )}

      {data.requests.length > 0 && (
        <div className="border-t border-border pt-3 space-y-1.5 text-xs">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Import Requests</p>
          {data.requests.slice(0, 3).map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
              <span>
                {r.server_identifier || "Server import"} — {r.notes || "Pending verification"}
              </span>
              <span className="rounded-full border border-border px-2 py-0.5 text-[10px] uppercase text-foreground">
                {r.status}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
