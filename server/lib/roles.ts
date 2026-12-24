export const ROLES = ["customer", "owner"] as const
export type UserRole = (typeof ROLES)[number]

const ROLE_RANK: Record<UserRole, number> = {
  customer: 0,
  owner: 1,
}

/**
 * Two-role security model: ONLY "owner" grants administrative privilege.
 * Legacy role strings ("support", "admin", "staff") never auto-promote to "owner".
 */
export function normalizeRole(value: unknown): UserRole {
  return value === "owner" ? "owner" : "customer"
}

export function isOwnerRole(role: unknown): boolean {
  return normalizeRole(role) === "owner"
}

/** Kept as alias for Owner-level checks across existing middleware/views. */
export function isStaffRole(role: unknown): boolean {
  return isOwnerRole(role)
}

export function hasRoleAtLeast(role: unknown, minimum: UserRole): boolean {
  return ROLE_RANK[normalizeRole(role)] >= ROLE_RANK[minimum]
}

export function hasAnyRole(role: unknown, allowed: readonly string[]): boolean {
  const normalized = normalizeRole(role)
  return allowed.includes(normalized)
}
