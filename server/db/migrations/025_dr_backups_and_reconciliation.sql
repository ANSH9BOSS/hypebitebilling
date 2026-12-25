-- Production Readiness Migration:
-- Automated Encrypted Backups & DR Testing, Payment Reconciliation & Disputes,
-- and Configurable Product Lifecycle Policies (auto-termination OFF by default).

-- 1. Backup Retention & Alert Settings
CREATE TABLE IF NOT EXISTS "backup_settings" (
  "id" text PRIMARY KEY DEFAULT 'default',
  "keep_6h_hours" integer NOT NULL DEFAULT 48 CHECK ("keep_6h_hours" >= 6 AND "keep_6h_hours" <= 720),
  "keep_daily_days" integer NOT NULL DEFAULT 14 CHECK ("keep_daily_days" >= 1 AND "keep_daily_days" <= 365),
  "keep_weekly_weeks" integer NOT NULL DEFAULT 8 CHECK ("keep_weekly_weeks" >= 1 AND "keep_weekly_weeks" <= 104),
  "keep_monthly_months" integer NOT NULL DEFAULT 12 CHECK ("keep_monthly_months" >= 1 AND "keep_monthly_months" <= 60),
  "low_disk_threshold_pct" integer NOT NULL DEFAULT 85 CHECK ("low_disk_threshold_pct" >= 50 AND "low_disk_threshold_pct" <= 98),
  "missed_backup_alert_hours" integer NOT NULL DEFAULT 8 CHECK ("missed_backup_alert_hours" >= 2 AND "missed_backup_alert_hours" <= 72),
  "offsite_enabled" boolean NOT NULL DEFAULT false,
  "offsite_remote" text NOT NULL DEFAULT '',
  "auto_weekly_dr_test" boolean NOT NULL DEFAULT true,
  "estimated_rto_seconds" integer NOT NULL DEFAULT 300,
  "discord_alerts_enabled" boolean NOT NULL DEFAULT true,
  "updated_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
INSERT INTO "backup_settings" ("id") VALUES ('default') ON CONFLICT ("id") DO NOTHING;

-- 2. Backup Run History & Queue (for safe unprivileged manual triggers)
CREATE TABLE IF NOT EXISTS "backup_runs" (
  "id" text PRIMARY KEY,
  "tier" text NOT NULL CHECK ("tier" IN ('6h','daily','weekly','monthly','manual','config','secrets')),
  "filename" text,
  "encrypted" boolean NOT NULL DEFAULT true,
  "size_bytes" bigint,
  "sha256" text,
  "status" text NOT NULL CHECK ("status" IN ('requested','running','success','verified','failed','corrupted','deleted')),
  "offsite_status" text NOT NULL DEFAULT 'disabled' CHECK ("offsite_status" IN ('disabled','uploaded','failed','skipped')),
  "error_message" text,
  "duration_ms" integer,
  "requested_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "started_at" timestamptz NOT NULL DEFAULT now(),
  "completed_at" timestamptz,
  "verified_at" timestamptz,
  "expires_at" timestamptz,
  "metadata_json" jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS "backup_runs_started_idx" ON "backup_runs" ("started_at" DESC);
CREATE INDEX IF NOT EXISTS "backup_runs_status_idx" ON "backup_runs" ("status");

-- 3. Isolated Disaster Recovery Test History
CREATE TABLE IF NOT EXISTS "dr_recovery_tests" (
  "id" text PRIMARY KEY,
  "backup_run_id" text REFERENCES "backup_runs" ("id") ON DELETE SET NULL,
  "backup_filename" text,
  "status" text NOT NULL CHECK ("status" IN ('requested','running','passed','failed')),
  "duration_ms" integer,
  "migrations_count" integer,
  "users_count" integer,
  "invoices_count" integer,
  "payments_count" integer,
  "services_count" integer,
  "wallet_balance_matches_ledger" boolean,
  "fk_violations_count" integer,
  "config_archive_ok" boolean,
  "summary_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "error_message" text,
  "requested_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "started_at" timestamptz NOT NULL DEFAULT now(),
  "completed_at" timestamptz
);
CREATE INDEX IF NOT EXISTS "dr_recovery_tests_started_idx" ON "dr_recovery_tests" ("started_at" DESC);

-- 4. Automated Payment Reconciliation Runs & Discrepancies
CREATE TABLE IF NOT EXISTS "payment_reconciliation_runs" (
  "id" text PRIMARY KEY,
  "trigger_source" text NOT NULL DEFAULT 'scheduled' CHECK ("trigger_source" IN ('scheduled','manual')),
  "status" text NOT NULL CHECK ("status" IN ('running','completed','failed')),
  "checked_orders" integer NOT NULL DEFAULT 0,
  "resolved_orders" integer NOT NULL DEFAULT 0,
  "discrepancies_found" integer NOT NULL DEFAULT 0,
  "wallet_mismatches" integer NOT NULL DEFAULT 0,
  "duration_ms" integer,
  "error_message" text,
  "started_at" timestamptz NOT NULL DEFAULT now(),
  "completed_at" timestamptz
);

CREATE TABLE IF NOT EXISTS "payment_discrepancies" (
  "id" text PRIMARY KEY,
  "run_id" text REFERENCES "payment_reconciliation_runs" ("id") ON DELETE SET NULL,
  "kind" text NOT NULL CHECK ("kind" IN ('missing_confirmation','status_mismatch','duplicate_tx','wallet_ledger_mismatch','amount_mismatch','currency_mismatch','refund_review')),
  "severity" text NOT NULL DEFAULT 'warning' CHECK ("severity" IN ('info','warning','critical')),
  "invoice_id" text REFERENCES "invoices" ("id") ON DELETE SET NULL,
  "payment_id" text REFERENCES "payments" ("id") ON DELETE SET NULL,
  "user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "details" text NOT NULL,
  "dedup_key" text NOT NULL UNIQUE,
  "status" text NOT NULL DEFAULT 'open' CHECK ("status" IN ('open','resolved','ignored')),
  "resolution_note" text,
  "resolved_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "resolved_at" timestamptz,
  "detected_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "payment_discrepancies_status_idx" ON "payment_discrepancies" ("status", "detected_at" DESC);

-- 5. Refund / Chargeback Dispute Tracking
CREATE TABLE IF NOT EXISTS "payment_disputes" (
  "id" text PRIMARY KEY,
  "payment_id" text REFERENCES "payments" ("id") ON DELETE SET NULL,
  "invoice_id" text REFERENCES "invoices" ("id") ON DELETE SET NULL,
  "kind" text NOT NULL CHECK ("kind" IN ('refund','partial_refund','chargeback')),
  "amount_paise" integer NOT NULL CHECK ("amount_paise" >= 0),
  "status" text NOT NULL DEFAULT 'open' CHECK ("status" IN ('open','under_review','won','lost','refunded','closed')),
  "reason" text NOT NULL DEFAULT '',
  "provider_ref" text,
  "resolution_note" text,
  "created_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "resolved_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "resolved_at" timestamptz
);

-- 6. Product-Specific Expiration & Suspension Policies (auto-termination locked OFF by default)
CREATE TABLE IF NOT EXISTS "product_lifecycle_policies" (
  "product_kind" text PRIMARY KEY,
  "reminder_days" integer[] NOT NULL DEFAULT '{7,3,1}'::integer[],
  "suspend_after_hours" integer NOT NULL DEFAULT 24 CHECK ("suspend_after_hours" >= 0 AND "suspend_after_hours" <= 720),
  "termination_eligible_days" integer NOT NULL DEFAULT 7 CHECK ("termination_eligible_days" >= 1 AND "termination_eligible_days" <= 180),
  "auto_suspend_enabled" boolean NOT NULL DEFAULT false,
  "auto_terminate_enabled" boolean NOT NULL DEFAULT false,
  "updated_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
INSERT INTO "product_lifecycle_policies" ("product_kind","reminder_days","suspend_after_hours","termination_eligible_days","auto_suspend_enabled","auto_terminate_enabled")
VALUES
  ('minecraft', '{7,3,1}', 24, 7, false, false),
  ('hourly-lab', '{}', 0, 1, true, false),
  ('discord-bot', '{7,3,1}', 24, 7, false, false),
  ('game-server', '{7,3,1}', 24, 7, false, false),
  ('vps', '{7,3,1}', 24, 7, false, false),
  ('vds', '{7,3,1}', 24, 7, false, false)
ON CONFLICT ("product_kind") DO NOTHING;
