-- HypeBite Hosting Authentication, Onboarding, Security & Notification Outbox Schema
-- Compatible with Better Auth 1.7.x (PostgreSQL / pg adapter)

CREATE TABLE IF NOT EXISTS "schema_migrations" (
  "version" text PRIMARY KEY,
  "applied_at" timestamptz NOT NULL DEFAULT now()
);

-- Core Better Auth: user
CREATE TABLE IF NOT EXISTS "user" (
  "id" text PRIMARY KEY,
  "name" text NOT NULL,
  "email" text NOT NULL UNIQUE,
  "emailVerified" boolean NOT NULL DEFAULT false,
  "image" text,
  "role" text NOT NULL DEFAULT 'customer',
  "twoFactorEnabled" boolean NOT NULL DEFAULT false,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "user_role_check" CHECK ("role" IN ('customer', 'support', 'admin', 'owner'))
);

CREATE INDEX IF NOT EXISTS "user_role_idx" ON "user" ("role");
CREATE INDEX IF NOT EXISTS "user_email_lower_idx" ON "user" (lower("email"));

-- Core Better Auth: session
CREATE TABLE IF NOT EXISTS "session" (
  "id" text PRIMARY KEY,
  "expiresAt" timestamptz NOT NULL,
  "token" text NOT NULL UNIQUE,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  "ipAddress" text,
  "userAgent" text,
  "userId" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "mfaVerified" boolean NOT NULL DEFAULT false,
  "authMethod" text NOT NULL DEFAULT 'password',
  "recentAuthAt" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "session_userId_idx" ON "session" ("userId");
CREATE INDEX IF NOT EXISTS "session_expiresAt_idx" ON "session" ("expiresAt");

-- Core Better Auth: account (credentials + OAuth providers)
CREATE TABLE IF NOT EXISTS "account" (
  "id" text PRIMARY KEY,
  "accountId" text NOT NULL,
  "providerId" text NOT NULL,
  "userId" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  "scope" text,
  "password" text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "account_userId_idx" ON "account" ("userId");
CREATE UNIQUE INDEX IF NOT EXISTS "account_provider_account_unique" ON "account" ("providerId", "accountId");
-- Explicit database-level uniqueness guarantee for Discord user IDs across all accounts
CREATE UNIQUE INDEX IF NOT EXISTS "account_discord_unique_account_id" ON "account" ("accountId") WHERE "providerId" = 'discord';
-- Enforce at most one Discord account per HypeBite user
CREATE UNIQUE INDEX IF NOT EXISTS "account_discord_one_per_user" ON "account" ("userId") WHERE "providerId" = 'discord';

-- Core Better Auth: verification tokens (email verify, password reset, email change)
CREATE TABLE IF NOT EXISTS "verification" (
  "id" text PRIMARY KEY,
  "identifier" text NOT NULL,
  "value" text NOT NULL,
  "expiresAt" timestamptz NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "verification_identifier_idx" ON "verification" ("identifier");

-- Core Better Auth plugin: twoFactor (TOTP + backup codes + account lockout)
CREATE TABLE IF NOT EXISTS "twoFactor" (
  "id" text PRIMARY KEY,
  "secret" text NOT NULL,
  "backupCodes" text NOT NULL,
  "userId" text NOT NULL UNIQUE REFERENCES "user" ("id") ON DELETE CASCADE,
  "verified" boolean NOT NULL DEFAULT false,
  "failedVerificationCount" integer NOT NULL DEFAULT 0,
  "lockedUntil" timestamptz
);

CREATE INDEX IF NOT EXISTS "twoFactor_secret_idx" ON "twoFactor" ("secret");
CREATE INDEX IF NOT EXISTS "twoFactor_userId_idx" ON "twoFactor" ("userId");

-- Core Better Auth: persistent rate limiting
CREATE TABLE IF NOT EXISTS "rateLimit" (
  "id" text PRIMARY KEY,
  "key" text NOT NULL UNIQUE,
  "count" integer NOT NULL,
  "lastRequest" bigint NOT NULL
);

-- Linked Discord metadata & welcome DM tracking
CREATE TABLE IF NOT EXISTS "discord_profiles" (
  "user_id" text PRIMARY KEY REFERENCES "user" ("id") ON DELETE CASCADE,
  "discord_user_id" text NOT NULL UNIQUE,
  "username" text NOT NULL,
  "global_name" text,
  "avatar" text,
  "discord_email" text,
  "discord_email_verified" boolean NOT NULL DEFAULT false,
  "linked_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "welcome_dm_status" text NOT NULL DEFAULT 'pending',
  "welcome_dm_job_id" text,
  "welcome_dm_last_attempt_at" timestamptz,
  "welcome_dm_error" text,
  CONSTRAINT "discord_profiles_welcome_status_check" CHECK (
    "welcome_dm_status" IN ('pending', 'sent', 'failed', 'blocked_fallback_sent', 'not_configured')
  )
);

-- Single-use OAuth state & PKCE verifier for Discord login/link/replace flows
CREATE TABLE IF NOT EXISTS "oauth_states" (
  "state_hash" text PRIMARY KEY,
  "cookie_token_hash" text NOT NULL,
  "code_verifier" text NOT NULL,
  "mode" text NOT NULL,
  "user_id" text REFERENCES "user" ("id") ON DELETE CASCADE,
  "return_to" text NOT NULL DEFAULT '/dashboard',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "expires_at" timestamptz NOT NULL,
  CONSTRAINT "oauth_states_mode_check" CHECK ("mode" IN ('login', 'link', 'replace'))
);

CREATE INDEX IF NOT EXISTS "oauth_states_expires_idx" ON "oauth_states" ("expires_at");

-- Temporary Discord authorization awaiting user email input or explicit linking to an existing account
CREATE TABLE IF NOT EXISTS "pending_discord_links" (
  "id" text PRIMARY KEY,
  "cookie_token_hash" text NOT NULL UNIQUE,
  "kind" text NOT NULL,
  "discord_user_id" text NOT NULL,
  "username" text NOT NULL,
  "global_name" text,
  "avatar" text,
  "discord_email" text,
  "discord_email_verified" boolean NOT NULL DEFAULT false,
  "matched_user_id" text REFERENCES "user" ("id") ON DELETE CASCADE,
  "return_to" text NOT NULL DEFAULT '/dashboard',
  "access_token_encrypted" text,
  "refresh_token_encrypted" text,
  "token_expires_at" timestamptz,
  "scope" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "expires_at" timestamptz NOT NULL,
  CONSTRAINT "pending_discord_links_kind_check" CHECK ("kind" IN ('needs_email', 'match_existing'))
);

CREATE INDEX IF NOT EXISTS "pending_discord_links_expires_idx" ON "pending_discord_links" ("expires_at");

-- Pending MFA challenge when a staff / MFA-enabled user completes Discord OAuth first
CREATE TABLE IF NOT EXISTS "pending_mfa_challenges" (
  "id" text PRIMARY KEY,
  "cookie_token_hash" text NOT NULL UNIQUE,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "auth_method" text NOT NULL DEFAULT 'discord',
  "return_to" text NOT NULL DEFAULT '/dashboard',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "expires_at" timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS "pending_mfa_challenges_expires_idx" ON "pending_mfa_challenges" ("expires_at");

-- Durable notification outbox shared by auth, billing, hosting, and support modules
CREATE TABLE IF NOT EXISTS "notification_jobs" (
  "id" text PRIMARY KEY,
  "idempotency_key" text NOT NULL UNIQUE,
  "domain" text NOT NULL,
  "event_type" text NOT NULL,
  "channel" text NOT NULL,
  "recipient_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "recipient_address" text NOT NULL,
  "fallback_email" text,
  "payload" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "status" text NOT NULL DEFAULT 'pending',
  "attempts" integer NOT NULL DEFAULT 0,
  "max_attempts" integer NOT NULL DEFAULT 5,
  "next_run_at" timestamptz NOT NULL DEFAULT now(),
  "locked_at" timestamptz,
  "locked_by" text,
  "last_error" text,
  "provider_message_id" text,
  "sent_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "notification_jobs_domain_check" CHECK ("domain" IN ('auth', 'billing', 'hosting', 'support')),
  CONSTRAINT "notification_jobs_channel_check" CHECK ("channel" IN ('discord_dm', 'email')),
  CONSTRAINT "notification_jobs_status_check" CHECK ("status" IN ('pending', 'processing', 'sent', 'failed', 'dead_letter'))
);

CREATE INDEX IF NOT EXISTS "notification_jobs_due_idx"
  ON "notification_jobs" ("status", "next_run_at")
  WHERE "status" IN ('pending', 'failed');
CREATE INDEX IF NOT EXISTS "notification_jobs_user_idx" ON "notification_jobs" ("recipient_user_id", "event_type", "created_at" DESC);

-- Delivery attempt log for observability and rate-limit auditing
CREATE TABLE IF NOT EXISTS "notification_attempts" (
  "id" text PRIMARY KEY,
  "job_id" text NOT NULL REFERENCES "notification_jobs" ("id") ON DELETE CASCADE,
  "attempt_number" integer NOT NULL,
  "provider" text NOT NULL,
  "outcome" text NOT NULL,
  "http_status" integer,
  "error_code" text,
  "error_message" text,
  "duration_ms" integer,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "notification_attempts_job_idx" ON "notification_attempts" ("job_id", "created_at" DESC);

-- Security audit trail
CREATE TABLE IF NOT EXISTS "security_audit_logs" (
  "id" text PRIMARY KEY,
  "user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "event_type" text NOT NULL,
  "ip_address" text,
  "user_agent" text,
  "metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "security_audit_logs_user_idx" ON "security_audit_logs" ("user_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "security_audit_logs_event_idx" ON "security_audit_logs" ("event_type", "created_at" DESC);
