import { ChevronLeft, ChevronRight } from "lucide-react"

export const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const

export interface PaginationBarProps {
  page: number
  limit: number
  total: number
  onPageChange: (nextPage: number) => void
  onLimitChange?: (nextLimit: number) => void
  disabled?: boolean
  className?: string
}

export function PaginationBar({
  page,
  limit,
  total,
  onPageChange,
  onLimitChange,
  disabled = false,
  className = "",
}: PaginationBarProps) {
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, limit)))
  const safePage = Math.min(Math.max(1, page), totalPages)
  const start = total === 0 ? 0 : (safePage - 1) * limit + 1
  const end = Math.min(total, safePage * limit)

  const pageNumbers: number[] = []
  const from = Math.max(1, safePage - 2)
  const to = Math.min(totalPages, from + 4)
  for (let p = Math.max(1, to - 4); p <= to; p += 1) pageNumbers.push(p)

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card/60 px-3.5 py-2.5 text-xs text-muted-foreground ${className}`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <span className="tabular-nums">
          {total === 0 ? "0 records" : `${start}–${end} of ${total}`}
        </span>
        {onLimitChange && (
          <label className="inline-flex items-center gap-1.5">
            <span>Rows</span>
            <select
              value={limit}
              disabled={disabled}
              onChange={(e) => onLimitChange(Number(e.target.value))}
              className="h-7 rounded-lg border border-border bg-background px-2 text-xs text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              {PAGE_SIZE_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="flex items-center gap-1">
        <button
          type="button"
          disabled={disabled || safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          aria-label="Previous page"
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-2.5 font-medium text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronLeft className="size-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Prev</span>
        </button>

        {pageNumbers.map((num) => (
          <button
            key={num}
            type="button"
            disabled={disabled}
            onClick={() => onPageChange(num)}
            aria-current={num === safePage ? "page" : undefined}
            className={`inline-flex h-8 min-w-8 items-center justify-center rounded-lg border px-2 font-medium tabular-nums transition-colors ${
              num === safePage
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-background text-foreground hover:bg-muted"
            }`}
          >
            {num}
          </button>
        ))}

        <button
          type="button"
          disabled={disabled || safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          aria-label="Next page"
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-2.5 font-medium text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
        >
          <span className="hidden sm:inline">Next</span>
          <ChevronRight className="size-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}
