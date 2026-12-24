export const ROLES = ["customer", "support", "admin", "owner"] as const
export type UserRole = (typeof ROLES)[number]

const ROLE_RANK: Record<UserRole, number> = {
  customer: 0,
  support: 1,
  admin: 2,
  owner: 3,
}

export function normalizeRole(value: unknown): UserRole {
  if (typeof value === "string" && (ROLES as readonly string[]).includes(value)) {
    return value as UserRole
  }
  return "customer"
}

export function isStaffRole(role: unknown): boolean {
  const r = normalizeRole(role)
  return r === "support" || r === "admin" || r === "owner"
}

export function hasRoleAtLeast(role: unknown, minimum: UserRole): boolean {
  return ROLE_RANK[normalizeRole(role)] >= ROLE_RANK[minimum]
}

export function hasAnyRole(role: unknown, allowed: readonly UserRole[]): boolean {
  return allowed.includes(normalizeRole(role))
}
