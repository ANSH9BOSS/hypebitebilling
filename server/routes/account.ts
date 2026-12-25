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
import { formatAuthMethodLabel, formatSecurityEvent, maskIpAddress, parseDeviceLabel } from "../lib/security-helpers.ts"
import { getClientIp, getUserAgent, maskEmail, parseCookieHeader, recordAuditLog, sha256Hex, generateId } from "../lib/security.ts"
import { computeOnboardingBlockers, isSessionRecent, requireAuth, requireRecentAuth } from "../middleware/auth.ts"
import { parsePagination, pgRateLimit } from "../middleware/security.ts"
import { sendEmail } from "../notifications/email-sender.ts"
import { enqueueNotification } from "../notifications/outbox.ts"
import { renderEmail } from "../notifications/templates.ts"

export const accountRouter = Router()

function forwardSetCookies(headers: Headers | undefined, res: Response): void {
  if (!headers) return
  const cookies = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : []
  for (const cookie of cookies) {
    res.append("Set-Cookie", cookie)
  }
}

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
    created_at: Date
  }>(
    `SELECT "id", "event_type", "created_at"
     FROM "security_audit_logs"
     WHERE "user_id" = $1
     ORDER BY "created_at" DESC
     LIMIT 10`,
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
    inviteUrl: config.discordInviteUrl,
    discordGuildConfigured: config.discordGuildConfigured,
    discordOAuthConfigured: config.discordOAuthConfigured,
    sessions: sessions.map((s) => ({
      id: s.id,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      expiresAt: s.expiresAt,
      deviceLabel: parseDeviceLabel(s.userAgent),
      maskedIp: maskIpAddress(s.ipAddress),
      authMethod: s.authMethod,
      authMethodLabel: formatAuthMethodLabel(s.authMethod),
      mfaVerified: s.mfaVerified,
      isCurrent: s.id === ctx.session.id,
    })),
    notifications,
    auditLogs: auditLogs.map((l) => ({
      id: l.id,
      eventType: l.event_type,
      ...formatSecurityEvent(l.event_type),
      createdAt: l.created_at,
    })),
    onboardingComplete: computeOnboardingBlockers(ctx).length === 0,
    onboardingBlockers: computeOnboardingBlockers(ctx),
  })
})

// GET /api/account/security/history — paginated, sanitized security activity log
accountRouter.get("/security/history", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 12, 50)
  const [{ rows }, { rows: countRows }] = await Promise.all([
    getPool().query<{ id: string; event_type: string; created_at: Date }>(
      `SELECT "id", "event_type", "created_at"
       FROM "security_audit_logs"
       WHERE "user_id" = $1
       ORDER BY "created_at" DESC
       LIMIT $2 OFFSET $3`,
      [ctx.user.id, limit, offset]
    ),
    getPool().query<{ total: string }>(
      `SELECT count(*)::text AS total FROM "security_audit_logs" WHERE "user_id" = $1`,
      [ctx.user.id]
    ),
  ])
  res.json({
    items: rows.map((l) => ({
      id: l.id,
      eventType: l.event_type,
      ...formatSecurityEvent(l.event_type),
      createdAt: l.created_at,
    })),
    page,
    limit,
    total: Number(countRows[0]?.total ?? 0),
  })
})

// POST /api/account/password/change — change password (requires current password + recent auth), revokes other sessions
accountRouter.post(
  "/password/change",
  pgRateLimit({ name: "password_change", windowSeconds: 60, max: 6 }),
  requireAuth,
  async (req, res) => {
    const ctx = req.authCtx!
    const parsed = z
      .object({
        currentPassword: z.string().min(1).max(200),
        newPassword: z.string().min(8, "New password must be at least 8 characters.").max(128),
      })
      .strict()
      .safeParse(req.body)

    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid password payload." })
      return
    }

    try {
      await auth.api.changePassword({
        headers: fromNodeHeaders(req.headers),
        body: {
          currentPassword: parsed.data.currentPassword,
          newPassword: parsed.data.newPassword,
          revokeOtherSessions: false,
        },
      })
    } catch {
      res.status(401).json({ error: "Current password is incorrect.", code: "INVALID_PASSWORD" })
      return
    }

    // Revoke every other session explicitly while preserving current session's mfaVerified & authMethod
    await getPool().query(`DELETE FROM "session" WHERE "userId" = $1 AND "id" <> $2`, [ctx.user.id, ctx.session.id])
    await getPool().query(`UPDATE "session" SET "recentAuthAt" = now(), "updatedAt" = now() WHERE "id" = $1`, [
      ctx.session.id,
    ])

    await recordAuditLog({
      userId: ctx.user.id,
      eventType: "auth.password_changed",
      requestId: req.requestId,
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
    })

    // Queue security alert via outbox (Discord DM + verified email)
    const suffix = `${ctx.user.id}:${Math.floor(Date.now() / 5_000)}`
    if (ctx.discord) {
      await enqueueNotification({
        idempotencyKey: `auth:pw_change:discord:${suffix}`,
        domain: "auth",
        eventType: "auth.password_reset_done",
        channel: "discord_dm",
        recipientUserId: ctx.user.id,
        recipientAddress: ctx.discord.discordUserId,
        fallbackEmail: ctx.user.emailVerified ? ctx.user.email : null,
        payload: { occurredAt: new Date().toISOString() },
      })
    }
    if (ctx.user.emailVerified) {
      await enqueueNotification({
        idempotencyKey: `auth:pw_change:email:${suffix}`,
        domain: "auth",
        eventType: "auth.password_reset_done",
        channel: "email",
        recipientUserId: ctx.user.id,
        recipientAddress: ctx.user.email,
        payload: { occurredAt: new Date().toISOString() },
      })
    }

    res.json({ ok: true, otherSessionsRevoked: true })
  }
)

// POST /api/account/email/change-request — requires recent auth, uses Better Auth verified changeEmail flow
accountRouter.post(
  "/email/change-request",
  pgRateLimit({ name: "email_change", windowSeconds: 60, max: 4 }),
  requireAuth,
  requireRecentAuth,
  async (req, res) => {
    const ctx = req.authCtx!
    const parsed = z.object({ newEmail: z.string().trim().email().max(254) }).strict().safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: "Enter a valid email address." })
      return
    }
    try {
      await auth.api.changeEmail({
        headers: fromNodeHeaders(req.headers),
        body: {
          newEmail: parsed.data.newEmail.toLowerCase(),
          callbackURL: `${config.canonicalAppUrl}/account/security`,
        },
      })
    } catch (err) {
      res.status(400).json({ error: (err as Error).message || "Could not start email change." })
      return
    }
    await recordAuditLog({
      userId: ctx.user.id,
      eventType: "auth.email_change_requested",
      requestId: req.requestId,
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
    })
    res.json({ ok: true })
  }
)

// POST /api/account/mfa/cancel-enroll — discards an abandoned unverified TOTP setup
accountRouter.post("/mfa/cancel-enroll", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  if (!ctx.user.twoFactorEnabled) {
    await getPool().query(`DELETE FROM "twoFactor" WHERE "userId" = $1 AND "verified" = false`, [ctx.user.id])
  }
  res.json({ ok: true })
})

// POST /api/account/mfa/disable — customers only (staff MFA is mandatory); requires recent auth + password + valid TOTP
accountRouter.post(
  "/mfa/disable",
  pgRateLimit({ name: "mfa_disable", windowSeconds: 60, max: 6 }),
  requireAuth,
  requireRecentAuth,
  async (req, res) => {
    const ctx = req.authCtx!
    if (isStaffRole(ctx.user.role)) {
      res.status(403).json({
        error: "Staff accounts cannot disable two-factor authentication.",
        code: "STAFF_MFA_REQUIRED",
      })
      return
    }
    const parsed = z
      .object({
        password: z.string().min(1).max(200),
        code: z.string().regex(/^\d{6}$/, "Enter a valid 6-digit authenticator code."),
      })
      .strict()
      .safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Password and 6-digit code required." })
      return
    }

    try {
      const verifyRes = await auth.api.verifyTOTP({
        headers: fromNodeHeaders(req.headers),
        body: { code: parsed.data.code },
        returnHeaders: true,
      })
      forwardSetCookies(verifyRes.headers, res)
      const disableRes = await auth.api.disableTwoFactor({
        headers: fromNodeHeaders(req.headers),
        body: { password: parsed.data.password },
        returnHeaders: true,
      })
      forwardSetCookies(disableRes.headers, res)
    } catch {
      res.status(401).json({ error: "Verification failed. Check your password and 6-digit code." })
      return
    }

    await recordAuditLog({
      userId: ctx.user.id,
      eventType: "auth.mfa_disabled",
      requestId: req.requestId,
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
    })

    if (ctx.user.emailVerified) {
      await enqueueNotification({
        idempotencyKey: `auth:mfa_disabled:email:${ctx.user.id}:${Math.floor(Date.now() / 5_000)}`,
        domain: "auth",
        eventType: "auth.mfa_disabled",
        channel: "email",
        recipientUserId: ctx.user.id,
        recipientAddress: ctx.user.email,
        payload: {
          subject: "Two-factor authentication disabled — HypeBite",
          message: "Authenticator MFA was disabled on your HypeBite account. If this wasn't you, secure your account immediately.",
        },
      })
    }

    res.json({ ok: true, twoFactorEnabled: false })
  }
)

// POST /api/account/mfa/recovery-codes/regenerate — invalidates old recovery codes, returns new ones ONCE (never logged/emailed)
accountRouter.post(
  "/mfa/recovery-codes/regenerate",
  pgRateLimit({ name: "mfa_recovery_regen", windowSeconds: 60, max: 5 }),
  requireAuth,
  requireRecentAuth,
  async (req, res) => {
    const ctx = req.authCtx!
    if (!ctx.user.twoFactorEnabled) {
      res.status(400).json({ error: "Enable two-factor authentication first." })
      return
    }
    const parsed = z
      .object({
        password: z.string().min(1).max(200),
        code: z.string().regex(/^\d{6}$/, "Enter your current 6-digit authenticator code."),
      })
      .strict()
      .safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Password and 6-digit code required." })
      return
    }

    try {
      const verifyRes = await auth.api.verifyTOTP({
        headers: fromNodeHeaders(req.headers),
        body: { code: parsed.data.code },
        returnHeaders: true,
      })
      forwardSetCookies(verifyRes.headers, res)
      const regenerated = await auth.api.generateBackupCodes({
        headers: fromNodeHeaders(req.headers),
        body: { password: parsed.data.password },
      })
      await recordAuditLog({
        userId: ctx.user.id,
        eventType: "auth.mfa_recovery_regenerated",
        requestId: req.requestId,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      })
      res.json({ ok: true, backupCodes: regenerated.backupCodes })
    } catch {
      res.status(401).json({ error: "Could not verify password or authenticator code." })
    }
  }
)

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

// POST /api/account/reauth/send-otp — Send a 6-digit email verification code for sensitive actions
accountRouter.post("/reauth/send-otp", pgRateLimit({ name: "reauth_otp_send", windowSeconds: 60, max: 5 }), requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const pool = getPool()

  // Enforce 45-second cooldown per user
  const { rows: lastRows } = await pool.query<{ last_sent_at: Date }>(
    `SELECT "last_sent_at" FROM "email_otp_challenges"
     WHERE "user_id" = $1 AND "purpose" = 'reauth' AND "consumed_at" IS NULL
     ORDER BY "last_sent_at" DESC LIMIT 1`,
    [ctx.user.id]
  )
  if (lastRows[0]) {
    const elapsed = (Date.now() - new Date(lastRows[0].last_sent_at).getTime()) / 1000
    if (elapsed < 45) {
      const wait = Math.ceil(45 - elapsed)
      res.status(429).json({ error: `Please wait ${wait}s before requesting another code.`, retryAfterSeconds: wait })
      return
    }
  }

  const challengeId = generateId()
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0")
  const codeHash = sha256Hex(`reauth-otp:${challengeId}:${code}:${config.authSecret}`)
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000)

  await pool.query(`DELETE FROM "email_otp_challenges" WHERE "user_id" = $1 AND "purpose" = 'reauth' AND "consumed_at" IS NULL`, [ctx.user.id])
  await pool.query(
    `INSERT INTO "email_otp_challenges" ("id","user_id","email","purpose","code_hash","expires_at","ip_address","user_agent")
     VALUES ($1,$2,$3,'reauth',$4,$5,$6,$7)`,
    [challengeId, ctx.user.id, ctx.user.email, codeHash, expiresAt, getClientIp(req), getUserAgent(req)]
  )

  const rendered = renderEmail("auth.login_otp", {
    code,
    name: ctx.user.name,
    expiresMinutes: 10,
    ipAddress: getClientIp(req),
    occurredAt: new Date().toISOString(),
  })
  const outcome = await sendEmail(ctx.user.email, rendered, "auth.reauth_otp")
  if (outcome.kind !== "sent") {
    res.status(502).json({ error: "Could not send verification email right now. Use your Authenticator 2FA code instead." })
    return
  }

  res.json({ ok: true, maskedEmail: maskEmail(ctx.user.email), expiresInSeconds: 600, resendCooldownSeconds: 45 })
})

// POST /api/account/reauth/verify-code — Confirm sensitivity check via Authenticator 2FA OR Email Verification Code
accountRouter.post("/reauth/verify-code", mfaLimiter, requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const parsed = z
    .object({
      method: z.enum(["totp", "email_otp"]),
      code: z.string().regex(/^\d{6}$/, "Enter the 6-digit verification code."),
    })
    .safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid 6-digit verification code." })
    return
  }

  const pool = getPool()
  if (parsed.data.method === "totp") {
    const { rows: tfRows } = await pool.query<{
      id: string
      secret: string
      failedVerificationCount: number
      lockedUntil: Date | null
    }>(`SELECT "id","secret","failedVerificationCount","lockedUntil" FROM "twoFactor" WHERE "userId" = $1 LIMIT 1`, [ctx.user.id])
    const tf = tfRows[0]
    if (!tf || !ctx.user.twoFactorEnabled) {
      res.status(400).json({ error: "Authenticator 2FA is not enabled on your account. Use Email Code instead." })
      return
    }
    if (tf.lockedUntil && new Date(tf.lockedUntil) > new Date()) {
      res.status(429).json({ error: "Too many failed attempts. Try again later." })
      return
    }
    const { symmetricDecrypt } = await import("better-auth/crypto")
    const baCtx = await auth.$context
    const secret = await symmetricDecrypt({ key: baCtx.secret, data: tf.secret })
    const ok = verifyTotpCode(secret, parsed.data.code)
    if (!ok) {
      const nextCount = (tf.failedVerificationCount ?? 0) + 1
      const lockUntil = nextCount >= 10 ? new Date(Date.now() + 15 * 60 * 1000) : null
      await pool.query(`UPDATE "twoFactor" SET "failedVerificationCount" = $2, "lockedUntil" = $3 WHERE "id" = $1`, [tf.id, nextCount, lockUntil])
      res.status(401).json({ error: "That 2FA code did not match. Try again." })
      return
    }
    await pool.query(`UPDATE "twoFactor" SET "failedVerificationCount" = 0, "lockedUntil" = NULL WHERE "id" = $1`, [tf.id])
  } else {
    const { rows: chRows } = await pool.query<{
      id: string
      code_hash: string
      attempts: number
      max_attempts: number
      expires_at: Date
    }>(
      `SELECT "id","code_hash","attempts","max_attempts","expires_at"
       FROM "email_otp_challenges"
       WHERE "user_id" = $1 AND "purpose" = 'reauth' AND "consumed_at" IS NULL
       ORDER BY "created_at" DESC LIMIT 1`,
      [ctx.user.id]
    )
    const ch = chRows[0]
    if (!ch || new Date(ch.expires_at).getTime() <= Date.now()) {
      res.status(401).json({ error: "No active email code found or it expired. Click Send email code." })
      return
    }
    if (ch.attempts >= ch.max_attempts) {
      res.status(429).json({ error: "Too many incorrect attempts. Send a new email code." })
      return
    }
    const expected = Buffer.from(ch.code_hash, "utf8")
    const candidate = Buffer.from(sha256Hex(`reauth-otp:${ch.id}:${parsed.data.code}:${config.authSecret}`), "utf8")
    if (expected.length !== candidate.length || !crypto.timingSafeEqual(expected, candidate)) {
      await pool.query(`UPDATE "email_otp_challenges" SET "attempts" = "attempts" + 1 WHERE "id" = $1`, [ch.id])
      res.status(401).json({ error: "That email code did not match. Try again." })
      return
    }
    await pool.query(`UPDATE "email_otp_challenges" SET "consumed_at" = now() WHERE "id" = $1`, [ch.id])
  }

  await pool.query(`UPDATE "session" SET "recentAuthAt" = now(), "updatedAt" = now() WHERE "id" = $1`, [ctx.session.id])
  await recordAuditLog({
    userId: ctx.user.id,
    eventType: "auth.reauthenticated",
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
    metadata: { method: parsed.data.method },
  })
  res.json({ ok: true, recentAuth: true, method: parsed.data.method })
})

// ---------- OWNER INVITATIONS (Accept / Decline directly from Dashboard or Inbox) ----------

accountRouter.get("/owner-invitations", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const { rows } = await getPool().query(
    `SELECT i."id", i."name", i."email", i."role", i."status", i."expires_at", i."created_at",
            u."name" AS invited_by_name, u."email" AS invited_by_email
     FROM "account_invitations" i
     LEFT JOIN "user" u ON u."id" = i."invited_by_user_id"
     WHERE lower(i."email") = lower($1)
       AND i."role" = 'owner'
       AND i."status" = 'pending'
       AND i."expires_at" > now()
     ORDER BY i."created_at" DESC`,
    [ctx.user.email]
  )
  res.json({ items: rows })
})

accountRouter.post("/owner-invitations/:id/accept", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  if (!ctx.user.emailVerified) {
    res.status(403).json({ error: "Please verify your email address before accepting an Owner invitation." })
    return
  }
  const invId = String(req.params.id ?? "").trim()
  const pool = getPool()
  const { rows } = await pool.query<{ id: string; email: string; role: string; status: string; expires_at: Date; invited_by_user_id: string | null }>(
    `SELECT "id","email","role","status","expires_at","invited_by_user_id"
     FROM "account_invitations"
     WHERE "id" = $1 AND lower("email") = lower($2) AND "role" = 'owner' AND "status" = 'pending' AND "expires_at" > now()
     LIMIT 1`,
    [invId, ctx.user.email]
  )
  const inv = rows[0]
  if (!inv) {
    res.status(404).json({ error: "Invitation not found or expired." })
    return
  }

  await pool.query(`UPDATE "account_invitations" SET "status" = 'accepted', "accepted_at" = now() WHERE "id" = $1`, [inv.id])
  await pool.query(`UPDATE "user" SET "role" = 'owner', "updatedAt" = now() WHERE "id" = $1`, [ctx.user.id])
  // Ensure the accepted session passes login verification immediately
  await pool.query(`UPDATE "session" SET "mfaVerified" = true, "updatedAt" = now() WHERE "id" = $1`, [ctx.session.id])
  await recordAuditLog({
    userId: ctx.user.id,
    targetId: inv.id,
    eventType: "owner.invitation_accepted",
    ipAddress: getClientIp(req),
    userAgent: getUserAgent(req),
  })
  res.json({ ok: true, role: "owner" })
})

accountRouter.post("/owner-invitations/:id/decline", requireAuth, async (req, res) => {
  const ctx = req.authCtx!
  const invId = String(req.params.id ?? "").trim()
  const { rowCount } = await getPool().query(
    `UPDATE "account_invitations" SET "status" = 'revoked'
     WHERE "id" = $1 AND lower("email") = lower($2) AND "role" = 'owner' AND "status" = 'pending'`,
    [invId, ctx.user.email]
  )
  if (!rowCount) {
    res.status(404).json({ error: "Invitation not found." })
    return
  }
  await recordAuditLog({ userId: ctx.user.id, targetId: invId, eventType: "owner.invitation_declined" })
  res.json({ ok: true })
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
    const enrollRes = await auth.api.enableTwoFactor({
      headers: fromNodeHeaders(req.headers),
      body: { password: parsed.data.password },
      returnHeaders: true,
    })
    forwardSetCookies(enrollRes.headers, res)
    const result = enrollRes.response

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
    const verifyRes = await auth.api.verifyTOTP({
      headers: fromNodeHeaders(req.headers),
      body: { code: parsed.data.code },
      returnHeaders: true,
    })
    forwardSetCookies(verifyRes.headers, res)

    // Better Auth's replaceSession may have rotated the session row ID when enabling 2FA
    await getPool().query(
      `UPDATE "session"
       SET "mfaVerified" = true, "recentAuthAt" = now(), "updatedAt" = now()
       WHERE "id" = (
         SELECT "id" FROM "session"
         WHERE "userId" = $1 AND "expiresAt" > now()
         ORDER BY "createdAt" DESC
         LIMIT 1
       )`,
      [ctx.user.id]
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
// GET /api/account/mfa/pending — inspect whether the current browser holds a live post-Discord MFA challenge
accountRouter.get("/mfa/pending", async (req, res) => {
  const cookies = parseCookieHeader(req.headers.cookie)
  const challengeToken = cookies[PENDING_MFA_COOKIE]
  if (!challengeToken) {
    res.json({ pending: false })
    return
  }
  const { rows } = await getPool().query<{
    id: string
    return_to: string
    email: string
    suspended_at: Date | null
  }>(
    `SELECT c."id", c."return_to", u."email", u."suspended_at"
     FROM "pending_mfa_challenges" c
     JOIN "user" u ON u."id" = c."user_id"
     WHERE c."cookie_token_hash" = $1 AND c."expires_at" > now()
     LIMIT 1`,
    [sha256Hex(challengeToken)]
  )
  const ch = rows[0]
  if (!ch || ch.suspended_at) {
    clearHttpOnlyCookie(res, PENDING_MFA_COOKIE)
    res.json({ pending: false, ...(ch?.suspended_at ? { error: "account_suspended" } : {}) })
    return
  }
  res.json({
    pending: true,
    maskedEmail: maskEmail(ch.email),
    email: ch.email,
    returnTo: ch.return_to,
  })
})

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
    suspended_at: Date | null
  }>(
    `SELECT c."id", c."user_id", c."return_to", u."email", u."emailVerified", u."suspended_at"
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
  if (challenge.suspended_at) {
    await getPool().query(`DELETE FROM "pending_mfa_challenges" WHERE "id" = $1`, [challenge.id])
    clearHttpOnlyCookie(res, PENDING_MFA_COOKIE)
    res.status(403).json({ error: "This account is suspended. Contact support.", code: "ACCOUNT_SUSPENDED" })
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
