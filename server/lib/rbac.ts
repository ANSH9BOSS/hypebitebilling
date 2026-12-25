import type { NextFunction, Request, Response } from "express"
import { getPool } from "../db/pool.ts"
import { isOwnerRole } from "./roles.ts"

export const ALL_PERMISSIONS = [
  "customers.manage",
  "orders.manage",
  "invoices.manage",
  "wallet.adjust",
  "refunds.manage",
  "products.manage",
  "coupons.manage",
  "servers.provision",
  "servers.suspend",
  "servers.terminate",
  "tickets.manage",
  "referrals.manage",
  "analytics.view",
  "backups.manage",
  "maintenance.manage",
  "staff.manage",
  "settings.manage",
  "audit_logs.view",
] as const

export type PermissionKey = (typeof ALL_PERMISSIONS)[number]

/**
 * Resolves effective permissions from authoritative PostgreSQL records (deny-by-default).
 * Never cached across users and NEVER trusts client-provided roles or permissions.
 */
export async function getUserEffectivePermissions(userId: string, baseRole: unknown): Promise<{
  roles: string[]
  permissions: string[]
}> {
  if (isOwnerRole(baseRole)) {
    return {
      roles: ["owner"],
      permissions: [...ALL_PERMISSIONS],
    }
  }
  const { rows } = await getPool().query<{ role_slug: string; permission_key: string | null }>(
    `SELECT r."slug" AS role_slug, rp."permission_key"
     FROM "rbac_user_roles" ur
     JOIN "rbac_roles" r ON r."id" = ur."role_id"
     LEFT JOIN "rbac_role_permissions" rp ON rp."role_id" = r."id"
     WHERE ur."user_id" = $1`,
    [userId]
  )
  const roles = new Set<string>()
  const perms = new Set<string>()
  for (const row of rows) {
    roles.add(row.role_slug)
    if (row.permission_key) perms.add(row.permission_key)
  }
  if (roles.size === 0) roles.add("customer")
  return {
    roles: Array.from(roles),
    permissions: Array.from(perms),
  }
}

export async function userHasPermission(userId: string, baseRole: unknown, perm: PermissionKey): Promise<boolean> {
  if (isOwnerRole(baseRole)) return true
  const { permissions } = await getUserEffectivePermissions(userId, baseRole)
  return permissions.includes(perm)
}

export function requirePermission(perm: PermissionKey) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const ctx = req.authCtx
    if (!ctx) {
      res.status(401).json({ error: "Authentication required.", code: "UNAUTHENTICATED" })
      return
    }
    const allowed = await userHasPermission(ctx.user.id, ctx.user.role, perm)
    if (!allowed) {
      res.status(403).json({
        error: `Missing required permission: ${perm}`,
        code: "PERMISSION_DENIED",
        requiredPermission: perm,
      })
      return
    }
    next()
  }
}
