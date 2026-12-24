import { createAuthClient } from "better-auth/react"
import { twoFactorClient } from "better-auth/client/plugins"

export const MOCK_AUTH_ENABLED =
  import.meta.env.DEV && import.meta.env.VITE_ENABLE_MOCK_AUTH === "true"

export const authClient = createAuthClient({
  baseURL: typeof window !== "undefined" ? window.location.origin : "http://localhost:3000",
  basePath: "/api/auth",
  fetchOptions: {
    credentials: "include",
  },
  plugins: [twoFactorClient()],
})

export type UserRole = "customer" | "support" | "admin" | "owner"
export type OnboardingBlocker = "email_verification" | "discord_link" | "mfa_enrollment" | "mfa_verification"

export interface DiscordStatus {
  discordUserId: string
  username: string
  globalName: string | null
  avatar: string | null
  linkedAt: string
  welcomeDmStatus: string
  welcomeDmLastAttemptAt: string | null
  welcomeDmError: string | null
  guildMembershipStatus?: string
  guildMembershipCheckedAt?: string | null
  guildMembershipError?: string | null
}

export interface ProviderFlags {
  discordOAuthConfigured: boolean
  discordBotConfigured: boolean
  discordGuildConfigured?: boolean
  discordInviteUrl?: string | null
  emailConfigured: boolean
  discordCallbackUrl: string
}

export interface MeResponse {
  authenticated: boolean
  providers: ProviderFlags
  user?: {
    id: string
    name: string
    email: string
    emailVerified: boolean
    image: string | null
    role: UserRole
    twoFactorEnabled: boolean
    isStaff: boolean
  }
  session?: {
    id: string
    authMethod: string
    mfaVerified: boolean
    recentAuth: boolean
    expiresAt: string
  }
  discord?: DiscordStatus | null
  onboardingComplete?: boolean
  onboardingBlockers?: OnboardingBlocker[]
}

export interface SecurityPayload {
  user: {
    id: string
    email: string
    emailVerified: boolean
    name: string
    role: UserRole
    isStaff: boolean
    twoFactorEnabled: boolean
    hasPassword: boolean
  }
  recentAuth: boolean
  recentAuthWindowSeconds: number
  discord: DiscordStatus | null
  sessions: Array<{
    id: string
    createdAt: string
    updatedAt: string
    expiresAt: string
    ipAddress: string | null
    userAgent: string | null
    authMethod: string
    mfaVerified: boolean
    isCurrent: boolean
  }>
  notifications: Array<{
    id: string
    event_type: string
    channel: string
    status: string
    attempts: number
    last_error: string | null
    sent_at: string | null
    created_at: string
  }>
  auditLogs: Array<{
    id: string
    event_type: string
    ip_address: string | null
    created_at: string
  }>
  onboardingComplete: boolean
  onboardingBlockers: OnboardingBlocker[]
}

export interface PendingDiscordPayload {
  kind: "needs_email" | "match_existing"
  discordUsername: string
  discordAvatar: string | null
  matchedEmailHint: string | null
  matchedEmail: string | null
  returnTo: string
}

export function sanitizeNextPath(raw: string | null | undefined, fallback = "/dashboard"): string {
  if (!raw) return fallback
  const trimmed = raw.trim()
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) return fallback
  try {
    const parsed = new URL(trimmed, window.location.origin)
    if (parsed.origin !== window.location.origin) return fallback
    const authPrefixes = ["/login", "/signup", "/forgot-password", "/reset-password", "/verify-email", "/onboarding"]
    if (authPrefixes.some((p) => parsed.pathname === p || parsed.pathname.startsWith(`${p}/`))) {
      return fallback
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return fallback
  }
}

export async function apiJson<T>(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: T }> {
  const res = await fetch(url, {
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    ...init,
  })
  const data = (await res.json().catch(() => ({}))) as T
  return { ok: res.ok, status: res.status, data }
}
