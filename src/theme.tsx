import { Monitor, Moon, Sun } from "lucide-react"
import * as React from "react"

export type ThemePreference = "obsidian" | "porcelain" | "system"
export type ResolvedTheme = "obsidian" | "porcelain"

const STORAGE_KEY = "hb_theme_v1"

function getSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined" || !window.matchMedia) return "obsidian"
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "obsidian" : "porcelain"
}

function readStoredPreference(): ThemePreference {
  if (typeof window === "undefined") return "obsidian"
  try {
    const val = window.localStorage.getItem(STORAGE_KEY)
    if (val === "obsidian" || val === "porcelain" || val === "system") return val
    return "obsidian"
  } catch {
    return "obsidian"
  }
}

function applyThemeToDom(pref: ThemePreference): ResolvedTheme {
  const resolved = pref === "system" ? getSystemTheme() : pref
  if (typeof document !== "undefined") {
    const root = document.documentElement
    root.classList.toggle("dark", resolved === "obsidian")
    root.setAttribute("data-theme", resolved)
    root.setAttribute("data-theme-pref", pref)
  }
  return resolved
}

interface ThemeContextValue {
  preference: ThemePreference
  resolved: ResolvedTheme
  setPreference: (next: ThemePreference) => void
}

const ThemeContext = React.createContext<ThemeContextValue>({
  preference: "obsidian",
  resolved: "obsidian",
  setPreference: () => undefined,
})

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [preference, setPreferenceState] = React.useState<ThemePreference>(() =>
    readStoredPreference()
  )
  const [resolved, setResolved] = React.useState<ResolvedTheme>(() =>
    applyThemeToDom(readStoredPreference())
  )

  const setPreference = React.useCallback((next: ThemePreference) => {
    setPreferenceState(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // Ignore storage failures in restricted contexts
    }
    setResolved(applyThemeToDom(next))
  }, [])

  React.useEffect(() => {
    setResolved(applyThemeToDom(preference))
  }, [preference])

  React.useEffect(() => {
    if (preference !== "system" || typeof window === "undefined" || !window.matchMedia) {
      return
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)")
    const onChange = () => setResolved(applyThemeToDom("system"))
    mq.addEventListener("change", onChange)
    return () => mq.removeEventListener("change", onChange)
  }, [preference])

  return (
    <ThemeContext.Provider value={{ preference, resolved, setPreference }}>
      {children}
    </ThemeContext.Provider>
  )
}

export function useTheme() {
  return React.useContext(ThemeContext)
}

const OPTIONS: Array<{
  value: ThemePreference
  label: string
  icon: React.ComponentType<{ className?: string }>
}> = [
  { value: "obsidian", label: "Obsidian", icon: Moon },
  { value: "porcelain", label: "Porcelain", icon: Sun },
  { value: "system", label: "System", icon: Monitor },
]

/**
 * Accessible header theme changer with Obsidian, Porcelain, and System options.
 */
export function ThemeSwitcher({ compact = false }: { compact?: boolean }) {
  const { preference, setPreference } = useTheme()

  return (
    <div
      role="group"
      aria-label="Color theme"
      className="inline-flex items-center rounded-lg border border-border bg-surface-subtle p-0.5"
    >
      {OPTIONS.map(({ value, label, icon: Icon }) => {
        const active = preference === value
        return (
          <button
            key={value}
            type="button"
            onClick={() => setPreference(value)}
            aria-pressed={active}
            aria-label={`${label} theme`}
            title={`${label} theme`}
            className={`inline-flex min-h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
              compact ? "px-2.5" : "px-2.5"
            } ${
              active
                ? "bg-card text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.08)]"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Icon className="size-3.5" aria-hidden="true" />
            {!compact && <span className="hidden xl:inline">{label}</span>}
          </button>
        )
      })}
    </div>
  )
}
