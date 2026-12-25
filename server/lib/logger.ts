import pino from "pino"

const SERVICE_NAME = process.env.SERVICE_NAME || "hypebite-billing"
const ENVIRONMENT = process.env.NODE_ENV || "development"
const RELEASE_VERSION = process.env.APP_RELEASE_VERSION || process.env.GIT_SHA || "dev"
const LOG_LEVEL = (process.env.LOG_LEVEL || (ENVIRONMENT === "production" ? "info" : "debug")).toLowerCase()

const REDACT_PATHS = [
  "password",
  "*.password",
  "*.currentPassword",
  "*.newPassword",
  "token",
  "*.token",
  "accessToken",
  "*.accessToken",
  "refreshToken",
  "*.refreshToken",
  "sessionToken",
  "*.sessionToken",
  "secret",
  "*.secret",
  "apiKey",
  "*.apiKey",
  "authorization",
  "*.authorization",
  "req.headers.authorization",
  "req.headers.cookie",
  "res.headers['set-cookie']",
  "cookie",
  "*.cookie",
  "otp",
  "*.otp",
  "code",
  "*.code",
  "resetUrl",
  "*.resetUrl",
  "signature",
  "*.signature",
  "paymentSessionId",
  "*.paymentSessionId",
  "payment_session_id",
  "*.payment_session_id",
  "card",
  "*.card",
  "cvv",
  "*.cvv",
  "smtpPass",
  "*.smtpPass",
  "SMTP_PASS",
  "DISCORD_BOT_TOKEN",
  "CASHFREE_CLIENT_SECRET",
  "PTERODACTYL_APP_KEY",
  "REDIS_URL",
  "DATABASE_URL",
]

export const logger = pino({
  level: LOG_LEVEL,
  base: {
    service: SERVICE_NAME,
    env: ENVIRONMENT,
    version: RELEASE_VERSION,
  },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: REDACT_PATHS,
    censor: "[REDACTED]",
  },
  formatters: {
    level(label) {
      return { level: label === "fatal" ? "critical" : label }
    },
  },
})

export function classifyError(err: unknown): string {
  if (!err) return "unknown"
  const msg = err instanceof Error ? err.message : String(err)
  const code = (err as { code?: string })?.code ?? ""
  if (code === "23505" || /duplicate key/i.test(msg)) return "conflict"
  if (code === "22P02" || /invalid input syntax/i.test(msg)) return "validation"
  if (code === "AbortError" || /timeout|timed out|deadline/i.test(msg)) return "timeout"
  if (/ECONNREFUSED|ENOTFOUND|network/i.test(msg)) return "upstream_network"
  if (/RATE_LIMITED|429/i.test(msg)) return "rate_limit"
  if (/FORBIDDEN|OWNER_REQUIRED|403/i.test(msg)) return "authorization"
  if (/UNAUTHENTICATED|401/i.test(msg)) return "authentication"
  return "internal"
}

export function sanitizeLogString(value: string): string {
  return value
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, "Bearer [REDACTED]")
    .replace(/Bot\s+[A-Za-z0-9._\-]+/gi, "Bot [REDACTED]")
    .replace(/redis:\/\/[^@\s]+@/gi, "redis://[REDACTED]@")
    .replace(/postgres(?:ql)?:\/\/[^@\s]+@/gi, "postgres://[REDACTED]@")
    .replace(/(token|secret|password|key|otp)=[^&\s]+/gi, "$1=[REDACTED]")
    .slice(0, 600)
}
