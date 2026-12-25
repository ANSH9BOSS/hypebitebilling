import type { LucideIcon } from "lucide-react"
import * as React from "react"
import { RouteLink } from "../../router"

export function SkeletonStatGrid({ count = 4 }: { count?: number }) {
  return (
    <div role="status" aria-busy="true" aria-label="Loading statistics" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="hb-skeleton h-[104px] rounded-2xl border border-border bg-card p-5">
          <div className="h-3 w-24 rounded bg-muted" />
          <div className="mt-4 h-7 w-16 rounded bg-muted" />
        </div>
      ))}
    </div>
  )
}

export function SkeletonTable({ rows = 5, heightClass = "h-12" }: { rows?: number; heightClass?: string }) {
  return (
    <div role="status" aria-busy="true" aria-label="Loading table data" className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="h-10 border-b border-border bg-surface-subtle" />
      <div className="divide-y divide-border/60">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className={`hb-skeleton flex items-center gap-4 px-5 ${heightClass}`}>
            <div className="h-3.5 w-24 rounded bg-muted" />
            <div className="h-3.5 flex-1 rounded bg-muted" />
            <div className="h-3.5 w-16 rounded bg-muted" />
          </div>
        ))}
      </div>
    </div>
  )
}

export function SkeletonCard({ className = "h-48" }: { className?: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading content"
      className={`hb-skeleton rounded-2xl border border-border bg-card ${className}`}
    />
  )
}

export interface EmptyStateProps {
  icon: LucideIcon
  heading: string
  description: string
  actionLabel?: string
  actionTo?: string
  onAction?: () => void
}

export function EmptyState({
  icon: Icon,
  heading,
  description,
  actionLabel,
  actionTo,
  onAction,
}: EmptyStateProps) {
  return (
    <div className="rounded-2xl border border-border bg-card px-6 py-12 text-center">
      <div className="mx-auto flex size-12 items-center justify-center rounded-2xl border border-border bg-surface-subtle text-silver">
        <Icon className="size-5" aria-hidden="true" />
      </div>
      <h2 className="mt-4 text-base font-semibold text-foreground">{heading}</h2>
      <p className="mx-auto mt-1.5 max-w-sm text-sm text-muted-foreground">{description}</p>
      {actionLabel && actionTo && (
        <RouteLink
          to={actionTo}
          className="mt-5 inline-flex min-h-10 items-center rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90"
        >
          {actionLabel}
        </RouteLink>
      )}
      {actionLabel && onAction && !actionTo && (
        <button
          type="button"
          onClick={onAction}
          className="mt-5 inline-flex min-h-10 items-center rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90"
        >
          {actionLabel}
        </button>
      )}
    </div>
  )
}
