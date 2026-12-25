import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Cpu,
  CreditCard,
  FileText,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
  Search,
  Tag,
  Wallet,
  X,
} from "lucide-react"
import { motion } from "motion/react"
import * as React from "react"
import {
  storefrontApi,
  type AuthUser,
  type HostingLocation,
  type InvoiceRecord,
  type OrderSelection,
  type QuoteResponse,
} from "../../api"
import { HOSTING_LOCATIONS } from "../../catalog/data"
import { formatINR, getCycleLabel, getCycleSuffix } from "../../catalog/pricing"
import { apiJson } from "../../lib/auth-client"
import { usePublicLive } from "../../hooks/use-public-live"
import { RouteLink } from "../../router"
import { DiscordIcon } from "../brand"
import { CopyButton } from "../ui/motion-primitives"
import { OrbitalTabs } from "../ui/orbital-tabs"

interface CheckoutPageProps {
  order: OrderSelection | null
  user: AuthUser | null
  onRequireAuth: () => void
  onInvoiceCreated: (invoice: InvoiceRecord) => void
  onClearOrder: () => void
}

function describeSelection(order: OrderSelection): {
  category: string
  title: string
  specs: string
  cycleNote: string
} {
  if (order.kind === "minecraft") {
    return {
      category: `Minecraft ${order.tier[0].toUpperCase()}${order.tier.slice(1)}`,
      title: order.planName,
      specs: `${order.ramGb} GB RAM`,
      cycleNote: `${getCycleLabel(order.cycle)} billing`,
    }
  }
  if (order.kind === "hourly-lab") {
    return {
      category: `Hourly Testing Lab · ${order.tier[0].toUpperCase()}${order.tier.slice(1)}`,
      title: order.planName,
      specs: `${order.ramGb} GB × ${order.hours} ${order.hours === 1 ? "hour" : "hours"} (${formatINR(order.hourlyRatePerGbPaise)}/GB/hr)`,
      cycleNote: "One-time hourly session",
    }
  }
  if (order.kind === "discord-bot") {
    return {
      category: "Discord Bot Hosting",
      title: order.planName,
      specs: `${order.ramLabel} · ${order.cpuLabel} · ${order.storageLabel}`,
      cycleNote: `${getCycleLabel(order.cycle)} billing`,
    }
  }
  return {
    category: order.gameName,
    title: order.planName,
    specs: `${order.ramGb} GB RAM · ${order.cpuPercent}% CPU · ${order.storageGb} GB NVMe`,
    cycleNote: `${getCycleLabel(order.cycle)} billing`,
  }
}

function createIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `hb_${crypto.randomUUID()}`
  }
  return `hb_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
}

export function CheckoutPage({
  order,
  user,
  onRequireAuth,
  onInvoiceCreated,
}: CheckoutPageProps) {
  const [location, setLocation] = React.useState<HostingLocation>(
    () => (order?.location as HostingLocation | undefined) ?? "Mumbai"
  )
  const [availableLocs, setAvailableLocs] = React.useState<
    Array<{
      id: string
      slug: string
      name: string
      flag: string
      status: string
      selectable: boolean
      publicMessage: string
      priceAdjustType: "none" | "fixed_paise" | "percent"
      priceAdjustValue: number
    }>
  >([])
  const [availableEggs, setAvailableEggs] = React.useState<
    Array<{
      eggId: number
      nestId: number
      name: string
      nestName: string
      isDefault: boolean
    }>
  >([])
  const [selectedEggId, setSelectedEggId] = React.useState<number | null>(
    () => order?.eggId ?? null
  )
  const [eggSearch, setEggSearch] = React.useState("")
  const [couponInput, setCouponInput] = React.useState("")
  const [appliedCoupon, setAppliedCoupon] = React.useState<string>("")
  const [couponBusy, setCouponBusy] = React.useState(false)
  const [couponError, setCouponError] = React.useState<string | null>(null)
  const [deployLoaded, setDeployLoaded] = React.useState(false)
  const [quote, setQuote] = React.useState<QuoteResponse | null>(null)
  const [quoteLoading, setQuoteLoading] = React.useState(false)
  const [quoteError, setQuoteError] = React.useState<string | null>(null)
  const [priceConfirmed, setPriceConfirmed] = React.useState(true)

  const [submitting, setSubmitting] = React.useState(false)
  const [submitError, setSubmitError] = React.useState<string | null>(null)
  const [receipt, setReceipt] = React.useState<InvoiceRecord | null>(null)
  const [reusedIdempotency, setReusedIdempotency] = React.useState(false)
  const [receiptPayConfig, setReceiptPayConfig] = React.useState<{ enabled: boolean; mode: "sandbox" | "production" } | null>(null)
  const [walletInfo, setWalletInfo] = React.useState<{ balancePaise: number; frozen: boolean } | null>(null)
  const [receiptPayBusy, setReceiptPayBusy] = React.useState<"cashfree" | "wallet" | null>(null)
  const [confirmWalletPay, setConfirmWalletPay] = React.useState(false)
  const [receiptPayMsg, setReceiptPayMsg] = React.useState<{ tone: "success" | "error"; text: string } | null>(null)
  const [billingSummary, setBillingSummary] = React.useState<{
    name: string
    address: string
    missingFields: string[]
  } | null>(null)

  const [liveTick, setLiveTick] = React.useState(0)
  usePublicLive(["locations", "mappings", "catalog"], () => setLiveTick((n) => n + 1))

  React.useEffect(() => {
    if (!order || storefrontApi.isPreviewMode) return
    let active = true
    setDeployLoaded(false)
    const params = new URLSearchParams({
      productKind: order.kind,
      planId: order.planId,
    })
    if ("tier" in order && order.tier) params.set("tier", order.tier)
    if ("ramGb" in order && typeof order.ramGb === "number") params.set("ramGb", String(order.ramGb))
    void (async () => {
      const [deployRes, locRes] = await Promise.all([
        apiJson<{
          mapped: boolean
          defaultEggId: number | null
          defaultEggName: string | null
          locations: typeof availableLocs
          software: typeof availableEggs
        }>(`/api/public/plans/${encodeURIComponent(order.planId)}/deployment?${params.toString()}`),
        apiJson<{ items: typeof availableLocs }>(`/api/checkout/locations?${params.toString()}`),
      ])
      if (!active) return
      setDeployLoaded(true)

      const nextLocs =
        deployRes.ok && deployRes.data.mapped && deployRes.data.locations.length > 0
          ? deployRes.data.locations
          : locRes.ok && Array.isArray(locRes.data.items)
            ? locRes.data.items
            : []
      if (nextLocs.length > 0) {
        setAvailableLocs(nextLocs)
        setLocation((prev) => {
          const desired = order.location ?? prev
          const match = nextLocs.find(
            (l) =>
              l.selectable &&
              (l.name.toLowerCase() === desired.toLowerCase() || l.slug.toLowerCase() === desired.toLowerCase())
          )
          if (match) return match.name as HostingLocation
          const firstSelectable = nextLocs.find((l) => l.selectable)
          return (firstSelectable ? firstSelectable.name : prev) as HostingLocation
        })
      }

      if (deployRes.ok && Array.isArray(deployRes.data.software)) {
        setAvailableEggs(deployRes.data.software)
        setSelectedEggId((prev) => {
          const desired = order.eggId ?? prev
          if (desired && deployRes.data.software.some((e) => e.eggId === desired)) {
            return desired
          }
          return null
        })
      } else {
        setAvailableEggs([])
      }
    })()
    return () => {
      active = false
    }
  }, [order?.kind, order?.planId, order?.location, order?.eggId, liveTick])

  React.useEffect(() => {
    if (!user || storefrontApi.isPreviewMode) {
      setBillingSummary(null)
      return
    }
    let active = true
    void (async () => {
      const res = await apiJson<{
        profile: {
          firstName: string
          lastName: string
          companyName: string
          addressLine1: string
          city: string
          stateRegion: string
          postalCode: string
          country: string
        }
        completion: { missingFields: string[] }
      }>("/api/account/profile")
      if (!active || !res.ok) return
      const p = res.data.profile
      const name = [p.firstName, p.lastName].filter(Boolean).join(" ") || p.companyName || user.name
      const address = [p.addressLine1, p.city, p.stateRegion, p.postalCode, p.country].filter(Boolean).join(", ")
      setBillingSummary({ name, address, missingFields: res.data.completion.missingFields })
    })()
    return () => {
      active = false
    }
  }, [user])

  // Stable idempotency key for the active order attempt (regenerated only when order changes)
  const idempotencyKeyRef = React.useRef<string>(createIdempotencyKey())
  const submitLockRef = React.useRef(false)

  React.useEffect(() => {
    // The parent clears the selection after issuing an invoice. Keep its receipt visible.
    if (!order?.planId) return
    idempotencyKeyRef.current = createIdempotencyKey()
    setReceipt(null)
    setSubmitError(null)
    setReusedIdempotency(false)
  }, [order?.planId, order?.kind, location])

  const selectedEgg = React.useMemo(
    () => availableEggs.find((e) => e.eggId === selectedEggId) ?? null,
    [availableEggs, selectedEggId]
  )
  const eggRequired = availableEggs.length > 0 && !selectedEgg
  const filteredEggs = React.useMemo(() => {
    const q = eggSearch.trim().toLowerCase()
    if (!q) return availableEggs
    return availableEggs.filter(
      (e) => e.name.toLowerCase().includes(q) || e.nestName.toLowerCase().includes(q)
    )
  }, [availableEggs, eggSearch])

  const loadQuote = React.useCallback(async () => {
    if (!order) return
    setQuoteLoading(true)
    setQuoteError(null)
    setSubmitError(null)
    try {
      const next = await storefrontApi.getQuote({
        selection: order,
        location,
        ...(selectedEggId ? { eggId: selectedEggId } : {}),
        ...(appliedCoupon ? { couponCode: appliedCoupon } : {}),
        expectedTotalPaise: order.unitPricePaise,
      })
      setQuote(next)
      setPriceConfirmed(!next.priceChanged)
      if (appliedCoupon && next.couponError) {
        setCouponError(next.couponError)
        setAppliedCoupon("")
      } else if (next.couponCode) {
        setCouponError(null)
      }
    } catch (err) {
      setQuote(null)
      setQuoteError(err instanceof Error ? err.message : "Could not load quote.")
    } finally {
      setQuoteLoading(false)
    }
  }, [order, location, selectedEggId, appliedCoupon])

  const handleApplyCoupon = async () => {
    const clean = couponInput.trim().toUpperCase()
    if (!order) return
    if (!clean) {
      setCouponError("Enter a coupon code.")
      return
    }
    setCouponBusy(true)
    setCouponError(null)
    try {
      const next = await storefrontApi.getQuote({
        selection: order,
        location,
        ...(selectedEggId ? { eggId: selectedEggId } : {}),
        couponCode: clean,
        expectedTotalPaise: order.unitPricePaise,
      })
      if (next.couponError) {
        setCouponError(next.couponError)
        return
      }
      if (!next.couponCode) {
        setCouponError("Coupon code is not valid.")
        return
      }
      setAppliedCoupon(next.couponCode)
      setCouponInput(next.couponCode)
      setQuote(next)
      setPriceConfirmed(true)
    } catch (err) {
      setCouponError(err instanceof Error ? err.message : "Could not validate coupon.")
    } finally {
      setCouponBusy(false)
    }
  }

  const handleRemoveCoupon = () => {
    setAppliedCoupon("")
    setCouponInput("")
    setCouponError(null)
  }

  React.useEffect(() => {
    if (order && !receipt) {
      void loadQuote()
    }
  }, [loadQuote, order, receipt])

  const handleSubmit = async () => {
    if (!order || !quote || quote.unavailable || submitLockRef.current) return
    if (eggRequired) {
      setSubmitError("Select your preferred server software (egg) before issuing your invoice.")
      return
    }
    if (quote.priceChanged && !priceConfirmed) {
      setSubmitError("Confirm the updated quote total before issuing your invoice.")
      return
    }
    if (!user) {
      onRequireAuth()
      return
    }

    submitLockRef.current = true
    setSubmitting(true)
    setSubmitError(null)
    try {
      const res = await storefrontApi.createInvoice({
        quoteId: quote.quoteId,
        quoteVersion: quote.quoteVersion,
        idempotencyKey: idempotencyKeyRef.current,
        selection: order,
        location,
        ...(selectedEggId ? { eggId: selectedEggId } : {}),
        ...(appliedCoupon ? { couponCode: appliedCoupon } : {}),
        confirmedTotalPaise: quote.totalPaise,
      })
      setReceipt(res.invoice)
      setReusedIdempotency(Boolean(res.reusedFromIdempotency))
      onInvoiceCreated(res.invoice)
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Invoice creation failed.")
    } finally {
      submitLockRef.current = false
      setSubmitting(false)
    }
  }

  React.useEffect(() => {
    if (!receipt || receipt.status !== "awaiting_payment" || receipt.amountDuePaise <= 0 || !user || storefrontApi.isPreviewMode) return
    let active = true
    setConfirmWalletPay(false)
    setReceiptPayMsg(null)
    void (async () => {
      const [cfg, wal] = await Promise.all([
        apiJson<{ enabled: boolean; mode: "sandbox" | "production" }>("/api/payments/config"),
        apiJson<{ balancePaise: number; frozen?: boolean }>("/api/wallet"),
      ])
      if (!active) return
      if (cfg.ok) setReceiptPayConfig({ enabled: cfg.data.enabled, mode: cfg.data.mode })
      if (wal.ok && typeof wal.data.balancePaise === "number") {
        setWalletInfo({ balancePaise: wal.data.balancePaise, frozen: Boolean(wal.data.frozen) })
      }
    })()
    return () => {
      active = false
    }
  }, [receipt?.id, receipt?.status, receipt?.amountDuePaise, user])

  const handleReceiptCashfreePay = async () => {
    if (!receipt) return
    setReceiptPayBusy("cashfree")
    setReceiptPayMsg(null)
    try {
      const res = await apiJson<{ checkoutUrl?: string; zeroTotalPaid?: boolean; error?: string }>(
        "/api/payments/checkout/create",
        { method: "POST", body: JSON.stringify({ invoiceId: receipt.id }) }
      )
      if (!res.ok) {
        setReceiptPayMsg({ tone: "error", text: res.data?.error ?? "Could not start Cashfree checkout." })
        return
      }
      if (res.data.zeroTotalPaid) {
        setReceipt({ ...receipt, status: "paid", statusLabel: "Paid (Free)" })
        return
      }
      if (res.data.checkoutUrl) {
        window.location.href = res.data.checkoutUrl
        return
      }
      setReceiptPayMsg({ tone: "error", text: "Checkout URL unavailable. Please open the invoice to retry." })
    } catch (err) {
      setReceiptPayMsg({ tone: "error", text: (err as Error).message || "Could not start Cashfree checkout." })
    } finally {
      setReceiptPayBusy(null)
    }
  }

  const handleReceiptWalletPay = async () => {
    if (!receipt) return
    setReceiptPayBusy("wallet")
    setReceiptPayMsg(null)
    try {
      const res = await apiJson<{ ok?: boolean; balanceAfterPaise?: number; error?: string }>(
        `/api/invoices/${encodeURIComponent(receipt.id)}/payments/wallet`,
        { method: "POST" }
      )
      if (!res.ok) {
        setReceiptPayMsg({ tone: "error", text: res.data?.error ?? "Could not pay with wallet." })
        setConfirmWalletPay(false)
        return
      }
      if (typeof res.data.balanceAfterPaise === "number") {
        setWalletInfo((prev) => ({ balancePaise: res.data.balanceAfterPaise!, frozen: prev?.frozen ?? false }))
      }
      setConfirmWalletPay(false)
      setReceipt({ ...receipt, status: "paid", statusLabel: "Paid (Wallet)" })
      setReceiptPayMsg({
        tone: "success",
        text: `Paid using your HypeBite Wallet. Remaining balance: ${formatINR(res.data.balanceAfterPaise ?? 0)}.`,
      })
    } catch (err) {
      setReceiptPayMsg({ tone: "error", text: (err as Error).message || "Wallet payment failed." })
      setConfirmWalletPay(false)
    } finally {
      setReceiptPayBusy(null)
    }
  }

  if (!order && !receipt) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center sm:px-6 lg:px-8">
        <div className="rounded-2xl border border-border bg-card p-10">
          <FileText className="mx-auto size-8 text-silver/70" aria-hidden="true" />
          <h1 className="mt-4 text-2xl font-semibold text-foreground">No plan selected</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Choose a Minecraft, Hourly Lab, Discord Bot, or Game Server plan to review your quote
            and generate an invoice.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <RouteLink
              to="/minecraft/budget"
              className="inline-flex min-h-11 items-center rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground"
            >
              Browse Minecraft plans
            </RouteLink>
            <RouteLink
              to="/games"
              className="inline-flex min-h-11 items-center rounded-xl border border-border bg-background px-5 text-sm font-medium text-foreground"
            >
              Browse Game servers
            </RouteLink>
          </div>
        </div>
      </div>
    )
  }

  // Calm receipt view marked "Awaiting payment" (reserves "Server online" for future confirmed provisioning)
  if (receipt) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:px-8">
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          className="rounded-2xl border border-border bg-card p-6 sm:p-8"
        >
          <div className="flex flex-col gap-4 border-b border-border pb-6 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <div className={`inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] ${receipt.status === "paid" ? "text-success" : "text-warning"}`}>
                <CheckCircle2 className="size-4" aria-hidden="true" />
                <span>{receipt.status === "paid" ? (receipt.amountDuePaise === 0 ? "Paid — No payment required" : "Paid") : "Awaiting payment"}</span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <h1 className="font-mono text-2xl font-semibold text-foreground sm:text-3xl tabular-nums">
                  {receipt.invoiceNumber}
                </h1>
                <CopyButton text={receipt.invoiceNumber} label="Copy" />
              </div>
              <p className="mt-1.5 text-sm text-foreground/90">
                {receipt.status === "paid" && receipt.amountDuePaise === 0
                  ? "Your total is ₹0 — payment was skipped and your order is confirmed for delivery."
                  : "Invoice created. You can find it under Billing."}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Location: {receipt.location}
                {receipt.selection?.eggName ? ` · Software: ${receipt.selection.eggName}` : ""} · Issued to {receipt.customerEmail}
              </p>
            </div>
            <div className="text-left sm:text-right">
              <div className="text-xs text-muted-foreground">
                {receipt.status === "paid" ? "Amount paid" : "Amount due"}
              </div>
              <div className="mt-0.5 font-[family-name:var(--font-display)] text-3xl font-semibold text-foreground tabular-nums">
                {formatINR(receipt.amountDuePaise)}
              </div>
            </div>
          </div>

          {receipt.simulated && (
            <div className="mt-5 rounded-xl border border-warning/35 bg-warning/10 px-4 py-3 text-xs text-warning">
              Demo receipt (preview mode): saved locally in your browser. No real charge or live
              server provisioning has been initiated.
            </div>
          )}

          {reusedIdempotency && (
            <div className="mt-4 rounded-xl border border-border bg-surface-subtle px-4 py-3 text-xs text-muted-foreground">
              Returned your existing invoice for this submission idempotency key to prevent a
              duplicate invoice.
            </div>
          )}

          <div className="mt-6">
            <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-silver/80">
              Line items
            </h2>
            <ul className="mt-3 divide-y divide-border/70 border-y border-border/70">
              {receipt.lineItems.map((item, idx) => (
                <li key={idx} className="flex items-start justify-between gap-4 py-3.5 text-sm">
                  <div>
                    <p className="font-medium text-foreground">{item.description}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{item.detail}</p>
                  </div>
                  <span className="shrink-0 font-mono font-medium text-foreground tabular-nums">
                    {formatINR(item.amountPaise)}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {/* Notification delivery notes */}
          <div className="mt-6 space-y-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-silver/80">
              Receipt notifications
            </h2>
            {receipt.notifications.map((notif, idx) => (
              <div
                key={idx}
                className="flex items-start gap-3 rounded-xl border border-border bg-surface-subtle px-4 py-3 text-xs"
              >
                {notif.channel === "email" ? (
                  <Mail className="mt-0.5 size-4 shrink-0 text-silver" aria-hidden="true" />
                ) : (
                  <DiscordIcon
                    className={`mt-0.5 size-4 shrink-0 ${
                      notif.status === "preview_blocked" ? "text-warning" : "text-discord"
                    }`}
                  />
                )}
                <div>
                  <p className="font-medium text-foreground">
                    {notif.channel === "email" ? "Invoice Issued Email" : "Invoice Issued Discord DM"}
                    {" · "}
                    <span
                      className={
                        notif.status === "preview_blocked" ? "text-warning" : "text-muted-foreground"
                      }
                    >
                      {notif.target}
                    </span>
                  </p>
                  <p className="mt-0.5 text-muted-foreground">{notif.note}</p>
                </div>
              </div>
            ))}
          </div>

          {receiptPayMsg && (
            <div
              className={`mt-6 rounded-xl border px-4 py-3 text-xs ${
                receiptPayMsg.tone === "success"
                  ? "border-success/35 bg-success/10 text-success"
                  : "border-destructive/40 bg-destructive/10 text-destructive"
              }`}
            >
              {receiptPayMsg.text}
            </div>
          )}

          {receipt.status === "awaiting_payment" && receipt.amountDuePaise > 0 && !receipt.simulated && (
            (() => {
              const walletBalance = walletInfo?.balancePaise ?? 0
              const walletFrozen = Boolean(walletInfo?.frozen)
              const canAffordWallet = !walletFrozen && walletInfo !== null && walletBalance >= receipt.amountDuePaise
              const shortfall = Math.max(0, receipt.amountDuePaise - walletBalance)
              return (
                <div className="mt-6 rounded-2xl border border-silver/25 bg-surface-subtle p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-silver/85">
                      Choose payment method
                    </h2>
                    {walletInfo !== null && (
                      <span className="text-xs text-muted-foreground tabular-nums">
                        Wallet balance: <strong className="text-foreground">{formatINR(walletBalance)}</strong>
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2.5">
                    {receiptPayConfig?.enabled && (
                      <button
                        type="button"
                        disabled={Boolean(receiptPayBusy)}
                        onClick={() => void handleReceiptCashfreePay()}
                        className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                      >
                        {receiptPayBusy === "cashfree" ? <Loader2 className="size-4 animate-spin" /> : <CreditCard className="size-4" />}
                        <span>Pay with Cashfree ({formatINR(receipt.amountDuePaise)})</span>
                      </button>
                    )}
                    {confirmWalletPay ? (
                      <div className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-silver/45 bg-background p-1.5">
                        <button
                          type="button"
                          disabled={Boolean(receiptPayBusy)}
                          onClick={() => void handleReceiptWalletPay()}
                          className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-50"
                        >
                          {receiptPayBusy === "wallet" ? <Loader2 className="size-3.5 animate-spin" /> : <Wallet className="size-3.5" />}
                          <span>Confirm {formatINR(receipt.amountDuePaise)}</span>
                        </button>
                        <button
                          type="button"
                          disabled={receiptPayBusy === "wallet"}
                          onClick={() => setConfirmWalletPay(false)}
                          className="inline-flex min-h-8 items-center rounded-lg px-2.5 text-xs text-muted-foreground hover:text-foreground"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={!canAffordWallet || Boolean(receiptPayBusy)}
                        onClick={() => setConfirmWalletPay(true)}
                        className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-silver/40 bg-background px-5 text-sm font-medium text-foreground transition-colors hover:border-silver hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Wallet className="size-4" aria-hidden="true" />
                        <span>Pay with Wallet ({formatINR(receipt.amountDuePaise)})</span>
                      </button>
                    )}
                  </div>
                  {walletInfo !== null && (walletFrozen ? (
                    <p className="text-[11px] text-destructive">Your wallet is currently frozen. Use Cashfree or contact support.</p>
                  ) : !canAffordWallet ? (
                    <p className="text-[11px] text-muted-foreground tabular-nums">
                      You need {formatINR(shortfall)} more in your wallet to pay this invoice.{" "}
                      <RouteLink to="/dashboard/wallet" className="text-silver underline underline-offset-2 hover:text-foreground">
                        Add funds
                      </RouteLink>
                    </p>
                  ) : null)}
                </div>
              )
            })()
          )}

          <div className="mt-8 flex flex-wrap items-center gap-3">
            {receipt.status === "paid" && (
              <RouteLink
                to="/dashboard/services"
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground"
              >
                <span>Open my servers</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </RouteLink>
            )}
            <RouteLink
              to={`/invoices/${receipt.id}`}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-background px-5 text-sm font-medium text-foreground hover:border-silver/45"
            >
              <span>Open invoice detail</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </RouteLink>
            <RouteLink
              to="/invoices"
              className="inline-flex min-h-11 items-center rounded-xl border border-border bg-background px-5 text-sm font-medium text-foreground hover:border-silver/45"
            >
              View all invoices
            </RouteLink>
          </div>
        </motion.section>
      </div>
    )
  }

  const info = describeSelection(order!)
  const authReady = Boolean(user && user.emailVerified && user.discord)

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 pb-28 sm:px-6 lg:px-8 lg:pb-16">
      <RouteLink
        to={order!.sourceRoute}
        className="mb-6 inline-flex min-h-9 items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        <span>Back to plan selection</span>
      </RouteLink>

      <div className="grid gap-8 lg:grid-cols-12">
        {/* Left: calm configuration & review */}
        <div className="space-y-6 lg:col-span-7">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-silver/75">
              Checkout Review
            </p>
            <h1 className="mt-1.5 text-3xl font-semibold tracking-[-0.025em] text-foreground">
              Confirm order &amp; issue invoice
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Review your server location and authoritative quote below. Issuing an invoice creates
              an order receipt marked “Awaiting payment.”
            </p>
          </div>

          {/* Shared-element selected plan card */}
          <motion.div
            layoutId={`plan-card-${order!.planId}`}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            className="rounded-2xl border border-silver/30 bg-card p-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">
                  {info.category}
                </p>
                <h2 className="mt-1 text-2xl font-semibold tracking-[-0.02em] text-foreground">
                  {info.title}
                </h2>
                <p className="mt-1.5 text-sm text-silver/85">{info.specs}</p>
                <p className="mt-1 text-xs text-muted-foreground">{info.cycleNote}</p>
              </div>
              <div className="text-left sm:text-right">
                <div className="text-xs text-muted-foreground">Catalog rate</div>
                <div className="mt-0.5 font-[family-name:var(--font-display)] text-2xl font-semibold text-foreground tabular-nums">
                  {formatINR(order!.unitPricePaise)}
                  {order!.kind !== "hourly-lab" && (
                    <span className="text-xs font-normal text-muted-foreground">
                      {getCycleSuffix(order!.cycle)}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </motion.div>

          {/* Preferred data center location */}
          <section className="rounded-2xl border border-border bg-card p-6">
            <h2 className="text-sm font-semibold uppercase tracking-[0.12em] text-silver/80">
              Preferred location
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Node availability is checked live when fetching your quote.
            </p>
            <div className="mt-4">
              {availableLocs.length > 0 ? (
                <div className="grid gap-2.5 sm:grid-cols-3" role="radiogroup" aria-label="Preferred hosting location">
                  {availableLocs.map((loc) => {
                    const selected = location.toLowerCase() === loc.name.toLowerCase() || location.toLowerCase() === loc.slug.toLowerCase()
                    const adjLabel =
                      loc.priceAdjustType === "fixed_paise" && loc.priceAdjustValue !== 0
                        ? `${loc.priceAdjustValue > 0 ? "+" : ""}₹${Math.round(loc.priceAdjustValue / 100)}`
                        : loc.priceAdjustType === "percent" && loc.priceAdjustValue !== 0
                          ? `${loc.priceAdjustValue > 0 ? "+" : ""}${loc.priceAdjustValue}%`
                          : null
                    return (
                      <button
                        key={loc.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={!loc.selectable}
                        onClick={() => setLocation(loc.name as HostingLocation)}
                        className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition-colors ${
                          selected
                            ? "border-silver bg-accent text-foreground"
                            : loc.selectable
                              ? "border-border bg-surface-subtle text-foreground hover:border-silver/45"
                              : "cursor-not-allowed border-border/60 bg-surface-subtle/50 text-muted-foreground opacity-70"
                        }`}
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="text-sm font-semibold">
                            <span className="mr-1.5" aria-hidden="true">{loc.flag}</span>
                            {loc.name}
                          </span>
                          {adjLabel && (
                            <span className="font-mono text-[10px] text-silver">{adjLabel}</span>
                          )}
                        </div>
                        <span
                          className={`mt-1 text-[10px] font-semibold uppercase tracking-wider ${
                            loc.selectable ? "text-success" : "text-warning"
                          }`}
                        >
                          {loc.selectable ? "Available" : loc.status.replaceAll("_", " ")}
                        </span>
                        {!loc.selectable && loc.publicMessage && (
                          <span className="mt-1 text-[11px] leading-snug text-muted-foreground">
                            {loc.publicMessage}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              ) : (
                <OrbitalTabs
                  ariaLabel="Preferred hosting location"
                  layoutId="checkout-location-ring"
                  size="sm"
                  value={location}
                  onChange={setLocation}
                  options={HOSTING_LOCATIONS.map((loc) => ({ value: loc, label: loc }))}
                />
              )}
            </div>
          </section>

          {/* Server software (Egg) selector */}
          <section className="rounded-2xl border border-border bg-card p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold uppercase tracking-[0.12em] text-silver/80">
                <Cpu className="size-4" aria-hidden="true" />
                Server software (Egg)
                {availableEggs.length > 0 && <span className="text-warning">*</span>}
              </h2>
              {selectedEgg && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-success">
                  <CheckCircle2 className="size-3.5" aria-hidden="true" />
                  {selectedEgg.name}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Choose the compatible software image to install on your server.
            </p>
            {!deployLoaded && !storefrontApi.isPreviewMode ? (
              <div className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                Loading compatible software...
              </div>
            ) : availableEggs.length === 0 ? (
              <p className="mt-3 text-xs text-muted-foreground">
                Default software for this plan will be configured automatically during provisioning.
              </p>
            ) : (
              <>
                {availableEggs.length > 6 && (
                  <div className="relative mt-3">
                    <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                    <input
                      type="text"
                      value={eggSearch}
                      onChange={(e) => setEggSearch(e.target.value)}
                      placeholder="Search available software..."
                      className="h-9 w-full rounded-lg border border-input bg-background pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground/70 focus-visible:outline-2 focus-visible:outline-ring"
                    />
                  </div>
                )}
                <div className="mt-4 grid gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="Server software egg">
                  {filteredEggs.map((egg) => {
                    const selected = selectedEggId === egg.eggId
                    return (
                      <button
                        key={egg.eggId}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setSelectedEggId(egg.eggId)}
                        className={`flex items-center justify-between gap-2 rounded-xl border p-3.5 text-left transition-colors ${
                          selected
                            ? "border-silver bg-accent text-foreground"
                            : "border-border bg-surface-subtle text-foreground hover:border-silver/45"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold">{egg.name}</div>
                          {egg.nestName && (
                            <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                              {egg.nestName}
                            </div>
                          )}
                        </div>
                        {egg.isDefault && (
                          <span className="shrink-0 rounded-full border border-silver/30 bg-background px-2 py-0.5 text-[10px] font-medium text-silver">
                            Recommended
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </>
            )}
          </section>

          {/* Account readiness */}
          <section className="rounded-2xl border border-border bg-card p-6">
            <h2 className="text-sm font-semibold uppercase tracking-[0.12em] text-silver/80">
              Account &amp; notifications
            </h2>
            {authReady && user ? (
              <div className="mt-3 space-y-2 text-sm">
                <p className="text-foreground">
                  Signed in as <span className="font-medium">{user.email}</span>
                </p>
                <p className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                  <DiscordIcon className="size-4 text-discord" />
                  <span>Linked Discord: @{user.discord?.username}</span>
                </p>
              </div>
            ) : (
              <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-muted-foreground">
                  Sign in with email verification and a linked Discord account to issue an
                  invoice. Your selected plan stays preserved.
                </p>
                <button
                  type="button"
                  onClick={onRequireAuth}
                  className="inline-flex min-h-10 items-center whitespace-nowrap shrink-0 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground"
                >
                  Sign in to continue
                </button>
              </div>
            )}
          </section>
        </div>

        {/* Right: Sticky order summary & quote status states */}
        <aside className="lg:col-span-5">
          <div className="sticky top-24 rounded-2xl border border-border bg-card p-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold uppercase tracking-[0.14em] text-silver/80">
                Order Summary
              </h2>
              <button
                type="button"
                onClick={() => void loadQuote()}
                disabled={quoteLoading}
                className="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
              >
                <RefreshCw
                  className={`size-3.5 ${quoteLoading ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>Refresh quote</span>
              </button>
            </div>

            {quoteLoading && (
              <div className="mt-6 space-y-3" aria-busy="true">
                <div className="h-4 w-2/3 animate-pulse rounded bg-accent" />
                <div className="h-4 w-1/2 animate-pulse rounded bg-accent" />
                <div className="mt-4 h-8 w-1/3 animate-pulse rounded bg-accent" />
              </div>
            )}

            {!quoteLoading && quoteError && (
              <div className="mt-5 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm">
                <div className="flex items-start gap-2.5 text-destructive">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>{quoteError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void loadQuote()}
                  className="mt-3 inline-flex min-h-9 items-center rounded-lg border border-destructive/40 px-3.5 text-xs font-medium text-foreground hover:bg-destructive/15"
                >
                  Retry quote
                </button>
              </div>
            )}

            {!quoteLoading && quote && (
              <div className="mt-5 space-y-4">
                {quote.unavailable && (
                  <div className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-xs text-warning">
                    <p className="font-semibold">Plan unavailable at {quote.location}</p>
                    <p className="mt-1 text-warning/90">{quote.unavailableReason}</p>
                    {quote.availableLocations.length > 0 && (
                      <p className="mt-2 text-foreground/90">
                        Try switching to {quote.availableLocations.join(" or ")}.
                      </p>
                    )}
                  </div>
                )}

                {quote.priceChanged && (
                  <div className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-xs">
                    <p className="font-semibold text-warning">Updated quote requires confirmation</p>
                    <p className="mt-1 text-muted-foreground tabular-nums">
                      Previous total: {formatINR(quote.previousTotalPaise ?? quote.subtotalPaise)} →
                      Updated total: <strong className="text-foreground">{formatINR(quote.totalPaise)}</strong>
                    </p>
                    <label className="mt-3 flex cursor-pointer items-center gap-2 text-foreground">
                      <input
                        type="checkbox"
                        checked={priceConfirmed}
                        onChange={(e) => setPriceConfirmed(e.target.checked)}
                        className="size-4 accent-foreground"
                      />
                      <span>I confirm the updated total of {formatINR(quote.totalPaise)}.</span>
                    </label>
                  </div>
                )}

                {billingSummary && (
                  <div className="rounded-xl border border-border bg-surface-subtle p-3.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-foreground">Billing details</span>
                      <RouteLink
                        to="/profile"
                        className="font-medium text-silver underline underline-offset-4 hover:text-foreground"
                      >
                        Edit profile
                      </RouteLink>
                    </div>
                    <p className="mt-1 text-foreground/90">{billingSummary.name}</p>
                    {billingSummary.address && (
                      <p className="mt-0.5 text-muted-foreground">{billingSummary.address}</p>
                    )}
                    {billingSummary.missingFields.length > 0 && (
                      <p className="mt-1.5 text-warning">
                        Missing: {billingSummary.missingFields.join(", ")}
                      </p>
                    )}
                  </div>
                )}

                <div className="rounded-xl border border-border bg-surface-subtle p-3.5 text-xs">
                  <div className="flex items-center gap-1.5 font-medium text-foreground">
                    <Tag className="size-3.5 text-silver" aria-hidden="true" />
                    <span>Coupon code</span>
                  </div>
                  {appliedCoupon && quote.couponCode ? (
                    <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-success/40 bg-success/10 px-3 py-2">
                      <div className="min-w-0">
                        <span className="font-mono font-semibold text-success">{quote.couponCode}</span>
                        <span className="ml-2 text-muted-foreground">
                          −{formatINR(quote.discountPaise ?? 0)} applied
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={handleRemoveCoupon}
                        aria-label="Remove coupon"
                        className="inline-flex size-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                      >
                        <X className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <form
                      className="mt-2.5 flex gap-2"
                      onSubmit={(e) => {
                        e.preventDefault()
                        void handleApplyCoupon()
                      }}
                    >
                      <input
                        type="text"
                        value={couponInput}
                        onChange={(e) => {
                          setCouponInput(e.target.value.toUpperCase())
                          if (couponError) setCouponError(null)
                        }}
                        placeholder="Enter promo code"
                        aria-label="Coupon code"
                        className="h-9 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 font-mono text-xs uppercase text-foreground placeholder:font-sans placeholder:normal-case placeholder:text-muted-foreground/70 focus-visible:outline-2 focus-visible:outline-ring"
                      />
                      <button
                        type="submit"
                        disabled={couponBusy || !couponInput.trim()}
                        className="inline-flex h-9 shrink-0 items-center justify-center rounded-lg border border-silver/35 bg-background px-3.5 text-xs font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-50"
                      >
                        {couponBusy ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : "Apply"}
                      </button>
                    </form>
                  )}
                  {couponError && (
                    <p role="alert" className="mt-2 text-[11px] text-destructive">
                      {couponError}
                    </p>
                  )}
                </div>

                <dl className="space-y-2.5 border-t border-border pt-4 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted-foreground">Subtotal ({quote.quantityLabel})</dt>
                    <dd className="font-mono text-foreground tabular-nums">
                      {formatINR(quote.subtotalPaise)}
                    </dd>
                  </div>
                  {(quote.discountPaise ?? 0) > 0 && (
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-success">
                        Discount{quote.couponCode ? ` (${quote.couponCode})` : ""}
                      </dt>
                      <dd className="font-mono font-medium text-success tabular-nums">
                        −{formatINR(quote.discountPaise ?? 0)}
                      </dd>
                    </div>
                  )}
                  {quote.feesPaise !== undefined && (
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-muted-foreground">Adjustment / fee</dt>
                      <dd className="font-mono text-foreground tabular-nums">
                        {formatINR(quote.feesPaise)}
                      </dd>
                    </div>
                  )}
                  {quote.taxesPaise !== undefined && (
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-muted-foreground">Taxes</dt>
                      <dd className="font-mono text-foreground tabular-nums">
                        {formatINR(quote.taxesPaise)}
                      </dd>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted-foreground">Location</dt>
                    <dd className="text-foreground">{quote.location}</dd>
                  </div>
                  {availableEggs.length > 0 && (
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-muted-foreground">Software</dt>
                      <dd className={`truncate max-w-[180px] ${selectedEgg ? "text-foreground" : "text-warning"}`}>
                        {selectedEgg ? selectedEgg.name : "Select software"}
                      </dd>
                    </div>
                  )}
                </dl>

                <div className="flex items-baseline justify-between gap-2 border-t border-border pt-4">
                  <span className="text-sm font-medium text-muted-foreground">Total due</span>
                  <span className="font-[family-name:var(--font-display)] text-3xl font-semibold text-foreground tabular-nums">
                    {formatINR(quote.totalPaise)}
                  </span>
                </div>

                {submitError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-xs text-destructive"
                  >
                    {submitError}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => void handleSubmit()}
                  disabled={
                    submitting ||
                    quoteLoading ||
                    Boolean(quote.unavailable) ||
                    eggRequired ||
                    (Boolean(quote.priceChanged) && !priceConfirmed)
                  }
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-45"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                      <span>{quote.totalPaise === 0 ? "Completing free order..." : "Issuing invoice..."}</span>
                    </>
                  ) : authReady ? (
                    <span>{quote.totalPaise === 0 ? "Get server free (₹0)" : "Create invoice"}</span>
                  ) : (
                    <span>{quote.totalPaise === 0 ? "Sign in & get server free" : "Sign in & create invoice"}</span>
                  )}
                </button>

                <div className="flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
                  <Lock className="size-3" aria-hidden="true" />
                  <span className="font-mono">
                    Idempotency key protected · {storefrontApi.isPreviewMode ? "Preview mode" : "Live API"}
                  </span>
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Compact mobile sticky bottom summary bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 px-4 py-3 backdrop-blur-md lg:hidden">
        <div className="mx-auto flex max-w-xl items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-xs text-muted-foreground">{info.title}</p>
            <p className="font-[family-name:var(--font-display)] text-lg font-semibold text-foreground tabular-nums">
              {quote ? formatINR(quote.totalPaise) : formatINR(order!.unitPricePaise)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={
              submitting ||
              quoteLoading ||
              !quote ||
              Boolean(quote.unavailable) ||
              eggRequired ||
              (Boolean(quote.priceChanged) && !priceConfirmed)
            }
            className="inline-flex min-h-11 items-center whitespace-nowrap shrink-0 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:opacity-45"
          >
            {submitting ? "Issuing..." : authReady ? "Create invoice" : "Sign in"}
          </button>
        </div>
      </div>
    </div>
  )
}
