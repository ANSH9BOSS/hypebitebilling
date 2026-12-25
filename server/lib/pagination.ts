export const ALLOWED_PAGE_SIZES = [10, 20, 50, 100] as const
export const DEFAULT_PAGE_SIZE = 20
export const MAX_PAGE_SIZE = 100

export interface OffsetPaginationParams {
  page: number
  limit: number
  offset: number
}

export interface CursorPayload {
  t: string
  id: string
}

export function parseStrictPagination(
  query: Record<string, unknown>,
  defaultLimit: number = DEFAULT_PAGE_SIZE,
  maxLimit: number = MAX_PAGE_SIZE
): OffsetPaginationParams {
  const rawPage = Number(query.page ?? 1)
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.min(100_000, Math.floor(rawPage)) : 1
  const rawLimit = Number(query.limit ?? query.pageSize ?? defaultLimit)
  const clamped = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.floor(rawLimit) : defaultLimit
  const limit = Math.min(Math.max(1, maxLimit), clamped)
  const offset = (page - 1) * limit
  return { page, limit, offset }
}

export function encodeCursor(timestamp: Date | string, id: string): string {
  const iso = timestamp instanceof Date ? timestamp.toISOString() : new Date(timestamp).toISOString()
  return Buffer.from(JSON.stringify({ t: iso, id }), "utf8").toString("base64url")
}

export function decodeCursor(raw: unknown): CursorPayload | null {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 256) return null
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Partial<CursorPayload>
    if (typeof parsed.t !== "string" || typeof parsed.id !== "string" || !parsed.id) return null
    const d = new Date(parsed.t)
    if (Number.isNaN(d.getTime())) return null
    return { t: d.toISOString(), id: parsed.id.slice(0, 128) }
  } catch {
    return null
  }
}

export function buildPageMeta(total: number, page: number, limit: number) {
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, limit)))
  return {
    page,
    limit,
    total,
    totalPages,
    hasNext: page < totalPages,
    hasPrev: page > 1,
  }
}
