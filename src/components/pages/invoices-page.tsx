import { ArrowLeft, ArrowRight, CheckCircle2, CreditCard, FileText, Loader2, Mail, Printer, Search, Wallet } from "lucide-react"
import * as React from "react"
import { storefrontApi, type AuthUser, type InvoiceRecord } from "../../api"
import { formatINR } from "../../catalog/pricing"
import { useDebouncedValue } from "../../hooks/use-debounced-value"
import { apiJson } from "../../lib/auth-client"
import { RouteLink } from "../../router"
import { DiscordIcon } from "../brand"
import { DashboardShell } from "../dashboard/dashboard-shell"
import { CopyButton } from "../ui/motion-primitives"
import { PaginationBar } from "../ui/pagination-bar"

interface InvoicesPageProps {
  pathname?: string
  queryParams?: URLSearchParams
  user: AuthUser | null
  invoices: InvoiceRecord[]
  selectedInvoiceId?: string | null
  onSignOut: () => void
}

function formatDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

export function InvoicesPage({
  pathname = "/invoices",
  queryParams,
  user,
  invoices,
  selectedInvoiceId,
  onSignOut,
}: InvoicesPageProps) {
  if (!user) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center sm:px-6 lg:px-8">
        <div className="rounded-2xl border border-border bg-card p-10">
          <FileText className="mx-auto size-8 text-silver/75" aria-hidden="true" />
          <h1 className="mt-4 text-2xl font-semibold text-foreground">Sign in to view invoices</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Your issued invoices, payment statuses, and Discord-linked account details live here.
          </p>
          <RouteLink
            to="/auth?returnTo=/invoices"
            className="mt-6 inline-flex min-h-11 items-center rounded-xl bg-primary px-6 text-sm font-semibold text-primary-foreground"
          >
            Sign in
          </RouteLink>
        </div>
      </div>
    )
  }

  // Invoice detail view (`/invoices/:id`)
  const [fetchedInvoice, setFetchedInvoice] = React.useState<InvoiceRecord | null>(null)
  const [fetchingDetail, setFetchingDetail] = React.useState(false)
  const [payConfig, setPayConfig] = React.useState<{ enabled: boolean; mode: "sandbox" | "production" } | null>(null)
  const [walletInfo, setWalletInfo] = React.useState<{ balancePaise: number; frozen: boolean } | null>(null)
  const [payBusy, setPayBusy] = React.useState(false)
  const [walletBusy, setWalletBusy] = React.useState(false)
  const [confirmWallet, setConfirmWallet] = React.useState(false)
  const [payBanner, setPayBanner] = React.useState<{ tone: "success" | "warning" | "error" | "info"; text: string } | null>(null)
  const [invSearch, setInvSearch] = React.useState("")
  const debouncedInvSearch = useDebouncedValue(invSearch, 250)
  const [invPage, setInvPage] = React.useState(1)
  const [invLimit, setInvLimit] = React.useState(20)
  const [pagedRows, setPagedRows] = React.useState<InvoiceRecord[] | null>(null)
  const [pagedTotal, setPagedTotal] = React.useState(0)
  const [listLoading, setListLoading] = React.useState(false)

  const isPaymentReturn = Boolean(queryParams?.get("payment_return"))

  React.useEffect(() => {
    if (!selectedInvoiceId) return
    let active = true
    setConfirmWallet(false)
    void (async () => {
      const [cfg, wal] = await Promise.all([
        apiJson<{ enabled: boolean; mode: "sandbox" | "production" }>("/api/payments/config"),
        apiJson<{ balancePaise: number; frozen?: boolean }>("/api/wallet"),
      ])
      if (!active) return
      if (cfg.ok) setPayConfig({ enabled: cfg.data.enabled, mode: cfg.data.mode })
      if (wal.ok && typeof wal.data.balancePaise === "number") {
        setWalletInfo({ balancePaise: wal.data.balancePaise, frozen: Boolean(wal.data.frozen) })
      }
    })()
    return () => {
      active = false
    }
  }, [selectedInvoiceId])

  // Server-side reconciliation on Cashfree return (NEVER trusts return URL query params!)
  React.useEffect(() => {
    if (!selectedInvoiceId || !isPaymentReturn || !user) return
    let active = true
    setPayBanner({ tone: "info", text: "Verifying your payment status with HypeBite…" })
    void (async () => {
      const rec = await apiJson<{ invoiceStatus?: string; paymentStatus?: string; canRetry?: boolean }>(
        `/api/invoices/${encodeURIComponent(selectedInvoiceId)}/payments/reconcile`,
        { method: "POST" }
      )
      try {
        const latest = await storefrontApi.getInvoice(selectedInvoiceId)
        if (active && latest) setFetchedInvoice(latest)
      } catch {
        // Keep existing display if refresh fails
      }
      if (!active) return
      if (rec.ok && rec.data.invoiceStatus === "paid") {
        setPayBanner({ tone: "success", text: "Payment confirmed. Your invoice is now Paid and your receipt has been queued." })
      } else if (rec.ok && rec.data.paymentStatus === "user_dropped") {
        setPayBanner({ tone: "warning", text: "Payment was canceled before completion. You can try again below." })
      } else if (rec.ok && rec.data.paymentStatus === "failed") {
        setPayBanner({ tone: "error", text: "Your payment attempt failed. No amount was applied; you can retry below." })
      } else {
        setPayBanner({ tone: "info", text: "Payment confirmation is still pending. Refresh this page in a moment if you completed checkout." })
      }
    })()
    return () => {
      active = false
    }
  }, [selectedInvoiceId, isPaymentReturn, user])

  const handlePayWithCashfree = async (targetInvoiceId: string) => {
    setPayBusy(true)
    setPayBanner(null)
    try {
      const res = await apiJson<{
        checkoutUrl?: string
        zeroTotalPaid?: boolean
        error?: string
      }>("/api/payments/checkout/create", {
        method: "POST",
        body: JSON.stringify({ invoiceId: targetInvoiceId }),
      })
      if (!res.ok) {
        setPayBanner({ tone: "error", text: res.data?.error ?? "Could not start Cashfree checkout." })
        return
      }
      if (res.data.zeroTotalPaid) {
        const latest = await storefrontApi.getInvoice(targetInvoiceId)
        if (latest) setFetchedInvoice(latest)
        setPayBanner({ tone: "success", text: "Your ₹0 order requires no payment and is confirmed." })
        return
      }
      if (res.data.checkoutUrl) {
        window.location.href = res.data.checkoutUrl
        return
      }
      setPayBanner({ tone: "error", text: "Checkout URL unavailable. Please try again." })
    } catch (err) {
      setPayBanner({ tone: "error", text: (err as Error).message || "Could not open Cashfree checkout." })
    } finally {
      setPayBusy(false)
    }
  }

  const handlePayWithWallet = async (targetInvoiceId: string) => {
    setWalletBusy(true)
    setPayBanner(null)
    try {
      const res = await apiJson<{
        ok?: boolean
        balanceAfterPaise?: number
        error?: string
      }>(`/api/invoices/${encodeURIComponent(targetInvoiceId)}/payments/wallet`, {
        method: "POST",
      })
      if (!res.ok) {
        setPayBanner({ tone: "error", text: res.data?.error ?? "Could not complete wallet payment." })
        setConfirmWallet(false)
        return
      }
      if (typeof res.data.balanceAfterPaise === "number") {
        setWalletInfo((prev) => ({ balancePaise: res.data.balanceAfterPaise!, frozen: prev?.frozen ?? false }))
      }
      const latest = await storefrontApi.getInvoice(targetInvoiceId)
      if (latest) setFetchedInvoice(latest)
      setConfirmWallet(false)
      setPayBanner({
        tone: "success",
        text: `Paid using your HypeBite Wallet. Remaining balance: ${formatINR(res.data.balanceAfterPaise ?? 0)}.`,
      })
    } catch (err) {
      setPayBanner({ tone: "error", text: (err as Error).message || "Wallet payment failed." })
      setConfirmWallet(false)
    } finally {
      setWalletBusy(false)
    }
  }

  const cachedInvoice = selectedInvoiceId
    ? invoices.find(
        (inv) =>
          inv.id === selectedInvoiceId ||
          inv.invoiceNumber.toLowerCase() === selectedInvoiceId.toLowerCase()
      )
    : null

  React.useEffect(() => {
    if (!selectedInvoiceId || cachedInvoice || !user) {
      setFetchedInvoice(null)
      return
    }
    let active = true
    setFetchingDetail(true)
    void (async () => {
      try {
        const res = await storefrontApi.getInvoice(selectedInvoiceId)
        if (active) setFetchedInvoice(res)
      } catch {
        if (active) setFetchedInvoice(null)
      } finally {
        if (active) setFetchingDetail(false)
      }
    })()
    return () => {
      active = false
    }
  }, [selectedInvoiceId, cachedInvoice, user])

  if (selectedInvoiceId) {
    const invoice = fetchedInvoice ?? cachedInvoice
    if (fetchingDetail && !invoice) {
      return (
        <div className="mx-auto max-w-3xl px-4 py-16 text-center sm:px-6 lg:px-8">
          <Loader2 className="mx-auto size-6 animate-spin text-muted-foreground" />
          <p className="mt-3 text-sm text-muted-foreground">Loading invoice…</p>
        </div>
      )
    }
    if (!invoice) {
      return (
        <div className="mx-auto max-w-3xl px-4 py-16 text-center sm:px-6 lg:px-8">
          <h1 className="text-2xl font-semibold text-foreground">Invoice not found</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            This invoice ID could not be found in your current session.
          </p>
          <RouteLink
            to="/invoices"
            className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-5 text-sm font-medium text-foreground"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            <span>Back to invoices</span>
          </RouteLink>
        </div>
      )
    }

    return (
      <DashboardShell
        pathname={pathname}
        user={user}
        title={invoice.invoiceNumber}
        subtitle={`Issued ${formatDate(invoice.createdAt)} · ${invoice.location}`}
        onSignOut={onSignOut}
        actions={
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-medium text-foreground hover:border-silver/45 print:hidden"
          >
            <Printer className="size-4" aria-hidden="true" />
            <span>Print invoice</span>
          </button>
        }
      >
        <RouteLink
          to="/invoices"
          className="mb-5 inline-flex min-h-9 items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground print:hidden"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          <span>All invoices</span>
        </RouteLink>

        <article className="rounded-2xl border border-border bg-card p-6 sm:p-8 print:border-0 print:bg-white print:text-black print:p-0">
          <div className="flex flex-col gap-4 border-b border-border pb-6 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className={`text-xs font-semibold uppercase tracking-[0.14em] ${invoice.status === "paid" ? "text-success" : "text-warning"}`}>
                {invoice.statusLabel}
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <h1 className="font-mono text-2xl font-semibold text-foreground sm:text-3xl tabular-nums">
                  {invoice.invoiceNumber}
                </h1>
                <CopyButton text={invoice.invoiceNumber} label="Copy" />
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                Issued {formatDate(invoice.createdAt)} · Location: {invoice.location}
              </p>
            </div>
            <div className="text-left sm:text-right">
              <div className="text-xs text-muted-foreground">
                {invoice.status === "paid" ? "Amount paid" : "Amount due"}
              </div>
              <div className="mt-0.5 font-[family-name:var(--font-display)] text-3xl font-semibold text-foreground tabular-nums">
                {formatINR(invoice.amountDuePaise)}
              </div>
              {invoice.status === "awaiting_payment" && invoice.amountDuePaise > 0 && (
                (() => {
                  const isWalletDeposit = invoice.invoiceKind === "wallet_deposit" || String(invoice.location) === "Wallet"
                  const walletBalance = walletInfo?.balancePaise ?? 0
                  const walletFrozen = Boolean(walletInfo?.frozen)
                  const canAffordWallet = !walletFrozen && walletInfo !== null && walletBalance >= invoice.amountDuePaise
                  const shortfall = Math.max(0, invoice.amountDuePaise - walletBalance)
                  return (
                    <div className="mt-3 flex flex-col items-start gap-2 sm:items-end print:hidden">
                      <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                        {payConfig?.enabled && (
                          <button
                            type="button"
                            disabled={payBusy || walletBusy}
                            onClick={() => void handlePayWithCashfree(invoice.id)}
                            className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                          >
                            {payBusy ? <Loader2 className="size-4 animate-spin" /> : <CreditCard className="size-4" />}
                            <span>Pay {formatINR(invoice.amountDuePaise)}</span>
                          </button>
                        )}
                        {!isWalletDeposit && (
                          confirmWallet ? (
                            <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl border border-silver/45 bg-background p-1">
                              <button
                                type="button"
                                disabled={walletBusy || payBusy}
                                onClick={() => void handlePayWithWallet(invoice.id)}
                                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                              >
                                {walletBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Wallet className="size-3.5" />}
                                <span>Confirm {formatINR(invoice.amountDuePaise)}</span>
                              </button>
                              <button
                                type="button"
                                disabled={walletBusy}
                                onClick={() => setConfirmWallet(false)}
                                className="inline-flex h-8 items-center rounded-lg px-2.5 text-xs text-muted-foreground hover:text-foreground"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={!canAffordWallet || payBusy || walletBusy}
                              onClick={() => setConfirmWallet(true)}
                              className="inline-flex h-10 items-center gap-2 rounded-xl border border-silver/40 bg-background px-4 text-sm font-medium text-foreground transition-colors hover:border-silver hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <Wallet className="size-4" aria-hidden="true" />
                              <span>Pay with Wallet</span>
                            </button>
                          )
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] sm:justify-end">
                        {payConfig?.enabled && payConfig.mode === "sandbox" && (
                          <span className="text-warning">Cashfree Sandbox mode</span>
                        )}
                        {!isWalletDeposit && walletInfo !== null && (
                          walletFrozen ? (
                            <span className="text-destructive">Wallet is frozen</span>
                          ) : canAffordWallet ? (
                            <span className="text-muted-foreground tabular-nums">
                              Wallet balance: <strong className="text-foreground">{formatINR(walletBalance)}</strong>
                            </span>
                          ) : (
                            <span className="text-muted-foreground tabular-nums">
                              Wallet balance: {formatINR(walletBalance)} (need {formatINR(shortfall)} more ·{" "}
                              <RouteLink to="/dashboard/wallet" className="text-silver underline underline-offset-2 hover:text-foreground">
                                Add funds
                              </RouteLink>)
                            </span>
                          )
                        )}
                      </div>
                    </div>
                  )
                })()
              )}
              {invoice.status === "paid" && (
                <div className="mt-3 flex flex-col items-start gap-1.5 sm:items-end print:hidden">
                  <span className="text-xs font-medium text-success">
                    {invoice.amountDuePaise === 0 ? "₹0 order — no payment required" : "Payment verified"}
                  </span>
                  <RouteLink
                    to="/dashboard/services"
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-background px-3.5 text-xs font-medium text-foreground hover:border-silver/50"
                  >
                    <span>View my servers</span>
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </RouteLink>
                </div>
              )}
              {invoice.status === "paid" && (
                <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-success/35 bg-success/10 px-3 py-1 text-xs font-medium text-success">
                  <CheckCircle2 className="size-3.5" aria-hidden="true" />
                  <span>Paid</span>
                </div>
              )}
            </div>
          </div>

          {payBanner && (
            <div
              className={`mt-5 rounded-xl border px-4 py-3 text-sm print:hidden ${
                payBanner.tone === "success"
                  ? "border-success/35 bg-success/10 text-success"
                  : payBanner.tone === "error"
                    ? "border-destructive/40 bg-destructive/10 text-destructive"
                    : payBanner.tone === "warning"
                      ? "border-warning/35 bg-warning/10 text-warning"
                      : "border-border bg-surface-subtle text-foreground"
              }`}
            >
              {payBanner.text}
            </div>
          )}

          {invoice.simulated && (
            <div className="mt-5 rounded-xl border border-warning/35 bg-warning/10 px-4 py-3 text-xs text-warning">
              Simulated preview invoice saved locally in your browser. Future payment capture and
              “Server online” provisioning activate once the HypeBite Billing backend is connected.
            </div>
          )}

          {invoice.billingDetails && (
            <div className="mt-6 rounded-xl border border-border bg-surface-subtle p-4 text-xs">
              <p className="font-semibold uppercase tracking-[0.12em] text-silver/80">Billed to</p>
              <p className="mt-1.5 text-sm font-medium text-foreground">
                {[invoice.billingDetails.firstName, invoice.billingDetails.lastName]
                  .filter(Boolean)
                  .join(" ") || invoice.customerName}
                {invoice.billingDetails.companyName ? ` · ${invoice.billingDetails.companyName}` : ""}
              </p>
              <p className="mt-0.5 text-muted-foreground">
                {[
                  invoice.billingDetails.addressLine1,
                  invoice.billingDetails.addressLine2,
                  invoice.billingDetails.city,
                  invoice.billingDetails.stateRegion,
                  invoice.billingDetails.postalCode,
                  invoice.billingDetails.country,
                ]
                  .filter(Boolean)
                  .join(", ") || invoice.customerEmail}
              </p>
              {invoice.billingDetails.taxId && (
                <p className="mt-0.5 font-mono text-muted-foreground">
                  Tax ID: {invoice.billingDetails.taxId}
                </p>
              )}
            </div>
          )}

          <div className="mt-6">
            <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-silver/80">
              Line items
            </h2>
            <ul className="mt-3 divide-y divide-border/70 border-y border-border/70">
              {invoice.lineItems.map((item, idx) => (
                <li key={idx} className="flex items-start justify-between gap-4 py-3.5 text-sm">
                  <div>
                    <p className="font-medium text-foreground">{item.description}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{item.detail}</p>
                  </div>
                  <span className="shrink-0 font-mono text-foreground tabular-nums">
                    {formatINR(item.amountPaise)}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            {invoice.notifications.map((notif, idx) => (
              <div
                key={idx}
                className="flex items-start gap-2.5 rounded-xl border border-border bg-surface-subtle p-4 text-xs"
              >
                {notif.channel === "email" ? (
                  <Mail className="mt-0.5 size-4 shrink-0 text-silver" aria-hidden="true" />
                ) : (
                  <DiscordIcon className="mt-0.5 size-4 shrink-0 text-discord" />
                )}
                <div>
                  <p className="font-medium text-foreground">
                    {notif.channel === "email" ? "Email receipt" : "Discord DM"} · {notif.target}
                  </p>
                  <p className="mt-0.5 text-muted-foreground">{notif.note}</p>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-5 text-xs text-muted-foreground">
            <div>
              Billing enquiries:{" "}
              <a
                href="mailto:billing@hypebite.host"
                className="font-mono text-foreground hover:underline"
              >
                billing@hypebite.host
              </a>
            </div>
            <div className="inline-flex items-center gap-1.5">
              <span>Key:</span>
              <span className="font-mono text-foreground/85">{invoice.idempotencyKey}</span>
              <CopyButton text={invoice.idempotencyKey} label="" copiedLabel="Copied" className="px-1.5" />
            </div>
          </div>
        </article>
      </DashboardShell>
    )
  }

  const activeStatus = (queryParams?.get("status") ?? "all").toLowerCase()
  const filteredInvoices = invoices.filter((inv) => {
    if (activeStatus === "all") return true
    if (activeStatus === "unpaid" || activeStatus === "awaiting_payment") {
      return inv.status === "awaiting_payment"
    }
    if (activeStatus === "overdue") {
      const due = (inv as InvoiceRecord & { dueAt?: string }).dueAt
      return inv.status === "awaiting_payment" && Boolean(due) && new Date(due!).getTime() < Date.now()
    }
    return inv.status === activeStatus
  })

  const serverStatus =
    activeStatus === "unpaid" ? "awaiting_payment" : activeStatus === "overdue" ? "all" : activeStatus

  React.useEffect(() => {
    if (selectedInvoiceId) return
    let active = true
    setListLoading(true)
    const params = new URLSearchParams({
      paginated: "1",
      page: String(invPage),
      limit: String(invLimit),
    })
    if (serverStatus && serverStatus !== "all") params.set("status", serverStatus)
    if (debouncedInvSearch.trim()) params.set("q", debouncedInvSearch.trim())
    void apiJson<{ items: InvoiceRecord[]; total: number }>(`/api/storefront/invoices?${params}`)
      .then((res) => {
        if (!active) return
        if (res.ok && Array.isArray(res.data?.items)) {
          setPagedRows(res.data.items)
          setPagedTotal(Number(res.data.total ?? res.data.items.length))
        }
        setListLoading(false)
      })
      .catch(() => {
        if (active) setListLoading(false)
      })
    return () => {
      active = false
    }
  }, [selectedInvoiceId, invPage, invLimit, serverStatus, debouncedInvSearch])

  const displayInvoices = pagedRows ?? filteredInvoices
  const displayTotal = pagedRows ? pagedTotal : filteredInvoices.length

  // Invoice list (`/invoices`)
  return (
    <DashboardShell
      pathname={pathname}
      user={user}
      title="Invoices"
      subtitle="Issued INR invoices, billing snapshots, and payment status."
      onSignOut={onSignOut}
    >
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {[
            { key: "all", label: "All" },
            { key: "unpaid", label: "Unpaid" },
            { key: "overdue", label: "Overdue" },
            { key: "paid", label: "Paid" },
            { key: "cancelled", label: "Cancelled" },
          ].map((f) => (
            <RouteLink
              key={f.key}
              to={f.key === "all" ? "/invoices" : `/invoices?status=${f.key}`}
              className={`inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors ${
                activeStatus === f.key
                  ? "border-silver/50 bg-accent text-foreground"
                  : "border-border bg-card text-muted-foreground hover:text-foreground"
              }`}
            >
              {f.label}
            </RouteLink>
          ))}
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-2.5 size-3.5 text-muted-foreground" aria-hidden="true" />
          <input
            type="search"
            value={invSearch}
            onChange={(e) => { setInvSearch(e.target.value); setInvPage(1) }}
            placeholder="Search invoice # or plan…"
            className="h-8 w-full rounded-lg border border-border bg-card pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
          />
        </div>
      </div>

      {listLoading && !pagedRows ? (
        <div className="h-48 animate-pulse rounded-2xl border border-border bg-card" />
      ) : displayInvoices.length === 0 ? (
        <div className="rounded-2xl border border-border bg-card p-10 text-center">
          <FileText className="mx-auto size-8 text-silver/60" aria-hidden="true" />
          <h2 className="mt-4 text-lg font-semibold text-foreground">
            {invoices.length === 0 ? "No invoices issued yet" : "No invoices match this filter"}
          </h2>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Select any Minecraft, Hourly Lab, Discord Bot, or Game Server plan to generate an invoice.
          </p>
          <RouteLink
            to="/#categories"
            className="mt-5 inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-border bg-background px-4 text-sm font-medium text-foreground hover:border-silver/45"
          >
            <span>Browse hosting plans</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </RouteLink>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-card">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-surface-subtle text-xs font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                <th className="px-5 py-3.5">Invoice</th>
                <th className="px-5 py-3.5">Plan</th>
                <th className="px-5 py-3.5">Location</th>
                <th className="px-5 py-3.5">Status</th>
                <th className="px-5 py-3.5 text-right">Amount</th>
                <th className="px-5 py-3.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {displayInvoices.map((inv) => (
                <tr key={inv.id} className="hover:bg-accent/30">
                  <td className="px-5 py-4 font-mono text-xs font-semibold text-foreground tabular-nums">
                    <div>{inv.invoiceNumber}</div>
                    <div className="mt-0.5 font-sans text-[11px] font-normal text-muted-foreground">
                      {formatDate(inv.createdAt)}
                    </div>
                  </td>
                  <td className="px-5 py-4 text-foreground">
                    {inv.lineItems[0]?.description ?? inv.selection.planName}
                  </td>
                  <td className="px-5 py-4 text-muted-foreground">{inv.location}</td>
                  <td className={`px-5 py-4 text-xs font-medium ${inv.status === "paid" ? "text-success" : "text-warning"}`}>
                    {inv.statusLabel}
                    {inv.simulated && (
                      <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">
                        (Preview)
                      </span>
                    )}
                  </td>
                  <td className="px-5 py-4 text-right font-mono font-semibold text-foreground tabular-nums">
                    {formatINR(inv.amountDuePaise)}
                  </td>
                  <td className="px-5 py-4 text-right">
                    <RouteLink
                      to={`/invoices/${inv.id}`}
                      className="inline-flex min-h-9 items-center gap-1 whitespace-nowrap rounded-lg border border-border bg-background px-3 text-xs font-medium text-foreground hover:border-silver/45"
                    >
                      <span>View</span>
                      <ArrowRight className="size-3.5" aria-hidden="true" />
                    </RouteLink>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="border-t border-border p-3">
            <PaginationBar
              page={invPage}
              limit={invLimit}
              total={displayTotal}
              disabled={listLoading}
              onPageChange={setInvPage}
              onLimitChange={(next) => { setInvLimit(next); setInvPage(1) }}
              className="border-0 bg-transparent p-0"
            />
          </div>
        </div>
      )}
    </DashboardShell>
  )
}
