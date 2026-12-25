import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { toNodeHandler } from "better-auth/node"
import cors from "cors"
import express from "express"
import helmet from "helmet"
import { auth } from "./auth.ts"
import { config } from "./config.ts"
import { getPool } from "./db/pool.ts"
import { normalizeRouteTemplate, recordHttpMetric } from "./lib/apm.ts"
import { classifyError, logger } from "./lib/logger.ts"
import { distributedRateLimit } from "./lib/redis-rate-limit.ts"
import { buildTraceparent, createTraceContext, recordSpan, runWithTrace } from "./lib/tracing.ts"
import { attachRequestId, csrfOriginGuard, noStoreApiCache, redactSensitive } from "./middleware/security.ts"
import { rbacAdminRouter } from "./routes/rbac.ts"
import { healthProbesRouter, resilienceAdminRouter } from "./routes/resilience.ts"
import { accountRouter, getMeHandler } from "./routes/account.ts"
import { adminRouter } from "./routes/admin.ts"
import { apiV1Router } from "./routes/api-v1.ts"
import { adminCmsCatalogRouter, publicCmsRouter } from "./routes/cms-catalog.ts"
import { adminLocationsLoggingRouter, publicLocationsRouter } from "./routes/locations-logging.ts"
import { adminCustomerMgmtRouter } from "./routes/customer-mgmt.ts"
import { adminSupportRouter, customerSupportRouter, notificationsRouter } from "./routes/support-system.ts"
import { adminSelectorsRouter } from "./routes/admin-selectors.ts"
import { adminAutomationCenterRouter, customerAutomationRouter } from "./routes/automation-center.ts"
import { adminMappingsRouter, publicMappingsRouter } from "./routes/deployment-mappings.ts"
import { customerExtRouter } from "./routes/customer-extensions.ts"
import { dashboardRouter } from "./routes/dashboard.ts"
import { adminAnalyticsMaintSlaRouter, publicMaintRouter } from "./routes/analytics-maintenance-sla.ts"
import { kbAdminRouter, kbPublicRouter, referralsAdminRouter, referralsCustomerRouter } from "./routes/kb-referrals.ts"
import { opsReadinessRouter } from "./routes/ops-readiness.ts"
import { betaCustomerRouter, launchAdminRouter, launchPublicRouter } from "./routes/launch-ops.ts"
import { lifecycleAdminRouter, walletAdminRouter, walletCustomerRouter } from "./routes/lifecycle-wallet.ts"
import { modificationsAdminRouter, modificationsCustomerRouter } from "./routes/server-modifications.ts"
import { discordCallbackHandler, discordRouter } from "./routes/discord.ts"
import { emailOtpRouter } from "./routes/email-otp.ts"
import { adminPoliciesRouter, publicPoliciesRouter } from "./routes/policies.ts"
import { isCrawlablePolicyOrPricingPath, renderEnrichedPolicyHtml } from "./lib/policy-html.ts"
import { ownerRouter } from "./routes/owner.ts"
import { ownerOpsRouter } from "./routes/owner-ops.ts"
import { cashfreeWebhookHandler, paymentsRouter } from "./routes/payments.ts"
import { pterodactylAdminRouter, pterodactylCustomerRouter } from "./routes/pterodactyl-sync.ts"
import { serviceMgmtRouter } from "./routes/service-management.ts"
import { profileRouter } from "./routes/profile.ts"
import { protectedRouter } from "./routes/protected.ts"
import { storefrontRouter } from "./routes/storefront.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const BLOCKED_STATIC_RE = /^\/(\.env|\.git|server|scripts|dist-server|node_modules|backups|docker-compose|Dockerfile)/i

export function createApp() {
  const app = express()

  if (config.TRUST_PROXY === "true") {
    app.set("trust proxy", true)
  } else if (config.TRUST_PROXY === "false") {
    app.set("trust proxy", false)
  } else {
    const hops = Number(config.TRUST_PROXY)
    app.set("trust proxy", Number.isNaN(hops) ? 1 : hops)
  }

  app.disable("x-powered-by")

  app.use(attachRequestId)

  // Distributed trace propagation + Pino structured JSON logging + real-time P95 APM
  app.use((req, res, next) => {
    const traceCtx = createTraceContext({
      traceparent: req.headers["traceparent"],
      correlationId: req.headers["x-correlation-id"],
      requestId: req.requestId,
    })
    res.setHeader("traceparent", buildTraceparent(traceCtx.traceId, traceCtx.spanId))
    res.setHeader("X-Correlation-Id", traceCtx.correlationId)
    const startedAtIso = new Date().toISOString()
    const startPerf = performance.now()

    runWithTrace(traceCtx, () => {
      res.on("finish", () => {
        const durationMs = Math.round((performance.now() - startPerf) * 100) / 100
        const route = normalizeRouteTemplate(req.originalUrl || req.path)
        const cacheStatus = String(res.getHeader("x-cache") || "")
        if (req.originalUrl.startsWith("/api/")) {
          recordHttpMetric({ method: req.method, route, status: res.statusCode, durationMs, cacheStatus })
          recordSpan({
            traceId: traceCtx.traceId,
            spanId: traceCtx.spanId,
            correlationId: traceCtx.correlationId,
            service: "hypebite-billing",
            name: `${req.method} ${route}`,
            kind: "http",
            startedAt: startedAtIso,
            durationMs,
            status: res.statusCode >= 500 ? "error" : "ok",
            meta: { status: res.statusCode, ...(cacheStatus ? { cache: cacheStatus } : {}) },
          })
          if (req.originalUrl !== "/api/health") {
            const logFn = res.statusCode >= 500 ? logger.error.bind(logger) : res.statusCode >= 400 ? logger.warn.bind(logger) : logger.info.bind(logger)
            logFn({
              event: "http.request",
              requestId: req.requestId,
              traceId: traceCtx.traceId,
              spanId: traceCtx.spanId,
              method: req.method,
              route,
              status: res.statusCode,
              durationMs,
              ...(cacheStatus ? { cache: cacheStatus } : {}),
            })
          }
        }
      })
      next()
    })
  })

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'", "https://sdk.cashfree.com"],
          styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
          fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
          imgSrc: ["'self'", "data:", "blob:", "https://cdn.discordapp.com"],
          connectSrc: [
            "'self'",
            "https://sandbox.cashfree.com",
            "https://api.cashfree.com",
            "wss://*.hypebite.host",
            "wss://*.hypebite.host:*",
            "https://*.hypebite.host",
          ],
          frameSrc: ["'self'", "https://sandbox.cashfree.com", "https://api.cashfree.com", "https://*.cashfree.com"],
          workerSrc: ["'self'", "blob:"],
          frameAncestors: ["'none'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'", "https://discord.com", "https://panel.hypebite.host", "https://sandbox.cashfree.com", "https://api.cashfree.com", "https://*.cashfree.com"],
        },
      },
      crossOriginEmbedderPolicy: false,
      strictTransportSecurity: config.cookieSecure
        ? { maxAge: 31536000, includeSubDomains: true }
        : false,
    })
  )

  app.use((req, res, next) => {
    const isCheckoutHandoff =
      req.path === "/api/payments/checkout/exchange" || req.path === "/api/payments/checkout/status"
    const origin = typeof req.headers.origin === "string" ? req.headers.origin : ""
    const mainSiteAllowed =
      isCheckoutHandoff && (origin === "https://hypebite.host" || origin === "https://www.hypebite.host")

    cors({
      origin: (reqOrigin, callback) => {
        if (!reqOrigin) return callback(null, true)
        if (config.corsAllowedOrigins.includes(reqOrigin) || mainSiteAllowed) return callback(null, true)
        return callback(new Error("Origin not allowed by CORS"))
      },
      credentials: !mainSiteAllowed,
    })(req, res, next)
  })

  // Block sensitive paths from ever being served as static files or falling through to SPA
  app.use((req, res, next) => {
    if (BLOCKED_STATIC_RE.test(req.path)) {
      res.status(404).end()
      return
    }
    next()
  })

  // Public liveness/readiness probes (minimal payload, zero secrets)
  app.use(healthProbesRouter)

  // Apply cache prevention & CSRF guard across all /api routes
  app.use("/api", noStoreApiCache)
  app.use("/api", csrfOriginGuard)

  // Minimal public health endpoint (keeps detailed diagnostics private)
  app.get("/api/health", async (_req, res) => {
    let dbOk = false
    try {
      await getPool().query("SELECT 1")
      dbOk = true
    } catch {
      dbOk = false
    }
    res.status(dbOk ? 200 : 503).json({ ok: dbOk })
  })

  // Distributed Redis-backed general API rate limiter (with PostgreSQL fallback)
  app.use(
    "/api",
    distributedRateLimit({
      name: "api_global",
      windowSeconds: 60,
      max: 180,
      progressiveDelayMs: 50,
    })
  )

  // Custom endpoints mounted BEFORE Better Auth catch-all
  app.get("/api/auth/me", getMeHandler)
  app.get(
    "/api/auth/callback/discord",
    distributedRateLimit({ name: "discord_callback", windowSeconds: 60, max: 30 }),
    discordCallbackHandler
  )
  app.use("/api/auth/discord", express.json({ limit: "32kb" }), discordRouter)
  app.use("/api/auth/otp", express.json({ limit: "16kb" }), distributedRateLimit({ name: "otp", windowSeconds: 60, max: 15, cooldownSeconds: 60 }), emailOtpRouter)

  // Raw-body provider webhook MUST be mounted BEFORE global express.json()
  app.post(
    "/api/webhooks/cashfree",
    express.raw({ type: "application/json", limit: "256kb" }),
    distributedRateLimit({ name: "cashfree_webhook", windowSeconds: 60, max: 240 }),
    cashfreeWebhookHandler
  )

  // Better Auth catch-all MUST be mounted before global express.json()
  app.all("/api/auth/*", toNodeHandler(auth))

  // Scoped attachment upload parser (5 MB max decoded) before 64kb global JSON cap
  app.use("/api/tickets/:id/attachments", express.json({ limit: "8mb" }))

  // Strict JSON body size cap for all remaining API routes
  app.use("/api", express.json({ limit: "64kb" }))

  app.use("/api/account", accountRouter)
  app.use("/api/account", profileRouter)
  app.use("/api/storefront", storefrontRouter)
  app.use("/api/notifications", notificationsRouter)
  app.use("/api/tickets", customerSupportRouter)
  app.use("/api", apiV1Router)
  app.use("/api", paymentsRouter)
  app.use("/api", customerExtRouter)
  app.use("/api", serviceMgmtRouter)
  app.use("/api", dashboardRouter)
  app.use("/api/admin/tickets", adminSupportRouter)
  app.use("/api/admin/automation-center", adminAutomationCenterRouter)
  app.use("/api/admin/mappings", adminMappingsRouter)
  app.use("/api/admin/pterodactyl", pterodactylAdminRouter)
  app.use("/api/pterodactyl", pterodactylCustomerRouter)
  app.use("/api/admin/wallet", walletAdminRouter)
  app.use("/api/admin/lifecycle", lifecycleAdminRouter)
  app.use("/api/admin/modifications", modificationsAdminRouter)
  app.use("/api/admin/kb", kbAdminRouter)
  app.use("/api/admin/referrals", referralsAdminRouter)
  app.use("/api/admin", rbacAdminRouter)
  app.use("/api/admin", resilienceAdminRouter)
  app.use("/api/admin", opsReadinessRouter)
  app.use("/api/admin", launchAdminRouter)
  app.use("/api", launchPublicRouter)
  app.use("/api", betaCustomerRouter)
  app.use("/api/admin", adminAnalyticsMaintSlaRouter)
  app.use("/api", publicMaintRouter)
  app.use("/api", kbPublicRouter)
  app.use("/api", referralsCustomerRouter)
  app.use("/api", modificationsCustomerRouter)
  app.use("/api", walletCustomerRouter)
  app.use("/api", customerAutomationRouter)
  app.use("/api/admin", adminSelectorsRouter)
  app.use("/api/admin", adminCustomerMgmtRouter)
  app.use("/api/admin", adminLocationsLoggingRouter)
  app.use("/api/admin/policies", adminPoliciesRouter)
  app.use("/api/admin", adminCmsCatalogRouter)
  app.use("/api/admin", adminRouter)
  app.use("/api/owner", ownerRouter)
  app.use("/api/owner", ownerOpsRouter)
  app.use("/api", publicLocationsRouter)
  app.use("/api/public", publicMappingsRouter)
  app.use("/api", publicPoliciesRouter)
  app.use("/api", publicCmsRouter)
  app.use("/api", protectedRouter)

  // Unknown API routes return JSON 404 (never fall through to SPA HTML)
  app.use("/api", (req, res) => {
    res.status(404).json({ error: "API route not found.", code: "NOT_FOUND", requestId: req.requestId })
  })

  // Serve built Vite SPA in production
  const distCandidates = [
    path.resolve(process.cwd(), "dist"),
    path.resolve(__dirname, "../../dist"),
    path.resolve(__dirname, "../dist"),
  ]
  const distDir = distCandidates.find((d) => fs.existsSync(d))
  if (distDir) {
    app.use(
      express.static(distDir, {
        index: false,
        dotfiles: "ignore",
        maxAge: "7d",
        setHeaders: (res, filePath) => {
          if (filePath.endsWith("index.html")) {
            res.setHeader("Cache-Control", "no-store")
          }
        },
      })
    )
    app.get("*", async (req, res) => {
      res.setHeader("Cache-Control", "no-store")
      if (isCrawlablePolicyOrPricingPath(req.path)) {
        const html = await renderEnrichedPolicyHtml(distDir, req.path)
        res.status(200).type("html").send(html)
        return
      }
      res.sendFile(path.join(distDir, "index.html"))
    })
  }

  // Error handler (redacts secrets & avoids leaking stack traces)
  app.use((err: Error, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err.message === "Origin not allowed by CORS") {
      res.status(403).json({ error: "Origin not allowed.", code: "CORS_FORBIDDEN", requestId: req.requestId })
      return
    }
    if ((err as { type?: string }).type === "entity.parse.failed") {
      res.status(400).json({ error: "Invalid JSON payload.", code: "INVALID_JSON", requestId: req.requestId })
      return
    }
    logger.error({
      event: "http.unhandled_error",
      requestId: req.requestId,
      errorCategory: classifyError(err),
      message: redactSensitive(err.message),
    })
    if (!res.headersSent) {
      res.status(500).json({ error: "Internal server error.", code: "INTERNAL_ERROR", requestId: req.requestId })
    }
  })

  return app
}
