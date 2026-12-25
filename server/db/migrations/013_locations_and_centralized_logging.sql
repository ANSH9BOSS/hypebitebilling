-- Module 3: Complete Dynamic Location & Infrastructure Management
-- Module 4: Centralized Logging, Retention Settings & Security Alert Center

-- 1. Dynamic Billing Locations (seeded with Delhi, Mumbai, Noida)
CREATE TABLE IF NOT EXISTS "billing_locations" (
  "id" text PRIMARY KEY,
  "slug" text NOT NULL UNIQUE,
  "name" text NOT NULL,
  "internal_name" text NOT NULL,
  "country" text NOT NULL DEFAULT 'India',
  "country_code" text NOT NULL DEFAULT 'IN',
  "flag_emoji" text NOT NULL DEFAULT '🇮🇳',
  "state" text NOT NULL DEFAULT '',
  "city" text NOT NULL DEFAULT '',
  "datacenter" text NOT NULL DEFAULT '',
  "timezone" text NOT NULL DEFAULT 'Asia/Kolkata',
  "description" text NOT NULL DEFAULT '',
  "badge" text,
  "display_order" integer NOT NULL DEFAULT 0,
  "ptero_location_id" integer,
  "eligible_node_ids" integer[] NOT NULL DEFAULT '{}'::integer[],
  -- 13 independent switches
  "enabled" boolean NOT NULL DEFAULT true,
  "visible" boolean NOT NULL DEFAULT true,
  "accept_new_orders" boolean NOT NULL DEFAULT true,
  "allow_renewals" boolean NOT NULL DEFAULT true,
  "allow_upgrades" boolean NOT NULL DEFAULT true,
  "allow_migrations" boolean NOT NULL DEFAULT true,
  "allow_hourly_lab" boolean NOT NULL DEFAULT true,
  "allow_grants" boolean NOT NULL DEFAULT true,
  "auto_provision" boolean NOT NULL DEFAULT true,
  "maintenance_mode" boolean NOT NULL DEFAULT false,
  "show_when_unavailable" boolean NOT NULL DEFAULT true,
  "auto_disable_full" boolean NOT NULL DEFAULT true,
  "auto_restore_capacity" boolean NOT NULL DEFAULT true,
  "status" text NOT NULL DEFAULT 'AVAILABLE',
  "public_message" text NOT NULL DEFAULT '',
  "price_adjust_type" text NOT NULL DEFAULT 'none',
  "price_adjust_value" integer NOT NULL DEFAULT 0,
  "setup_fee_paise" integer NOT NULL DEFAULT 0,
  "min_ram_reserve_mb" integer NOT NULL DEFAULT 1024,
  "min_disk_reserve_mb" integer NOT NULL DEFAULT 2048,
  "max_servers" integer,
  "node_strategy" text NOT NULL DEFAULT 'most_free_ram',
  "last_synced_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "bl_status_check" CHECK (
    "status" IN ('AVAILABLE','LIMITED_CAPACITY','OUT_OF_STOCK','MAINTENANCE','TEMPORARILY_DISABLED','OFFLINE','HIDDEN','COMING_SOON','STATUS_UNKNOWN')
  ),
  CONSTRAINT "bl_price_type_check" CHECK ("price_adjust_type" IN ('none','fixed_paise','percent'))
);

INSERT INTO "billing_locations" ("id","slug","name","internal_name","state","city","datacenter","display_order","ptero_location_id","eligible_node_ids") VALUES
  ('loc-delhi', 'delhi', 'Delhi', 'in-del-01', 'Delhi NCR', 'New Delhi', 'HypeBite NCR', 1, 1, ARRAY[1,2]::int[]),
  ('loc-mumbai', 'mumbai', 'Mumbai', 'in-mum-01', 'Maharashtra', 'Mumbai', 'HypeBite West', 2, 1, ARRAY[4]::int[]),
  ('loc-noida', 'noida', 'Noida', 'in-noi-01', 'Uttar Pradesh', 'Noida', 'HypeBite North', 3, 1, ARRAY[5]::int[])
ON CONFLICT ("slug") DO NOTHING;

-- 2. Product / Tier / Plan / Cycle specific location matrix overrides
CREATE TABLE IF NOT EXISTS "location_product_rules" (
  "id" text PRIMARY KEY,
  "location_id" text NOT NULL REFERENCES "billing_locations" ("id") ON DELETE CASCADE,
  "scope_type" text NOT NULL,
  "scope_key" text NOT NULL,
  "enabled" boolean NOT NULL DEFAULT true,
  "updated_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "lpr_scope_check" CHECK ("scope_type" IN ('category','product','tier','plan','cycle','software','nest','egg','addon')),
  UNIQUE ("location_id", "scope_type", "scope_key")
);

-- 3. Transaction-safe short-lived capacity reservations
CREATE TABLE IF NOT EXISTS "capacity_reservations" (
  "id" text PRIMARY KEY,
  "location_id" text NOT NULL REFERENCES "billing_locations" ("id") ON DELETE CASCADE,
  "node_id" integer,
  "user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "memory_mb" integer NOT NULL,
  "disk_mb" integer NOT NULL,
  "status" text NOT NULL DEFAULT 'active',
  "expires_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "cr_status_check" CHECK ("status" IN ('active','consumed','expired','released'))
);
CREATE INDEX IF NOT EXISTS "cr_active_idx" ON "capacity_reservations" ("location_id", "status", "expires_at");

-- 4. Enrich centralized audit/activity log table (reusing existing security_audit_logs!)
ALTER TABLE "security_audit_logs"
  ADD COLUMN IF NOT EXISTS "category" text NOT NULL DEFAULT 'system',
  ADD COLUMN IF NOT EXISTS "severity" text NOT NULL DEFAULT 'INFO',
  ADD COLUMN IF NOT EXISTS "result" text NOT NULL DEFAULT 'success',
  ADD COLUMN IF NOT EXISTS "actor_type" text NOT NULL DEFAULT 'user',
  ADD COLUMN IF NOT EXISTS "target_type" text,
  ADD COLUMN IF NOT EXISTS "correlation_id" text;

CREATE INDEX IF NOT EXISTS "sal_cat_created_idx" ON "security_audit_logs" ("category", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "sal_sev_created_idx" ON "security_audit_logs" ("severity", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "sal_req_id_idx" ON "security_audit_logs" ("request_id") WHERE "request_id" IS NOT NULL;

-- 5. Security Alert Center (with deduplication & cooldown)
CREATE TABLE IF NOT EXISTS "security_alerts" (
  "id" text PRIMARY KEY,
  "dedup_key" text NOT NULL,
  "alert_type" text NOT NULL,
  "severity" text NOT NULL DEFAULT 'WARNING',
  "title" text NOT NULL,
  "summary" text NOT NULL,
  "status" text NOT NULL DEFAULT 'open',
  "occurrence_count" integer NOT NULL DEFAULT 1,
  "cooldown_until" timestamptz NOT NULL DEFAULT now(),
  "notes" text NOT NULL DEFAULT '',
  "acknowledged_by" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "resolved_by" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "sa_sev_check" CHECK ("severity" IN ('INFO','WARNING','ERROR','CRITICAL')),
  CONSTRAINT "sa_status_check" CHECK ("status" IN ('open','acknowledged','resolved'))
);
CREATE INDEX IF NOT EXISTS "sa_dedup_idx" ON "security_alerts" ("dedup_key", "status", "cooldown_until");

-- 6. Owner-configurable Log Management Settings
CREATE TABLE IF NOT EXISTS "log_settings" (
  "id" text PRIMARY KEY DEFAULT 'default',
  "verbosity" text NOT NULL DEFAULT 'INFO',
  "retention_days" integer NOT NULL DEFAULT 90,
  "debug_until" timestamptz,
  "mask_ip" boolean NOT NULL DEFAULT true,
  "alert_cooldown_minutes" integer NOT NULL DEFAULT 15,
  "optional_categories" text[] NOT NULL DEFAULT ARRAY['api','automation','system']::text[],
  "updated_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
INSERT INTO "log_settings" ("id") VALUES ('default') ON CONFLICT ("id") DO NOTHING;
