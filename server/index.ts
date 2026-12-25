import { createApp } from "./app.ts"
import { config } from "./config.ts"
import { runMigrations } from "./db/migrate.ts"
import { closePool } from "./db/pool.ts"
import { closeRedisCache } from "./lib/redis-cache.ts"
import { markShuttingDown } from "./routes/resilience.ts"

async function main() {
  if (config.AUTO_MIGRATE) {
    console.log("[server] Running database migrations...")
    await runMigrations()
  }

  const app = createApp()
  const server = app.listen(config.PORT, config.HOST, () => {
    console.log(`[server] HypeBite Billing Auth listening on http://${config.HOST}:${config.PORT}`)
    console.log(`[server] Canonical URL: ${config.canonicalAppUrl}`)
    console.log(`[server] Discord OAuth callback: ${config.discordRedirectUri}`)
    console.log(
      `[server] Providers — Discord OAuth: ${config.discordOAuthConfigured ? "configured" : "missing"}, Discord Bot: ${config.discordBotConfigured ? "configured" : "missing"}, Email: ${config.emailConfigured ? "configured" : "missing"}`
    )
  })

  const shutdown = async (signal: string) => {
    console.log(`[server] Received ${signal}, draining connections gracefully...`)
    markShuttingDown()
    server.close(async () => {
      await Promise.allSettled([closeRedisCache(), closePool()])
      process.exit(0)
    })
    setTimeout(() => process.exit(1), 10_000).unref()
  }

  process.on("SIGTERM", () => void shutdown("SIGTERM"))
  process.on("SIGINT", () => void shutdown("SIGINT"))
}

main().catch((err) => {
  console.error("[server] Fatal startup error:", (err as Error).message)
  process.exit(1)
})
