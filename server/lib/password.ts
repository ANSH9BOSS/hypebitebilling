import crypto from "node:crypto"
import { hash as argon2Hash, verify as argon2Verify } from "@node-rs/argon2"

/**
 * OWASP-aligned Argon2id parameters:
 * - Algorithm: 2 (Argon2id — avoids ambient const enum error under isolatedModules)
 * - Memory: 19 MiB (19456 KiB)
 * - Iterations (timeCost): 2
 * - Parallelism: 1
 * Unique cryptographically random salt is generated automatically on every hash.
 */
export const ARGON2ID_PARAMS = {
  algorithm: 2,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
} as const

export async function hashPasswordArgon2id(password: string): Promise<string> {
  return argon2Hash(password, ARGON2ID_PARAMS)
}

export function isArgon2idHash(storedHash: string): boolean {
  return storedHash.startsWith("$argon2id$")
}

export function needsPasswordRehash(storedHash: string): boolean {
  if (!isArgon2idHash(storedHash)) return true
  const mMatch = storedHash.match(/m=(\d+),t=(\d+),p=(\d+)/)
  if (!mMatch) return true
  const m = Number(mMatch[1])
  const t = Number(mMatch[2])
  const p = Number(mMatch[3])
  return m < ARGON2ID_PARAMS.memoryCost || t < ARGON2ID_PARAMS.timeCost || p !== ARGON2ID_PARAMS.parallelism
}

/**
 * Legacy Better Auth scrypt format (`saltHex:derivedKeyHex`) verification using constant-time compare.
 */
async function verifyLegacyScrypt(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(":")
  if (parts.length !== 2) return false
  const [salt, keyHex] = parts
  if (!salt || !keyHex || !/^[0-9a-f]+$/i.test(keyHex)) return false
  const expected = Buffer.from(keyHex, "hex")
  return new Promise((resolve) => {
    crypto.scrypt(password.normalize("NFKC"), salt, expected.length, { N: 16384, r: 16, p: 1, maxmem: 128 * 1024 * 1024 }, (err, derived) => {
      if (err || derived.length !== expected.length) {
        resolve(false)
        return
      }
      resolve(crypto.timingSafeEqual(derived, expected))
    })
  })
}

export async function verifyPasswordWithMigration(storedHash: string, password: string): Promise<boolean> {
  if (!storedHash || !password) return false
  if (isArgon2idHash(storedHash)) {
    try {
      return await argon2Verify(storedHash, password)
    } catch {
      return false
    }
  }
  return verifyLegacyScrypt(password, storedHash)
}

export function hashResetToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex")
}
