import crypto from "node:crypto"
import { config } from "../config.ts"
import { getPool } from "../db/pool.ts"

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url")
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex")
}

export function generateId(): string {
  return crypto.randomUUID()
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

export function isValidEmail(email: string): boolean {
  const n = normalizeEmail(email)
  return n.length >= 5 && n.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(n)
}

export function createCodeChallengeS256(verifier: string): string {
  return crypto.createHash("sha256").update(verifier, "ascii").digest("base64url")
}

const encKey = crypto.createHash("sha256").update(`hypebite-enc:${config.authSecret}`).digest()

export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv("aes-256-gcm", encKey, iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`
}

export function decryptSecret(envelope: string): string {
  const [ivB64, tagB64, dataB64] = envelope.split(".")
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error("Invalid encrypted secret format")
  }
  const decipher = crypto.createDecipheriv("aes-256-gcm", encKey, Buffer.from(ivB64, "base64url"))
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"))
  const decrypted = Buffer.concat([decipher.update(Buffer.from(dataB64, "base64url")), decipher.final()])
  return decrypted.toString("utf8")
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (!header) return out
  for (const part of header.split(";")) {
    const idx = part.indexOf("=")
    if (idx === -1) continue
    const key = part.slice(0, idx).trim()
    const rawVal = part.slice(idx + 1).trim()
    if (!key) continue
    try {
      out[key] = decodeURIComponent(rawVal)
    } catch {
      out[key] = rawVal
    }
  }
  return out
}

export function getClientIp(req: { ip?: string; headers: Record<string, string | string[] | undefined> }): string | null {
  const cfIp = req.headers["cf-connecting-ip"]
  if (typeof cfIp === "string" && cfIp.trim()) return cfIp.trim()
  return req.ip ?? null
}

export function getUserAgent(req: { headers: Record<string, string | string[] | undefined> }): string | null {
  const ua = req.headers["user-agent"]
  return typeof ua === "string" ? ua.slice(0, 512) : null
}

export async function recordAuditLog(params: {
  userId?: string | null
  actorUserId?: string | null
  targetId?: string | null
  reason?: string | null
  eventType: string
  requestId?: string | null
  ipAddress?: string | null
  userAgent?: string | null
  metadata?: Record<string, unknown>
}): Promise<void> {
  try {
    const safeMeta: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(params.metadata ?? {})) {
      if (/password|token|secret|authorization|cookie|reseturl|reset_url|key|signature/i.test(k)) {
        safeMeta[k] = "[REDACTED]"
      } else {
        safeMeta[k] = v
      }
    }
    await getPool().query(
      `INSERT INTO "security_audit_logs" ("id", "user_id", "actor_user_id", "target_id", "reason", "event_type", "request_id", "ip_address", "user_agent", "metadata")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
      [
        generateId(),
        params.userId ?? params.actorUserId ?? null,
        params.actorUserId ?? params.userId ?? null,
        params.targetId ?? null,
        params.reason ?? null,
        params.eventType,
        params.requestId ?? null,
        params.ipAddress ?? null,
        params.userAgent ?? null,
        JSON.stringify(safeMeta),
      ]
    )
  } catch (err) {
    console.error("[audit] Failed to write audit log:", (err as Error).message)
  }
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split("@")
  if (!local || !domain) return "***"
  const visible = local.length <= 2 ? local[0] ?? "*" : local.slice(0, 2)
  return `${visible}***@${domain}`
}
