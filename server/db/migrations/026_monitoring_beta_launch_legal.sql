-- Final Production Readiness Migration:
-- 1. Targeted PostgreSQL indexes for high seq_scan tables observed in production audit
-- 2. Monitoring settings, snapshots, incidents (Discord alerts OFF by default until Owner sets channel IDs)
-- 3. Policy acceptance records
-- 4. Private Beta management (invites, testers, isolated test credits, bug reports)
-- 5. Launch Control Center flags

-- 1. Performance Indexes (fixes seq_scans on notification_jobs, invoices, services)
CREATE INDEX IF NOT EXISTS "notification_jobs_queue_idx"
  ON "notification_jobs" ("next_attempt_at", "created_at")
  WHERE "status" IN ('pending', 'queued', 'retry');

CREATE INDEX IF NOT EXISTS "invoices_awaiting_due_idx"
  ON "invoices" ("due_at", "created_at")
  WHERE "status" = 'awaiting_payment';

CREATE INDEX IF NOT EXISTS "services_active_renewal_idx"
  ON "services" ("renewal_at")
  WHERE "status" = 'active' AND "renewal_at" IS NOT NULL;

-- 2. Monitoring Settings, Snapshots & Incidents
CREATE TABLE IF NOT EXISTS "monitoring_settings" (
  "id" text PRIMARY KEY DEFAULT 'default',
  "cpu_warn_pct" integer NOT NULL DEFAULT 85 CHECK ("cpu_warn_pct" BETWEEN 50 AND 99),
  "ram_warn_pct" integer NOT NULL DEFAULT 85 CHECK ("ram_warn_pct" BETWEEN 50 AND 99),
  "disk_warn_pct" integer NOT NULL DEFAULT 80 CHECK ("disk_warn_pct" BETWEEN 50 AND 95),
  "disk_crit_pct" integer NOT NULL DEFAULT 95 CHECK ("disk_crit_pct" BETWEEN 70 AND 99),
  "ssl_warn_days" integer[] NOT NULL DEFAULT '{30,14,7}'::integer[],
  "discord_alerts_enabled" boolean NOT NULL DEFAULT false,
  "channel_ids_json" jsonb NOT NULL DEFAULT '{
    "infrastructure-alerts":"",
    "security-alerts":"",
    "payment-alerts":"",
    "provisioning-alerts":"",
    "backup-alerts":"",
    "incident-logs":"",
    "maintenance-logs":"",
    "daily-reports":""
  }'::jsonb,
  "daily_report_enabled" boolean NOT NULL DEFAULT false,
  "auto_restart_enabled" boolean NOT NULL DEFAULT false,
  "updated_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
INSERT INTO "monitoring_settings" ("id") VALUES ('default') ON CONFLICT ("id") DO NOTHING;

CREATE TABLE IF NOT EXISTS "monitoring_snapshots" (
  "id" text PRIMARY KEY,
  "cpu_pct" numeric(5,2) NOT NULL DEFAULT 0,
  "ram_pct" numeric(5,2) NOT NULL DEFAULT 0,
  "disk_pct" numeric(5,2) NOT NULL DEFAULT 0,
  "load_1m" numeric(6,2) NOT NULL DEFAULT 0,
  "pg_active_conns" integer NOT NULL DEFAULT 0,
  "event_loop_lag_ms" numeric(8,2) NOT NULL DEFAULT 0,
  "uptime_sec" bigint NOT NULL DEFAULT 0,
  "services_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "recorded_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "monitoring_snapshots_time_idx" ON "monitoring_snapshots" ("recorded_at" DESC);

CREATE TABLE IF NOT EXISTS "incidents" (
  "id" text PRIMARY KEY,
  "service_name" text NOT NULL,
  "severity" text NOT NULL CHECK ("severity" IN ('info','warning','high','critical','resolved')),
  "status" text NOT NULL DEFAULT 'open' CHECK ("status" IN ('open','acknowledged','resolved')),
  "title" text NOT NULL,
  "summary" text NOT NULL DEFAULT '',
  "affected_services" text[] NOT NULL DEFAULT '{}'::text[],
  "assigned_to_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "root_cause" text,
  "resolution_note" text,
  "dedup_key" text NOT NULL UNIQUE,
  "public_visible" boolean NOT NULL DEFAULT false,
  "detected_at" timestamptz NOT NULL DEFAULT now(),
  "acknowledged_at" timestamptz,
  "resolved_at" timestamptz,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "incidents_status_idx" ON "incidents" ("status", "detected_at" DESC);

-- 3. Customer Policy Acceptance Records
CREATE TABLE IF NOT EXISTS "policy_acceptances" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "policy_slug" text NOT NULL,
  "policy_version" text NOT NULL DEFAULT 'draft-v1',
  "accepted_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("user_id", "policy_slug", "policy_version")
);

-- 4. Private Beta Management & Launch Control Center
CREATE TABLE IF NOT EXISTS "launch_settings" (
  "id" text PRIMARY KEY DEFAULT 'default',
  "private_beta_enabled" boolean NOT NULL DEFAULT false,
  "public_registration_enabled" boolean NOT NULL DEFAULT true,
  "checkout_enabled" boolean NOT NULL DEFAULT true,
  "provisioning_paused" boolean NOT NULL DEFAULT false,
  "launch_status" text NOT NULL DEFAULT 'pre_launch' CHECK ("launch_status" IN ('pre_launch','private_beta','soft_launch','live','paused')),
  "launch_countdown_at" timestamptz,
  "beta_role_id" text NOT NULL DEFAULT '',
  "beta_welcome_message" text NOT NULL DEFAULT 'Welcome to the HypeBite Private Beta. Report bugs and feedback directly from this dashboard.',
  "launch_checklist_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "updated_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
INSERT INTO "launch_settings" ("id") VALUES ('default') ON CONFLICT ("id") DO NOTHING;

CREATE TABLE IF NOT EXISTS "beta_invites" (
  "id" text PRIMARY KEY,
  "code" text NOT NULL UNIQUE,
  "max_uses" integer NOT NULL DEFAULT 1 CHECK ("max_uses" >= 1 AND "max_uses" <= 1000),
  "uses_count" integer NOT NULL DEFAULT 0,
  "expires_at" timestamptz,
  "revoked" boolean NOT NULL DEFAULT false,
  "note" text NOT NULL DEFAULT '',
  "created_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "beta_testers" (
  "user_id" text PRIMARY KEY REFERENCES "user" ("id") ON DELETE CASCADE,
  "invite_code" text,
  "status" text NOT NULL DEFAULT 'active' CHECK ("status" IN ('active','revoked')),
  "test_credit_paise" integer NOT NULL DEFAULT 0 CHECK ("test_credit_paise" >= 0),
  "credit_expires_at" timestamptz,
  "checklist_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "joined_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "beta_bug_reports" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "kind" text NOT NULL DEFAULT 'bug' CHECK ("kind" IN ('bug','suggestion','feedback')),
  "title" text NOT NULL,
  "description" text NOT NULL,
  "steps" text NOT NULL DEFAULT '',
  "expected" text NOT NULL DEFAULT '',
  "actual" text NOT NULL DEFAULT '',
  "severity" text NOT NULL DEFAULT 'medium' CHECK ("severity" IN ('low','medium','high','critical')),
  "affected_page" text NOT NULL DEFAULT '',
  "device_info" text NOT NULL DEFAULT '',
  "browser_info" text NOT NULL DEFAULT '',
  "status" text NOT NULL DEFAULT 'submitted' CHECK ("status" IN ('submitted','under_review','confirmed','in_progress','fixed','awaiting_retest','resolved','duplicate','rejected')),
  "assigned_to" text,
  "votes" integer NOT NULL DEFAULT 1,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
