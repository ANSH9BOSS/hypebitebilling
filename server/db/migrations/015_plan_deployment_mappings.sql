-- Redesigned Plan Deployment Mapping System (/admin/mappings)
-- Extends pterodactyl_plan_mappings with multi-location, multi-nest, multi-egg, per-egg config,
-- resource inheritance & strategy controls, plus full revision history & rollback table.

ALTER TABLE "pterodactyl_plan_mappings"
  ADD COLUMN IF NOT EXISTS "eligible_location_slugs" text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS "allowed_nest_ids" integer[] NOT NULL DEFAULT '{}'::integer[],
  ADD COLUMN IF NOT EXISTS "allowed_egg_ids" integer[] NOT NULL DEFAULT '{}'::integer[],
  ADD COLUMN IF NOT EXISTS "egg_configs_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "swap_mb" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "io_weight" integer NOT NULL DEFAULT 500,
  ADD COLUMN IF NOT EXISTS "auto_failover" boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "min_ram_reserve_mb" integer NOT NULL DEFAULT 512,
  ADD COLUMN IF NOT EXISTS "min_disk_reserve_mb" integer NOT NULL DEFAULT 1024,
  ADD COLUMN IF NOT EXISTS "max_servers_per_node" integer,
  ADD COLUMN IF NOT EXISTS "inherit_plan_specs" boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "deployment_strategy" text NOT NULL DEFAULT 'most_free_ram',
  ADD COLUMN IF NOT EXISTS "enabled" boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "priority_order" integer[] NOT NULL DEFAULT '{}'::integer[];

CREATE TABLE IF NOT EXISTS "plan_mapping_history" (
  "id" text PRIMARY KEY,
  "mapping_id" text,
  "plan_id" text NOT NULL,
  "action" text NOT NULL,
  "previous_json" jsonb,
  "next_json" jsonb,
  "actor_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "actor_email" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "pmh_plan_created_idx" ON "plan_mapping_history" ("plan_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "pmh_mapping_created_idx" ON "plan_mapping_history" ("mapping_id", "created_at" DESC);
