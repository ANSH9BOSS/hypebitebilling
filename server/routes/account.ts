import crypto from "node:crypto"
import { fromNodeHeaders } from "better-auth/node"
import { Router, type Request, type Response } from "express"
import { rateLimit } from "express-rate-limit"
import QRCode from "qrcode"
import { z } from "zod"
import { auth, getSessionFromRequest, issueBetterAuthSession } from "../auth.ts"
import { config } from "../config.ts"
import { getPool } from "../db/pool.ts"
import { clearHttpOnlyCookie, PENDING_MFA_COOKIE } from "../lib/discord-oauth.ts"
import { isStaffRole } from "../lib/roles.ts"
import { getClientIp, getUserAgent, parseCookieHeader, recordAuditLog, sha256Hex } from "../lib/security.ts"
import { computeOnboardingBlockers, isSessionRecent, requireAuth } from "../middleware/auth.ts"
import { enqueueNotification } from "../notifications/outbox.ts"

export const accountRouter = Router()

const mfaLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many verification attempts. Please wait a moment.", code: "RATE_LIMITED" },
})

const retryDmLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 3,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Please wait before retrying your welcome DM.", code: "RATE_LIMITED" },
})

// GET /api/auth/me — returns current session, onboarding blockers, Discord link, and server capability flags
export async function getMeHandler(req: Request, res: Response): Promise<void> {
  const ctx = await getSessionFromRequest(req)
  const providers = {
    discordOAuthConfigured: config.discordOAuthConfigured,
    discordBotConfigured: config.discordBotConfigured,
    discordGuildConfigured: config.discordGuildConfigured,
    discordInviteUrl: config.discordInviteUrl,
    emailConfigured: config.emailConfigured,
    discordCallbackUrl: config.discordRedirectUri,
  }

  if (!ctx) {
    res.json({ authenticated: false, providers })
    return
  }

  const onboardingBlockers = computeOnboardingBlockers(ctx)
  res.json({
    authenticated: true,
    user: {
      id: ctx.user.id,
      name: ctx.user.name,
      email: ctx.user.email,
      emailVerified: ctx.user.emailVerified,
      image: ctx.user.image,
      role: ctx.user.role,
      twoFactorEnabled: ctx.user.twoFactorEnabled,
      isStaff: isStaffRole(ctx.user.role),
    },
    session: {
      id: ctx.session.id,
      authMethod: ctx.session.authMethod,
      mfaVerified: ctx.session.mfaVerified,
      recentAuth: isSessionRecent(ctx),
      expiresAt: ctx.session.expiresAt,
    },
    discord: ctx.discord,
    onboardingComplete: onboardingBlockers.length === 0,
    onboardingBlockers,
    providers,
  })
}

// GET /api/account/security — Account Security dashboard payload
accountRouter.get("/security", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const { rows: sessions } = await getPool().query<{
    id: string
    createdAt: Date
    updatedAt: Date
    expiresAt: Date
    ipAddress: string | null
    userAgent: string | null
    authMethod: string
    mfaVerified: boolean
  }>(
    `SELECT "id", "createdAt", "updatedAt", "expiresAt", "ipAddress", "userAgent", "authMethod", "mfaVerified"
     FROM "session"
     WHERE "userId" = $1 AND "expiresAt" > now()
     ORDER BY "updatedAt" DESC`,
    [ctx.user.id]
  )

  const { rows: credentialRows } = await getPool().query<{ id: string }>(
    `SELECT "id" FROM "account" WHERE "userId" = $1 AND "providerId" = 'credential' LIMIT 1`,
    [ctx.user.id]
  )

  const { rows: notifications } = await getPool().query<{
    id: string
    event_type: string
    channel: string
    status: string
    attempts: number
    last_error: string | null
    sent_at: Date | null
    created_at: Date
  }>(
    `SELECT "id", "event_type", "channel", "status", "attempts", "last_error", "sent_at", "created_at"
     FROM "notification_jobs"
     WHERE "recipient_user_id" = $1
     ORDER BY "created_at" DESC
     LIMIT 12`,
    [ctx.user.id]
  )

  const { rows: auditLogs } = await getPool().query<{
    id: string
    event_type: string
    ip_address: string | null
    created_at: Date
  }>(
    `SELECT "id", "event_type", "ip_address", "created_at"
     FROM "security_audit_logs"
     WHERE "user_id" = $1
     ORDER BY "created_at" DESC
     LIMIT 15`,
    [ctx.user.id]
  )

  res.json({
    user: {
      id: ctx.user.id,
      email: ctx.user.email,
      emailVerified: ctx.user.emailVerified,
      name: ctx.user.name,
      role: ctx.user.role,
      isStaff: isStaffRole(ctx.user.role),
      twoFactorEnabled: ctx.user.twoFactorEnabled,
      hasPassword: credentialRows.length > 0,
    },
    recentAuth: isSessionRecent(ctx),
    recentAuthWindowSeconds: config.RECENT_AUTH_WINDOW_SECONDS,
    discord: ctx.discord,
    sessions: sessions.map((s) => ({
      ...s,
      isCurrent: s.id === ctx.session.id,
    })),
    notifications,
    auditLogs,
    onboardingComplete: computeOnboardingBlockers(ctx).length === 0,
    onboardingBlockers: computeOnboardingBlockers(ctx),
  })
})

// POST /api/account/reauth — Confirm password to refresh session.recentAuthAt before sensitive actions (e.g. Discord replace)
accountRouter.post("/reauth", mfaLimiter, requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const parsed = z.object({ password: z.string().min(1).max(200) }).safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Enter your current password." })
    return
  }

  try {
    const check = await auth.api.verifyPassword({
      headers: fromNodeHeaders(req.headers),
      body: { password: parsed.data.password },
    })
    if (!check?.status) {
      res.status(401).json({ error: "Incorrect password." })
      return
    }
  } catch {
    res.status(401).json({ error: "Incorrect password." })
    return
  }

  await getPool().query(`UPDATE "session" SET "recentAuthAt" = now(), "updatedAt" = now() WHERE "id" = $1`, [ctx.session.id])
  await recordAuditLog({
    userId: ctx.user.id,
    eventType: "auth.reauthenticated",
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
  })
  res.json({ ok: true, recentAuth: true })
})

// POST /api/account/sessions/:id/revoke
accountRouter.post("/sessions/:id/revoke", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const sessionId = String(req.params.id ?? "").trim()
  if (!sessionId) {
    res.status(400).json({ error: "Session ID is required." })
    return
  }

  const { rowCount } = await getPool().query(`DELETE FROM "session" WHERE "id" = $1 AND "userId" = $2`, [
    sessionId,
    ctx.user.id,
  ])
  if (!rowCount) {
    res.status(404).json({ error: "Session not found." })
    return
  }

  await recordAuditLog({
    userId: ctx.user.id,
    eventType: "auth.session_revoked",
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
    metadata: { revokedSessionId: sessionId, self: sessionId === ctx.session.id },
  })

  res.json({ ok: true, revokedCurrent: sessionId === ctx.session.id })
})

// POST /api/account/sessions/revoke-others
accountRouter.post("/sessions/revoke-others", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const { rowCount } = await getPool().query(`DELETE FROM "session" WHERE "userId" = $1 AND "id" <> $2`, [
    ctx.user.id,
    ctx.session.id,
  ])

  await recordAuditLog({
    userId: ctx.user.id,
    eventType: "auth.other_sessions_revoked",
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
    metadata: { count: rowCount ?? 0 },
  })

  res.json({ ok: true, revokedCount: rowCount ?? 0 })
})

// POST /api/account/welcome-dm/retry — Retry welcome DM delivery
accountRouter.post("/welcome-dm/retry", retryDmLimiter, requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  if (!ctx.discord) {
    res.status(400).json({ error: "Link your Discord account first.", code: "NO_DISCORD" })
    return
  }

  const retryId = Date.now()
  const enqueued = await enqueueNotification({
    idempotencyKey: `auth:welcome_dm_retry:${ctx.user.id}:${Math.floor(retryId / 15_000)}`,
    domain: "auth",
    eventType: "auth.discord_linked",
    channel: "discord_dm",
    recipientUserId: ctx.user.id,
    recipientAddress: ctx.discord.discordUserId,
    fallbackEmail: ctx.user.emailVerified ? ctx.user.email : null,
    payload: { email: ctx.user.email, retry: true },
  })

  if (enqueued.id) {
    await getPool().query(
      `UPDATE "discord_profiles"
       SET "welcome_dm_status" = 'pending', "welcome_dm_job_id" = $2, "welcome_dm_error" = NULL, "updated_at" = now()
       WHERE "user_id" = $1`,
      [ctx.user.id, enqueued.id]
    )
  }

  res.json({
    ok: true,
    status: "pending",
    deduplicated: enqueued.deduplicated,
    discordBotConfigured: config.discordBotConfigured,
  })
})

// POST /api/account/mfa/enroll — Start TOTP authenticator enrollment (returns secret + QR data URL + backup codes)
accountRouter.post("/mfa/enroll", mfaLimiter, requireAuth, async (req, res) => {
  const parsed = z.object({ password: z.string().min(1).max(200) }).safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Enter your account password to set up authenticator MFA." })
    return
  }

  try {
    const result = await auth.api.enableTwoFactor({
      headers: fromNodeHeaders(req.headers),
      body: { password: parsed.data.password },
    })

    if (!("totpURI" in result)) {
      res.status(400).json({ error: "TOTP authenticator enrollment is unavailable." })
      return
    }

    const qrDataUrl = await QRCode.toDataURL(result.totpURI, {
      margin: 1,
      width: 220,
      color: { dark: "#14110b", light: "#f4f2ed" },
    })
    const secretMatch = result.totpURI.match(/secret=([^&]+)/)
    const manualSecret = secretMatch ? decodeURIComponent(secretMatch[1]) : ""

    res.json({
      ok: true,
      totpURI: result.totpURI,
      qrDataUrl,
      manualSecret,
      backupCodes: result.backupCodes,
    })
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || "Could not start MFA setup." })
  }
})

// POST /api/account/mfa/confirm — Confirm first TOTP code during enrollment and mark session mfaVerified=true
accountRouter.post("/mfa/confirm", mfaLimiter, requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const parsed = z.object({ code: z.string().regex(/^\d{6}$/) }).safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Enter the 6-digit code from your authenticator app." })
    return
  }

  try {
    await auth.api.verifyTOTP({
      headers: fromNodeHeaders(req.headers),
      body: { code: parsed.data.code },
    })

    await getPool().query(
      `UPDATE "session" SET "mfaVerified" = true, "recentAuthAt" = now(), "updatedAt" = now() WHERE "id" = $1`,
      [ctx.session.id]
    )
    await recordAuditLog({
      userId: ctx.user.id,
      eventType: "auth.mfa_enrolled",
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
    })
    res.json({ ok: true })
  } catch {
    res.status(401).json({ error: "That code did not match. Try again." })
  }
})

// POST /api/account/mfa/verify-pending — Complete MFA after Discord OAuth for staff / MFA-enabled accounts
accountRouter.post("/mfa/verify-pending", mfaLimiter, async (req, res) => {
  const parsed = z.object({ code: z.string().regex(/^\d{6}$/) }).safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid 6-digit verification code." })
    return
  }

  const cookies = parseCookieHeader(req.headers.cookie)
  const challengeToken = cookies[PENDING_MFA_COOKIE]
  if (!challengeToken) {
    res.status(401).json({ error: "Verification session expired. Sign in again.", code: "CHALLENGE_EXPIRED" })
    return
  }

  const { rows: challenges } = await getPool().query<{
    id: string
    user_id: string
    return_to: string
    email: string
    emailVerified: boolean
  }>(
    `SELECT c."id", c."user_id", c."return_to", u."email", u."emailVerified"
     FROM "pending_mfa_challenges" c
     JOIN "user" u ON u."id" = c."user_id"
     WHERE c."cookie_token_hash" = $1 AND c."expires_at" > now()
     LIMIT 1`,
    [sha256Hex(challengeToken)]
  )
  const challenge = challenges[0]
  if (!challenge) {
    clearHttpOnlyCookie(res, PENDING_MFA_COOKIE)
    res.status(401).json({ error: "Verification session expired. Sign in again.", code: "CHALLENGE_EXPIRED" })
    return
  }

  // Verify TOTP using Better Auth's encrypted secret inside twoFactor table
  const { rows: tfRows } = await getPool().query<{
    id: string
    secret: string
    failedVerificationCount: number
    lockedUntil: Date | null
  }>(`SELECT "id", "secret", "failedVerificationCount", "lockedUntil" FROM "twoFactor" WHERE "userId" = $1 LIMIT 1`, [
    challenge.user_id,
  ])
  const tf = tfRows[0]
  if (!tf) {
    res.status(400).json({ error: "Authenticator MFA is not configured on this account." })
    return
  }

  if (tf.lockedUntil && new Date(tf.lockedUntil) > new Date()) {
    res.status(429).json({ error: "Too many failed attempts. Try again later.", code: "MFA_LOCKED" })
    return
  }

  // Use Better Auth crypto + standard RFC 6238 TOTP check
  const { symmetricDecrypt } = await import("better-auth/crypto")
  const ctx = await auth.$context
  const secret = await symmetricDecrypt({ key: ctx.secret, data: tf.secret })
  const ok = verifyTotpCode(secret, parsed.data.code)

  if (!ok) {
    const nextCount = (tf.failedVerificationCount ?? 0) + 1
    const lockUntil = nextCount >= 10 ? new Date(Date.now() + 15 * 60 * 1000) : null
    await getPool().query(
      `UPDATE "twoFactor" SET "failedVerificationCount" = $2, "lockedUntil" = $3 WHERE "id" = $1`,
      [tf.id, nextCount, lockUntil]
    )
    res.status(401).json({ error: "That code did not match. Try again." })
    return
  }

  await getPool().query(`UPDATE "twoFactor" SET "failedVerificationCount" = 0, "lockedUntil" = NULL WHERE "id" = $1`, [
    tf.id,
  ])
  await getPool().query(`DELETE FROM "pending_mfa_challenges" WHERE "id" = $1`, [challenge.id])
  clearHttpOnlyCookie(res, PENDING_MFA_COOKIE)

  await issueBetterAuthSession(res, {
    userId: challenge.user_id,
    email: challenge.email,
    emailVerified: challenge.emailVerified,
    authMethod: "discord+mfa",
    mfaVerified: true,
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
  })

  res.json({ ok: true, next: challenge.return_to })
})

// RFC 6238 TOTP verification (Base32 secret, SHA-1, 6 digits, 30s period, ±1 window)
function decodeBase32(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
  const clean = input.replace(/=+$/, "").replace(/\s+/g, "").toUpperCase()
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch)
    if (idx === -1) continue
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

export function verifyTotpCode(base32Secret: string, code: string, nowMs = Date.now(), window = 1): boolean {
  if (!/^\d{6}$/.test(code)) return false
  const key = decodeBase32(base32Secret)
  const counterBase = Math.floor(nowMs / 1000 / 30)
  for (let offset = -window; offset <= window; offset++) {
    const counter = counterBase + offset
    const buf = Buffer.alloc(8)
    buf.writeBigUInt64BE(BigInt(counter))
    const hmac = crypto.createHmac("sha1", key).update(buf).digest()
    const dynOffset = hmac[hmac.length - 1] & 0x0f
    const binCode =
      ((hmac[dynOffset] & 0x7f) << 24) |
      ((hmac[dynOffset + 1] & 0xff) << 16) |
      ((hmac[dynOffset + 2] & 0xff) << 8) |
      (hmac[dynOffset + 3] & 0xff)
    const candidate = String(binCode % 1_000_000).padStart(6, "0")
    if (crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(code))) {
      return true
    }
  }
  return false
}
