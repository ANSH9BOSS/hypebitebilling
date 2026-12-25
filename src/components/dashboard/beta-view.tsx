import { Beaker, Bug, CheckCircle2, Sparkles, ThumbsUp } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { RouteLink } from "../../router"
import { DashboardShell, type DashboardShellUser } from "./dashboard-shell"

function inr(paise: unknown): string {
  const n = Number(paise ?? 0)
  return `₹${(n / 100).toLocaleString("en-IN", { minimumFractionDigits: n % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`
}

export function BetaTesterView({
  pathname,
  user,
  onSignOut,
}: {
  pathname: string
  user: DashboardShellUser | null
  onSignOut: () => void
}) {
  const [data, setData] = React.useState<{
    privateBetaEnabled: boolean
    welcomeMessage: string
    tester: { status: string; test_credit_paise: number; credit_expires_at: string | null; invite_code: string | null } | null
    reports: Array<Record<string, unknown>>
  } | null>(null)
  const [code, setCode] = React.useState("")
  const [bug, setBug] = React.useState({ kind: "bug", title: "", description: "", steps: "", severity: "medium", affectedPage: "" })
  const [notice, setNotice] = React.useState<{ text: string; err?: boolean } | null>(null)

  const load = React.useCallback(async () => {
    const r = await apiJson<NonNullable<typeof data>>("/api/beta/me")
    if (r.ok) setData(r.data)
  }, [])

  React.useEffect(() => { if (user) void load() }, [user, load])

  if (!user) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <RouteLink to="/auth?returnTo=/dashboard/beta" className="inline-flex h-11 items-center rounded-xl bg-primary px-6 text-sm font-semibold text-primary-foreground">
          Sign in to open Private Beta
        </RouteLink>
      </div>
    )
  }

  const redeem = async (e: React.FormEvent) => {
    e.preventDefault()
    setNotice(null)
    const r = await apiJson<{ ok?: boolean; error?: string }>("/api/beta/redeem", { method: "POST", body: JSON.stringify({ code }) })
    if (r.ok) { setCode(""); setNotice({ text: "Beta invite redeemed!" }); void load() }
    else setNotice({ text: r.data?.error || "Invalid invite code.", err: true })
  }

  const submitBug = async (e: React.FormEvent) => {
    e.preventDefault()
    setNotice(null)
    const r = await apiJson<{ ok?: boolean; error?: string }>("/api/beta/bugs", { method: "POST", body: JSON.stringify({ ...bug, browserInfo: navigator.userAgent.slice(0, 180) }) })
    if (r.ok) {
      setBug({ kind: "bug", title: "", description: "", steps: "", severity: "medium", affectedPage: "" })
      setNotice({ text: "Report submitted — thank you for testing!" })
      void load()
    } else setNotice({ text: r.data?.error || "Could not submit report.", err: true })
  }

  return (
    <DashboardShell pathname={pathname} user={user} title="Private Beta" subtitle="Exclusive beta access, isolated test credits, and bug reporting." onSignOut={onSignOut}>
      {notice && (
        <div className={`mb-4 rounded-xl border px-4 py-3 text-xs ${notice.err ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-success/35 bg-success/10 text-success"}`}>
          {notice.text}
        </div>
      )}
      {!data ? <div className="h-48 animate-pulse rounded-2xl border border-border bg-card" /> : (
        <div className="space-y-6">
          {data.tester?.status === "active" ? (
            <div className="rounded-2xl border border-silver/30 bg-card p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-success/40 bg-success/10 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-success">
                  <Sparkles className="size-3" /> Verified Beta Tester
                </span>
                <p className="text-sm text-foreground">{data.welcomeMessage}</p>
              </div>
              <div className="rounded-xl border border-border bg-background px-4 py-2.5 text-right">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Isolated Beta Credit</p>
                <p className="text-lg font-semibold tabular-nums text-foreground">{inr(data.tester.test_credit_paise)}</p>
                <p className="text-[10px] text-muted-foreground">Non-withdrawable · separate from wallet</p>
              </div>
            </div>
          ) : (
            <form onSubmit={(e) => void redeem(e)} className="rounded-2xl border border-border bg-card p-5 space-y-3">
              <h2 className="text-sm font-semibold text-foreground flex items-center gap-2"><Beaker className="size-4" /> Redeem Private Beta Invite Code</h2>
              <div className="flex flex-wrap gap-2">
                <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="HB-XXXXXXXX" className="h-10 min-w-[220px] flex-1 rounded-xl border border-input bg-background px-3 font-mono text-xs uppercase" />
                <button type="submit" className="h-10 rounded-xl bg-primary px-5 text-xs font-semibold text-primary-foreground">Redeem Code</button>
              </div>
            </form>
          )}

          <div className="grid gap-5 lg:grid-cols-2">
            <form onSubmit={(e) => void submitBug(e)} className="rounded-2xl border border-border bg-card p-5 space-y-3 text-xs">
              <h2 className="text-sm font-semibold text-foreground flex items-center gap-2"><Bug className="size-4" /> Submit Bug Report / Suggestion</h2>
              <div className="grid grid-cols-2 gap-2">
                <select value={bug.kind} onChange={(e) => setBug({ ...bug, kind: e.target.value })} className="h-9 rounded-lg border border-input bg-background px-2.5">
                  <option value="bug">Bug report</option>
                  <option value="suggestion">Feature suggestion</option>
                  <option value="feedback">General feedback</option>
                </select>
                <select value={bug.severity} onChange={(e) => setBug({ ...bug, severity: e.target.value })} className="h-9 rounded-lg border border-input bg-background px-2.5">
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
              </div>
              <input required value={bug.title} onChange={(e) => setBug({ ...bug, title: e.target.value })} placeholder="Short summary title" className="h-9 w-full rounded-lg border border-input bg-background px-3" />
              <input value={bug.affectedPage} onChange={(e) => setBug({ ...bug, affectedPage: e.target.value })} placeholder="Affected page (e.g. /checkout)" className="h-9 w-full rounded-lg border border-input bg-background px-3" />
              <textarea required rows={3} value={bug.description} onChange={(e) => setBug({ ...bug, description: e.target.value })} placeholder="Describe what happened..." className="w-full rounded-lg border border-input bg-background p-3" />
              <textarea rows={2} value={bug.steps} onChange={(e) => setBug({ ...bug, steps: e.target.value })} placeholder="Steps to reproduce (optional)" className="w-full rounded-lg border border-input bg-background p-3" />
              <button type="submit" className="inline-flex h-9 items-center rounded-xl bg-primary px-4 font-semibold text-primary-foreground">Submit report</button>
            </form>

            <div className="rounded-2xl border border-border bg-card p-5 space-y-3 text-xs">
              <h2 className="text-sm font-semibold text-foreground flex items-center gap-2"><CheckCircle2 className="size-4" /> Recent Beta Reports ({data.reports.length})</h2>
              {data.reports.length === 0 ? <p className="text-muted-foreground">No reports yet.</p> : data.reports.map((r) => (
                <div key={String(r.id)} className="flex items-center justify-between gap-2 rounded-xl border border-border bg-background px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-foreground">{String(r.title)}</p>
                    <p className="text-[10px] uppercase text-muted-foreground">{String(r.kind)} · {String(r.severity)} · {String(r.status)}</p>
                  </div>
                  <button type="button" onClick={() => void apiJson(`/api/beta/bugs/${encodeURIComponent(String(r.id))}/vote`, { method: "POST" }).then(() => void load())} className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 hover:border-silver/45">
                    <ThumbsUp className="size-3" /> {String(r.votes)}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </DashboardShell>
  )
}
