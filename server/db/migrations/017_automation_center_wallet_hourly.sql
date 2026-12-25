-- Production Hosting Automation System:
-- 1. Owner-editable automation_settings (no source edits required)
-- 2. Background worker_heartbeats for live health monitoring & recovery
-- 3. Authoritative integer-paise customer wallet & immutable ledger (for wallet auto-renewal)
-- 4. Canonical service lifecycle_state & Hourly Lab activation/reminder tracking

CREATE TABLE IF NOT EXISTS "automation_settings" (
  "id" text PRIMARY KEY DEFAULT 'default',
  "renewal_invoice_lead_days" integer NOT NULL DEFAULT 7,
  "renewal_reminder_days" integer[] NOT NULL DEFAULT '{7,3,1}'::integer[],
  "renewal_grace_hours" integer NOT NULL DEFAULT 72,
  "renewal_retry_hours" integer NOT NULL DEFAULT 24,
  "renewal_max_retries" integer NOT NULL DEFAULT 3,
  "auto_suspend_enabled" boolean NOT NULL DEFAULT true,
  "data_retention_days" integer NOT NULL DEFAULT 14,
  "provisioning_max_attempts" integer NOT NULL DEFAULT 5,
  "provisioning_backoff_base_sec" integer NOT NULL DEFAULT 30,
  "checkout_capacity_reserve_minutes" integer NOT NULL DEFAULT 10,
  "capacity_low_threshold_pct" integer NOT NULL DEFAULT 85,
  "hourly_reminder_minutes" integer[] NOT NULL DEFAULT '{60,15}'::integer[],
  "hourly_data_retention_hours" integer NOT NULL DEFAULT 24,
  "hourly_auto_suspend_enabled" boolean NOT NULL DEFAULT true,
  "maintenance_auto_pause_sales" boolean NOT NULL DEFAULT true,
  "updated_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

INSERT INTO "automation_settings" ("id") VALUES ('default') ON CONFLICT ("id") DO NOTHING;

CREATE TABLE IF NOT EXISTS "worker_heartbeats" (
  "worker_name" text PRIMARY KEY,
  "last_run_at" timestamptz NOT NULL DEFAULT now(),
  "last_ok_at" timestamptz,
  "last_error" text,
  "items_processed_total" bigint NOT NULL DEFAULT 0,
  "last_duration_ms" integer,
  "meta_json" jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS "user_wallets" (
  "user_id" text PRIMARY KEY REFERENCES "user" ("id") ON DELETE CASCADE,
  "balance_paise" bigint NOT NULL DEFAULT 0,
  "currency" text NOT NULL DEFAULT 'INR',
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "user_wallets_non_negative" CHECK ("balance_paise" >= 0)
);

CREATE TABLE IF NOT EXISTS "wallet_transactions" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "amount_paise" bigint NOT NULL,
  "kind" text NOT NULL,
  "reference_id" text,
  "description" text NOT NULL,
  "balance_after_paise" bigint NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "wallet_tx_kind_check" CHECK ("kind" IN ('credit', 'renewal_debit', 'hourly_extension_debit', 'refund', 'adjustment'))
);

CREATE INDEX IF NOT EXISTS "wallet_tx_user_created_idx" ON "wallet_transactions" ("user_id", "created_at" DESC);
CREATE UNIQUE INDEX IF NOT EXISTS "wallet_tx_ref_unique" ON "wallet_transactions" ("kind", "reference_id") WHERE "reference_id" IS NOT NULL;

ALTER TABLE "services"
  ADD COLUMN IF NOT EXISTS "lifecycle_state" text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS "hourly_activated_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "hourly_reminder_sent_keys" text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS "renewal_reminder_sent_keys" text[] NOT NULL DEFAULT '{}'::text[];
