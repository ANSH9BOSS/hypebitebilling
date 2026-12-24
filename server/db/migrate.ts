import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { getPool } from "./pool.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))

function resolveMigrationsDir(): string {
  const candidates = [
    path.join(__dirname, "migrations"),
    path.resolve(process.cwd(), "server/db/migrations"),
    path.resolve(process.cwd(), "dist-server/server/db/migrations"),
    path.resolve(__dirname, "../server/db/migrations"),
  ]
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir
  }
  throw new Error(`Could not locate SQL migrations directory. Checked: ${candidates.join(", ")}`)
}

const migrationsDir = resolveMigrationsDir()

export async function runMigrations(): Promise<string[]> {
  const pool = getPool()
  const applied: string[] = []

  // Ensure schema_migrations exists before reading applied versions
  await pool.query(`
    CREATE TABLE IF NOT EXISTS "schema_migrations" (
      "version" text PRIMARY KEY,
      "applied_at" timestamptz NOT NULL DEFAULT now()
    );
  `)

  const { rows } = await pool.query<{ version: string }>(`SELECT "version" FROM "schema_migrations"`)
  const alreadyApplied = new Set(rows.map((r) => r.version))

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort((a, b) => a.localeCompare(b))

  for (const file of files) {
    if (alreadyApplied.has(file)) continue
    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8")
    const client = await pool.connect()
    try {
      await client.query("BEGIN")
      await client.query(sql)
      await client.query(`INSERT INTO "schema_migrations" ("version") VALUES ($1)`, [file])
      await client.query("COMMIT")
      applied.push(file)
      console.log(`[migrate] Applied ${file}`)
    } catch (err) {
      await client.query("ROLLBACK")
      throw err
    } finally {
      client.release()
    }
  }

  return applied
}
