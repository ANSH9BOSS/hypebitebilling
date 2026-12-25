import { ArrowDownLeft, ArrowUpRight, Download, Lock, Plus, RefreshCw, Wallet } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { RouteLink } from "../../router"
import { DashboardShell, type DashboardShellUser } from "./dashboard-shell"

interface WalletTx {
  id: string
  amount_paise: number
  kind: string
  reference_id: string | null
  description: string
  reason: string | null
  balance_after_paise: number
  receipt_number: string | null
  created_at: string
}

interface WalletResponse {
  balancePaise: number
  currency: string
  frozen: boolean
  frozenReason: string | null
  minDepositPaise: number
  maxDepositPaise: number
  cashfreeEnv: string
  summary: {
    totalCreditsPaise: number
    totalDebitsPaise: number
    totalPromoPaise: number
    totalRefundsPaise: number
  }
  pendingDeposits: Array<{
    id: string
    invoice_number: string
    amount_due_paise: number
    status: string
    created_at: string
  }>
  transactions: WalletTx[]
}

function inr(paise: number): string {
  const abs = Math.abs(paise) / 100
  return `₹${abs.toLocaleString("en-IN", { minimumFractionDigits: paise % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`
}

function fmtIst(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Kolkata",
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

export function WalletView({
  pathname,
  user,
  onSignOut,
}: {
  pathname: string
  user: DashboardShellUser | null
  onSignOut: () => void
}) {
  const [data, setData] = React.useState<WalletResponse | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [depositInr, setDepositInr] = React.useState("500")
  const [busy, setBusy] = React.useState(false)
  const [notice, setNotice] = React.useState<{ text: string; err?: boolean } | null>(null)

  const load = React.useCallback(async () => {
    setLoading(true)
    const r = await apiJson<WalletResponse>("/api/wallet")
    if (r.ok) setData(r.data)
    setLoading(false)
  }, [])

  React.useEffect(() => {
    if (user) void load()
    else setLoading(false)
  }, [user, load])

  const addFunds = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setNotice(null)
    const amountPaise = Math.round(Number(depositInr) * 100)
    const r = await apiJson<{ ok?: boolean; invoice?: { id: string; invoice_number: string }; error?: string }>(
      "/api/wallet/deposit",
      { method: "POST", body: JSON.stringify({ amountPaise }) }
    )
    setBusy(false)
    if (!r.ok || !r.data.invoice) {
      setNotice({ text: r.data?.error || "Could not create deposit invoice.", err: true })
      return
    }
    setNotice({
      text: `Deposit invoice ${r.data.invoice.invoice_number} created. Complete Cashfree payment to credit your wallet.`,
    })
    window.location.assign(`/invoices/${encodeURIComponent(r.data.invoice.id)}`)
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <RouteLink to="/auth?returnTo=/dashboard/wallet" className="inline-flex h-11 items-center rounded-xl bg-primary px-6 text-sm font-semibold text-primary-foreground">
          Sign in to open Wallet
        </RouteLink>
      </div>
    )
  }

  return (
    <DashboardShell
      pathname={pathname}
      user={user}
      title="Wallet"
      subtitle="Prepaid INR balance, verified Cashfree deposits, receipts, and automatic renewal deductions."
      onSignOut={onSignOut}
      actions={
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-3.5 text-sm font-medium text-foreground"
        >
          <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          Refresh
        </button>
      }
    >
      {loading || !data ? (
        <div className="h-56 animate-pulse rounded-2xl border border-border bg-card" />
      ) : (
        <div className="space-y-6">
          {data.frozen && (
            <div className="flex items-start gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive">
              <Lock className="mt-0.5 size-4 shrink-0" />
              <div>
                <p className="font-semibold">Wallet frozen</p>
                <p className="mt-0.5">{data.frozenReason || "Deposits and automatic deductions are paused. Contact support."}</p>
              </div>
            </div>
          )}

          {notice && (
            <div className={`rounded-xl border px-4 py-3 text-xs ${notice.err ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-success/40 bg-success/10 text-success"}`}>
              {notice.text}
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-3">
            <div className="rounded-2xl border border-border bg-card p-6 lg:col-span-2">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Wallet className="size-4 text-silver" />
                <span>Available Balance ({data.currency})</span>
              </div>
              <p className="mt-2 text-4xl font-semibold tracking-tight text-foreground">
                {inr(data.balancePaise)}
              </p>
              <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
                {[
                  ["Total Credits", inr(data.summary.totalCreditsPaise)],
                  ["Total Debits", inr(data.summary.totalDebitsPaise)],
                  ["Promo Credits", inr(data.summary.totalPromoPaise)],
                  ["Refund Credits", inr(data.summary.totalRefundsPaise)],
                ].map(([label, val]) => (
                  <div key={label} className="rounded-xl border border-border bg-background p-3">
                    <p className="text-[11px] text-muted-foreground">{label}</p>
                    <p className="mt-1 font-semibold text-foreground">{val}</p>
                  </div>
                ))}
              </div>
            </div>

            <form onSubmit={addFunds} className="rounded-2xl border border-border bg-card p-6 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Add Funds</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {inr(data.minDepositPaise)} – {inr(data.maxDepositPaise)} via Cashfree ({data.cashfreeEnv}). Funds credit only after verified payment.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[100, 250, 500, 1000, 2500].map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setDepositInr(String(amt))}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium ${Number(depositInr) === amt ? "border-silver bg-accent text-foreground" : "border-border text-muted-foreground"}`}
                  >
                    ₹{amt}
                  </button>
                ))}
              </div>
              <input
                type="number"
                step="1"
                min={Math.ceil(data.minDepositPaise / 100)}
                max={Math.floor(data.maxDepositPaise / 100)}
                value={depositInr}
                onChange={(e) => setDepositInr(e.target.value)}
                required
                className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground"
              />
              <button
                type="submit"
                disabled={busy || data.frozen}
                className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-primary text-xs font-semibold text-primary-foreground disabled:opacity-50"
              >
                <Plus className="size-3.5" />
                {busy ? "Creating invoice…" : "Proceed to Cashfree"}
              </button>
            </form>
          </div>

          {data.pendingDeposits.length > 0 && (
            <div className="rounded-2xl border border-warning/35 bg-warning/5 p-5 space-y-2.5">
              <h2 className="text-sm font-semibold text-foreground">Pending Deposits ({data.pendingDeposits.length})</h2>
              {data.pendingDeposits.map((p) => (
                <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-xs">
                  <span>
                    <strong className="font-mono">{p.invoice_number}</strong> · {inr(p.amount_due_paise)} · {fmtIst(p.created_at)}
                  </span>
                  <RouteLink to={`/invoices/${encodeURIComponent(p.id)}`} className="rounded-lg bg-primary px-3 py-1 font-semibold text-primary-foreground">
                    Pay Now
                  </RouteLink>
                </div>
              ))}
            </div>
          )}

          <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-sm font-semibold text-foreground">Immutable Transaction Ledger ({data.transactions.length})</h2>
            {data.transactions.length === 0 ? (
              <p className="py-8 text-center text-xs text-muted-foreground">No wallet transactions yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[700px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                      <th className="py-2 pr-3">Date (IST)</th>
                      <th className="py-2 pr-3">Type</th>
                      <th className="py-2 pr-3">Description</th>
                      <th className="py-2 pr-3 text-right">Amount</th>
                      <th className="py-2 pr-3 text-right">Balance</th>
                      <th className="py-2 pr-3 text-right">Receipt</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {data.transactions.map((t) => {
                      const credit = t.amount_paise >= 0
                      return (
                        <tr key={t.id}>
                          <td className="py-2.5 pr-3 text-[11px] text-muted-foreground">{fmtIst(t.created_at)}</td>
                          <td className="py-2.5 pr-3 uppercase font-mono text-[10px]">{t.kind.replace(/_/g, " ")}</td>
                          <td className="py-2.5 pr-3 text-foreground">{t.description}</td>
                          <td className={`py-2.5 pr-3 text-right font-mono font-semibold ${credit ? "text-success" : "text-destructive"}`}>
                            <span className="inline-flex items-center gap-1">
                              {credit ? <ArrowDownLeft className="size-3" /> : <ArrowUpRight className="size-3" />}
                              {credit ? "+" : "-"}{inr(t.amount_paise)}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono">{inr(t.balance_after_paise)}</td>
                          <td className="py-2.5 pr-3 text-right">
                            <a
                              href={`/api/wallet/transactions/${encodeURIComponent(t.id)}/receipt`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-[11px] hover:border-silver/45"
                            >
                              <Download className="size-3" /> Receipt
                            </a>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </DashboardShell>
  )
}
