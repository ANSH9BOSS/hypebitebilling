import * as React from "react"

interface Props {
  children: React.ReactNode
}

interface State {
  hasError: boolean
  referenceId: string
}

export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { hasError: false, referenceId: "" }

  static getDerivedStateFromError(): State {
    const ref = `HB-UI-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
    return { hasError: true, referenceId: ref }
  }

  componentDidCatch(_error: Error, _info: React.ErrorInfo): void {
    // Never leak stack traces, queries, or tokens into customer-facing DOM
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="flex min-h-screen flex-col items-center justify-center bg-background px-6 text-center text-foreground"
        >
          <p className="font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">HypeBite Hosting</p>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">We ran into an unexpected error</h1>
          <p className="mt-2 max-w-md text-sm text-muted-foreground">
            Your servers, invoices, and wallet balance are safe. Try reloading this view or return to the dashboard.
          </p>
          <p className="mt-3 rounded-lg border border-border bg-card px-3 py-1 font-mono text-xs text-muted-foreground">
            Reference: {this.state.referenceId}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex min-h-10 items-center rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground hover:opacity-90"
            >
              Reload page
            </button>
            <a
              href="/dashboard"
              className="inline-flex min-h-10 items-center rounded-xl border border-border bg-card px-5 text-sm font-medium text-foreground hover:bg-muted"
            >
              Go to dashboard
            </a>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
