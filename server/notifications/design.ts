import { config } from "../config.ts"

/**
 * Shared HypeBite brand palette for Discord embeds and transactional emails.
 * Neutrals match the hypebite.host storefront (charcoal, graphite, silver).
 * Accent colors are reserved strictly for meaningful operational states.
 */
export const BRAND = {
  name: "HypeBite",
  supportEmail: "support@hypebite.host",
  billingEmail: "billing@hypebite.host",
  defaultBillingOrigin: "https://billing.hypebite.host",
  storefrontUrl: "https://hypebite.host",
  logoPath: "/hypebite-logo.png",
} as const

export const DISCORD_LIMITS = {
  title: 256,
  description: 4096,
  fieldName: 256,
  fieldValue: 1024,
  fields: 25,
  footerText: 2048,
  buttonLabel: 80,
  buttonUrl: 512,
} as const

export type NotificationTone = "neutral" | "success" | "warning" | "danger" | "info"

export const TONE_STYLES: Record<
  NotificationTone,
  {
    discordColor: number
    accentHex: string
    badgeBgLight: string
    badgeTextLight: string
    badgeBorderLight: string
    badgeBgDark: string
    badgeTextDark: string
    badgeBorderDark: string
  }
> = {
  neutral: {
    discordColor: 0xa1a1aa,
    accentHex: "#a1a1aa",
    badgeBgLight: "#f4f4f5",
    badgeTextLight: "#27272a",
    badgeBorderLight: "#d4d4d8",
    badgeBgDark: "#27272a",
    badgeTextDark: "#e4e4e7",
    badgeBorderDark: "#3f3f46",
  },
  success: {
    discordColor: 0x22c55e,
    accentHex: "#22c55e",
    badgeBgLight: "#ecfdf5",
    badgeTextLight: "#166534",
    badgeBorderLight: "#bbf7d0",
    badgeBgDark: "#052e16",
    badgeTextDark: "#86efac",
    badgeBorderDark: "#14532d",
  },
  warning: {
    discordColor: 0xf59e0b,
    accentHex: "#f59e0b",
    badgeBgLight: "#fffbeb",
    badgeTextLight: "#92400e",
    badgeBorderLight: "#fde68a",
    badgeBgDark: "#3b2206",
    badgeTextDark: "#fcd34d",
    badgeBorderDark: "#78350f",
  },
  danger: {
    discordColor: 0xef4444,
    accentHex: "#ef4444",
    badgeBgLight: "#fef2f2",
    badgeTextLight: "#991b1b",
    badgeBorderLight: "#fecaca",
    badgeBgDark: "#3b0a0a",
    badgeTextDark: "#fca5a5",
    badgeBorderDark: "#7f1d1d",
  },
  info: {
    discordColor: 0x38bdf8,
    accentHex: "#38bdf8",
    badgeBgLight: "#f0f9ff",
    badgeTextLight: "#075985",
    badgeBorderLight: "#bae6fd",
    badgeBgDark: "#082f49",
    badgeTextDark: "#7dd3fc",
    badgeBorderDark: "#0c4a6e",
  },
}

export const EMAIL_PALETTE = {
  light: {
    outerBg: "#f4f4f5",
    cardBg: "#ffffff",
    cardBorder: "#e4e4e7",
    panelBg: "#f4f4f5",
    panelBorder: "#e4e4e7",
    divider: "#e4e4e7",
    heading: "#09090b",
    body: "#27272a",
    muted: "#52525b",
    subtle: "#71717a",
    link: "#18181b",
    buttonBg: "#18181b",
    buttonText: "#ffffff",
    logoTileBg: "#09090b",
    logoTileBorder: "#27272a",
  },
  dark: {
    outerBg: "#09090b",
    cardBg: "#141417",
    cardBorder: "#27272a",
    panelBg: "#1c1c21",
    panelBorder: "#2e2e35",
    divider: "#27272a",
    heading: "#f4f4f5",
    body: "#d4d4d8",
    muted: "#a1a1aa",
    subtle: "#71717a",
    link: "#e4e4e7",
    buttonBg: "#f4f4f5",
    buttonText: "#09090b",
    logoTileBg: "#09090b",
    logoTileBorder: "#3f3f46",
  },
} as const

export function getBillingBaseUrl(): string {
  if (config.isProduction || config.canonicalAppUrl.startsWith("https://")) {
    return config.canonicalAppUrl
  }
  return BRAND.defaultBillingOrigin
}

export function getLogoUrl(): string {
  return `${getBillingBaseUrl()}${BRAND.logoPath}`
}

export function billingUrl(path: string): string {
  const cleanPath = path.startsWith("/") ? path : `/${path}`
  return `${getBillingBaseUrl()}${cleanPath}`
}

export function sanitizeHeaderText(raw: unknown, fallback = ""): string {
  const text = typeof raw === "string" ? raw : raw == null ? "" : String(raw)
  const cleaned = text.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim()
  return cleaned || fallback
}

export function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

/**
 * Only permit http(s) URLs. Falls back safely if missing, malformed, or unsafe (e.g. javascript:).
 */
export function sanitizeHttpUrl(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback
  const trimmed = raw.trim()
  if (!trimmed) return fallback
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString()
    }
    return fallback
  } catch {
    return fallback
  }
}

export function truncate(raw: unknown, maxLength: number, fallback = "—"): string {
  const text = typeof raw === "string" ? raw.trim() : raw == null ? "" : String(raw).trim()
  if (!text) return fallback
  if (text.length <= maxLength) return text
  if (maxLength <= 1) return text.slice(0, maxLength)
  return `${text.slice(0, maxLength - 1).trimEnd()}…`
}

/**
 * Escape Discord markdown characters inside user-supplied values to prevent formatting spoofing.
 */
export function escapeDiscordValue(raw: unknown, maxLength: number, fallback = "—"): string {
  const safe = truncate(raw, maxLength, fallback)
  return safe.replace(/([\\*_`~|[\]()])/g, "\\$1")
}

/**
 * Neutralize `@everyone`, `@here`, and mention tokens as an extra layer alongside `allowed_mentions: { parse: [] }`.
 */
export function neutralizeDiscordMentions(raw: string): string {
  return raw
    .replaceAll("@everyone", "@\u200beveryone")
    .replaceAll("@here", "@\u200bhere")
    .replace(/<@!?(\d+)>/g, "@\u200buser")
    .replace(/<@&(\d+)>/g, "@\u200brole")
}

export function safeDiscordFieldValue(raw: unknown, fallback = "—"): string {
  const truncated = truncate(raw, DISCORD_LIMITS.fieldValue, fallback)
  const neutralized = neutralizeDiscordMentions(truncated)
  return neutralized.length > DISCORD_LIMITS.fieldValue
    ? truncate(neutralized, DISCORD_LIMITS.fieldValue, fallback)
    : neutralized
}

export function formatUtcTimestamp(raw?: unknown): { iso: string; display: string } {
  const parsed = typeof raw === "string" || typeof raw === "number" ? new Date(raw) : new Date()
  const date = Number.isNaN(parsed.getTime()) ? new Date() : parsed
  const formatted = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  }).format(date)
  return {
    iso: date.toISOString(),
    display: `${formatted} UTC`,
  }
}

export function formatDateOnly(raw?: unknown): string | null {
  if (raw == null || raw === "") return null
  const parsed = typeof raw === "string" || typeof raw === "number" ? new Date(raw) : null
  if (!parsed || Number.isNaN(parsed.getTime())) {
    const asText = sanitizeHeaderText(raw)
    return asText || null
  }
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(parsed)
}

/**
 * Formats an amount in INR using Indian digit grouping (e.g. ₹420, ₹1,499, ₹1,25,000, ₹1,499.50).
 */
export function formatInr(raw: unknown): string {
  const num =
    typeof raw === "number"
      ? raw
      : typeof raw === "string"
        ? Number(raw.replace(/[₹,\s]/g, ""))
        : NaN
  if (!Number.isFinite(num)) {
    const text = sanitizeHeaderText(raw)
    return text ? (text.startsWith("₹") ? text : `₹${text}`) : "—"
  }
  const rounded = Math.round(num * 100) / 100
  const isWhole = Math.abs(rounded - Math.round(rounded)) < 1e-6
  const formatted = rounded.toLocaleString("en-IN", {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: isWhole ? 0 : 2,
  })
  return `₹${formatted}`
}

export function formatExpiryLabel(payload: Record<string, unknown>): string | null {
  if (typeof payload.expiresMinutes === "number" && Number.isFinite(payload.expiresMinutes) && payload.expiresMinutes > 0) {
    const mins = Math.round(payload.expiresMinutes)
    if (mins % 60 === 0 && mins >= 60) {
      const hrs = mins / 60
      return `${hrs} ${hrs === 1 ? "hour" : "hours"}`
    }
    return `${mins} ${mins === 1 ? "minute" : "minutes"}`
  }
  if (typeof payload.expiresHours === "number" && Number.isFinite(payload.expiresHours) && payload.expiresHours > 0) {
    const hrs = Math.round(payload.expiresHours)
    return `${hrs} ${hrs === 1 ? "hour" : "hours"}`
  }
  if (typeof payload.expiresAt === "string" && payload.expiresAt.trim()) {
    return formatUtcTimestamp(payload.expiresAt).display
  }
  return null
}

/**
 * Picks the first non-empty string field from a list of payload key aliases.
 */
export function pickText(payload: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const val = payload[key]
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim()
    }
    if (typeof val === "number" && Number.isFinite(val)) {
      return String(val)
    }
  }
  return undefined
}
