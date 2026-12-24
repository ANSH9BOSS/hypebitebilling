-- HypeBite Hosting: Local Pterodactyl Bridge Discovery, Non-Destructive Invoice Expiration,
-- Strict Production/Sandbox Fulfillment Isolation, Refund Tracking & Payment Center

-- 1. Non-destructive invoice expiration ('expired' status + expired_at)
DO $$ BEGIN
  ALTER TABLE "invoices" DROP CONSTRAINT IF EXISTS "invoices_status_check";
  ALTER TABLE "invoices" ADD CONSTRAINT "invoices_status_check"
    CHECK ("status" IN ('awaiting_payment', 'paid', 'cancelled', 'refunded', 'expired'));
END $$;

ALTER TABLE "invoices"
  ADD COLUMN IF NOT EXISTS "expired_at" timestamptz;

CREATE INDEX IF NOT EXISTS "invoices_expired_idx"
  ON "invoices" ("status", "expired_at" DESC)
  WHERE "status" = 'expired';

-- 2. Refund tracking table (linked to verified payments)
CREATE TABLE IF NOT EXISTS "refunds" (
  "id" text PRIMARY KEY,
  "payment_id" text REFERENCES "payments" ("id") ON DELETE SET NULL,
  "invoice_id" text REFERENCES "invoices" ("id") ON DELETE SET NULL,
  "environment" text NOT NULL DEFAULT 'sandbox',
  "provider" text NOT NULL DEFAULT 'cashfree',
  "provider_refund_id" text UNIQUE,
  "amount_paise" integer NOT NULL,
  "currency" text NOT NULL DEFAULT 'INR',
  "status" text NOT NULL DEFAULT 'pending',
  "reason" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "refunds_env_check" CHECK ("environment" IN ('sandbox', 'production')),
  CONSTRAINT "refunds_amount_check" CHECK ("amount_paise" >= 0)
);

-- 3. Enrich webhook_events for Owner Payment Center visibility
ALTER TABLE "webhook_events"
  ADD COLUMN IF NOT EXISTS "environment" text NOT NULL DEFAULT 'sandbox',
  ADD COLUMN IF NOT EXISTS "order_id" text,
  ADD COLUMN IF NOT EXISTS "http_status" integer;

-- 4. Provisioning jobs strict environment isolation + live installation tracking
ALTER TABLE "provisioning_jobs"
  ADD COLUMN IF NOT EXISTS "environment" text NOT NULL DEFAULT 'production',
  ADD COLUMN IF NOT EXISTS "selected_node_id" integer,
  ADD COLUMN IF NOT EXISTS "selected_allocation_id" integer,
  ADD COLUMN IF NOT EXISTS "pterodactyl_user_id" integer,
  ADD COLUMN IF NOT EXISTS "install_status" text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS "max_attempts" integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS "next_retry_at" timestamptz;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pj_env_check') THEN
    ALTER TABLE "provisioning_jobs" ADD CONSTRAINT "pj_env_check"
      CHECK ("environment" IN ('sandbox', 'production'));
  END IF;
END $$;

-- 5. Automatic Pterodactyl infrastructure discovery caches
CREATE TABLE IF NOT EXISTS "pterodactyl_locations_cache" (
  "id" integer PRIMARY KEY,
  "short" text NOT NULL,
  "long" text NOT NULL DEFAULT '',
  "node_count" integer NOT NULL DEFAULT 0,
  "synced_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "pterodactyl_nodes_cache" (
  "id" integer PRIMARY KEY,
  "name" text NOT NULL,
  "location_id" integer NOT NULL,
  "fqdn" text NOT NULL DEFAULT '',
  "maintenance_mode" boolean NOT NULL DEFAULT false,
  "memory_mb" integer NOT NULL DEFAULT 0,
  "memory_overallocate_pct" integer NOT NULL DEFAULT 0,
  "effective_max_memory_mb" integer NOT NULL DEFAULT 0,
  "disk_mb" integer NOT NULL DEFAULT 0,
  "disk_overallocate_pct" integer NOT NULL DEFAULT 0,
  "effective_max_disk_mb" integer NOT NULL DEFAULT 0,
  "allocated_memory_mb" integer NOT NULL DEFAULT 0,
  "allocated_disk_mb" integer NOT NULL DEFAULT 0,
  "free_memory_mb" integer NOT NULL DEFAULT 0,
  "free_disk_mb" integer NOT NULL DEFAULT 0,
  "server_count" integer NOT NULL DEFAULT 0,
  "free_allocations" integer NOT NULL DEFAULT 0,
  "total_allocations" integer NOT NULL DEFAULT 0,
  "synced_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "pterodactyl_eggs_cache" (
  "id" integer PRIMARY KEY,
  "nest_id" integer NOT NULL,
  "nest_name" text NOT NULL,
  "name" text NOT NULL,
  "docker_image" text NOT NULL DEFAULT '',
  "docker_images_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "startup" text NOT NULL DEFAULT '',
  "synced_at" timestamptz NOT NULL DEFAULT now()
);

-- 6. Extend plan mappings for intelligent node selection & availability checks
ALTER TABLE "pterodactyl_plan_mappings"
  ADD COLUMN IF NOT EXISTS "allocation_strategy" text NOT NULL DEFAULT 'most_free_ram',
  ADD COLUMN IF NOT EXISTS "docker_images_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS "required_env_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "is_available" boolean NOT NULL DEFAULT true;

-- Default Owner-configurable invoice expiration TTL (minutes)
INSERT INTO "owner_settings" ("key", "value_json")
VALUES ('pending_invoice_ttl_minutes', '{"minutes": 10}'::jsonb)
ON CONFLICT ("key") DO NOTHING;
