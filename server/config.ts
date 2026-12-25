import "dotenv/config"
import { z } from "zod"

const booleanEnv = z
  .string()
  .optional()
  .transform((v) => v === "true" || v === "1")

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default("0.0.0.0"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  TRUST_PROXY: z.string().default("1"),

  DATABASE_URL: z.string().min(1).default("postgres://postgres:postgres@localhost:5432/hypebite"),
  DATABASE_SSL: booleanEnv,
  DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),

  // Isolated Redis cache (public/aggregate cache only; never authoritative for balances/payments/auth)
  REDIS_CACHE_ENABLED: booleanEnv,
  REDIS_URL: z.string().optional(),
  REDIS_KEY_PREFIX: z.string().default("hb:cache:"),
  REDIS_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(500).max(15000).default(2500),

  BETTER_AUTH_SECRET: z.string().min(16).optional(),
  SESSION_COOKIE_PREFIX: z.string().default("hypebite"),
  SESSION_EXPIRES_IN_SECONDS: z.coerce.number().int().positive().default(60 * 60 * 24 * 7), // 7 days
  RECENT_AUTH_WINDOW_SECONDS: z.coerce.number().int().positive().default(60 * 10), // 10 minutes
  EMAIL_VERIFY_EXPIRES_IN_SECONDS: z.coerce.number().int().positive().default(60 * 60 * 24), // 24 hours
  PASSWORD_RESET_EXPIRES_IN_SECONDS: z.coerce.number().int().positive().default(60 * 30), // 30 minutes

  // Discord OAuth2 (customer signup/signin + account linking)
  DISCORD_CLIENT_ID: z.string().optional(),
  DISCORD_CLIENT_SECRET: z.string().optional(),
  DISCORD_REDIRECT_URI: z.string().url().optional(),

  // Discord Bot (REST v10 DM notifications) & Community Server auto-join
  DISCORD_BOT_TOKEN: z.string().optional(),
  DISCORD_GUILD_ID: z.string().optional(),
  DISCORD_INVITE_URL: z.string().optional(),
  DISCORD_API_BASE_URL: z.string().url().default("https://discord.com/api/v10"),

  // Email delivery (SMTP or Resend)
  EMAIL_PROVIDER: z.enum(["auto", "smtp", "resend", "console", "disabled"]).default("auto"),
  EMAIL_FROM: z.string().default("HypeBite Hosting <no-reply@hypebite.host>"),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().optional(),
  SMTP_SECURE: booleanEnv,
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),

  // Cashfree Payments PG (sandbox by default; live requires explicit CASHFREE_LIVE_ENABLED=true)
  CASHFREE_ENV: z.enum(["sandbox", "production"]).default("sandbox"),
  CASHFREE_CLIENT_ID: z.string().optional(),
  CASHFREE_CLIENT_SECRET: z.string().optional(),
  CASHFREE_API_VERSION: z.string().default("2025-01-01"),
  CASHFREE_LIVE_ENABLED: booleanEnv,
  // Cashfree Subscriptions auto-debit safety latch (off until sandbox mandate tests + merchant approval)
  CASHFREE_AUTODEBIT_ENABLED: booleanEnv,

  // Pterodactyl Application & Client APIs + private local Unix-socket bridge
  PTERODACTYL_PANEL_URL: z.string().optional(),
  PTERODACTYL_APP_KEY: z.string().optional(),
  PTERODACTYL_CLIENT_KEY: z.string().optional(),
  PTERO_BRIDGE_SOCKET: z.string().default("/run/hypebite-ptero-bridge/bridge.sock"),
  PTERO_BRIDGE_TOKEN_FILE: z.string().default("/etc/hypebite-ptero-bridge/bridge.token"),
  PROVISIONING_ENABLED: booleanEnv,

  // Renewal scheduler tuning
  RENEWAL_GRACE_HOURS: z.coerce.number().int().min(1).max(720).default(72),

  // Worker tuning
  WORKER_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(2000),
  WORKER_BATCH_SIZE: z.coerce.number().int().positive().default(10),
  WORKER_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  WORKER_LOCK_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(120),
  // Auto-delete unpaid invoices older than N minutes (0 disables cleanup)
  PENDING_INVOICE_TTL_MINUTES: z.coerce.number().int().min(0).default(10),

  // Frontend dev CORS origin (optional; production serves SPA same-origin)
  CORS_ALLOWED_ORIGINS: z.string().optional(),

  // Auto-run migrations on boot (useful in Docker Compose; off in tests unless desired)
  AUTO_MIGRATE: booleanEnv,
})

const parsed = envSchema.parse(process.env)

const canonicalAppUrl = parsed.APP_URL.replace(/\/+$/, "")
const isProduction = parsed.NODE_ENV === "production"

if (isProduction && !parsed.BETTER_AUTH_SECRET) {
  throw new Error("BETTER_AUTH_SECRET must be set (min 16 chars, recommend 32+ random bytes) in production.")
}

if (isProduction && !canonicalAppUrl.startsWith("https://")) {
  throw new Error("APP_URL must use https:// in production.")
}

export const config = {
  ...parsed,
  isProduction,
  canonicalAppUrl,
  authSecret: parsed.BETTER_AUTH_SECRET ?? "dev-only-insecure-secret-change-in-production-32bytes",
  discordRedirectUri: (parsed.DISCORD_REDIRECT_URI ?? `${canonicalAppUrl}/api/auth/callback/discord`).replace(/\/+$/, ""),
  discordOAuthConfigured: Boolean(parsed.DISCORD_CLIENT_ID && parsed.DISCORD_CLIENT_SECRET),
  discordBotConfigured: Boolean(parsed.DISCORD_BOT_TOKEN),
  cashfreeConfigured: Boolean(
    parsed.CASHFREE_CLIENT_ID?.trim() &&
      parsed.CASHFREE_CLIENT_SECRET?.trim() &&
      (parsed.CASHFREE_ENV === "sandbox" || parsed.CASHFREE_LIVE_ENABLED)
  ),
  discordGuildConfigured: Boolean(parsed.DISCORD_BOT_TOKEN && parsed.DISCORD_GUILD_ID?.trim()),
  discordInviteUrl: (() => {
    const raw = parsed.DISCORD_INVITE_URL?.trim()
    if (!raw) return null
    try {
      const u = new URL(raw)
      return u.protocol === "https:" ? u.toString() : null
    } catch {
      return null
    }
  })(),
  emailConfigured:
    parsed.EMAIL_PROVIDER === "console"
      ? true
      : parsed.EMAIL_PROVIDER === "resend"
        ? Boolean(parsed.RESEND_API_KEY)
        : parsed.EMAIL_PROVIDER === "smtp"
          ? Boolean(parsed.SMTP_HOST)
          : parsed.EMAIL_PROVIDER === "disabled"
            ? false
            : Boolean(parsed.RESEND_API_KEY || parsed.SMTP_HOST),
  corsAllowedOrigins: parsed.CORS_ALLOWED_ORIGINS
    ? parsed.CORS_ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean)
    : isProduction
      ? [canonicalAppUrl]
      : [canonicalAppUrl, "http://localhost:3000", "http://localhost:5173", "http://127.0.0.1:5173"],
  cookieSecure: isProduction || canonicalAppUrl.startsWith("https://"),
  redisCacheConfigured: Boolean(parsed.REDIS_CACHE_ENABLED && parsed.REDIS_URL?.trim()),
} as const

export type AppConfig = typeof config
