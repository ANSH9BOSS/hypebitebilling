import pg from "pg"
import { config } from "../config.ts"
import { recordSubMetric } from "../lib/apm.ts"

const { Pool } = pg

let poolInstance: pg.Pool | null = null

export function getPool(): pg.Pool {
  if (!poolInstance) {
    poolInstance = new Pool({
      connectionString: config.DATABASE_URL,
      max: config.DATABASE_POOL_MAX,
      ssl: config.DATABASE_SSL ? { rejectUnauthorized: true } : undefined,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      statement_timeout: Number(process.env.DB_STATEMENT_TIMEOUT_MS || 15_000),
      query_timeout: Number(process.env.DB_QUERY_TIMEOUT_MS || 15_000),
    })
    const origQuery = poolInstance.query.bind(poolInstance) as (...args: unknown[]) => unknown
    ;(poolInstance as unknown as { query: (...args: unknown[]) => unknown }).query = (...args: unknown[]) => {
      const start = performance.now()
      const res = origQuery(...args)
      if (res && typeof (res as Promise<unknown>).finally === "function") {
        return (res as Promise<unknown>).finally(() => {
          recordSubMetric("db", performance.now() - start)
        })
      }
      return res
    }
    poolInstance.on("error", (err) => {
      console.error("[db] Unexpected idle client error:", err.message)
    })
  }
  return poolInstance
}

export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect()
  try {
    await client.query("BEGIN")
    const result = await fn(client)
    await client.query("COMMIT")
    return result
  } catch (err) {
    await client.query("ROLLBACK")
    throw err
  } finally {
    client.release()
  }
}

export async function closePool(): Promise<void> {
  if (poolInstance) {
    const p = poolInstance
    poolInstance = null
    await p.end()
  }
}
