const AUTH_ROUTE_PREFIXES = ["/login", "/signup", "/forgot-password", "/reset-password", "/verify-email", "/onboarding"]

/**
 * Validates that a return/next destination is a safe relative internal path.
 * Blocks absolute URLs, protocol-relative URLs, backslashes, control chars, and auth loops.
 */
export function sanitizeReturnTo(raw: unknown, fallback = "/dashboard"): string {
  if (typeof raw !== "string") return fallback
  const trimmed = raw.trim()
  if (!trimmed) return fallback
  // Must start with a single slash, never // or /\ or contain CR/LF/control chars
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return fallback
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    return fallback
  }

  try {
    const parsed = new URL(trimmed, "https://billing.hypebite.host")
    if (parsed.origin !== "https://billing.hypebite.host") return fallback
    const candidate = `${parsed.pathname}${parsed.search}${parsed.hash}`
    if (candidate.startsWith("//")) return fallback
    // Avoid redirect loops back into auth-only routes when already authenticated
    if (AUTH_ROUTE_PREFIXES.some((prefix) => parsed.pathname === prefix || parsed.pathname.startsWith(`${prefix}/`))) {
      return fallback
    }
    return candidate
  } catch {
    return fallback
  }
}

/**
 * Allows onboarding/auth return paths only when explicitly desired (e.g., error redirect).
 */
export function buildSafeUrl(pathname: string, params: Record<string, string | undefined>): string {
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") {
      sp.set(k, v)
    }
  }
  const qs = sp.toString()
  return qs ? `${pathname}?${qs}` : pathname
}
