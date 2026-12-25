-- Email OTP sign-in verification codes for accounts without authenticator-app 2FA enabled.
-- Stores only keyed SHA-256 hashes of 6-digit codes; single-use, expiring, attempt-limited.

CREATE TABLE IF NOT EXISTS "email_otp_challenges" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "email" text NOT NULL,
  "purpose" text NOT NULL DEFAULT 'login',
  "code_hash" text NOT NULL,
  "attempts" integer NOT NULL DEFAULT 0,
  "max_attempts" integer NOT NULL DEFAULT 6,
  "resend_count" integer NOT NULL DEFAULT 0,
  "max_resends" integer NOT NULL DEFAULT 5,
  "last_sent_at" timestamptz NOT NULL DEFAULT now(),
  "expires_at" timestamptz NOT NULL,
  "consumed_at" timestamptz,
  "ip_address" text,
  "user_agent" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "email_otp_user_idx" ON "email_otp_challenges" ("user_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "email_otp_expires_idx" ON "email_otp_challenges" ("expires_at");
