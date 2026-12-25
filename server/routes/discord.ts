import { Router } from "express"
import { rateLimit } from "express-rate-limit"
import { z } from "zod"
import { auth, getSessionFromRequest, issueBetterAuthSession } from "../auth.ts"
import { config } from "../config.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import {
  clearHttpOnlyCookie,
  consumeOAuthState,
  createDiscordAuthorizationRedirect,
  createPendingDiscordLink,
  createPendingMfaChallenge,
  deletePendingDiscordLink,
  exchangeDiscordCode,
  getPendingDiscordLink,
  OAUTH_STATE_COOKIE,
  PENDING_DISCORD_COOKIE,
} from "../lib/discord-oauth.ts"
import {
  getStoredGuildStatus,
  joinDiscordGuild,
  saveGuildMembershipStatus,
} from "../lib/discord-guild.ts"
import { buildSafeUrl, sanitizeReturnTo } from "../lib/redirect.ts"
import {
  decryptSecret,
  generateId,
  getClientIp,
  getUserAgent,
  isValidEmail,
  maskEmail,
  normalizeEmail,
  parseCookieHeader,
  recordAuditLog,
} from "../lib/security.ts"
import { isSessionRecent, requireAuth } from "../middleware/auth.ts"
import { enqueueNotification, enqueueSecurityEventAlert } from "../notifications/outbox.ts"
import { createAndSendLoginOtpChallenge } from "./email-otp.ts"

export const discordRouter = Router()

const discordLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many Discord requests. Please wait a moment.", code: "RATE_LIMITED" },
})

function isPgUniqueViolation(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && (err as { code?: string }).code === "23505")
}

// GET /api/auth/discord/start?mode=login|link|replace|join_guild&next=/checkout
discordRouter.get("/start", discordLimiter, async (req, res) => {
  const modeRaw = typeof req.query.mode === "string" ? req.query.mode : "login"
  const mode =
    modeRaw === "link" || modeRaw === "replace" || modeRaw === "join_guild" ? modeRaw : "login"
  const defaultNext = mode === "replace" ? "/account/security" : mode === "join_guild" ? "/profile" : "/dashboard"
  const returnTo = sanitizeReturnTo(req.query.next, defaultNext)

  if (!config.discordOAuthConfigured) {
    res.redirect(
      302,
      buildSafeUrl(
        mode === "replace"
          ? "/account/security"
          : mode === "join_guild"
            ? "/profile"
            : mode === "link"
              ? "/onboarding"
              : "/login",
        {
          error: "discord_not_configured",
          next: returnTo,
        }
      )
    )
    return
  }

  let userId: string | null = null
  if (mode === "link" || mode === "replace" || mode === "join_guild") {
    const sessionCtx = await getSessionFromRequest(req)
    if (!sessionCtx) {
      res.redirect(302, buildSafeUrl("/login", { next: returnTo }))
      return
    }
    if (mode === "replace" && !isSessionRecent(sessionCtx)) {
      res.redirect(302, buildSafeUrl("/account/security", { error: "recent_auth_required" }))
      return
    }
    if (mode === "join_guild" && !sessionCtx.discord) {
      res.redirect(302, buildSafeUrl("/profile", { error: "discord_not_linked" }))
      return
    }
    userId = sessionCtx.user.id
  }

  try {
    const authorizeUrl = await createDiscordAuthorizationRedirect({
      mode,
      userId,
      returnTo,
      res,
    })
    res.redirect(302, authorizeUrl)
  } catch (err) {
    console.error("[discord] start failed:", (err as Error).message)
    res.redirect(302, buildSafeUrl("/login", { error: "discord_unavailable", next: returnTo }))
  }
})

// GET /api/auth/callback/discord (exact redirect URI registered in Discord Developer Portal)
export const discordCallbackHandler: import("express").RequestHandler = async (req, res) => {
  const cookies = parseCookieHeader(req.headers.cookie)
  const stateCookie = cookies[OAUTH_STATE_COOKIE]
  clearHttpOnlyCookie(res, OAUTH_STATE_COOKIE)

  const oauthError = typeof req.query.error === "string" ? req.query.error : null
  const state = typeof req.query.state === "string" ? req.query.state : ""
  const code = typeof req.query.code === "string" ? req.query.code : ""

  const stateRow = await consumeOAuthState(state, stateCookie)
  const returnTo = stateRow?.return_to ?? "/dashboard"
  const mode = stateRow?.mode ?? "login"

  const errorTarget =
    mode === "replace"
      ? "/account/security"
      : mode === "join_guild"
        ? "/profile"
        : mode === "link"
          ? "/onboarding"
          : "/login"

  if (oauthError) {
    res.redirect(302, buildSafeUrl(errorTarget, { error: "discord_canceled", next: returnTo }))
    return
  }

  if (!stateRow || !code) {
    res.redirect(302, buildSafeUrl(errorTarget, { error: "discord_invalid_state", next: returnTo }))
    return
  }

  let tokens
  let profile
  try {
    const exchanged = await exchangeDiscordCode(code, stateRow.code_verifier)
    tokens = exchanged.tokens
    profile = exchanged.profile
  } catch (err) {
    console.error("[discord] callback exchange failed:", (err as Error).message)
    res.redirect(302, buildSafeUrl(errorTarget, { error: "discord_exchange_failed", next: returnTo }))
    return
  }

  const ipAddress = getClientIp(req)
  const userAgent = getUserAgent(req)
  const scope = tokens.scope ?? "identify email guilds.join"

  // MODE 0: Explicit "Join HypeBite Discord" re-authorization (does not unlink/replace Discord account)
  if (mode === "join_guild") {
    const sessionCtx = await getSessionFromRequest(req)
    if (!sessionCtx || sessionCtx.user.id !== stateRow.user_id || !sessionCtx.discord) {
      res.redirect(302, buildSafeUrl("/login", { next: "/profile" }))
      return
    }
    if (sessionCtx.discord.discordUserId !== profile.id) {
      res.redirect(302, buildSafeUrl("/profile", { error: "discord_account_mismatch" }))
      return
    }
    const joinResult = await joinDiscordGuild(profile.id, tokens.access_token, { grantedScope: scope })
    await saveGuildMembershipStatus(sessionCtx.user.id, joinResult)
    await recordAuditLog({
      userId: sessionCtx.user.id,
      eventType: "discord.guild_join_attempt",
      ipAddress,
      userAgent,
      metadata: { status: joinResult.status, mode: "join_guild" },
    })
    res.redirect(302, buildSafeUrl("/profile", { guild: joinResult.status }))
    return
  }

  // MODE 1: Replace existing linked Discord account (atomic swap ONLY after success + recent auth check)
  if (mode === "replace") {
    const sessionCtx = await getSessionFromRequest(req)
    if (!sessionCtx || sessionCtx.user.id !== stateRow.user_id) {
      res.redirect(302, buildSafeUrl("/login", { next: "/account/security" }))
      return
    }
    if (!isSessionRecent(sessionCtx)) {
      res.redirect(302, buildSafeUrl("/account/security", { error: "recent_auth_required" }))
      return
    }

    const oldDiscord = sessionCtx.discord
    try {
      await withTransaction(async (client) => {
        // Verify new Discord ID isn't claimed by a DIFFERENT user
        const existingOther = await client.query<{ userId: string }>(
          `SELECT "userId" FROM "account" WHERE "providerId" = 'discord' AND "accountId" = $1 AND "userId" <> $2 LIMIT 1`,
          [profile.id, sessionCtx.user.id]
        )
        if (existingOther.rows.length > 0) {
          throw Object.assign(new Error("DISCORD_TAKEN"), { code: "DISCORD_TAKEN" })
        }

        // Delete old Discord link and insert replacement inside the same transaction
        // so the old link stays intact if anything fails.
        await client.query(`DELETE FROM "account" WHERE "providerId" = 'discord' AND "userId" = $1`, [sessionCtx.user.id])
        await client.query(
          `INSERT INTO "account" (
             "id", "accountId", "providerId", "userId", "scope", "createdAt", "updatedAt"
           ) VALUES ($1, $2, 'discord', $3, $4, now(), now())`,
          [generateId(), profile.id, sessionCtx.user.id, scope]
        )

        const welcomeJobId = generateId()
        await client.query(
          `INSERT INTO "discord_profiles" (
             "user_id", "discord_user_id", "username", "global_name", "avatar",
             "discord_email", "discord_email_verified", "linked_at", "updated_at",
             "welcome_dm_status", "welcome_dm_job_id", "welcome_dm_error"
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,now(),now(),'pending',$8,NULL)
           ON CONFLICT ("user_id") DO UPDATE SET
             "discord_user_id" = EXCLUDED."discord_user_id",
             "username" = EXCLUDED."username",
             "global_name" = EXCLUDED."global_name",
             "avatar" = EXCLUDED."avatar",
             "discord_email" = EXCLUDED."discord_email",
             "discord_email_verified" = EXCLUDED."discord_email_verified",
             "linked_at" = now(),
             "updated_at" = now(),
             "welcome_dm_status" = 'pending',
             "welcome_dm_job_id" = EXCLUDED."welcome_dm_job_id",
             "welcome_dm_error" = NULL`,
          [
            sessionCtx.user.id,
            profile.id,
            profile.username,
            profile.global_name ?? null,
            profile.avatar ?? null,
            profile.email ? normalizeEmail(profile.email) : null,
            Boolean(profile.verified),
            welcomeJobId,
          ]
        )
      })

      await enqueueSecurityEventAlert({
        eventType: "auth.discord_replaced",
        idempotencySuffix: `${sessionCtx.user.id}:${profile.id}:${Math.floor(Date.now() / 5_000)}`,
        userId: sessionCtx.user.id,
        verifiedEmail: sessionCtx.user.emailVerified ? sessionCtx.user.email : null,
        discordUserId: profile.id,
        payload: {
          oldDiscordUsername: oldDiscord?.username ?? "previous account",
          newDiscordUsername: profile.global_name ?? profile.username,
        },
      })

      // Also notify the old Discord account if it changed
      if (oldDiscord && oldDiscord.discordUserId !== profile.id) {
        await enqueueNotification({
          idempotencyKey: `auth.discord_replaced:old:${sessionCtx.user.id}:${oldDiscord.discordUserId}:${Math.floor(Date.now() / 5_000)}`,
          domain: "auth",
          eventType: "auth.discord_replaced",
          channel: "discord_dm",
          recipientUserId: sessionCtx.user.id,
          recipientAddress: oldDiscord.discordUserId,
          payload: {
            oldDiscordUsername: oldDiscord.username,
            newDiscordUsername: profile.global_name ?? profile.username,
          },
        })
      }

      // Try joining HypeBite server with short-lived in-memory token (never blocks replacement)
      const joinResult = await joinDiscordGuild(profile.id, tokens.access_token, { grantedScope: scope })
      await saveGuildMembershipStatus(sessionCtx.user.id, joinResult)

      await recordAuditLog({
        userId: sessionCtx.user.id,
        eventType: "auth.discord_replaced",
        ipAddress,
        userAgent,
        metadata: { oldDiscordId: oldDiscord?.discordUserId, newDiscordId: profile.id },
      })

      res.redirect(302, buildSafeUrl("/account/security", { discord: "replaced" }))
      return
    } catch (err) {
      const codeErr = (err as { code?: string }).code
      if (codeErr === "DISCORD_TAKEN" || isPgUniqueViolation(err)) {
        res.redirect(302, buildSafeUrl("/account/security", { error: "discord_already_linked" }))
        return
      }
      console.error("[discord] replace failed:", (err as Error).message)
      res.redirect(302, buildSafeUrl("/account/security", { error: "discord_replace_failed" }))
      return
    }
  }

  // MODE 2: Link Discord to current authenticated account (during onboarding)
  if (mode === "link") {
    const sessionCtx = await getSessionFromRequest(req)
    if (!sessionCtx || sessionCtx.user.id !== stateRow.user_id) {
      res.redirect(302, buildSafeUrl("/login", { next: returnTo }))
      return
    }

    try {
      await withTransaction(async (client) => {
        await client.query(
          `INSERT INTO "account" (
             "id", "accountId", "providerId", "userId", "scope", "createdAt", "updatedAt"
           ) VALUES ($1, $2, 'discord', $3, $4, now(), now())`,
          [generateId(), profile.id, sessionCtx.user.id, scope]
        )

        await client.query(
          `INSERT INTO "discord_profiles" (
             "user_id", "discord_user_id", "username", "global_name", "avatar",
             "discord_email", "discord_email_verified", "linked_at", "updated_at", "welcome_dm_status"
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,now(),now(),'pending')`,
          [
            sessionCtx.user.id,
            profile.id,
            profile.username,
            profile.global_name ?? null,
            profile.avatar ?? null,
            profile.email ? normalizeEmail(profile.email) : null,
            Boolean(profile.verified),
          ]
        )
      })

      await enqueueNotification({
        idempotencyKey: `auth:welcome_dm:${sessionCtx.user.id}:${profile.id}`,
        domain: "auth",
        eventType: "auth.discord_linked",
        channel: "discord_dm",
        recipientUserId: sessionCtx.user.id,
        recipientAddress: profile.id,
        fallbackEmail: sessionCtx.user.emailVerified ? sessionCtx.user.email : null,
        payload: { email: sessionCtx.user.email },
      })

      if (sessionCtx.user.emailVerified) {
        await enqueueNotification({
          idempotencyKey: `auth:email_welcome:${sessionCtx.user.id}`,
          domain: "auth",
          eventType: "auth.email_welcome",
          channel: "email",
          recipientUserId: sessionCtx.user.id,
          recipientAddress: sessionCtx.user.email,
          payload: { name: sessionCtx.user.name },
        })
      }

      const joinResult = await joinDiscordGuild(profile.id, tokens.access_token, { grantedScope: scope })
      await saveGuildMembershipStatus(sessionCtx.user.id, joinResult)

      await recordAuditLog({
        userId: sessionCtx.user.id,
        eventType: "auth.discord_linked",
        ipAddress,
        userAgent,
        metadata: { discordUserId: profile.id },
      })

      res.redirect(302, buildSafeUrl(sessionCtx.user.emailVerified ? returnTo : "/onboarding", { discord: "linked" }))
      return
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        res.redirect(302, buildSafeUrl("/onboarding", { error: "discord_already_linked", next: returnTo }))
        return
      }
      console.error("[discord] link failed:", (err as Error).message)
      res.redirect(302, buildSafeUrl("/onboarding", { error: "discord_link_failed", next: returnTo }))
      return
    }
  }

  // MODE 3: Login / Signup via Discord
  // Step 3a: Match returning users strictly by Discord user ID
  const { rows: existingAccountRows } = await getPool().query<{
    userId: string
    name: string
    email: string
    emailVerified: boolean
    role: string
    twoFactorEnabled: boolean
    suspended_at: Date | null
  }>(
    `SELECT u."id" AS "userId", u."name", u."email", u."emailVerified", u."role", u."twoFactorEnabled", u."suspended_at"
     FROM "account" a
     JOIN "user" u ON u."id" = a."userId"
     WHERE a."providerId" = 'discord' AND a."accountId" = $1
     LIMIT 1`,
    [profile.id]
  )

  if (existingAccountRows[0]) {
    const existing = existingAccountRows[0]
    // Block suspended accounts immediately before updating profiles or calling guild join
    if (existing.suspended_at) {
      res.redirect(302, buildSafeUrl("/login", { error: "account_suspended" }))
      return
    }

    // Update scope & profile metadata (do NOT persist long-term OAuth tokens for guild join)
    await getPool().query(
      `UPDATE "account"
       SET "accessToken" = NULL, "refreshToken" = NULL, "scope" = $2, "updatedAt" = now()
       WHERE "providerId" = 'discord' AND "accountId" = $1`,
      [profile.id, scope]
    )
    await getPool().query(
      `INSERT INTO "discord_profiles" (
         "user_id", "discord_user_id", "username", "global_name", "avatar",
         "discord_email", "discord_email_verified", "linked_at", "updated_at", "welcome_dm_status"
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,now(),now(),'pending')
       ON CONFLICT ("user_id") DO UPDATE SET
         "username" = EXCLUDED."username",
         "global_name" = EXCLUDED."global_name",
         "avatar" = EXCLUDED."avatar",
         "discord_email" = EXCLUDED."discord_email",
         "discord_email_verified" = EXCLUDED."discord_email_verified",
         "updated_at" = now()`,
      [
        existing.userId,
        profile.id,
        profile.username,
        profile.global_name ?? null,
        profile.avatar ?? null,
        profile.email ? normalizeEmail(profile.email) : null,
        Boolean(profile.verified),
      ]
    )

    // Skip repeated guild join work if membership is already confirmed; never block login on failure
    try {
      const currentGuildStatus = await getStoredGuildStatus(existing.userId)
      if (currentGuildStatus !== "joined" && currentGuildStatus !== "already_member" && currentGuildStatus !== "banned") {
        const joinResult = await joinDiscordGuild(profile.id, tokens.access_token, { grantedScope: scope })
        await saveGuildMembershipStatus(existing.userId, joinResult)
      }
    } catch (err) {
      console.error("[discord] guild join check failed (non-blocking):", (err as Error).message)
    }

    // Accounts with Authenticator MFA enabled -> Authenticator challenge
    if (existing.twoFactorEnabled) {
      await createPendingMfaChallenge({ userId: existing.userId, returnTo, res })
      res.redirect(302, buildSafeUrl("/login", { mfa: "1", email: existing.email, next: returnTo }))
      return
    }

    // All other existing linked accounts (customers AND owners without 2FA) -> mandatory 6-digit Email OTP
    const { maskedEmail } = await createAndSendLoginOtpChallenge({
      res,
      userId: existing.userId,
      email: existing.email,
      name: existing.name,
      emailVerified: Boolean(existing.emailVerified),
      role: existing.role,
      purpose: "discord_login",
      ipAddress,
      userAgent,
    })
    res.redirect(302, buildSafeUrl("/login", { otp: "1", email: maskedEmail, next: returnTo }))
    return
  }

  // Step 3b: Not linked yet — check whether Discord supplied a verified email
  const verifiedDiscordEmail = profile.email && profile.verified === true ? normalizeEmail(profile.email) : null

  if (!verifiedDiscordEmail) {
    // Missing or unverified email: hold in pending_discord_links and ask customer to enter & verify one
    await createPendingDiscordLink({
      kind: "needs_email",
      profile,
      tokens,
      returnTo,
      res,
    })
    res.redirect(302, buildSafeUrl("/onboarding/discord-email", { next: returnTo }))
    return
  }

  // Step 3c: Verified email matches an existing HypeBite account?
  // Ask customer to authenticate to that account and explicitly link Discord (no silent auto-link!)
  const { rows: matchedUsers } = await getPool().query<{ id: string; email: string }>(
    `SELECT "id", "email" FROM "user" WHERE lower("email") = $1 LIMIT 1`,
    [verifiedDiscordEmail]
  )
  if (matchedUsers[0]) {
    await createPendingDiscordLink({
      kind: "match_existing",
      profile,
      tokens,
      matchedUserId: matchedUsers[0].id,
      returnTo,
      res,
    })
    res.redirect(302, buildSafeUrl("/login", { link_discord: "1", email: matchedUsers[0].email, next: returnTo }))
    return
  }

  // Step 3d: New customer with verified Discord email -> create customer account, link Discord, sign in!
  const newUserId = generateId()
  const displayName = profile.global_name?.trim() || profile.username
  try {
    await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO "user" ("id", "name", "email", "emailVerified", "image", "role", "twoFactorEnabled", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, true, $4, 'customer', false, now(), now())`,
        [
          newUserId,
          displayName,
          verifiedDiscordEmail,
          profile.avatar ? `https://cdn.discordapp.com/avatars/${profile.id}/${profile.avatar}.png` : null,
        ]
      )
      await client.query(
        `INSERT INTO "account" (
           "id", "accountId", "providerId", "userId", "scope", "createdAt", "updatedAt"
         ) VALUES ($1, $2, 'discord', $3, $4, now(), now())`,
        [generateId(), profile.id, newUserId, scope]
      )
      await client.query(
        `INSERT INTO "discord_profiles" (
           "user_id", "discord_user_id", "username", "global_name", "avatar",
           "discord_email", "discord_email_verified", "linked_at", "updated_at", "welcome_dm_status"
         ) VALUES ($1,$2,$3,$4,$5,$6,true,now(),now(),'pending')`,
        [newUserId, profile.id, profile.username, profile.global_name ?? null, profile.avatar ?? null, verifiedDiscordEmail]
      )
    })
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      res.redirect(302, buildSafeUrl("/login", { error: "discord_conflict", next: returnTo }))
      return
    }
    console.error("[discord] signup failed:", (err as Error).message)
    res.redirect(302, buildSafeUrl("/login", { error: "discord_signup_failed", next: returnTo }))
    return
  }

  // Attempt automatic guild join (never blocks first-time Discord signup)
  try {
    const joinResult = await joinDiscordGuild(profile.id, tokens.access_token, { grantedScope: scope })
    await saveGuildMembershipStatus(newUserId, joinResult)
  } catch (err) {
    console.error("[discord] first-time guild join failed (non-blocking):", (err as Error).message)
  }

  await enqueueNotification({
    idempotencyKey: `auth:welcome_dm:${newUserId}:${profile.id}`,
    domain: "auth",
    eventType: "auth.discord_linked",
    channel: "discord_dm",
    recipientUserId: newUserId,
    recipientAddress: profile.id,
    fallbackEmail: verifiedDiscordEmail,
    payload: { email: verifiedDiscordEmail },
  })
  await enqueueNotification({
    idempotencyKey: `auth:email_welcome:${newUserId}`,
    domain: "auth",
    eventType: "auth.email_welcome",
    channel: "email",
    recipientUserId: newUserId,
    recipientAddress: verifiedDiscordEmail,
    payload: { name: displayName },
  })

  await issueBetterAuthSession(res, {
    userId: newUserId,
    email: verifiedDiscordEmail,
    emailVerified: true,
    discordUserId: profile.id,
    authMethod: "discord",
    mfaVerified: false,
    ipAddress,
    userAgent,
  })

  res.redirect(302, returnTo)
}

discordRouter.get("/callback", discordLimiter, discordCallbackHandler)

// GET /api/auth/discord/pending
discordRouter.get("/pending", async (req, res) => {
  const cookies = parseCookieHeader(req.headers.cookie)
  const pending = await getPendingDiscordLink(cookies[PENDING_DISCORD_COOKIE])
  if (!pending) {
    res.json({ pending: null })
    return
  }
  res.json({
    pending: {
      kind: pending.kind,
      discordUsername: pending.global_name || pending.username,
      discordAvatar: pending.avatar
        ? `https://cdn.discordapp.com/avatars/${pending.discord_user_id}/${pending.avatar}.png`
        : null,
      matchedEmailHint: pending.kind === "match_existing" && pending.discord_email ? maskEmail(pending.discord_email) : null,
      matchedEmail: pending.kind === "match_existing" ? pending.discord_email : null,
      returnTo: pending.return_to,
    },
  })
})

// POST /api/auth/discord/pending/cancel
discordRouter.post("/pending/cancel", async (req, res) => {
  const cookies = parseCookieHeader(req.headers.cookie)
  const pending = await getPendingDiscordLink(cookies[PENDING_DISCORD_COOKIE])
  if (pending) {
    await deletePendingDiscordLink(pending.id, res)
  } else {
    clearHttpOnlyCookie(res, PENDING_DISCORD_COOKIE)
  }
  res.json({ ok: true })
})

// POST /api/auth/discord/complete-email
// Used when Discord did not supply a verified email.
discordRouter.post("/complete-email", discordLimiter, async (req, res) => {
  const bodySchema = z.object({
    email: z.string().min(5).max(254),
    name: z.string().trim().min(1).max(80).optional(),
  })
  const parsed = bodySchema.safeParse(req.body)
  if (!parsed.success || !isValidEmail(parsed.data.email)) {
    res.status(400).json({ error: "Enter a valid email address.", code: "INVALID_EMAIL" })
    return
  }

  const cookies = parseCookieHeader(req.headers.cookie)
  const pending = await getPendingDiscordLink(cookies[PENDING_DISCORD_COOKIE])
  if (!pending || pending.kind !== "needs_email") {
    res.status(400).json({ error: "Your Discord sign-in request expired. Please try again.", code: "PENDING_EXPIRED" })
    return
  }

  const email = normalizeEmail(parsed.data.email)
  // If that email already exists, convert the pending state to match_existing and ask them to sign in & explicitly link
  const { rows: existingUsers } = await getPool().query<{ id: string; email: string }>(
    `SELECT "id", "email" FROM "user" WHERE lower("email") = $1 LIMIT 1`,
    [email]
  )
  if (existingUsers[0]) {
    await getPool().query(
      `UPDATE "pending_discord_links"
       SET "kind" = 'match_existing', "matched_user_id" = $2, "discord_email" = $3
       WHERE "id" = $1`,
      [pending.id, existingUsers[0].id, existingUsers[0].email]
    )
    res.status(409).json({
      code: "ACCOUNT_EXISTS_LINK_REQUIRED",
      error: "An account with this email already exists. Sign in to that account to explicitly link Discord.",
      email: existingUsers[0].email,
      returnTo: pending.return_to,
    })
    return
  }

  const newUserId = generateId()
  const displayName = parsed.data.name || pending.global_name?.trim() || pending.username
  try {
    await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO "user" ("id", "name", "email", "emailVerified", "image", "role", "twoFactorEnabled", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, false, $4, 'customer', false, now(), now())`,
        [
          newUserId,
          displayName,
          email,
          pending.avatar ? `https://cdn.discordapp.com/avatars/${pending.discord_user_id}/${pending.avatar}.png` : null,
        ]
      )
      await client.query(
        `INSERT INTO "account" (
           "id", "accountId", "providerId", "userId", "scope", "createdAt", "updatedAt"
         ) VALUES ($1, $2, 'discord', $3, $4, now(), now())`,
        [generateId(), pending.discord_user_id, newUserId, pending.scope ?? "identify email guilds.join"]
      )
      await client.query(
        `INSERT INTO "discord_profiles" (
           "user_id", "discord_user_id", "username", "global_name", "avatar",
           "discord_email", "discord_email_verified", "linked_at", "updated_at", "welcome_dm_status"
         ) VALUES ($1,$2,$3,$4,$5,$6,false,now(),now(),'pending')`,
        [newUserId, pending.discord_user_id, pending.username, pending.global_name, pending.avatar, pending.discord_email]
      )
    })
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      res.status(409).json({
        code: "DISCORD_ALREADY_LINKED",
        error: "That Discord account is already linked to another HypeBite account.",
      })
      return
    }
    throw err
  }

  // Join server using transient token from pending_discord_links, then delete pending row
  if (pending.access_token_encrypted) {
    try {
      const transientToken = decryptSecret(pending.access_token_encrypted)
      const joinResult = await joinDiscordGuild(pending.discord_user_id, transientToken, {
        grantedScope: pending.scope ?? undefined,
      })
      await saveGuildMembershipStatus(newUserId, joinResult)
    } catch {
      await saveGuildMembershipStatus(newUserId, { status: "failed", error: "Could not complete server join." })
    }
  }

  await deletePendingDiscordLink(pending.id, res)

  // Welcome DM queued immediately on first link
  await enqueueNotification({
    idempotencyKey: `auth:welcome_dm:${newUserId}:${pending.discord_user_id}`,
    domain: "auth",
    eventType: "auth.discord_linked",
    channel: "discord_dm",
    recipientUserId: newUserId,
    recipientAddress: pending.discord_user_id,
    fallbackEmail: null,
    payload: { email },
  })

  // Create onboarding-restricted session and trigger Better Auth verification email
  await issueBetterAuthSession(res, {
    userId: newUserId,
    email,
    emailVerified: false,
    discordUserId: pending.discord_user_id,
    authMethod: "discord",
    mfaVerified: false,
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
  })

  try {
    await auth.api.sendVerificationEmail({
      body: { email, callbackURL: `${config.canonicalAppUrl}/onboarding` },
    })
  } catch (err) {
    console.error("[discord] Failed to send verification email:", (err as Error).message)
  }

  res.status(201).json({
    ok: true,
    next: buildSafeUrl("/onboarding", { next: pending.return_to }),
  })
})

// POST /api/auth/discord/link-existing
// Explicit linking step AFTER the user has authenticated to their existing HypeBite account.
discordRouter.post("/link-existing", discordLimiter, requireAuth, async (req, res) => {
  const sessionCtx = req.authCtx!
  const cookies = parseCookieHeader(req.headers.cookie)
  const pending = await getPendingDiscordLink(cookies[PENDING_DISCORD_COOKIE])
  if (!pending || pending.kind !== "match_existing") {
    res.status(400).json({ error: "No pending Discord link request found.", code: "PENDING_EXPIRED" })
    return
  }

  if (pending.matched_user_id && pending.matched_user_id !== sessionCtx.user.id) {
    res.status(403).json({
      error: "Please sign in to the matching HypeBite account to link this Discord profile.",
      code: "ACCOUNT_MISMATCH",
    })
    return
  }

  try {
    await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO "account" (
           "id", "accountId", "providerId", "userId", "scope", "createdAt", "updatedAt"
         ) VALUES ($1, $2, 'discord', $3, $4, now(), now())`,
        [generateId(), pending.discord_user_id, sessionCtx.user.id, pending.scope ?? "identify email guilds.join"]
      )

      await client.query(
        `INSERT INTO "discord_profiles" (
           "user_id", "discord_user_id", "username", "global_name", "avatar",
           "discord_email", "discord_email_verified", "linked_at", "updated_at", "welcome_dm_status"
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,now(),now(),'pending')`,
        [
          sessionCtx.user.id,
          pending.discord_user_id,
          pending.username,
          pending.global_name,
          pending.avatar,
          pending.discord_email,
          pending.discord_email_verified,
        ]
      )
    })
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      res.status(409).json({
        error: "This Discord account or HypeBite account already has a Discord link.",
        code: "DISCORD_ALREADY_LINKED",
      })
      return
    }
    throw err
  }

  // Join server using transient token from pending_discord_links, then delete pending row
  if (pending.access_token_encrypted) {
    try {
      const transientToken = decryptSecret(pending.access_token_encrypted)
      const joinResult = await joinDiscordGuild(pending.discord_user_id, transientToken, {
        grantedScope: pending.scope ?? undefined,
      })
      await saveGuildMembershipStatus(sessionCtx.user.id, joinResult)
    } catch {
      await saveGuildMembershipStatus(sessionCtx.user.id, { status: "failed", error: "Could not complete server join." })
    }
  }

  await deletePendingDiscordLink(pending.id, res)

  await enqueueNotification({
    idempotencyKey: `auth:welcome_dm:${sessionCtx.user.id}:${pending.discord_user_id}`,
    domain: "auth",
    eventType: "auth.discord_linked",
    channel: "discord_dm",
    recipientUserId: sessionCtx.user.id,
    recipientAddress: pending.discord_user_id,
    fallbackEmail: sessionCtx.user.emailVerified ? sessionCtx.user.email : null,
    payload: { email: sessionCtx.user.email },
  })

  await recordAuditLog({
    userId: sessionCtx.user.id,
    eventType: "auth.discord_linked",
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
    metadata: { discordUserId: pending.discord_user_id, via: "match_existing" },
  })

  res.json({
    ok: true,
    next: sessionCtx.user.emailVerified ? pending.return_to : buildSafeUrl("/onboarding", { next: pending.return_to }),
  })
})
