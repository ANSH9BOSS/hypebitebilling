import { Router } from "express"
import { getPool } from "../db/pool.ts"
import { requireOnboardingComplete, requireRole } from "../middleware/auth.ts"

export const protectedRouter = Router()

// Apply requireOnboardingComplete per route so unknown /api/* paths fall through to the 404 handler.
protectedRouter.get("/dashboard/overview", requireOnboardingComplete, (req, res) => {
  const ctx = req.authCtx!
  res.json({
    user: {
      name: ctx.user.name,
      email: ctx.user.email,
      role: ctx.user.role,
    },
    discord: ctx.discord
      ? {
          username: ctx.discord.globalName || ctx.discord.username,
          welcomeDmStatus: ctx.discord.welcomeDmStatus,
        }
      : null,
    summary: {
      milestone: "auth-and-onboarding",
      billingStatus: "Coming in next milestone",
    },
  })
})

protectedRouter.get("/billing/checkout-preview", requireOnboardingComplete, (req, res) => {
  res.json({
    ok: true,
    message: "Onboarding complete — ready for checkout in the upcoming billing milestone.",
    userId: req.authCtx!.user.id,
  })
})

protectedRouter.get(
  "/staff/overview",
  requireOnboardingComplete,
  requireRole("support", "admin", "owner"),
  async (_req, res) => {
    const { rows: counts } = await getPool().query<{
      total_users: string
      verified_users: string
      discord_linked_users: string
      pending_jobs: string
    }>(`
      SELECT
        (SELECT count(*) FROM "user")::text AS total_users,
        (SELECT count(*) FROM "user" WHERE "emailVerified" = true)::text AS verified_users,
        (SELECT count(*) FROM "discord_profiles")::text AS discord_linked_users,
        (SELECT count(*) FROM "notification_jobs" WHERE "status" IN ('pending','failed'))::text AS pending_jobs
    `)
    res.json({
      stats: counts[0] ?? {},
    })
  }
)

protectedRouter.get(
  "/admin/audit-logs",
  requireOnboardingComplete,
  requireRole("admin", "owner"),
  async (_req, res) => {
    const { rows } = await getPool().query(
      `SELECT l."id", l."event_type", l."ip_address", l."metadata", l."created_at", u."email"
       FROM "security_audit_logs" l
       LEFT JOIN "user" u ON u."id" = l."user_id"
       ORDER BY l."created_at" DESC
       LIMIT 50`
    )
    res.json({ logs: rows })
  }
)

protectedRouter.get("/owner/settings", requireOnboardingComplete, requireRole("owner"), async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT "id", "email", "role", "twoFactorEnabled", "createdAt"
     FROM "user"
     WHERE "role" IN ('support', 'admin', 'owner')
     ORDER BY "createdAt" ASC`
  )
  res.json({ staff: rows })
})
