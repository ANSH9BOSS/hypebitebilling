import crypto from "node:crypto"
import { fromNodeHeaders } from "better-auth/node"
import { Router, type Request, type Response } from "express"
import { rateLimit } from "express-rate-limit"
import { z } from "zod"
import { auth, issueBetterAuthSession } from "../auth.ts"
import { config } from "../config.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import { isStaffRole } from "../lib/roles.ts"
import {
  generateId,
  getClientIp,
  getUserAgent,
  maskEmail,
  parseCookieHeader,
  recordAuditLog,
  sha256Hex,
} from "../lib/security.ts"
import { sendEmail } from "../notifications/email-sender.ts"
import { enqueueNotification } from "../notifications/outbox.ts"
import { renderEmail } from "../notifications/templates.ts"

export const emailOtpRouter = Router()

const OTP_COOKIE_NAME = "hb_otp_challenge"
const OTP_TTL_SECONDS = 10 * 60
const OTP_RESEND_COOLDOWN_SECONDS = 45

const loginLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many sign-in attempts. Please wait a minute and try again.", code: "RATE_LIMITED" },
})

const otpVerifyLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many verification attempts. Please wait a moment.", code: "RATE_LIMITED" },
})

const otpResendLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 6,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Please wait before requesting another code.", code: "RATE_LIMITED" },
})

function generateSixDigitCode(): string {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0")
}

function hashOtpCode(challengeId: string, code: string): string {
  return sha256Hex(`email-otp:${challengeId}:${code}:${config.authSecret}`)
}

function signChallengeCookie(challengeId: string): string {
  const sig = crypto
    .createHmac("sha256", config.authSecret)
    .update(`otp-cookie:${challengeId}`)
    .digest("hex")
  return `${challengeId}.${sig}`
}

function verifyChallengeCookie(raw: string | undefined): string | null {
  if (!raw || !raw.includes(".")) return null
  const [challengeId, sig] = raw.split(".", 2)
  if (!challengeId || !sig || sig.length !== 64) return null
  const expected = crypto
    .createHmac("sha256", config.authSecret)
    .update(`otp-cookie:${challengeId}`)
    .digest("hex")
  const a = Buffer.from(sig, "utf8")
  const b = Buffer.from(expected, "utf8")
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null
  return challengeId
}

function setOtpCookie(res: Response, challengeId: string): void {
  res.cookie(OTP_COOKIE_NAME, signChallengeCookie(challengeId), {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: "lax",
    path: "/",
    maxAge: OTP_TTL_SECONDS * 1000,
  })
}

function clearOtpCookie(res: Response): void {
  res.cookie(OTP_COOKIE_NAME, "", {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  })
}

function forwardSetCookies(headers: Headers | undefined, res: Response): void {
  if (!headers) return
  const cookies = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : []
  for (const cookie of cookies) {
    res.append("Set-Cookie", cookie)
  }
}

async function dispatchOtpEmailNow(params: {
  challengeId: string
  userId: string
  email: string
  name: string
  code: string
  ipAddress: string | null
  isResend?: boolean
}): Promise<{ delivered: boolean }> {
  const payload = {
    code: params.code,
    name: params.name,
    expiresMinutes: Math.round(OTP_TTL_SECONDS / 60),
    ipAddress: params.ipAddress,
    occurredAt: new Date().toISOString(),
  }
  try {
    const rendered = renderEmail("auth.login_otp", payload)
    const outcome = await sendEmail(params.email, rendered, "auth.login_otp")
    if (outcome.kind === "sent") {
      return { delivered: true }
    }
    // Queue in outbox for retry if transient failure (never store raw code long-term after expiry)
    if (outcome.kind === "temporary_error" || outcome.kind === "rate_limited") {
      await enqueueNotification({
        idempotencyKey: `auth:login_otp:${params.challengeId}:${params.isResend ? Date.now() : "initial"}`,
        domain: "auth",
        eventType: "auth.login_otp",
        channel: "email",
        recipientUserId: params.userId,
        recipientAddress: params.email,
        payload,
      })
    }
    return { delivered: false }
  } catch (err) {
    console.error("[email-otp] send failed:", (err as Error).message)
    return { delivered: false }
  }
}

// POST /api/auth/otp/login — password check first; TOTP users go to authenticator, non-2FA users get 6-digit email OTP
emailOtpRouter.post("/login", loginLimiter, async (req: Request, res: Response) => {
  const schema = z.object({
    email: z.string().email().max(254),
    password: z.string().min(1).max(256),
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid email and password.", code: "INVALID_REQUEST" })
    return
  }

  const email = parsed.data.email.trim().toLowerCase()
  const ipAddress = getClientIp(req)
  const userAgent = getUserAgent(req)

  const pool = getPool()

  // First check whether this account has authenticator-app 2FA enabled.
  // If NOT enabled, verify password directly via Better Auth's password hasher so NO transient
  // session is created and NO premature "New sign-in" alert fires before the email OTP is verified.
  const { rows: preRows } = await pool.query<{
    id: string
    name: string
    email: string
    emailVerified: boolean
    role: string
    twoFactorEnabled: boolean
    suspended_at: Date | null
    password_hash: string | null
  }>(
    `SELECT u."id", u."name", u."email", u."emailVerified", u."role", u."twoFactorEnabled", u."suspended_at",
            a."password" AS password_hash
     FROM "user" u
     LEFT JOIN "account" a ON a."userId" = u."id" AND a."providerId" = 'credential'
     WHERE lower(u."email") = lower($1)
     LIMIT 1`,
    [email]
  )
  const existingUser = preRows[0]

  // Case 1: Non-owner account with Authenticator 2FA enabled → delegate to Better Auth for TOTP challenge.
  // Owners ALWAYS go through mandatory 6-digit Email Verification Code (2FA is optional for Owners).
  if (existingUser?.twoFactorEnabled && existingUser.role !== "owner") {
    let authResponse: globalThis.Response
    try {
      authResponse = await auth.api.signInEmail({
        body: { email, password: parsed.data.password },
        headers: fromNodeHeaders(req.headers),
        asResponse: true,
      })
    } catch {
      res.status(401).json({ error: "Invalid email or password. Try again.", code: "INVALID_CREDENTIALS" })
      return
    }
    if (!authResponse.ok) {
      res.status(authResponse.status === 429 ? 429 : 401).json({
        error:
          authResponse.status === 429
            ? "Too many sign-in attempts. Please wait a minute and try again."
            : "Invalid email or password. Try again.",
        code: authResponse.status === 429 ? "RATE_LIMITED" : "INVALID_CREDENTIALS",
      })
      return
    }
    const body = (await authResponse.json().catch(() => ({}))) as { twoFactorRedirect?: boolean }
    clearOtpCookie(res)
    forwardSetCookies(authResponse.headers, res)
    if (body.twoFactorRedirect) {
      res.json({
        status: "totp_mfa",
        maskedEmail: maskEmail(existingUser.email),
      })
      return
    }
    // Unexpected fallback: if somehow Better Auth returned a full session, report completed
    res.json({ status: "signed_in" })
    return
  }

  // Case 2: No Authenticator 2FA enabled (or unknown email) → verify password without creating a session
  if (!existingUser || !existingUser.password_hash) {
    res.status(401).json({ error: "Invalid email or password. Try again.", code: "INVALID_CREDENTIALS" })
    return
  }

  const baCtx = await auth.$context
  const passwordValid = await baCtx.password
    .verify({ hash: existingUser.password_hash, password: parsed.data.password })
    .catch(() => false)
  if (!passwordValid) {
    res.status(401).json({ error: "Invalid email or password. Try again.", code: "INVALID_CREDENTIALS" })
    return
  }

  const user = existingUser
  if (user.suspended_at) {
    res.status(403).json({ error: "This account is suspended. Contact support.", code: "ACCOUNT_SUSPENDED" })
    return
  }

  // Owners always require email OTP verification code; non-2FA customers also get email OTP.
  const challengeId = generateId()
  const code = generateSixDigitCode()
  const codeHash = hashOtpCode(challengeId, code)
  const expiresAt = new Date(Date.now() + OTP_TTL_SECONDS * 1000)

  // Clean up any stale unconsumed login OTP challenges for this user
  await pool.query(
    `DELETE FROM "email_otp_challenges" WHERE "user_id" = $1 AND "consumed_at" IS NULL`,
    [user.id]
  )

  await pool.query(
    `INSERT INTO "email_otp_challenges" (
       "id","user_id","email","purpose","code_hash","expires_at","ip_address","user_agent"
     ) VALUES ($1,$2,$3,'login',$4,$5,$6,$7)`,
    [challengeId, user.id, user.email, codeHash, expiresAt, ipAddress, userAgent]
  )

  await dispatchOtpEmailNow({
    challengeId,
    userId: user.id,
    email: user.email,
    name: user.name,
    code,
    ipAddress,
  })

  await recordAuditLog({
    userId: user.id,
    eventType: "auth.email_otp_sent",
    ipAddress,
    userAgent,
    metadata: {
      challengeId,
      isStaff: isStaffRole(user.role as "customer" | "staff" | "owner"),
      emailVerified: user.emailVerified,
    },
  })

  // Also ensure no Better Auth session cookie leaks to the client
  res.cookie(`${config.SESSION_COOKIE_PREFIX}.session_token`, "", {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  })
  setOtpCookie(res, challengeId)

  res.json({
    status: "email_otp",
    maskedEmail: maskEmail(user.email),
    emailVerified: Boolean(user.emailVerified),
    expiresInSeconds: OTP_TTL_SECONDS,
    resendCooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
  })
})

// POST /api/auth/otp/verify — verify 6-digit email OTP and issue real session
emailOtpRouter.post("/verify", otpVerifyLimiter, async (req: Request, res: Response) => {
  const schema = z.object({
    code: z.string().regex(/^\d{6}$/, "Enter the 6-digit verification code."),
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "Enter the 6-digit verification code.", code: "INVALID_CODE_FORMAT" })
    return
  }

  const cookies = parseCookieHeader(req.headers.cookie)
  const challengeId = verifyChallengeCookie(cookies[OTP_COOKIE_NAME])
  if (!challengeId) {
    res.status(401).json({
      error: "Your verification session expired. Sign in again to get a new code.",
      code: "OTP_EXPIRED",
    })
    return
  }

  const pool = getPool()
  const ipAddress = getClientIp(req)
  const userAgent = getUserAgent(req)

  const outcome = await withTransaction(async (client) => {
    const { rows } = await client.query<{
      id: string
      user_id: string
      email: string
      code_hash: string
      attempts: number
      max_attempts: number
      expires_at: Date
      consumed_at: Date | null
    }>(`SELECT * FROM "email_otp_challenges" WHERE "id" = $1 FOR UPDATE`, [challengeId])
    const ch = rows[0]
    if (!ch || ch.consumed_at) {
      return { ok: false as const, status: 401, code: "OTP_INVALID", error: "That code has already been used or expired. Sign in again." }
    }
    if (new Date(ch.expires_at).getTime() <= Date.now()) {
      return { ok: false as const, status: 401, code: "OTP_EXPIRED", error: "That code has expired. Request a new code or sign in again." }
    }
    if (ch.attempts >= ch.max_attempts) {
      return { ok: false as const, status: 429, code: "OTP_LOCKED", error: "Too many incorrect attempts. Sign in again to get a new code." }
    }

    const expected = Buffer.from(ch.code_hash, "utf8")
    const candidate = Buffer.from(hashOtpCode(ch.id, parsed.data.code), "utf8")
    const match = expected.length === candidate.length && crypto.timingSafeEqual(expected, candidate)

    if (!match) {
      await client.query(`UPDATE "email_otp_challenges" SET "attempts" = "attempts" + 1 WHERE "id" = $1`, [ch.id])
      const remaining = Math.max(0, ch.max_attempts - (ch.attempts + 1))
      return {
        ok: false as const,
        status: 401,
        code: "OTP_MISMATCH",
        error:
          remaining > 0
            ? `That code did not match. ${remaining} ${remaining === 1 ? "attempt" : "attempts"} remaining.`
            : "Too many incorrect attempts. Sign in again to get a new code.",
      }
    }

    await client.query(`UPDATE "email_otp_challenges" SET "consumed_at" = now() WHERE "id" = $1`, [ch.id])
    const { rows: uRows } = await client.query<{
      id: string
      email: string
      emailVerified: boolean
      discord_user_id: string | null
    }>(
      `SELECT u."id", u."email", u."emailVerified", d."discord_user_id"
       FROM "user" u
       LEFT JOIN "discord_profiles" d ON d."user_id" = u."id"
       WHERE u."id" = $1 LIMIT 1`,
      [ch.user_id]
    )
    const user = uRows[0]
    if (!user) {
      return { ok: false as const, status: 401, code: "USER_NOT_FOUND", error: "Account not found." }
    }

    return { ok: true as const, user }
  })

  if (!outcome.ok) {
    if (outcome.code === "OTP_LOCKED" || outcome.code === "OTP_INVALID") {
      clearOtpCookie(res)
    }
    res.status(outcome.status).json({ error: outcome.error, code: outcome.code })
    return
  }

  clearOtpCookie(res)
  await issueBetterAuthSession(res, {
    userId: outcome.user.id,
    email: outcome.user.email,
    emailVerified: Boolean(outcome.user.emailVerified),
    discordUserId: outcome.user.discord_user_id,
    authMethod: "password+email_otp",
    mfaVerified: true,
    ipAddress,
    userAgent,
  })

  res.json({ ok: true })
})

// POST /api/auth/otp/resend — issue a fresh 6-digit code with cooldown & resend cap
emailOtpRouter.post("/resend", otpResendLimiter, async (req: Request, res: Response) => {
  const cookies = parseCookieHeader(req.headers.cookie)
  const challengeId = verifyChallengeCookie(cookies[OTP_COOKIE_NAME])
  if (!challengeId) {
    res.status(401).json({
      error: "Your verification session expired. Sign in again to get a new code.",
      code: "OTP_EXPIRED",
    })
    return
  }

  const pool = getPool()
  const { rows } = await pool.query<{
    id: string
    user_id: string
    email: string
    resend_count: number
    max_resends: number
    last_sent_at: Date
    consumed_at: Date | null
  }>(`SELECT * FROM "email_otp_challenges" WHERE "id" = $1 LIMIT 1`, [challengeId])
  const ch = rows[0]
  if (!ch || ch.consumed_at) {
    clearOtpCookie(res)
    res.status(401).json({ error: "Verification session expired. Sign in again.", code: "OTP_EXPIRED" })
    return
  }
  if (ch.resend_count >= ch.max_resends) {
    res.status(429).json({
      error: "Resend limit reached for this session. Sign in again to request a new code.",
      code: "OTP_RESEND_LIMIT",
    })
    return
  }
  const elapsedSec = (Date.now() - new Date(ch.last_sent_at).getTime()) / 1000
  if (elapsedSec < OTP_RESEND_COOLDOWN_SECONDS) {
    const wait = Math.ceil(OTP_RESEND_COOLDOWN_SECONDS - elapsedSec)
    res.status(429).json({
      error: `Please wait ${wait}s before requesting another code.`,
      code: "OTP_COOLDOWN",
      retryAfterSeconds: wait,
    })
    return
  }

  const { rows: uRows } = await pool.query<{ name: string }>(`SELECT "name" FROM "user" WHERE "id" = $1 LIMIT 1`, [ch.user_id])
  const newCode = generateSixDigitCode()
  const expiresAt = new Date(Date.now() + OTP_TTL_SECONDS * 1000)

  await pool.query(
    `UPDATE "email_otp_challenges"
     SET "code_hash" = $2, "attempts" = 0, "resend_count" = "resend_count" + 1, "last_sent_at" = now(), "expires_at" = $3
     WHERE "id" = $1`,
    [ch.id, hashOtpCode(ch.id, newCode), expiresAt]
  )

  await dispatchOtpEmailNow({
    challengeId: ch.id,
    userId: ch.user_id,
    email: ch.email,
    name: uRows[0]?.name ?? "HypeBite Customer",
    code: newCode,
    ipAddress: getClientIp(req),
    isResend: true,
  })

  setOtpCookie(res, ch.id)
  res.json({
    ok: true,
    maskedEmail: maskEmail(ch.email),
    expiresInSeconds: OTP_TTL_SECONDS,
    resendCooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
  })
})

// DELETE /api/auth/otp/cancel — clear pending challenge when going back to password step
emailOtpRouter.delete("/cancel", (_req: Request, res: Response) => {
  clearOtpCookie(res)
  res.json({ ok: true })
})
