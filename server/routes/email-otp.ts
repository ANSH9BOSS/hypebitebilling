import crypto from "node:crypto"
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

export async function createAndSendLoginOtpChallenge(params: {
  res: Response
  userId: string
  email: string
  name: string
  emailVerified: boolean
  role: string
  purpose: "login" | "discord_login"
  ipAddress: string | null
  userAgent: string | null
}): Promise<{ challengeId: string; maskedEmail: string }> {
  const pool = getPool()
  const challengeId = generateId()
  const code = generateSixDigitCode()
  const codeHash = hashOtpCode(challengeId, code)
  const expiresAt = new Date(Date.now() + OTP_TTL_SECONDS * 1000)

  // Clean up any stale unconsumed login OTP challenges for this user
  await pool.query(
    `DELETE FROM "email_otp_challenges" WHERE "user_id" = $1 AND "consumed_at" IS NULL AND "purpose" IN ('login','discord_login')`,
    [params.userId]
  )

  await pool.query(
    `INSERT INTO "email_otp_challenges" (
       "id","user_id","email","purpose","code_hash","expires_at","ip_address","user_agent"
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [challengeId, params.userId, params.email, params.purpose, codeHash, expiresAt, params.ipAddress, params.userAgent]
  )

  await dispatchOtpEmailNow({
    challengeId,
    userId: params.userId,
    email: params.email,
    name: params.name,
    code,
    ipAddress: params.ipAddress,
  })

  await recordAuditLog({
    userId: params.userId,
    eventType: "auth.email_otp_sent",
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
    metadata: {
      challengeId,
      purpose: params.purpose,
      isStaff: isStaffRole(params.role as "customer" | "staff" | "owner"),
      emailVerified: params.emailVerified,
    },
  })

  // Ensure no stale Better Auth session cookie leaks before OTP verification succeeds
  params.res.cookie(`${config.SESSION_COOKIE_PREFIX}.session_token`, "", {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  })
  setOtpCookie(params.res, challengeId)

  return { challengeId, maskedEmail: maskEmail(params.email) }
}

// GET /api/auth/otp/pending — inspect whether the current browser holds a live email OTP challenge
emailOtpRouter.get("/pending", async (req: Request, res: Response) => {
  const cookies = parseCookieHeader(req.headers.cookie)
  const challengeId = verifyChallengeCookie(cookies[OTP_COOKIE_NAME])
  if (!challengeId) {
    res.json({ pending: false })
    return
  }
  const { rows } = await getPool().query<{
    id: string
    email: string
    purpose: string
    expires_at: Date
    consumed_at: Date | null
  }>(
    `SELECT "id", "email", "purpose", "expires_at", "consumed_at"
     FROM "email_otp_challenges"
     WHERE "id" = $1
     LIMIT 1`,
    [challengeId]
  )
  const ch = rows[0]
  if (!ch || ch.consumed_at || new Date(ch.expires_at).getTime() <= Date.now()) {
    clearOtpCookie(res)
    res.json({ pending: false })
    return
  }
  res.json({
    pending: true,
    maskedEmail: maskEmail(ch.email),
    purpose: ch.purpose,
    expiresAt: ch.expires_at,
  })
})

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

  // Require the 6-digit Email Verification Code for ALL accounts on email/password login
  // (customers AND owners, whether or not Authenticator 2FA is enabled).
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

  const { maskedEmail } = await createAndSendLoginOtpChallenge({
    res,
    userId: user.id,
    email: user.email,
    name: user.name,
    emailVerified: Boolean(user.emailVerified),
    role: user.role,
    purpose: "login",
    ipAddress,
    userAgent,
  })

  res.json({
    status: "email_otp",
    maskedEmail,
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
      purpose: string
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
      suspended_at: Date | null
      discord_user_id: string | null
    }>(
      `SELECT u."id", u."email", u."emailVerified", u."suspended_at", d."discord_user_id"
       FROM "user" u
       LEFT JOIN "discord_profiles" d ON d."user_id" = u."id"
       WHERE u."id" = $1 LIMIT 1`,
      [ch.user_id]
    )
    const user = uRows[0]
    if (!user) {
      return { ok: false as const, status: 401, code: "USER_NOT_FOUND", error: "Account not found." }
    }
    if (user.suspended_at) {
      return { ok: false as const, status: 403, code: "ACCOUNT_SUSPENDED", error: "This account is suspended. Contact support." }
    }

    return { ok: true as const, user, purpose: ch.purpose }
  })

  if (!outcome.ok) {
    if (outcome.code === "OTP_LOCKED" || outcome.code === "OTP_INVALID" || outcome.code === "ACCOUNT_SUSPENDED") {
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
    authMethod: outcome.purpose === "discord_login" ? "discord+email_otp" : "password+email_otp",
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
