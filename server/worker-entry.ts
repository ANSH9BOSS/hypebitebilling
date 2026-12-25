import { config } from "./config.ts"
import { runMigrations } from "./db/migrate.ts"
import { closePool } from "./db/pool.ts"
import { startMonitoringCollectorLoop } from "./jobs/monitoring-collector.ts"
import { startPaymentReconcilerLoop } from "./jobs/payment-reconciler.ts"
import { startPendingInvoiceCleanupLoop } from "./jobs/pending-invoice-cleanup.ts"
import { startProvisioningWorkerLoop } from "./jobs/provisioning-worker.ts"
import { startRenewalSchedulerLoop } from "./jobs/renewal-scheduler.ts"
import { startServerSyncLoop } from "./jobs/server-sync-worker.ts"
import { startDiscordPresence } from "./notifications/discord-presence.ts"
import { startNotificationWorkerLoop } from "./notifications/worker.ts"

async function main() {
  if (config.AUTO_MIGRATE) {
    await runMigrations()
  }

  const stopWorker = startNotificationWorkerLoop()
  const stopCleanup = startPendingInvoiceCleanupLoop()
  const stopMonitoring = startMonitoringCollectorLoop()
  const stopReconciler = startPaymentReconcilerLoop()
  const stopRenewals = startRenewalSchedulerLoop()
  const stopProvision = startProvisioningWorkerLoop()
  const stopSync = startServerSyncLoop()
  const stopPresence = startDiscordPresence()

  const shutdown = async (signal: string) => {
    console.log(`[worker] Received ${signal}, stopping...`)
    stopPresence()
    stopSync()
    stopProvision()
    stopRenewals()
    stopReconciler()
    stopMonitoring()
    stopCleanup()
    stopWorker()
    await closePool()
    process.exit(0)
  }

  process.on("SIGTERM", () => void shutdown("SIGTERM"))
  process.on("SIGINT", () => void shutdown("SIGINT"))
}

main().catch((err) => {
  console.error("[worker] Fatal startup error:", (err as Error).message)
  process.exit(1)
})
