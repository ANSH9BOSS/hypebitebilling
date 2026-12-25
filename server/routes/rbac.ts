import { Router } from "express"
import { z } from "zod"
import { getPool, withTransaction } from "../db/pool.ts"
import { getApmSnapshot } from "../lib/apm.ts"
import { ALL_PERMISSIONS, getUserEffectivePermissions, requirePermission } from "../lib/rbac.ts"
import { getCacheMetrics } from "../lib/redis-cache.ts"
import { getRateLimitAbuseMetrics } from "../lib/redis-rate-limit.ts"
import { generateId, recordAuditLog } from "../lib/security.ts"
import { getRecentTraces } from "../lib/tracing.ts"
import { requireOnboardingComplete, requireOwner, requireRecentAuth } from "../middleware/auth.ts"

export const rbacAdminRouter = Router()
rbacAdminRouter.use(requireOnboardingComplete)

// GET /api/admin/rbac/overview — Full permission matrix, roles, staff assignments, history
rbacAdminRouter.get("/rbac/overview", requirePermission("staff.manage"), async (_req, res) => {
  const pool = getPool()
  const [rolesRes, permsRes, rpRes, staffRes, histRes] = await Promise.all([
    pool.query(`SELECT * FROM "rbac_roles" ORDER BY "is_owner_equivalent" DESC, "is_system" DESC, "name" ASC`),
    pool.query(`SELECT * FROM "rbac_permissions" ORDER BY "category" ASC, "key" ASC`),
    pool.query(`SELECT "role_id","permission_key" FROM "rbac_role_permissions"`),
    pool.query(
      `SELECT u."id", u."name", u."email", u."role", u."suspended_at",
              COALESCE(array_agg(DISTINCT r."slug") FILTER (WHERE r."slug" IS NOT NULL), '{}') AS rbac_roles
       FROM "user" u
       LEFT JOIN "rbac_user_roles" ur ON ur."user_id" = u."id"
       LEFT JOIN "rbac_roles" r ON r."id" = ur."role_id"
       WHERE u."role" = 'owner' OR ur."role_id" IS NOT NULL
       GROUP BY u."id"
       ORDER BY u."role" DESC, u."email" ASC
       LIMIT 200`
    ),
    pool.query(
      `SELECT h.*, u."email" AS actor_email
       FROM "rbac_permission_history" h
       LEFT JOIN "user" u ON u."id" = h."actor_user_id"
       ORDER BY h."created_at" DESC, h."id" DESC LIMIT 50`
    ),
  ])

  const matrix: Record<string, string[]> = {}
  for (const row of rpRes.rows) {
    if (!matrix[row.role_id]) matrix[row.role_id] = []
    matrix[row.role_id].push(row.permission_key)
  }

  res.json({
    roles: rolesRes.rows.map((r) => ({
      ...r,
      permissions: matrix[r.id] ?? [],
    })),
    permissions: permsRes.rows,
    staff: staffRes.rows,
    history: histRes.rows,
  })
})

// GET /api/admin/rbac/me — Current authenticated user's effective permissions
rbacAdminRouter.get("/rbac/me", async (req, res) => {
  const ctx = req.authCtx!
  const effective = await getUserEffectivePermissions(ctx.user.id, ctx.user.role)
  res.json(effective)
})

// POST /api/admin/rbac/roles — Create custom role (Owner only + recent auth)
rbacAdminRouter.post("/rbac/roles", requireOwner, requireRecentAuth, async (req, res) => {
  const parsed = z
    .object({
      slug: z.string().trim().min(2).max(48).regex(/^[a-z0-9_]+$/),
      name: z.string().trim().min(2).max(60),
      description: z.string().trim().max(240).default(""),
      permissions: z.array(z.enum(ALL_PERMISSIONS)).default([]),
    })
    .safeParse(req.body ?? {})
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid role payload." })
    return
  }
  const d = parsed.data
  const id = `role_${d.slug}`
  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO "rbac_roles" ("id","slug","name","description","is_system","is_owner_equivalent")
       VALUES ($1,$2,$3,$4,false,false)`,
      [id, d.slug, d.name, d.description]
    )
    for (const p of new Set(d.permissions)) {
      await client.query(
        `INSERT INTO "rbac_role_permissions" ("role_id","permission_key") VALUES ($1,$2) ON CONFLICT DO NOTHING`,
        [id, p]
      )
    }
    await client.query(
      `INSERT INTO "rbac_permission_history" ("id","actor_user_id","target_type","target_id","action","details_json")
       VALUES ($1,$2,'role',$3,'role.created',$4::jsonb)`,
      [generateId(), req.authCtx!.user.id, id, JSON.stringify({ slug: d.slug, permissions: d.permissions })]
    )
  })
  await recordAuditLog({
    userId: req.authCtx!.user.id,
    eventType: "rbac.role_created",
    metadata: { roleId: id, slug: d.slug, permissionCount: d.permissions.length },
  })
  res.status(201).json({ ok: true, id })
})

// PUT /api/admin/rbac/roles/:roleId/permissions — Update permission matrix for a role
rbacAdminRouter.put("/rbac/roles/:roleId/permissions", requireOwner, requireRecentAuth, async (req, res) => {
  const roleId = String(req.params.roleId ?? "").trim()
  const parsed = z.object({ permissions: z.array(z.enum(ALL_PERMISSIONS)) }).safeParse(req.body ?? {})
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid permissions list." })
    return
  }
  const { rows: roleRows } = await getPool().query<{ id: string; slug: string; is_owner_equivalent: boolean }>(
    `SELECT "id","slug","is_owner_equivalent" FROM "rbac_roles" WHERE "id" = $1 LIMIT 1`,
    [roleId]
  )
  const role = roleRows[0]
  if (!role) {
    res.status(404).json({ error: "Role not found." })
    return
  }
  if (role.is_owner_equivalent) {
    res.status(409).json({ error: "Owner role permissions cannot be restricted (protects last owner)." })
    return
  }
  await withTransaction(async (client) => {
    await client.query(`DELETE FROM "rbac_role_permissions" WHERE "role_id" = $1`, [roleId])
    for (const p of new Set(parsed.data.permissions)) {
      await client.query(
        `INSERT INTO "rbac_role_permissions" ("role_id","permission_key") VALUES ($1,$2) ON CONFLICT DO NOTHING`,
        [roleId, p]
      )
    }
    await client.query(`UPDATE "rbac_roles" SET "updated_at" = now() WHERE "id" = $1`, [roleId])
    await client.query(
      `INSERT INTO "rbac_permission_history" ("id","actor_user_id","target_type","target_id","action","details_json")
       VALUES ($1,$2,'role',$3,'role.permissions_updated',$4::jsonb)`,
      [generateId(), req.authCtx!.user.id, roleId, JSON.stringify({ permissions: parsed.data.permissions })]
    )
  })
  await recordAuditLog({
    userId: req.authCtx!.user.id,
    eventType: "rbac.role_permissions_updated",
    metadata: { roleId, count: parsed.data.permissions.length },
  })
  res.json({ ok: true })
})

// POST /api/admin/rbac/assign — Assign RBAC role to user by email
rbacAdminRouter.post("/rbac/assign", requireOwner, requireRecentAuth, async (req, res) => {
  const parsed = z
    .object({
      email: z.string().trim().email(),
      roleSlug: z.string().trim().min(2).max(48),
    })
    .safeParse(req.body ?? {})
  if (!parsed.success) {
    res.status(400).json({ error: "Valid email and role are required." })
    return
  }
  if (parsed.data.roleSlug === "owner") {
    res.status(409).json({ error: "Use the Owner Accounts flow to invite or promote an Owner." })
    return
  }
  const pool = getPool()
  const [userRes, roleRes] = await Promise.all([
    pool.query<{ id: string }>(`SELECT "id" FROM "user" WHERE lower("email") = lower($1) LIMIT 1`, [parsed.data.email]),
    pool.query<{ id: string; slug: string }>(`SELECT "id","slug" FROM "rbac_roles" WHERE "slug" = $1 LIMIT 1`, [parsed.data.roleSlug]),
  ])
  if (!userRes.rows[0]) { res.status(404).json({ error: "User not found." }); return }
  if (!roleRes.rows[0]) { res.status(404).json({ error: "Role not found." }); return }

  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO "rbac_user_roles" ("user_id","role_id","assigned_by_user_id")
       VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
      [userRes.rows[0].id, roleRes.rows[0].id, req.authCtx!.user.id]
    )
    await client.query(
      `INSERT INTO "rbac_permission_history" ("id","actor_user_id","target_type","target_id","action","details_json")
       VALUES ($1,$2,'user',$3,'user.role_assigned',$4::jsonb)`,
      [generateId(), req.authCtx!.user.id, userRes.rows[0].id, JSON.stringify({ role: roleRes.rows[0].slug })]
    )
  })
  await recordAuditLog({
    userId: req.authCtx!.user.id,
    eventType: "rbac.user_role_assigned",
    metadata: { targetUserId: userRes.rows[0].id, role: roleRes.rows[0].slug },
  })
  res.json({ ok: true })
})

// POST /api/admin/rbac/revoke — Revoke RBAC role and invalidate user sessions
rbacAdminRouter.post("/rbac/revoke", requireOwner, requireRecentAuth, async (req, res) => {
  const parsed = z.object({ userId: z.string().min(1), roleSlug: z.string().min(1) }).safeParse(req.body ?? {})
  if (!parsed.success) { res.status(400).json({ error: "Invalid request." }); return }
  if (parsed.data.roleSlug === "owner") {
    res.status(409).json({ error: "Cannot revoke Owner via RBAC matrix (last-owner protection)." })
    return
  }
  await withTransaction(async (client) => {
    await client.query(
      `DELETE FROM "rbac_user_roles" ur USING "rbac_roles" r
       WHERE ur."role_id" = r."id" AND ur."user_id" = $1 AND r."slug" = $2`,
      [parsed.data.userId, parsed.data.roleSlug]
    )
    // Invalidate sessions so revoked permissions take effect immediately
    await client.query(`DELETE FROM "session" WHERE "userId" = $1`, [parsed.data.userId])
    await client.query(
      `INSERT INTO "rbac_permission_history" ("id","actor_user_id","target_type","target_id","action","details_json")
       VALUES ($1,$2,'user',$3,'user.role_revoked',$4::jsonb)`,
      [generateId(), req.authCtx!.user.id, parsed.data.userId, JSON.stringify({ role: parsed.data.roleSlug })]
    )
  })
  await recordAuditLog({
    userId: req.authCtx!.user.id,
    eventType: "rbac.user_role_revoked",
    metadata: { targetUserId: parsed.data.userId, role: parsed.data.roleSlug },
  })
  res.json({ ok: true })
})

// GET /api/admin/apm — Real-time P50/P90/P95/P99 latency, cache, rate-limit, and runtime metrics
rbacAdminRouter.get("/apm", requirePermission("analytics.view"), (_req, res) => {
  res.json({
    apm: getApmSnapshot(),
    cache: getCacheMetrics(),
    rateLimits: getRateLimitAbuseMetrics(),
  })
})

// GET /api/admin/traces — Searchable distributed traces (request → payment → provisioning)
rbacAdminRouter.get("/traces", requirePermission("audit_logs.view"), (req, res) => {
  const traceId = typeof req.query.traceId === "string" ? req.query.traceId.trim() : undefined
  const kind = typeof req.query.kind === "string" ? req.query.kind.trim() : undefined
  const status = typeof req.query.status === "string" ? req.query.status.trim() : undefined
  const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 60) || 60))
  res.json({
    items: getRecentTraces({ traceId, kind, status, limit }),
  })
})

// GET /api/admin/deployments — Versioned release & rollback history
rbacAdminRouter.get("/deployments", requirePermission("audit_logs.view"), async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT * FROM "deployment_releases" ORDER BY "created_at" DESC LIMIT 30`
  )
  res.json({
    currentVersion: process.env.APP_RELEASE_VERSION || process.env.GIT_SHA || "dev",
    items: rows,
  })
})
