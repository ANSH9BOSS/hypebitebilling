-- HypeBite Hosting: Complete Server Management, Separate Lifecycle States,
-- Plan Changes/Proration, Location Migrations, Reconciliation Issues & Maintenance Windows

-- 1. Separate billing, provisioning, and runtime states on services
ALTER TABLE "services"
  ADD COLUMN IF NOT EXISTS "billing_status" text NOT NULL DEFAULT 'awaiting_payment',
  ADD COLUMN IF NOT EXISTS "provisioning_status" text NOT NULL DEFAULT 'queued',
  ADD COLUMN IF NOT EXISTS "runtime_status" text NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS "suspension_reason_type" text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS "connection_address" text,
  ADD COLUMN IF NOT EXISTS "software_name" text,
  ADD COLUMN IF NOT EXISTS "software_version" text,
  ADD COLUMN IF NOT EXISTS "scheduled_downgrade_plan_id" text,
  ADD COLUMN IF NOT EXISTS "scheduled_cancel_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "expires_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "last_synced_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "sync_discrepancy" text;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_billing_status_check') THEN
    ALTER TABLE "services" ADD CONSTRAINT "services_billing_status_check" CHECK (
      "billing_status" IN ('awaiting_payment','paid','overdue','grace_period','pending_cancellation','cancelled','expired','complimentary')
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_prov_status_check') THEN
    ALTER TABLE "services" ADD CONSTRAINT "services_prov_status_check" CHECK (
      "provisioning_status" IN ('queued','installing','ready','failed','claimed_unbilled')
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_runtime_status_check') THEN
    ALTER TABLE "services" ADD CONSTRAINT "services_runtime_status_check" CHECK (
      "runtime_status" IN ('unknown','online','offline','starting','stopping','suspended')
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_susp_reason_check') THEN
    ALTER TABLE "services" ADD CONSTRAINT "services_susp_reason_check" CHECK (
      "suspension_reason_type" IN ('none','billing','hourly_expired','abuse','owner_restriction')
    );
  END IF;
END $$;

-- 2. Plan upgrades / downgrades / cycle changes / resource add-ons
CREATE TABLE IF NOT EXISTS "service_plan_changes" (
  "id" text PRIMARY KEY,
  "service_id" text NOT NULL REFERENCES "services" ("id") ON DELETE CASCADE,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  "idempotency_key" text NOT NULL UNIQUE,
  "kind" text NOT NULL,
  "from_plan_id" text NOT NULL,
  "to_plan_id" text NOT NULL,
  "to_billing_cycle" text,
  "prorated_paise" integer NOT NULL DEFAULT 0,
  "invoice_id" text REFERENCES "invoices" ("id") ON DELETE SET NULL,
  "status" text NOT NULL DEFAULT 'pending_payment',
  "effective_at" timestamptz,
  "applied_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "spc_kind_check" CHECK ("kind" IN ('upgrade','downgrade','cycle_change','addon')),
  CONSTRAINT "spc_status_check" CHECK ("status" IN ('pending_payment','scheduled','applied','cancelled'))
);

CREATE INDEX IF NOT EXISTS "spc_service_idx" ON "service_plan_changes" ("service_id", "created_at" DESC);

-- 3. Location migration requests
CREATE TABLE IF NOT EXISTS "service_migration_requests" (
  "id" text PRIMARY KEY,
  "service_id" text NOT NULL REFERENCES "services" ("id") ON DELETE CASCADE,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  "from_location" text NOT NULL,
  "to_location" text NOT NULL,
  "reason" text NOT NULL DEFAULT '',
  "status" text NOT NULL DEFAULT 'pending_review',
  "reviewed_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "review_reason" text,
  "reviewed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "smr_status_check" CHECK ("status" IN ('pending_review','approved','completed','rejected')),
  CONSTRAINT "smr_loc_check" CHECK ("to_location" IN ('Delhi','Mumbai','Noida'))
);

-- 4. Background synchronization discrepancies surfaced to Owners
CREATE TABLE IF NOT EXISTS "service_reconciliation_issues" (
  "id" text PRIMARY KEY,
  "service_id" text REFERENCES "services" ("id") ON DELETE SET NULL,
  "issue_type" text NOT NULL,
  "severity" text NOT NULL DEFAULT 'warning',
  "summary" text NOT NULL,
  "detail_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "status" text NOT NULL DEFAULT 'open',
  "detected_at" timestamptz NOT NULL DEFAULT now(),
  "resolved_at" timestamptz,
  CONSTRAINT "sri_severity_check" CHECK ("severity" IN ('info','warning','critical')),
  CONSTRAINT "sri_status_check" CHECK ("status" IN ('open','resolved','ignored'))
);

CREATE INDEX IF NOT EXISTS "sri_open_idx" ON "service_reconciliation_issues" ("status", "detected_at" DESC);

-- 5. Scheduled maintenance windows
CREATE TABLE IF NOT EXISTS "maintenance_windows" (
  "id" text PRIMARY KEY,
  "title" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "location" text NOT NULL DEFAULT 'all',
  "node_id" integer,
  "starts_at" timestamptz NOT NULL,
  "ends_at" timestamptz NOT NULL,
  "status" text NOT NULL DEFAULT 'scheduled',
  "created_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "mw_status_check" CHECK ("status" IN ('scheduled','active','completed','cancelled'))
);

-- 6. User-visible per-server activity log
CREATE TABLE IF NOT EXISTS "service_activity_logs" (
  "id" text PRIMARY KEY,
  "service_id" text NOT NULL REFERENCES "services" ("id") ON DELETE CASCADE,
  "user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "actor_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "action" text NOT NULL,
  "summary" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "sal_service_idx" ON "service_activity_logs" ("service_id", "created_at" DESC);
