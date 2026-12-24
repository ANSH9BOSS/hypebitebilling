import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { toNodeHandler } from "better-auth/node"
import cors from "cors"
import express from "express"
import { rateLimit } from "express-rate-limit"
import helmet from "helmet"
import { auth } from "./auth.ts"
import { config } from "./config.ts"
import { getPool } from "./db/pool.ts"
import { accountRouter, getMeHandler } from "./routes/account.ts"
import { discordCallbackHandler, discordRouter } from "./routes/discord.ts"
import { profileRouter } from "./routes/profile.ts"
import { protectedRouter } from "./routes/protected.ts"
import { storefrontRouter } from "./routes/storefront.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export function createApp() {
  const app = express()

  // Respect reverse proxy (nginx/Caddy/Cloudflare) for secure cookies, protocol & client IP rate limiting
  if (config.TRUST_PROXY === "true") {
    app.set("trust proxy", true)
  } else if (config.TRUST_PROXY === "false") {
    app.set("trust proxy", false)
  } else {
    const hops = Number(config.TRUST_PROXY)
    app.set("trust proxy", Number.isNaN(hops) ? 1 : hops)
  }

  app.disable("x-powered-by")

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
          fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
          imgSrc: ["'self'", "data:", "https://cdn.discordapp.com"],
          connectSrc: ["'self'"],
          frameAncestors: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'", "https://discord.com"],
        },
      },
      crossOriginEmbedderPolicy: false,
      strictTransportSecurity: config.cookieSecure
        ? { maxAge: 31536000, includeSubDomains: true }
        : false,
    })
  )

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true)
        if (config.corsAllowedOrigins.includes(origin)) return callback(null, true)
        return callback(new Error("Origin not allowed by CORS"))
      },
      credentials: true,
    })
  )

  // Health check (never exposes secrets)
  app.get("/api/health", async (_req, res) => {
    let dbOk = false
    try {
      await getPool().query("SELECT 1")
      dbOk = true
    } catch {
      dbOk = false
    }
    res.status(dbOk ? 200 : 503).json({
      ok: dbOk,
      service: "hypebite-billing-auth",
      database: dbOk ? "connected" : "unavailable",
      canonicalUrl: config.canonicalAppUrl,
      providers: {
        discordOAuth: config.discordOAuthConfigured,
        discordBot: config.discordBotConfigured,
        email: config.emailConfigured,
      },
    })
  })

  // General API rate limit
  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many requests. Please slow down.", code: "RATE_LIMITED" },
  })
  app.use("/api", apiLimiter)

  // Custom endpoints mounted BEFORE Better Auth catch-all (with explicit JSON parsing only where needed)
  app.get("/api/auth/me", getMeHandler)
  app.get(
    "/api/auth/callback/discord",
    rateLimit({ windowMs: 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false }),
    discordCallbackHandler
  )
  app.use("/api/auth/discord", express.json({ limit: "32kb" }), discordRouter)

  // Better Auth catch-all MUST be mounted before global express.json()
  app.all("/api/auth/*", toNodeHandler(auth))

  // JSON parsing for our custom API routes
  app.use("/api", express.json({ limit: "64kb" }))

  app.use("/api/account", accountRouter)
  app.use("/api/account", profileRouter)
  app.use("/api/storefront", storefrontRouter)
  app.use("/api", protectedRouter)

  // Unknown API routes return JSON 404 (never fall through to SPA HTML)
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API route not found.", code: "NOT_FOUND" })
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
        maxAge: "7d",
        setHeaders: (res, filePath) => {
          if (filePath.endsWith("index.html")) {
            res.setHeader("Cache-Control", "no-cache")
          }
        },
      })
    )
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"))
    })
  }

  // Error handler (never leak stack traces or secrets)
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err.message === "Origin not allowed by CORS") {
      res.status(403).json({ error: "Origin not allowed.", code: "CORS_FORBIDDEN" })
      return
    }
    console.error("[server] Unhandled error:", err.message)
    if (!res.headersSent) {
      res.status(500).json({ error: "Internal server error.", code: "INTERNAL_ERROR" })
    }
  })

  return app
}
