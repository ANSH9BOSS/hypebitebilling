import { ArrowLeft, Loader2, Lock } from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { focusRing, StatusBanner } from "./auth-shell"

export function ProtectedSubView({
  title,
  endpoint,
  onNavigate,
}: {
  title: string
  endpoint: string
  onNavigate: (path: string) => void
}) {
  const [state, setState] = React.useState<{ loading: boolean; error: string; payload: unknown }>({
    loading: true,
    error: "",
    payload: null,
  })

  React.useEffect(() => {
    let active = true
    ;(async () => {
      const res = await apiJson<Record<string, unknown>>(endpoint)
      if (!active) return
      if (!res.ok) {
        setState({ loading: false, error: String(res.data.error ?? `Access denied (${res.status})`), payload: null })
      } else {
        setState({ loading: false, error: "", payload: res.data })
      }
    })()
    return () => {
      active = false
    }
  }, [endpoint])

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex h-16 max-w-5xl items-center gap-3 px-5">
          <button
            type="button"
            onClick={() => onNavigate("/dashboard")}
            className={`inline-flex items-center gap-2 rounded-full border border-input px-3 py-1.5 text-sm font-medium hover:bg-accent ${focusRing}`}
          >
            <ArrowLeft className="size-4" />
            Dashboard
          </button>
          <span className="font-semibold tracking-tight">{title}</span>
        </div>
      </header>
      <main className="mx-auto max-w-5xl space-y-4 px-5 py-6">
        {state.loading && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading…
          </div>
        )}
        {state.error && (
          <StatusBanner tone="error">
            <span className="inline-flex items-center gap-2">
              <Lock className="size-4" />
              {state.error}
            </span>
          </StatusBanner>
        )}
        {state.payload !== null && (
          <pre className="overflow-x-auto rounded-2xl border border-border bg-card p-5 font-mono text-xs text-foreground/90">
            {JSON.stringify(state.payload, null, 2)}
          </pre>
        )}
      </main>
    </div>
  )
}
