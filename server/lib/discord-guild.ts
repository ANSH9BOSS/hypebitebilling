import { config } from "../config.ts"
import { getPool } from "../db/pool.ts"

export type GuildMembershipStatus =
  | "unknown"
  | "joined"
  | "already_member"
  | "pending_screening"
  | "missing_scope"
  | "failed"
  | "banned"
  | "not_configured"

export interface GuildJoinResult {
  status: GuildMembershipStatus
  error?: string
  httpStatus?: number
}

export interface GuildJoinOptions {
  guildId?: string
  botToken?: string
  apiBaseUrl?: string
  fetchFn?: typeof fetch
  grantedScope?: string
}

export function hasGuildsJoinScope(scope: string | undefined): boolean {
  if (!scope) return false
  return scope.split(/\s+/).includes("guilds.join")
}

/**
 * Adds an authorizing Discord user to the HypeBite community server using the
 * short-lived OAuth access token (never stored long-term or logged) and Bot token.
 * Safe by design: never throws so HypeBite sign-in always succeeds.
 */
export async function joinDiscordGuild(
  discordUserId: string,
  userAccessToken: string,
  opts: GuildJoinOptions = {}
): Promise<GuildJoinResult> {
  const guildId = (opts.guildId ?? config.DISCORD_GUILD_ID ?? "").trim()
  const botToken = (opts.botToken ?? config.DISCORD_BOT_TOKEN ?? "").trim()
  const apiBaseUrl = (opts.apiBaseUrl ?? config.DISCORD_API_BASE_URL).replace(/\/+$/, "")
  const fetchFn = opts.fetchFn ?? fetch

  if (!guildId || !botToken) {
    return {
      status: "not_configured",
      error: "Community server join is not configured yet.",
    }
  }

  if (opts.grantedScope !== undefined && !hasGuildsJoinScope(opts.grantedScope)) {
    return {
      status: "missing_scope",
      error: "Re-authorize Discord to grant server join permission.",
    }
  }

  try {
    const res = await fetchFn(
      `${apiBaseUrl}/guilds/${encodeURIComponent(guildId)}/members/${encodeURIComponent(discordUserId)}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bot ${botToken}`,
          "Content-Type": "application/json",
          "User-Agent": "HypeBiteBillingAuth/1.0 (https://billing.hypebite.host)",
        },
        body: JSON.stringify({ access_token: userAccessToken }),
        signal: AbortSignal.timeout(10_000),
      }
    )

    if (res.status === 201) {
      const member = (await res.json().catch(() => ({}))) as { pending?: boolean }
      if (member?.pending === true) {
        return { status: "pending_screening", httpStatus: 201 }
      }
      return { status: "joined", httpStatus: 201 }
    }

    if (res.status === 204) {
      // Already a member — check once if membership screening is still pending
      try {
        const checkRes = await fetchFn(
          `${apiBaseUrl}/guilds/${encodeURIComponent(guildId)}/members/${encodeURIComponent(discordUserId)}`,
          {
            headers: {
              Authorization: `Bot ${botToken}`,
              "User-Agent": "HypeBiteBillingAuth/1.0 (https://billing.hypebite.host)",
            },
            signal: AbortSignal.timeout(6_000),
          }
        )
        if (checkRes.ok) {
          const member = (await checkRes.json().catch(() => ({}))) as { pending?: boolean }
          if (member?.pending === true) {
            return { status: "pending_screening", httpStatus: 204 }
          }
        }
      } catch {
        // Ignore secondary screening check errors — user is already in server
      }
      return { status: "already_member", httpStatus: 204 }
    }

    const errBody = (await res.json().catch(() => null)) as { code?: number; message?: string } | null
    if (errBody?.code === 40007) {
      return {
        status: "banned",
        httpStatus: res.status,
        error: "Unable to join because this account is restricted from the server.",
      }
    }
    if (errBody?.code === 50001 || errBody?.code === 50013) {
      return {
        status: "failed",
        httpStatus: res.status,
        error: "Bot is missing permission to add members to the HypeBite server.",
      }
    }
    if (res.status === 401 || (res.status === 403 && errBody?.code === 40001)) {
      return {
        status: "missing_scope",
        httpStatus: res.status,
        error: "Re-authorize Discord to grant server join permission.",
      }
    }

    return {
      status: "failed",
      httpStatus: res.status,
      error: errBody?.message ?? `Could not join the HypeBite Discord server (HTTP ${res.status}).`,
    }
  } catch {
    return {
      status: "failed",
      error: "Could not reach Discord to join the HypeBite server. Try again or use the invite link.",
    }
  }
}

export async function saveGuildMembershipStatus(userId: string, result: GuildJoinResult): Promise<void> {
  await getPool().query(
    `UPDATE "discord_profiles"
     SET "guild_membership_status" = $2,
         "guild_membership_checked_at" = now(),
         "guild_membership_error" = $3,
         "updated_at" = now()
     WHERE "user_id" = $1`,
    [userId, result.status, result.error ?? null]
  )
}

export async function getStoredGuildStatus(userId: string): Promise<GuildMembershipStatus> {
  const { rows } = await getPool().query<{ guild_membership_status: GuildMembershipStatus }>(
    `SELECT "guild_membership_status" FROM "discord_profiles" WHERE "user_id" = $1 LIMIT 1`,
    [userId]
  )
  return rows[0]?.guild_membership_status ?? "unknown"
}
