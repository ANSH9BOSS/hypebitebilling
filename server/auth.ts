import { betterAuth } from "better-auth"
import { makeSignature } from "better-auth/crypto"
import { fromNodeHeaders } from "better-auth/node"
import { twoFactor } from "better-auth/plugins"
import type { Request, Response } from "express"
import { config } from "./config.ts"
import { getPool } from "./db/pool.ts"
import { hashPasswordArgon2id, needsPasswordRehash, verifyPasswordWithMigration } from "./lib/password.ts"
import { normalizeRole, type UserRole } from "./lib/roles.ts"
import { generateId, randomToken, recordAuditLog } from "./lib/security.ts"
import { enqueueNotification, enqueueSecurityEventAlert, enqueueSignInAlert } from "./notifications/outbox.ts"

async function getDiscordUserIdForUser(userId: string): Promise<string | null> {
  const { rows } = await getPool().query<{ discord_user_id: string }>(
    `SELECT "discord_user_id" FROM "discord_profiles" WHERE "user_id" = $1 LIMIT 1`,
    [userId]
  )
  return rows[0]?.discord_user_id ?? null
}

export const auth = betterAuth({
  appName: "HypeBite Hosting",
  baseURL: config.canonicalAppUrl,
  basePath: "/api/auth",
  secret: config.authSecret,
  database: getPool(),
  trustedOrigins: config.corsAllowedOrigins,

  advanced: {
    cookiePrefix: config.SESSION_COOKIE_PREFIX,
    useSecureCookies: config.cookieSecure,
    defaultCookieAttributes: {
      httpOnly: true,
      sameSite: "lax",
      secure: config.cookieSecure,
      path: "/",
    },
  },

  rateLimit: {
    enabled: true,
    window: 60,
    max: 60,
    storage: "database",
    customRules: {
      "/sign-in/email": { window: 60, max: 10 },
      "/sign-up/email": { window: 60, max: 6 },
      "/request-password-reset": { window: 60, max: 5 },
      "/reset-password": { window: 60, max: 8 },
      "/send-verification-email": { window: 60, max: 5 },
      "/two-factor/verify-totp": { window: 60, max: 8 },
      "/two-factor/verify-backup-code": { window: 60, max: 6 },
    },
  },

  user: {
    additionalFields: {
      role: {
        type: "string",
        required: false,
        defaultValue: "customer",
        input: false,
      },
    },
    changeEmail: {
      enabled: true,
      sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
        const parsed = new URL(url, config.canonicalAppUrl)
        const canonicalUrl = `${config.canonicalAppUrl}${parsed.pathname}${parsed.search}`
        await enqueueNotification({
          idempotencyKey: `auth:email_change_confirm:${user.id}:${newEmail}:${Math.floor(Date.now() / 60_000)}`,
          domain: "auth",
          eventType: "auth.email_verification",
          channel: "email",
          recipientUserId: user.id,
          recipientAddress: newEmail,
          payload: {
            url: canonicalUrl,
            name: user.name,
            isEmailChange: true,
          },
        })
      },
    },
  },

  session: {
    expiresIn: config.SESSION_EXPIRES_IN_SECONDS,
    updateAge: 60 * 60 * 24,
    freshAge: config.RECENT_AUTH_WINDOW_SECONDS,
    additionalFields: {
      mfaVerified: {
        type: "boolean",
        required: false,
        defaultValue: false,
        input: false,
      },
      authMethod: {
        type: "string",
        required: false,
        defaultValue: "password",
        input: false,
      },
      recentAuthAt: {
        type: "date",
        required: false,
        input: false,
      },
    },
  },

  emailVerification: {
    sendOnSignUp: true,
    sendOnSignIn: false,
    autoSignInAfterVerification: true,
    expiresIn: config.EMAIL_VERIFY_EXPIRES_IN_SECONDS,
    sendVerificationEmail: async ({ user, url }) => {
      // Ensure verification link uses canonical public origin
      const parsed = new URL(url, config.canonicalAppUrl)
      const canonicalUrl = `${config.canonicalAppUrl}${parsed.pathname}${parsed.search}`
      // Deduplicate bursts within a 1-minute bucket
      const bucket = Math.floor(Date.now() / 60_000)
      await enqueueNotification({
        idempotencyKey: `auth:verify:${user.id}:${bucket}`,
        domain: "auth",
        eventType: "auth.email_verification",
        channel: "email",
        recipientUserId: user.id,
        recipientAddress: user.email,
        payload: { url: canonicalUrl, name: user.name },
      })
    },
    afterEmailVerification: async (user) => {
      await recordAuditLog({
        userId: user.id,
        eventType: "auth.email_verified",
        metadata: { email: user.email },
      })
      // If Discord is already linked, account is now ready — send welcome email
      const discordUserId = await getDiscordUserIdForUser(user.id)
      if (discordUserId) {
        await enqueueNotification({
          idempotencyKey: `auth:email_welcome:${user.id}`,
          domain: "auth",
          eventType: "auth.email_welcome",
          channel: "email",
          recipientUserId: user.id,
          recipientAddress: user.email,
          payload: { name: user.name },
        })
      }
    },
  },

  emailAndPassword: {
    enabled: true,
    disableSignUp: false,
    // Keep false so unverified users can hold an onboarding-restricted session to verify email & link Discord.
    // All protected routes & APIs strictly enforce emailVerified + linked Discord + staff MFA.
    requireEmailVerification: false,
    autoSignIn: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
    password: {
      hash: async (password) => hashPasswordArgon2id(password),
      verify: async ({ hash, password }) => {
        const ok = await verifyPasswordWithMigration(hash, password)
        if (ok && needsPasswordRehash(hash)) {
          // Transparently upgrade legacy scrypt or older-cost hashes to current OWASP Argon2id on login
          void hashPasswordArgon2id(password)
            .then((upgraded) =>
              getPool().query(
                `UPDATE "account" SET "password" = $1, "updatedAt" = now() WHERE "providerId" = 'credential' AND "password" = $2`,
                [upgraded, hash]
              )
            )
            .catch(() => undefined)
        }
        return ok
      },
    },
    resetPasswordTokenExpiresIn: config.PASSWORD_RESET_EXPIRES_IN_SECONDS,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url, token }) => {
      // Force canonical public HTTPS origin and point directly to our frontend /reset-password page
      const resetUrl = token
        ? `${config.canonicalAppUrl}/reset-password?token=${encodeURIComponent(token)}`
        : (() => {
            const parsed = new URL(url, config.canonicalAppUrl)
            return `${config.canonicalAppUrl}${parsed.pathname}${parsed.search}`
          })()
      const bucket = Math.floor(Date.now() / 60_000)
      await enqueueNotification({
        idempotencyKey: `auth:reset_req:${user.id}:${bucket}`,
        domain: "auth",
        eventType: "auth.password_reset_request",
        channel: "email",
        recipientUserId: user.id,
        recipientAddress: user.email,
        payload: {
          url: resetUrl,
          expiresMinutes: Math.round(config.PASSWORD_RESET_EXPIRES_IN_SECONDS / 60),
        },
      })
      await recordAuditLog({
        userId: user.id,
        eventType: "auth.password_reset_requested",
      })
    },
    onPasswordReset: async ({ user }) => {
      const discordUserId = await getDiscordUserIdForUser(user.id)
      await enqueueSecurityEventAlert({
        eventType: "auth.password_reset_done",
        idempotencySuffix: `${user.id}:${Math.floor(Date.now() / 5_000)}`,
        userId: user.id,
        verifiedEmail: user.emailVerified ? user.email : null,
        discordUserId,
      })
      await recordAuditLog({
        userId: user.id,
        eventType: "auth.password_reset_completed",
      })
    },
  },

  plugins: [
    twoFactor({
      issuer: "HypeBite Hosting",
      totpOptions: {
        digits: 6,
        period: 30,
      },
      backupCodeOptions: {
        amount: 10,
        length: 8,
      },
      accountLockout: {
        enabled: true,
        maxFailedAttempts: 10,
        durationSeconds: 900,
      },
    }),
  ],

  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          // Public signup can ALWAYS only create customer accounts.
          // Staff/admin/owner roles are assigned strictly via deployment CLI (scripts/bootstrap-owner.ts) or DB.
          return {
            data: {
              ...user,
              role: "customer",
            },
          }
        },
      },
      update: {
        before: async (data, ctx) => {
          try {
            if (data.email && ctx?.context?.internalAdapter) {
              const userId = (data as { id?: string }).id
              if (userId) {
                const { rows } = await getPool().query<{ email: string; emailVerified: boolean }>(
                  `SELECT "email", "emailVerified" FROM "user" WHERE "id" = $1 LIMIT 1`,
                  [userId]
                )
                const prev = rows[0]
                if (prev && prev.email.toLowerCase() !== String(data.email).toLowerCase()) {
                  const discordUserId = await getDiscordUserIdForUser(userId)
                  await enqueueSecurityEventAlert({
                    eventType: "auth.email_changed",
                    idempotencySuffix: `${userId}:${String(data.email).toLowerCase()}:${Math.floor(Date.now() / 5_000)}`,
                    userId,
                    verifiedEmail: prev.emailVerified ? prev.email : null,
                    discordUserId,
                    payload: {
                      oldEmail: prev.email,
                      newEmail: String(data.email),
                    },
                  })
                  if (prev.email.toLowerCase() !== String(data.email).toLowerCase()) {
                    await enqueueNotification({
                      idempotencyKey: `auth.email_changed:new:${userId}:${String(data.email).toLowerCase()}:${Math.floor(Date.now() / 5_000)}`,
                      domain: "auth",
                      eventType: "auth.email_changed",
                      channel: "email",
                      recipientUserId: userId,
                      recipientAddress: String(data.email),
                      payload: {
                        oldEmail: prev.email,
                        newEmail: String(data.email),
                      },
                    })
                  }
                }
              }
            }
          } catch (err) {
            console.error("[auth] user.update.before email alert error:", (err as Error).message)
          }
          return { data }
        },
        after: async (user) => {
          await recordAuditLog({
            userId: user.id,
            eventType: "auth.user_updated",
            metadata: { emailVerified: user.emailVerified },
          })
        },
      },
    },
    session: {
      create: {
        before: async (session) => {
          // Determine whether this session creation was completed via MFA verification
          return {
            data: {
              ...session,
              recentAuthAt: new Date(),
            },
          }
        },
        after: async (session, ctx) => {
          try {
            const { rows: userRows } = await getPool().query<{
              id: string
              email: string
              emailVerified: boolean
              role: string
              twoFactorEnabled: boolean
            }>(`SELECT "id", "email", "emailVerified", "role", "twoFactorEnabled" FROM "user" WHERE "id" = $1`, [
              session.userId,
            ])
            const user = userRows[0]
            if (!user) return

            const path = ctx?.path ?? ""
            const isMfaCompletion = path.includes("/two-factor/verify")
            const authMethod = isMfaCompletion ? "password+mfa" : path.includes("sign-up") ? "signup" : "password"

            await getPool().query(
              `UPDATE "session"
               SET "mfaVerified" = $2, "authMethod" = $3, "recentAuthAt" = now()
               WHERE "id" = $1`,
              [session.id, isMfaCompletion, authMethod]
            )

            // Queue exactly one sign-in alert per completed session (deduplicated by session ID)
            const discordUserId = await getDiscordUserIdForUser(user.id)
            const methodLabel =
              authMethod === "password+mfa"
                ? "Email, Password & Authenticator MFA"
                : authMethod === "signup"
                  ? "Email Signup"
                  : "Email & Password"

            await enqueueSignInAlert({
              sessionId: session.id,
              userId: user.id,
              email: user.email,
              emailVerified: user.emailVerified,
              method: methodLabel,
              ipAddress: session.ipAddress ?? null,
              discordUserId,
            })

            await recordAuditLog({
              userId: user.id,
              eventType: "auth.signin",
              ipAddress: session.ipAddress ?? null,
              userAgent: session.userAgent ?? null,
              metadata: { sessionId: session.id, method: authMethod },
            })
          } catch (err) {
            console.error("[auth] session.create.after hook error:", (err as Error).message)
          }
        },
      },
    },
  },
})

export interface AuthenticatedContext {
  user: {
    id: string
    name: string
    email: string
    emailVerified: boolean
    image: string | null
    role: UserRole
    twoFactorEnabled: boolean
    createdAt: Date
  }
  session: {
    id: string
    token: string
    expiresAt: Date
    ipAddress: string | null
    userAgent: string | null
    mfaVerified: boolean
    authMethod: string
    recentAuthAt: Date
  }
  discord: {
    discordUserId: string
    username: string
    globalName: string | null
    avatar: string | null
    linkedAt: Date
    welcomeDmStatus: string
    welcomeDmLastAttemptAt: Date | null
    welcomeDmError: string | null
    guildMembershipStatus: string
    guildMembershipCheckedAt: Date | null
    guildMembershipError: string | null
  } | null
}

export async function getSessionFromRequest(req: Request): Promise<AuthenticatedContext | null> {
  try {
    const result = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    })
    if (!result?.session || !result?.user) return null

    // Read authoritative role, emailVerified, twoFactorEnabled, session MFA flags, and Discord link from DB
    const { rows } = await getPool().query<{
      user_id: string
      name: string
      email: string
      emailVerified: boolean
      image: string | null
      role: string
      twoFactorEnabled: boolean
      user_created_at: Date
      suspended_at: Date | null
      session_id: string
      session_token: string
      expiresAt: Date
      ipAddress: string | null
      userAgent: string | null
      mfaVerified: boolean
      authMethod: string
      recentAuthAt: Date
      discord_user_id: string | null
      discord_username: string | null
      discord_global_name: string | null
      discord_avatar: string | null
      discord_linked_at: Date | null
      welcome_dm_status: string | null
      welcome_dm_last_attempt_at: Date | null
      welcome_dm_error: string | null
      guild_membership_status: string | null
      guild_membership_checked_at: Date | null
      guild_membership_error: string | null
    }>(
      `SELECT
         u."id" AS user_id, u."name", u."email", u."emailVerified", u."image", u."role", u."twoFactorEnabled", u."createdAt" AS user_created_at, u."suspended_at",
         s."id" AS session_id, s."token" AS session_token, s."expiresAt", s."ipAddress", s."userAgent", s."mfaVerified", s."authMethod", s."recentAuthAt",
         d."discord_user_id", d."username" AS discord_username, d."global_name" AS discord_global_name,
         d."avatar" AS discord_avatar, d."linked_at" AS discord_linked_at,
         d."welcome_dm_status", d."welcome_dm_last_attempt_at", d."welcome_dm_error",
         d."guild_membership_status", d."guild_membership_checked_at", d."guild_membership_error"
       FROM "session" s
       JOIN "user" u ON u."id" = s."userId"
       LEFT JOIN "discord_profiles" d ON d."user_id" = u."id"
       WHERE s."id" = $1 AND s."expiresAt" > now()
       LIMIT 1`,
      [result.session.id]
    )

    const row = rows[0]
    if (!row) return null
    if (row.suspended_at) {
      await getPool().query(`DELETE FROM "session" WHERE "userId" = $1`, [row.user_id]).catch(() => undefined)
      return null
    }

    return {
      user: {
        id: row.user_id,
        name: row.name,
        email: row.email,
        emailVerified: Boolean(row.emailVerified),
        image: row.image,
        role: normalizeRole(row.role),
        twoFactorEnabled: Boolean(row.twoFactorEnabled),
        createdAt: row.user_created_at,
      },
      session: {
        id: row.session_id,
        token: row.session_token,
        expiresAt: row.expiresAt,
        ipAddress: row.ipAddress,
        userAgent: row.userAgent,
        mfaVerified: Boolean(row.mfaVerified),
        authMethod: row.authMethod,
        recentAuthAt: row.recentAuthAt,
      },
      discord: row.discord_user_id
        ? {
            discordUserId: row.discord_user_id,
            username: row.discord_username ?? "Discord User",
            globalName: row.discord_global_name,
            avatar: row.discord_avatar,
            linkedAt: row.discord_linked_at ?? new Date(),
            welcomeDmStatus: row.welcome_dm_status ?? "pending",
            welcomeDmLastAttemptAt: row.welcome_dm_last_attempt_at,
            welcomeDmError: row.welcome_dm_error,
            guildMembershipStatus: row.guild_membership_status ?? "unknown",
            guildMembershipCheckedAt: row.guild_membership_checked_at,
            guildMembershipError: row.guild_membership_error,
          }
        : null,
    }
  } catch {
    return null
  }
}

/**
 * Issues a genuine Better Auth session (stored in PostgreSQL "session" table + signed HTTP-only cookie)
 * for server-orchestrated flows like Discord OAuth login or post-Discord staff MFA completion.
 * Guarantees exactly one auth.signin notification per created session.
 */
export async function issueBetterAuthSession(
  res: Response,
  params: {
    userId: string
    email: string
    emailVerified: boolean
    discordUserId?: string | null
    authMethod: "discord" | "discord+mfa" | "discord+email_otp" | "password+email_otp"
    mfaVerified: boolean
    ipAddress?: string | null
    userAgent?: string | null
  }
): Promise<string> {
  const ctx = await auth.$context
  const { rows: suspCheck } = await getPool().query<{ suspended_at: Date | null }>(
    `SELECT "suspended_at" FROM "user" WHERE "id" = $1 LIMIT 1`,
    [params.userId]
  )
  if (suspCheck[0]?.suspended_at) {
    throw new Error("ACCOUNT_SUSPENDED")
  }
  const sessionId = generateId()
  const token = randomToken(32)
  const expiresAt = new Date(Date.now() + config.SESSION_EXPIRES_IN_SECONDS * 1000)

  await getPool().query(
    `INSERT INTO "session" (
       "id", "expiresAt", "token", "createdAt", "updatedAt",
       "ipAddress", "userAgent", "userId", "mfaVerified", "authMethod", "recentAuthAt"
     ) VALUES ($1, $2, $3, now(), now(), $4, $5, $6, $7, $8, now())`,
    [
      sessionId,
      expiresAt,
      token,
      params.ipAddress ?? null,
      params.userAgent ?? null,
      params.userId,
      params.mfaVerified,
      params.authMethod,
    ]
  )

  const signature = await makeSignature(token, ctx.secret)
  const signedCookieValue = `${token}.${signature}`
  const sessionCookieMeta = ctx.authCookies.sessionToken

  res.cookie(sessionCookieMeta.name, signedCookieValue, {
    httpOnly: true,
    secure: sessionCookieMeta.attributes.secure,
    sameSite: "lax",
    path: sessionCookieMeta.attributes.path || "/",
    maxAge: config.SESSION_EXPIRES_IN_SECONDS * 1000,
  })

  await enqueueSignInAlert({
    sessionId,
    userId: params.userId,
    email: params.email,
    emailVerified: params.emailVerified,
    method:
      params.authMethod === "discord+mfa"
        ? "Discord & Authenticator MFA"
        : params.authMethod === "discord+email_otp"
          ? "Discord & Email Verification Code"
          : params.authMethod === "password+email_otp"
            ? "Email, Password & Verification Code"
            : "Discord OAuth",
    ipAddress: params.ipAddress ?? null,
    discordUserId: params.discordUserId ?? (await getDiscordUserIdForUser(params.userId)),
  })

  await recordAuditLog({
    userId: params.userId,
    eventType: "auth.signin",
    ipAddress: params.ipAddress ?? null,
    userAgent: params.userAgent ?? null,
    metadata: { sessionId, method: params.authMethod },
  })

  return sessionId
}
