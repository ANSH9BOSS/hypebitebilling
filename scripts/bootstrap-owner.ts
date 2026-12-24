/**
 * Deployment-only script to bootstrap the FIRST owner account (never exposed via HTTP).
 *
 * Reads credentials strictly from environment variables (never CLI args so secrets stay out of ps/history):
 *   OWNER_EMAIL="owner@hypebite.host"
 *   OWNER_NAME="HypeBite Owner"
 *   OWNER_PASSWORD="<strong-password>"
 *   PROMOTE_EXISTING="false"   # optional: set "true" to promote an existing user to owner
 *   VERIFY_EMAIL="true"        # optional: mark emailVerified=true on initial bootstrap (default true)
 *
 * Usage:
 *   docker compose exec -e OWNER_EMAIL=... -e OWNER_NAME=... -e OWNER_PASSWORD=... app npx tsx scripts/bootstrap-owner.ts
 *   (or pipe from a root-only env file: `set -a; . /root/owner.env; set +a; npx tsx scripts/bootstrap-owner.ts`)
 */
import { hashPassword } from "better-auth/crypto"
import { runMigrations } from "../server/db/migrate.ts"
import { closePool, getPool, withTransaction } from "../server/db/pool.ts"
import { generateId, isValidEmail, normalizeEmail, recordAuditLog } from "../server/lib/security.ts"

async function main() {
  const rawEmail = process.env.OWNER_EMAIL ?? ""
  const name = (process.env.OWNER_NAME ?? "HypeBite Owner").trim()
  const password = process.env.OWNER_PASSWORD ?? ""
  const promoteExisting = process.env.PROMOTE_EXISTING === "true"
  const verifyEmail = process.env.VERIFY_EMAIL !== "false"

  if (!isValidEmail(rawEmail)) {
    throw new Error("OWNER_EMAIL must be set to a valid email address.")
  }
  const email = normalizeEmail(rawEmail)

  await runMigrations()

  const pool = getPool()
  const { rows: owners } = await pool.query<{ id: string; email: string }>(
    `SELECT "id", "email" FROM "user" WHERE "role" = 'owner' LIMIT 1`
  )
  if (owners.length > 0 && !promoteExisting) {
    console.log(`[bootstrap-owner] An owner already exists (${owners[0].email}). Refusing to create another without PROMOTE_EXISTING=true.`)
    await closePool()
    return
  }

  const { rows: existing } = await pool.query<{ id: string; role: string }>(
    `SELECT "id", "role" FROM "user" WHERE lower("email") = $1 LIMIT 1`,
    [email]
  )

  if (existing[0]) {
    if (!promoteExisting) {
      throw new Error(`User ${email} already exists with role '${existing[0].role}'. Set PROMOTE_EXISTING=true to promote.`)
    }
    await pool.query(`UPDATE "user" SET "role" = 'owner', "emailVerified" = CASE WHEN $2 THEN true ELSE "emailVerified" END, "updatedAt" = now() WHERE "id" = $1`, [
      existing[0].id,
      verifyEmail,
    ])
    await recordAuditLog({
      userId: existing[0].id,
      eventType: "auth.owner_bootstrapped",
      metadata: { action: "promoted" },
    })
    console.log(`[bootstrap-owner] Promoted existing user ${email} to role=owner. Sign in to enroll authenticator MFA and link Discord.`)
    await closePool()
    return
  }

  if (password.length < 12) {
    throw new Error("OWNER_PASSWORD must be at least 12 characters long for initial owner bootstrap.")
  }

  const passwordHash = await hashPassword(password)
  const userId = generateId()

  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO "user" ("id", "name", "email", "emailVerified", "role", "twoFactorEnabled", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, 'owner', false, now(), now())`,
      [userId, name, email, verifyEmail]
    )
    await client.query(
      `INSERT INTO "account" ("id", "accountId", "providerId", "userId", "password", "createdAt", "updatedAt")
       VALUES ($1, $2, 'credential', $3, $4, now(), now())`,
      [generateId(), userId, userId, passwordHash]
    )
  })

  await recordAuditLog({
    userId,
    eventType: "auth.owner_bootstrapped",
    metadata: { action: "created" },
  })

  console.log(`[bootstrap-owner] Created owner account ${email}.`)
  console.log("[bootstrap-owner] Next steps: sign in at https://billing.hypebite.host/login, enroll authenticator MFA, and link Discord.")
  await closePool()
}

main().catch(async (err) => {
  console.error("[bootstrap-owner] Error:", (err as Error).message)
  await closePool()
  process.exit(1)
})
