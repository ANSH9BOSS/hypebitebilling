import { config } from "../config.ts"
import type { DiscordEmbedPayload } from "./templates.ts"

export type DeliveryOutcome =
  | { kind: "sent"; provider: string; messageId: string | null; httpStatus: number }
  | { kind: "rate_limited"; provider: string; retryAfterMs: number; httpStatus: number; error: string }
  | { kind: "temporary_error"; provider: string; httpStatus?: number; errorCode?: string; error: string }
  | { kind: "permanent_blocked"; provider: string; httpStatus: number; errorCode: string; error: string }
  | { kind: "permanent_error"; provider: string; httpStatus?: number; errorCode?: string; error: string }
  | { kind: "not_configured"; provider: string; error: string }

function parseRetryAfterMs(res: Response, bodyJson: { retry_after?: number } | null): number {
  const header = res.headers.get("retry-after")
  if (header) {
    const asNum = Number(header)
    if (!Number.isNaN(asNum) && asNum > 0) {
      return Math.min(Math.ceil(asNum * 1000), 120_000)
    }
  }
  if (bodyJson && typeof bodyJson.retry_after === "number" && bodyJson.retry_after > 0) {
    return Math.min(Math.ceil(bodyJson.retry_after * 1000), 120_000)
  }
  const resetAfter = res.headers.get("x-ratelimit-reset-after")
  if (resetAfter) {
    const asNum = Number(resetAfter)
    if (!Number.isNaN(asNum) && asNum > 0) {
      return Math.min(Math.ceil(asNum * 1000), 120_000)
    }
  }
  return 5_000
}

export interface DiscordDmSenderOptions {
  botToken?: string
  apiBaseUrl?: string
  fetchFn?: typeof fetch
}

export async function sendDiscordDm(
  discordUserId: string,
  payload: DiscordEmbedPayload,
  opts: DiscordDmSenderOptions = {}
): Promise<DeliveryOutcome> {
  const botToken = opts.botToken ?? config.DISCORD_BOT_TOKEN
  const apiBaseUrl = (opts.apiBaseUrl ?? config.DISCORD_API_BASE_URL).replace(/\/+$/, "")
  const fetchFn = opts.fetchFn ?? fetch

  if (!botToken) {
    return {
      kind: "not_configured",
      provider: "discord_rest",
      error: "DISCORD_BOT_TOKEN is not configured",
    }
  }

  const headers = {
    Authorization: `Bot ${botToken}`,
    "Content-Type": "application/json",
    "User-Agent": "HypeBiteBillingAuth/1.0 (https://billing.hypebite.host)",
  }

  try {
    // Step 1: Open or retrieve DM channel
    const dmRes = await fetchFn(`${apiBaseUrl}/users/@me/channels`, {
      method: "POST",
      headers,
      body: JSON.stringify({ recipient_id: discordUserId }),
      signal: AbortSignal.timeout(10_000),
    })

    if (!dmRes.ok) {
      const dmBody = (await dmRes.json().catch(() => null)) as { code?: number; message?: string; retry_after?: number } | null
      if (dmRes.status === 429) {
        return {
          kind: "rate_limited",
          provider: "discord_rest",
          httpStatus: 429,
          retryAfterMs: parseRetryAfterMs(dmRes, dmBody),
          error: dmBody?.message ?? "Discord rate limited while opening DM channel",
        }
      }
      if (dmBody?.code === 50007) {
        return {
          kind: "permanent_blocked",
          provider: "discord_rest",
          httpStatus: dmRes.status,
          errorCode: "50007",
          error: "Cannot send messages to this user (DMs disabled or bot blocked)",
        }
      }
      if (dmRes.status >= 500) {
        return {
          kind: "temporary_error",
          provider: "discord_rest",
          httpStatus: dmRes.status,
          errorCode: dmBody?.code ? String(dmBody.code) : undefined,
          error: dmBody?.message ?? `Discord server error (${dmRes.status})`,
        }
      }
      return {
        kind: "permanent_error",
        provider: "discord_rest",
        httpStatus: dmRes.status,
        errorCode: dmBody?.code ? String(dmBody.code) : undefined,
        error: dmBody?.message ?? `Discord DM channel failed (${dmRes.status})`,
      }
    }

    const dmChannel = (await dmRes.json()) as { id: string }

    // Step 2: Send message (always disable unintended mentions defensively)
    const bodyPayload: DiscordEmbedPayload = {
      ...payload,
      allowed_mentions: { parse: [] },
    }
    const msgRes = await fetchFn(`${apiBaseUrl}/channels/${encodeURIComponent(dmChannel.id)}/messages`, {
      method: "POST",
      headers,
      body: JSON.stringify(bodyPayload),
      signal: AbortSignal.timeout(10_000),
    })

    if (!msgRes.ok) {
      const msgBody = (await msgRes.json().catch(() => null)) as { code?: number; message?: string; retry_after?: number } | null
      if (msgRes.status === 429) {
        return {
          kind: "rate_limited",
          provider: "discord_rest",
          httpStatus: 429,
          retryAfterMs: parseRetryAfterMs(msgRes, msgBody),
          error: msgBody?.message ?? "Discord rate limited while sending DM",
        }
      }
      if (msgBody?.code === 50007) {
        return {
          kind: "permanent_blocked",
          provider: "discord_rest",
          httpStatus: msgRes.status,
          errorCode: "50007",
          error: "Cannot send messages to this user (DMs disabled or bot blocked)",
        }
      }
      if (msgRes.status >= 500) {
        return {
          kind: "temporary_error",
          provider: "discord_rest",
          httpStatus: msgRes.status,
          errorCode: msgBody?.code ? String(msgBody.code) : undefined,
          error: msgBody?.message ?? `Discord server error (${msgRes.status})`,
        }
      }
      return {
        kind: "permanent_error",
        provider: "discord_rest",
        httpStatus: msgRes.status,
        errorCode: msgBody?.code ? String(msgBody.code) : undefined,
        error: msgBody?.message ?? `Discord DM send failed (${msgRes.status})`,
      }
    }

    const sent = (await msgRes.json()) as { id?: string }
    return {
      kind: "sent",
      provider: "discord_rest",
      messageId: sent.id ?? null,
      httpStatus: msgRes.status,
    }
  } catch (err) {
    return {
      kind: "temporary_error",
      provider: "discord_rest",
      error: (err as Error).message,
    }
  }
}
