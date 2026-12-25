import type { NextFunction, Request, Response } from "express"
import { getSessionFromRequest, type AuthenticatedContext } from "../auth.ts"
import { config } from "../config.ts"
import { hasAnyRole, isOwnerRole, isStaffRole, type UserRole } from "../lib/roles.ts"
import { getPool } from "../db/pool.ts"

declare global {
  namespace Express {
    interface Request {
      authCtx?: AuthenticatedContext
    }
  }
}

export type OnboardingBlocker = "email_verification" | "discord_link" | "mfa_enrollment" | "mfa_verification"

export function computeOnboardingBlockers(ctx: AuthenticatedContext): OnboardingBlocker[] {
  const missing: OnboardingBlocker[] = []
  if (!ctx.user.emailVerified) {
    missing.push("email_verification")
  }
  if (!ctx.discord) {
    missing.push("discord_link")
  }
  // Authenticator 2FA is optional for Owners; email verification code (or 2FA) satisfies Owner login verification.
  if (isStaffRole(ctx.user.role)) {
    const verifiedByEmailOtp =
      ctx.session.authMethod === "password+email_otp" || ctx.session.authMethod === "discord+email_otp"
    if (!verifiedByEmailOtp && !ctx.session.mfaVerified) {
      missing.push("mfa_verification")
    }
  }
  return missing
}

export function isOnboardingComplete(ctx: AuthenticatedContext): boolean {
  return computeOnboardingBlockers(ctx).length === 0
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const ctx = await getSessionFromRequest(req)
  if (!ctx) {
    res.status(401).json({
      error: "Authentication required.",
      code: "UNAUTHENTICATED",
    })
    return
  }
  req.authCtx = ctx
  next()
}

export async function requireOnboardingComplete(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!req.authCtx) {
    const ctx = await getSessionFromRequest(req)
    if (!ctx) {
      res.status(401).json({
        error: "Authentication required.",
        code: "UNAUTHENTICATED",
      })
      return
    }
    req.authCtx = ctx
  }

  const missing = computeOnboardingBlockers(req.authCtx)
  if (missing.length > 0) {
    res.status(403).json({
      error: "Account setup must be completed before accessing this resource.",
      code: "ONBOARDING_REQUIRED",
      missing,
    })
    return
  }

  next()
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.authCtx) {
      res.status(401).json({ error: "Authentication required.", code: "UNAUTHENTICATED" })
      return
    }
    if (!hasAnyRole(req.authCtx.user.role, allowedRoles)) {
      res.status(403).json({
        error: "You do not have permission to perform this action.",
        code: "FORBIDDEN",
        requiredRoles: allowedRoles,
      })
      return
    }
    next()
  }
}

export function requireOwner(req: Request, res: Response, next: NextFunction): void {
  if (!req.authCtx) {
    res.status(401).json({ error: "Authentication required.", code: "UNAUTHENTICATED" })
    return
  }
  if (!isOwnerRole(req.authCtx.user.role)) {
    res.status(403).json({
      error: "Owner access required.",
      code: "OWNER_REQUIRED",
    })
    return
  }
  next()
}

export async function rejectIfSuspended(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!req.authCtx) return next()
  const { rows } = await getPool().query<{ suspended_at: Date | null }>(
    `SELECT "suspended_at" FROM "user" WHERE "id" = $1 LIMIT 1`,
    [req.authCtx.user.id]
  )
  if (rows[0]?.suspended_at) {
    res.status(403).json({ error: "This account is suspended. Contact support.", code: "ACCOUNT_SUSPENDED" })
    return
  }
  next()
}

export function isSessionRecent(ctx: AuthenticatedContext): boolean {
  const ageMs = Date.now() - new Date(ctx.session.recentAuthAt).getTime()
  return ageMs <= config.RECENT_AUTH_WINDOW_SECONDS * 1000
}

export function requireRecentAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.authCtx) {
    res.status(401).json({ error: "Authentication required.", code: "UNAUTHENTICATED" })
    return
  }
  if (!isSessionRecent(req.authCtx)) {
    res.status(403).json({
      error: "Please verify with your 2FA code or email verification code to continue.",
      code: "RECENT_AUTH_REQUIRED",
      maxAgeSeconds: config.RECENT_AUTH_WINDOW_SECONDS,
    })
    return
  }
  next()
}
