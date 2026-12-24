import { runMigrations } from "../server/db/migrate.ts"
import { closePool } from "../server/db/pool.ts"

async function main() {
  const applied = await runMigrations()
  console.log(applied.length ? `[migrate] Done (${applied.length} applied).` : "[migrate] Database already up to date.")
  await closePool()
}

main().catch(async (err) => {
  console.error("[migrate] Failed:", (err as Error).message)
  await closePool()
  process.exit(1)
})
