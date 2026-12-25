-- Automated Subscription, Wallet, Hourly Lab Consent & Data Retention System
-- Extends existing user_wallets, wallet_transactions, automation_settings, and services tables.

-- 1. Extend user_wallets with freeze controls (integer paise non-negative invariant preserved)
ALTER TABLE "user_wallets"
  ADD COLUMN IF NOT EXISTS "frozen" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "frozen_reason" text,
  ADD COLUMN IF NOT EXISTS "frozen_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "frozen_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL;

-- 2. Extend wallet_transactions ledger (immutable, audit-ready)
ALTER TABLE "wallet_transactions"
  ADD COLUMN IF NOT EXISTS "actor_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "reason" text,
  ADD COLUMN IF NOT EXISTS "receipt_number" text;

ALTER TABLE "wallet_transactions"
  DROP CONSTRAINT IF EXISTS "wallet_tx_kind_check";

ALTER TABLE "wallet_transactions"
  ADD CONSTRAINT "wallet_tx_kind_check" CHECK (
    "kind" IN (
      'credit',
      'deposit',
      'promo_credit',
      'renewal_debit',
      'hourly_extension_debit',
      'refund',
      'adjustment'
    )
  );

-- 3. Extend automation_settings with deposit limits, pause latch, retention safety & reminder schedules
ALTER TABLE "automation_settings"
  ADD COLUMN IF NOT EXISTS "wallet_min_deposit_paise" integer NOT NULL DEFAULT 5000,
  ADD COLUMN IF NOT EXISTS "wallet_max_deposit_paise" integer NOT NULL DEFAULT 5000000,
  ADD COLUMN IF NOT EXISTS "automation_paused" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "auto_delete_enabled" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "hourly_max_hours" integer NOT NULL DEFAULT 72,
  ADD COLUMN IF NOT EXISTS "renewal_reminder_hours" integer[] NOT NULL DEFAULT '{24,6,1}'::integer[];

UPDATE "automation_settings"
SET "hourly_reminder_minutes" = '{30,15,5,1}'::integer[]
WHERE "id" = 'default' AND "hourly_reminder_minutes" = '{60,15}'::integer[];

-- 4. Extend services with explicit consent, hourly auto-extend limits, retry tracking & data retention state
ALTER TABLE "services"
  ADD COLUMN IF NOT EXISTS "renewal_consent_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "renewal_retry_count" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "last_renewal_attempt_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "hourly_auto_extend_enabled" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "hourly_auto_extend_hours" integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "hourly_spend_limit_paise" integer,
  ADD COLUMN IF NOT EXISTS "hourly_spent_paise" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "retention_ends_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "data_retention_state" text NOT NULL DEFAULT 'active';

ALTER TABLE "services"
  DROP CONSTRAINT IF EXISTS "services_data_retention_state_check";

ALTER TABLE "services"
  ADD CONSTRAINT "services_data_retention_state_check" CHECK (
    "data_retention_state" IN (
      'active',
      'expired',
      'grace_period',
      'suspended',
      'pending_termination',
      'archived',
      'terminated'
    )
  );
