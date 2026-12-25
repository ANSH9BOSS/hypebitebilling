import { ArrowRight, Search } from "lucide-react"
import * as React from "react"
import { usePublicLive } from "../../hooks/use-public-live"
import { apiJson } from "../../lib/auth-client"
import { RouteLink } from "../../router"

interface CatalogPlanRow {
  plan_id: string
  product_kind: string
  tier: string | null
  subcategory: string | null
  name: string
  description: string
  ram_gb: string | null
  cpu_percent: number | null
  storage_gb: string | null
  backups: number | null
  databases: number | null
  ports: number | null
  weekly_paise: number | null
  monthly_paise: number | null
  yearly_paise: number | null
  hourly_rate_per_gb_paise: number | null
  availability_status: string | null
}

const CATEGORY_META: Record<string, { label: string; route: string; order: number }> = {
  minecraft: { label: "Minecraft Hosting", route: "/minecraft/budget", order: 1 },
  "hourly-lab": { label: "Hourly Testing Lab", route: "/minecraft/testing", order: 2 },
  "discord-bot": { label: "Discord Bot Hosting", route: "/discord-bots", order: 3 },
  game: { label: "Game Servers", route: "/games", order: 4 },
  vps: { label: "VPS Hosting", route: "/vps", order: 5 },
  vds: { label: "Custom VDS", route: "/#vds-hosting", order: 6 },
}

function fmtInr(paise: number | null | undefined): string {
  if (typeof paise !== "number" || !Number.isFinite(paise)) return "—"
  const frac = paise % 100 === 0 ? 0 : 2
  return `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: frac, maximumFractionDigits: 2 })}`
}

function planActionRoute(plan: CatalogPlanRow): string {
  if (plan.product_kind === "minecraft") {
    return `/minecraft/${plan.tier || "budget"}`
  }
  if (plan.product_kind === "hourly-lab") return "/minecraft/testing"
  if (plan.product_kind === "discord-bot") return "/discord-bots"
  if (plan.product_kind === "game") {
    return plan.subcategory ? `/games/${encodeURIComponent(plan.subcategory)}` : "/games"
  }
  if (plan.product_kind === "vps") return "/vps"
  return "/#vds-hosting"
}

export function PricingPage() {
  const [plans, setPlans] = React.useState<CatalogPlanRow[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [activeKind, setActiveKind] = React.useState<string>("all")
  const [query, setQuery] = React.useState("")

  const load = React.useCallback(async () => {
    setError(null)
    const res = await apiJson<{ items: CatalogPlanRow[] }>("/api/catalog/plans")
    if (res.ok && Array.isArray(res.data.items)) {
      setPlans(res.data.items)
      document.title = "Hosting Plans & INR Pricing — HypeBite Hosting"
    } else {
      setError("Unable to load published pricing right now.")
    }
    setLoading(false)
  }, [])

  React.useEffect(() => {
    void load()
  }, [load])

  usePublicLive(["catalog", "locations", "mappings"], () => {
    void load()
  })

  const kinds = React.useMemo(() => {
    const present = Array.from(new Set(plans.map((p) => p.product_kind)))
    return present.sort((a, b) => (CATEGORY_META[a]?.order ?? 99) - (CATEGORY_META[b]?.order ?? 99))
  }, [plans])

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    return plans.filter((p) => {
      if (activeKind !== "all" && p.product_kind !== activeKind) return false
      if (!q) return true
      return (
        p.name.toLowerCase().includes(q) ||
        (p.tier ?? "").toLowerCase().includes(q) ||
        (p.subcategory ?? "").toLowerCase().includes(q) ||
        p.product_kind.toLowerCase().includes(q)
      )
    })
  }, [plans, activeKind, query])

  const grouped = React.useMemo(() => {
    const map = new Map<string, CatalogPlanRow[]>()
    for (const p of filtered) {
      const list = map.get(p.product_kind) ?? []
      list.push(p)
      map.set(p.product_kind, list)
    }
    return Array.from(map.entries()).sort(
      ([a], [b]) => (CATEGORY_META[a]?.order ?? 99) - (CATEGORY_META[b]?.order ?? 99)
    )
  }, [filtered])

  return (
    <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
      <header className="flex flex-col gap-4 border-b border-border pb-8 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-2xl">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-silver">
            Live Catalog Pricing
          </p>
          <h1 className="mt-2 font-[family-name:var(--font-display)] text-3xl font-semibold tracking-tight text-foreground sm:text-5xl">
            Plans &amp; Pricing (INR)
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            All published HypeBite Hosting plans, hardware specifications, and billing durations displayed directly from our live catalog in Indian Rupees (₹).
          </p>
        </div>
        <RouteLink
          to="/contact"
          className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-border bg-card px-4 text-xs font-medium text-foreground transition-colors hover:border-silver/50"
        >
          Ask about custom plans
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </RouteLink>
      </header>

      {/* Filters */}
      <div className="mt-6 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setActiveKind("all")}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              activeKind === "all"
                ? "bg-primary text-primary-foreground"
                : "border border-border bg-card text-muted-foreground hover:text-foreground"
            }`}
          >
            All ({plans.length})
          </button>
          {kinds.map((k) => {
            const count = plans.filter((p) => p.product_kind === k).length
            return (
              <button
                key={k}
                type="button"
                onClick={() => setActiveKind(k)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  activeKind === k
                    ? "bg-primary text-primary-foreground"
                    : "border border-border bg-card text-muted-foreground hover:text-foreground"
                }`}
              >
                {CATEGORY_META[k]?.label ?? k} ({count})
              </button>
            )
          })}
        </div>
        <label className="relative block w-full lg:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter plans or games…"
            className="h-9 w-full rounded-xl border border-border bg-card pl-9 pr-3 text-xs text-foreground focus:border-silver focus:outline-none"
          />
        </label>
      </div>

      {loading ? (
        <div className="mt-8 rounded-2xl border border-border bg-card p-10 text-center text-sm text-muted-foreground">
          Loading published catalog prices…
        </div>
      ) : error ? (
        <div className="mt-8 rounded-2xl border border-destructive/35 bg-card p-8 text-center space-y-3">
          <p className="text-sm text-muted-foreground">{error}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground"
          >
            Retry
          </button>
        </div>
      ) : grouped.length === 0 ? (
        <div className="mt-8 rounded-2xl border border-border bg-card p-10 text-center text-sm text-muted-foreground">
          No plans match your filter.
        </div>
      ) : (
        <div className="mt-8 space-y-10">
          {grouped.map(([kind, rows]) => {
            const meta = CATEGORY_META[kind] ?? { label: kind, route: "/", order: 99 }
            const isHourly = kind === "hourly-lab"
            const isInquiry = kind === "vps" || kind === "vds"
            return (
              <section key={kind} className="rounded-2xl border border-border bg-card overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-subtle px-5 py-4">
                  <div>
                    <h2 className="text-base font-semibold text-foreground">{meta.label}</h2>
                    <p className="text-xs text-muted-foreground">
                      {isHourly
                        ? "One-time hourly sessions (1–24 hours). Priced per GB RAM per hour in INR."
                        : isInquiry
                          ? "Custom configurations scoped directly with HypeBite Hosting before invoicing."
                          : "Published recurring rates in INR (₹) with hardware allocations shown per plan."}
                    </p>
                  </div>
                  <RouteLink
                    to={meta.route}
                    className="inline-flex items-center gap-1 text-xs font-medium text-foreground hover:underline"
                  >
                    Configure <ArrowRight className="size-3.5" aria-hidden="true" />
                  </RouteLink>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full min-w-[700px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                        <th className="px-5 py-3 font-semibold">Plan</th>
                        <th className="px-3 py-3 font-semibold">Specs</th>
                        {isHourly ? (
                          <th className="px-3 py-3 font-semibold">Hourly Rate</th>
                        ) : (
                          <>
                            <th className="px-3 py-3 font-semibold">Monthly</th>
                            <th className="px-3 py-3 font-semibold">Weekly / Yearly</th>
                          </>
                        )}
                        <th className="px-3 py-3 font-semibold">Status</th>
                        <th className="px-5 py-3 text-right font-semibold">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {rows.map((p) => {
                        const ram = p.ram_gb ? `${Number(p.ram_gb)} GB RAM` : null
                        const cpu = p.cpu_percent ? `${p.cpu_percent}% CPU` : null
                        const disk = p.storage_gb ? `${Number(p.storage_gb)} GB NVMe` : null
                        const extras = [
                          typeof p.backups === "number" && p.backups > 0
                            ? `${p.backups} ${p.backups === 1 ? "backup" : "backups"}`
                            : null,
                          typeof p.databases === "number" && p.databases > 0
                            ? `${p.databases} ${p.databases === 1 ? "database" : "databases"}`
                            : null,
                          typeof p.ports === "number" && p.ports > 0
                            ? `${p.ports} ${p.ports === 1 ? "port" : "ports"}`
                            : null,
                        ].filter(Boolean)
                        const specLine = [ram, cpu, disk].filter(Boolean).join(" · ") || "Custom spec"
                        return (
                          <tr key={p.plan_id} className="hover:bg-surface-subtle/60">
                            <td className="px-5 py-3">
                              <span className="font-medium text-foreground">{p.name}</span>
                              {p.tier && (
                                <span className="ml-2 rounded border border-border px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                                  {p.tier}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-3 text-muted-foreground">
                              <span className="text-foreground/90">{specLine}</span>
                              {extras.length > 0 && (
                                <span className="block text-[11px]">{extras.join(" · ")}</span>
                              )}
                            </td>
                            {isHourly ? (
                              <td className="px-3 py-3 font-mono font-semibold text-foreground">
                                {p.hourly_rate_per_gb_paise
                                  ? `${fmtInr(p.hourly_rate_per_gb_paise)}/GB/hr`
                                  : "—"}
                                {p.hourly_rate_per_gb_paise && p.ram_gb ? (
                                  <span className="block text-[11px] font-normal text-muted-foreground">
                                    {fmtInr(Math.round(p.hourly_rate_per_gb_paise * Number(p.ram_gb)))}/hr total
                                  </span>
                                ) : null}
                              </td>
                            ) : (
                              <>
                                <td className="px-3 py-3 font-mono font-semibold text-foreground">
                                  {p.monthly_paise ? `${fmtInr(p.monthly_paise)}/mo` : "Custom quote"}
                                </td>
                                <td className="px-3 py-3 font-mono text-[11px] text-muted-foreground">
                                  {p.weekly_paise ? `${fmtInr(p.weekly_paise)}/wk` : "—"}
                                  {p.yearly_paise ? ` · ${fmtInr(p.yearly_paise)}/yr` : ""}
                                </td>
                              </>
                            )}
                            <td className="px-3 py-3">
                              <span className="rounded-full border border-border px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                                {isInquiry ? "Inquiry" : p.availability_status === "out_of_stock" ? "Out of stock" : "Available"}
                              </span>
                            </td>
                            <td className="px-5 py-3 text-right">
                              <RouteLink
                                to={planActionRoute(p)}
                                className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-silver/50"
                              >
                                {isInquiry ? "Inquire" : "Select"}
                              </RouteLink>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )
          })}
        </div>
      )}

      <p className="mt-8 text-center text-xs text-muted-foreground">
        Prices are displayed in INR (₹). Review our{" "}
        <RouteLink to="/terms" className="text-foreground hover:underline">Terms</RouteLink>,{" "}
        <RouteLink to="/refund-policy" className="text-foreground hover:underline">Refund &amp; Cancellation Policy</RouteLink>,{" "}
        <RouteLink to="/privacy" className="text-foreground hover:underline">Privacy Policy</RouteLink>, and{" "}
        <RouteLink to="/delivery-policy" className="text-foreground hover:underline">Service Delivery Policy</RouteLink>.
      </p>
    </div>
  )
}
