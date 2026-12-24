import {
  Activity,
  Database,
  Globe,
  HardDrive,
  Receipt,
  Server,
  Shield,
  Zap,
} from "lucide-react"
import { motion, useReducedMotion } from "motion/react"
import * as React from "react"
import { HypeBiteMark } from "./brand"

const serverCards = [
  {
    name: "survival-eu-01",
    last4: "4821",
    metric: 3240.55,
    from: "oklch(0.4 0.2 266)",
    to: "oklch(0.55 0.19 248)",
    ink: "oklch(1 0 0)",
  },
  {
    name: "hypebite-nvme",
    last4: "0917",
    metric: 1890,
    from: "oklch(0.79 0.17 68)",
    to: "oklch(0.87 0.16 96)",
    ink: "oklch(0.24 0.05 70)",
  },
  {
    name: "proxy-edge-03",
    last4: "3306",
    metric: 7350,
    from: "oklch(0.4 0.17 355)",
    to: "oklch(0.55 0.2 18)",
    ink: "oklch(1 0 0)",
  },
]

const totalCredits = serverCards.reduce((sum, c) => sum + c.metric, 0)

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
const activityItems = [
  { name: "Monthly node renewal", kind: "Invoice #20418", day: 6, amount: 56.0, icon: Receipt },
  { name: "NVMe snapshot backup", kind: "survival-eu-01", day: 6, amount: 12.4, icon: HardDrive },
  { name: "Dedicated IPv4 add-on", kind: "proxy-edge-03", day: 5, amount: 4.0, icon: Globe },
  { name: "Database cluster sync", kind: "Frankfurt · DE", day: 5, amount: 28.0, icon: Database },
  { name: "DDoS protection burst", kind: "Edge shield", day: 4, amount: 148.0, icon: Shield },
  { name: "Auto-scale CPU hours", kind: "hypebite-nvme", day: 3, amount: 18.75, icon: Zap },
  { name: "Off-site backup vault", kind: "Storage", day: 2, amount: 15.0, icon: Server },
  { name: "Bandwidth overage credit", kind: "Singapore · SG", day: 1, amount: 54.2, icon: Activity },
  { name: "SSL certificate renewal", kind: "Edge proxy", day: 1, amount: 22.9, icon: Shield },
  { name: "Staging server spin-up", kind: "Dev cluster", day: 0, amount: 39.0, icon: Server },
]
const byDay = DAYS.map((_, day) =>
  activityItems.filter((p) => p.day === day).reduce((sum, p) => sum + p.amount, 0)
)
const weekSpend = byDay.reduce((sum, v) => sum + v, 0)

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" })
const when = (day: number) => (day === 6 ? "Today" : day === 5 ? "Yesterday" : DAYS[day])
const paint = (c: (typeof serverCards)[number]) => `linear-gradient(135deg, ${c.from}, ${c.to})`
const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
const panel = "rounded-3xl border border-border bg-card text-card-foreground"

function Amount({ locked, children }: { locked: boolean; children: React.ReactNode }) {
  return (
    <span
      className={`inline-block transition-[filter,opacity] duration-700 ease-out ${
        locked ? "opacity-60 blur-[9px]" : ""
      }`}
    >
      {children}
    </span>
  )
}

function Rise({
  order,
  locked,
  className,
  children,
}: {
  order: number
  locked: boolean
  className?: string
  children: React.ReactNode
}) {
  const reduced = useReducedMotion()
  return (
    <motion.section
      className={className}
      initial={false}
      animate={{ y: locked ? 14 : 0 }}
      transition={
        reduced
          ? { duration: 0 }
          : { duration: 0.6, delay: locked ? 0 : 0.06 + order * 0.06, ease: [0.22, 1, 0.36, 1] }
      }
    >
      {children}
    </motion.section>
  )
}

export function DashboardPreview({
  locked,
  onSignOut,
  onNavigate,
  isStaff = false,
  userLabel,
}: {
  locked: boolean
  onSignOut: () => void
  onNavigate?: (path: string) => void
  isStaff?: boolean
  userLabel?: string
}) {
  const high = Math.max(...byDay)
  const away = locked ? "opacity-0" : ""

  return (
    <div className="min-h-full bg-background text-foreground selection:bg-primary selection:text-primary-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex h-16 max-w-5xl items-center gap-1 px-5">
          <HypeBiteMark />
          <span className="mr-4 ml-2.5 text-lg font-semibold tracking-tight max-[420px]:hidden">
            HypeBite
          </span>
          {onNavigate && !locked && (
            <nav className="flex items-center gap-1.5 text-sm">
              <button
                type="button"
                onClick={() => onNavigate("/account/security")}
                className={`h-9 rounded-full px-3 font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground ${focusRing} ${away}`}
              >
                Security
              </button>
              <button
                type="button"
                onClick={() => onNavigate("/checkout")}
                className={`h-9 rounded-full px-3 font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground max-sm:hidden ${focusRing} ${away}`}
              >
                Checkout
              </button>
              {isStaff && (
                <button
                  type="button"
                  onClick={() => onNavigate("/staff")}
                  className={`h-9 rounded-full px-3 font-medium text-primary transition-colors hover:bg-accent ${focusRing} ${away}`}
                >
                  Staff
                </button>
              )}
            </nav>
          )}
          <div className="ml-auto flex items-center gap-2.5">
            {userLabel && !locked && (
              <span className="text-xs text-muted-foreground max-md:hidden">{userLabel}</span>
            )}
            <button
              type="button"
              onClick={onSignOut}
              className={`h-9 rounded-full border border-input px-4 text-sm font-medium whitespace-nowrap shrink-0 transition-[color,background-color,opacity] duration-300 hover:bg-accent hover:text-accent-foreground active:bg-accent/70 ${focusRing} ${away}`}
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5 py-6">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
          <Rise order={0} locked={locked}>
            <h1 className="text-sm text-muted-foreground">Total balance</h1>
            <p className="mt-1 text-[44px] leading-none font-semibold tracking-[-0.03em] tabular-nums max-sm:text-4xl">
              <Amount locked={locked}>{money(totalCredits)}</Amount>
            </p>
            <div className="-mx-5 mt-5 flex snap-x gap-4 overflow-x-auto px-5 pb-1 [scrollbar-width:none]">
              {serverCards.map((c) => (
                <div
                  key={c.name}
                  className="relative flex h-40 w-64 shrink-0 snap-center flex-col overflow-hidden rounded-3xl p-5 text-left shadow-[inset_0_1px_0_0_rgb(255_255_255/0.35),0_18px_40px_-18px_rgb(0_0_0/0.8)] sm:w-auto sm:flex-1"
                  style={{ background: paint(c), color: c.ink }}
                >
                  <span className="absolute -top-16 -right-10 size-44 rounded-full bg-white/12" aria-hidden="true" />
                  <span className="absolute -right-4 -bottom-24 size-52 rounded-full bg-black/10" aria-hidden="true" />
                  <span className="relative flex items-center justify-between text-sm font-medium">
                    {c.name}
                  </span>
                  <span className="relative mt-auto block text-2xl font-semibold tracking-tight tabular-nums">
                    <Amount locked={locked}>{money(c.metric)}</Amount>
                  </span>
                  <span className="relative mt-1 block text-sm font-medium tracking-widest tabular-nums">
                    •••• {c.last4}
                  </span>
                </div>
              ))}
            </div>
          </Rise>

          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
            <Rise order={1} locked={locked} className={`${panel} p-5`}>
              <h2 className="text-sm text-muted-foreground">Usage this week</h2>
              <p className="mt-1 text-3xl leading-none font-semibold tracking-[-0.02em] tabular-nums">
                <Amount locked={locked}>{money(weekSpend)}</Amount>
              </p>
              <div className="mt-6 flex h-40 items-end gap-2.5" role="img" aria-label="Usage by day">
                {byDay.map((v, day) => (
                  <div
                    key={day}
                    className="flex h-full flex-1 flex-col justify-end gap-2 text-center text-xs text-muted-foreground"
                  >
                    <div
                      className="rounded-xl"
                      style={{
                        height: `${Math.max(6, (v / high) * 100)}%`,
                        background: paint(serverCards[day % serverCards.length]),
                      }}
                    />
                    {DAYS[day]}
                  </div>
                ))}
              </div>
            </Rise>

            <Rise order={2} locked={locked} className={panel}>
              <div className="flex items-center justify-between px-5 pt-5 pb-2">
                <h2 className="text-lg font-semibold">Recent activity</h2>
              </div>
              <ul className="divide-y divide-border lg:[&>li:nth-child(n+6)]:hidden">
                {activityItems.map((p, i) => {
                  const Icon = p.icon
                  const colorCard = serverCards[i % serverCards.length]
                  return (
                    <li key={i} className="flex items-center gap-3.5 px-5 py-3">
                      <span
                        className="grid size-10 shrink-0 place-items-center rounded-full"
                        style={{ background: paint(colorCard), color: colorCard.ink }}
                        aria-hidden="true"
                      >
                        <Icon className="size-4.5" strokeWidth={1.85} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{p.name}</p>
                        <p className="mt-0.5 text-sm text-muted-foreground">
                          {p.kind} · {when(p.day)}
                        </p>
                      </div>
                      <p className="shrink-0 font-medium tabular-nums">
                        <Amount locked={locked}>−{money(p.amount)}</Amount>
                      </p>
                    </li>
                  )
                })}
              </ul>
            </Rise>
          </div>
        </div>
      </main>
    </div>
  )
}
