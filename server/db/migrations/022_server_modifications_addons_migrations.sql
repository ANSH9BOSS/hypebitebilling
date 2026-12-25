-- Automated Server Modifications: Upgrades, Proration, Downgrades, Add-on Marketplace,
-- Location Migrations, Billing Cycle Changes & Owner Modification Controls

-- 1. Extend catalog_addons with full marketplace metadata & eligibility
ALTER TABLE "catalog_addons"
  ADD COLUMN IF NOT EXISTS "icon" text NOT NULL DEFAULT 'cpu',
  ADD COLUMN IF NOT EXISTS "min_qty" integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "eligible_plans" text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS "eligible_locations" text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS "stock_limit" integer,
  ADD COLUMN IF NOT EXISTS "sold_count" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "updated_at" timestamptz NOT NULL DEFAULT now();

-- 2. Purchased add-ons attached to customer services (recurring included in renewals)
CREATE TABLE IF NOT EXISTS "service_addons" (
  "id" text PRIMARY KEY,
  "service_id" text NOT NULL REFERENCES "services" ("id") ON DELETE CASCADE,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  "addon_id" text NOT NULL REFERENCES "catalog_addons" ("id") ON DELETE RESTRICT,
  "addon_name" text NOT NULL,
  "qty" integer NOT NULL DEFAULT 1,
  "unit_price_paise" integer NOT NULL,
  "billing_cycle" text NOT NULL DEFAULT 'monthly',
  "renewal_behavior" text NOT NULL DEFAULT 'recurring',
  "resource_delta_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "status" text NOT NULL DEFAULT 'active',
  "invoice_id" text REFERENCES "invoices" ("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "service_addons_qty_check" CHECK ("qty" > 0),
  CONSTRAINT "service_addons_status_check" CHECK ("status" IN ('pending_payment', 'active', 'cancelled'))
);

CREATE INDEX IF NOT EXISTS "service_addons_svc_idx" ON "service_addons" ("service_id", "status");

-- 3. Extend service_plan_changes for proration quotes, recovery & reconciliation
ALTER TABLE "service_plan_changes"
  ADD COLUMN IF NOT EXISTS "credit_paise" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "new_cost_paise" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "discount_paise" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "coupon_code" text,
  ADD COLUMN IF NOT EXISTS "old_specs_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS "new_specs_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS "addon_id" text REFERENCES "catalog_addons" ("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "addon_qty" integer,
  ADD COLUMN IF NOT EXISTS "keep_renewal_date" boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "quote_expires_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "error_message" text,
  ADD COLUMN IF NOT EXISTS "updated_at" timestamptz NOT NULL DEFAULT now();

ALTER TABLE "service_plan_changes"
  DROP CONSTRAINT IF EXISTS "spc_status_check";

ALTER TABLE "service_plan_changes"
  ADD CONSTRAINT "spc_status_check" CHECK (
    "status" IN ('pending_payment', 'scheduled', 'processing', 'applied', 'failed', 'reconciling', 'cancelled')
  );

-- 4. Extend service_migration_requests for dynamic locations, pricing & transfer progress
ALTER TABLE "service_migration_requests"
  DROP CONSTRAINT IF EXISTS "smr_loc_check";

ALTER TABLE "service_migration_requests"
  DROP CONSTRAINT IF EXISTS "smr_status_check";

ALTER TABLE "service_migration_requests"
  ADD CONSTRAINT "smr_status_check" CHECK (
    "status" IN ('pending_review', 'pending_payment', 'approved', 'in_progress', 'completed', 'failed', 'rejected', 'cancelled')
  );

ALTER TABLE "service_migration_requests"
  ADD COLUMN IF NOT EXISTS "charge_paise" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "estimated_downtime_min" integer NOT NULL DEFAULT 15,
  ADD COLUMN IF NOT EXISTS "target_node_id" integer,
  ADD COLUMN IF NOT EXISTS "invoice_id" text REFERENCES "invoices" ("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "progress_stage" text NOT NULL DEFAULT 'requested',
  ADD COLUMN IF NOT EXISTS "backup_verified" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "transfer_verified" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "old_connection_address" text,
  ADD COLUMN IF NOT EXISTS "new_connection_address" text,
  ADD COLUMN IF NOT EXISTS "customer_confirmed_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "updated_at" timestamptz NOT NULL DEFAULT now();

-- 5. Owner-configurable modification & migration settings (no source edits needed)
CREATE TABLE IF NOT EXISTS "modification_settings" (
  "id" text PRIMARY KEY DEFAULT 'default',
  "upgrades_enabled" boolean NOT NULL DEFAULT true,
  "downgrades_enabled" boolean NOT NULL DEFAULT true,
  "migrations_enabled" boolean NOT NULL DEFAULT true,
  "migration_charge_paise" integer NOT NULL DEFAULT 0,
  "migration_requires_approval" boolean NOT NULL DEFAULT true,
  "migration_estimated_downtime_min" integer NOT NULL DEFAULT 15,
  "quote_ttl_minutes" integer NOT NULL DEFAULT 15,
  "updated_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

INSERT INTO "modification_settings" ("id") VALUES ('default') ON CONFLICT ("id") DO NOTHING;
