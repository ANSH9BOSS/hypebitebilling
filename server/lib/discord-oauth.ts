import type { Response } from "express"
import { config } from "../config.ts"
import { getPool } from "../db/pool.ts"
import { sanitizeReturnTo } from "./redirect.ts"
import { createCodeChallengeS256, encryptSecret, generateId, randomToken, sha256Hex } from "./security.ts"

export const OAUTH_STATE_COOKIE = "hb_discord_state"
export const PENDING_DISCORD_COOKIE = "hb_discord_pending"
export const PENDING_MFA_COOKIE = "hb_pending_mfa"

export type DiscordOAuthMode = "login" | "link" | "replace" | "join_guild"

export interface DiscordUserProfile {
  id: string
  username: string
  global_name?: string | null
  avatar?: string | null
  email?: string | null
  verified?: boolean
}

export interface DiscordTokenResponse {
  access_token: string
  refresh_token?: string
  expires_in?: number
  scope?: string
  token_type?: string
}

export function setHttpOnlyCookie(res: Response, name: string, value: string, maxAgeMs: number): void {
  res.cookie(name, value, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: "lax",
    path: "/",
    maxAge: maxAgeMs,
  })
}

export function clearHttpOnlyCookie(res: Response, name: string): void {
  res.clearCookie(name, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: "lax",
    path: "/",
  })
}

export async function createDiscordAuthorizationRedirect(params: {
  mode: DiscordOAuthMode
  userId?: string | null
  returnTo?: string
  res: Response
}): Promise<string> {
  if (!config.DISCORD_CLIENT_ID || !config.DISCORD_CLIENT_SECRET) {
    throw new Error("Discord OAuth is not configured on this server.")
  }

  const state = randomToken(32)
  const cookieToken = randomToken(32)
  const codeVerifier = randomToken(48)
  const codeChallenge = createCodeChallengeS256(codeVerifier)
  const returnTo = sanitizeReturnTo(params.returnTo, params.mode === "replace" ? "/account/security" : "/dashboard")
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000)

  await getPool().query(
    `INSERT INTO "oauth_states" (
       "state_hash", "cookie_token_hash", "code_verifier", "mode", "user_id", "return_to", "expires_at"
     ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [sha256Hex(state), sha256Hex(cookieToken), codeVerifier, params.mode, params.userId ?? null, returnTo, expiresAt]
  )

  setHttpOnlyCookie(params.res, OAUTH_STATE_COOKIE, cookieToken, 10 * 60 * 1000)

  // Only request identity, email, and guilds.join (for HypeBite community server auto-join)
  const url = new URL("https://discord.com/oauth2/authorize")
  url.searchParams.set("client_id", config.DISCORD_CLIENT_ID)
  url.searchParams.set("redirect_uri", config.discordRedirectUri)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("scope", "identify email guilds.join")
  url.searchParams.set("state", state)
  url.searchParams.set("code_challenge", codeChallenge)
  url.searchParams.set("code_challenge_method", "S256")
  url.searchParams.set("prompt", "consent")

  return url.toString()
}

export async function consumeOAuthState(state: string, cookieToken: string | undefined) {
  if (!state || !cookieToken) return null
  const { rows } = await getPool().query<{
    state_hash: string
    cookie_token_hash: string
    code_verifier: string
    mode: DiscordOAuthMode
    user_id: string | null
    return_to: string
    expires_at: Date
  }>(
    `DELETE FROM "oauth_states"
     WHERE "state_hash" = $1 AND "cookie_token_hash" = $2 AND "expires_at" > now()
     RETURNING "state_hash", "cookie_token_hash", "code_verifier", "mode", "user_id", "return_to", "expires_at"`,
    [sha256Hex(state), sha256Hex(cookieToken)]
  )
  return rows[0] ?? null
}

export async function exchangeDiscordCode(
  code: string,
  codeVerifier: string,
  fetchFn: typeof fetch = fetch
): Promise<{ tokens: DiscordTokenResponse; profile: DiscordUserProfile }> {
  if (!config.DISCORD_CLIENT_ID || !config.DISCORD_CLIENT_SECRET) {
    throw new Error("Discord OAuth credentials are missing")
  }

  const body = new URLSearchParams({
    client_id: config.DISCORD_CLIENT_ID,
    client_secret: config.DISCORD_CLIENT_SECRET,
    grant_type: "authorization_code",
    code,
    redirect_uri: config.discordRedirectUri,
    code_verifier: codeVerifier,
  })

  const tokenRes = await fetchFn(`${config.DISCORD_API_BASE_URL}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(12_000),
  })

  if (!tokenRes.ok) {
    throw new Error(`Discord token exchange failed (${tokenRes.status})`)
  }

  const tokens = (await tokenRes.json()) as DiscordTokenResponse
  const meRes = await fetchFn(`${config.DISCORD_API_BASE_URL}/users/@me`, {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
    signal: AbortSignal.timeout(10_000),
  })

  if (!meRes.ok) {
    throw new Error(`Discord user lookup failed (${meRes.status})`)
  }

  const profile = (await meRes.json()) as DiscordUserProfile
  if (!profile.id || !profile.username) {
    throw new Error("Discord returned an incomplete profile")
  }

  return { tokens, profile }
}

export async function createPendingDiscordLink(params: {
  kind: "needs_email" | "match_existing"
  profile: DiscordUserProfile
  tokens: DiscordTokenResponse
  matchedUserId?: string | null
  returnTo: string
  res: Response
}): Promise<string> {
  const id = generateId()
  const cookieToken = randomToken(32)
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000)
  const tokenExpiresAt = params.tokens.expires_in
    ? new Date(Date.now() + params.tokens.expires_in * 1000)
    : null

  await getPool().query(
    `INSERT INTO "pending_discord_links" (
       "id", "cookie_token_hash", "kind", "discord_user_id", "username", "global_name", "avatar",
       "discord_email", "discord_email_verified", "matched_user_id", "return_to",
       "access_token_encrypted", "refresh_token_encrypted", "token_expires_at", "scope", "expires_at"
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [
      id,
      sha256Hex(cookieToken),
      params.kind,
      params.profile.id,
      params.profile.username,
      params.profile.global_name ?? null,
      params.profile.avatar ?? null,
      params.profile.email ? params.profile.email.toLowerCase() : null,
      Boolean(params.profile.verified),
      params.matchedUserId ?? null,
      sanitizeReturnTo(params.returnTo),
      encryptSecret(params.tokens.access_token),
      params.tokens.refresh_token ? encryptSecret(params.tokens.refresh_token) : null,
      tokenExpiresAt,
      params.tokens.scope ?? "identify email guilds.join",
      expiresAt,
    ]
  )

  setHttpOnlyCookie(params.res, PENDING_DISCORD_COOKIE, cookieToken, 30 * 60 * 1000)
  return id
}

export async function getPendingDiscordLink(cookieToken: string | undefined) {
  if (!cookieToken) return null
  const { rows } = await getPool().query<{
    id: string
    kind: "needs_email" | "match_existing"
    discord_user_id: string
    username: string
    global_name: string | null
    avatar: string | null
    discord_email: string | null
    discord_email_verified: boolean
    matched_user_id: string | null
    return_to: string
    access_token_encrypted: string | null
    refresh_token_encrypted: string | null
    token_expires_at: Date | null
    scope: string | null
    expires_at: Date
  }>(
    `SELECT * FROM "pending_discord_links"
     WHERE "cookie_token_hash" = $1 AND "expires_at" > now()
     LIMIT 1`,
    [sha256Hex(cookieToken)]
  )
  return rows[0] ?? null
}

export async function deletePendingDiscordLink(id: string, res: Response): Promise<void> {
  await getPool().query(`DELETE FROM "pending_discord_links" WHERE "id" = $1`, [id])
  clearHttpOnlyCookie(res, PENDING_DISCORD_COOKIE)
}

export async function createPendingMfaChallenge(params: {
  userId: string
  returnTo: string
  res: Response
}): Promise<void> {
  const id = generateId()
  const cookieToken = randomToken(32)
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000)

  await getPool().query(
    `INSERT INTO "pending_mfa_challenges" ("id", "cookie_token_hash", "user_id", "auth_method", "return_to", "expires_at")
     VALUES ($1, $2, $3, 'discord', $4, $5)`,
    [id, sha256Hex(cookieToken), params.userId, sanitizeReturnTo(params.returnTo), expiresAt]
  )

  setHttpOnlyCookie(params.res, PENDING_MFA_COOKIE, cookieToken, 10 * 60 * 1000)
}
