-- HypeBite Hosting: Pterodactyl SSO, Account & Server Synchronization,
-- Link Requests, Unlinked Server Inventory Cache, and Unbilled Service State

-- 1. Allow 'unbilled' billing_status for synced/imported existing panel servers
--    (never invent fake prices, expiries, or paid/complimentary states).
ALTER TABLE "services"
  DROP CONSTRAINT IF EXISTS "services_billing_status_check";

ALTER TABLE "services"
  ADD CONSTRAINT "services_billing_status_check" CHECK (
    "billing_status" = ANY (ARRAY[
      'awaiting_payment'::text,
      'paid'::text,
      'overdue'::text,
      'grace_period'::text,
      'pending_cancellation'::text,
      'cancelled'::text,
      'expired'::text,
      'complimentary'::text,
      'unbilled'::text
    ])
  );

ALTER TABLE "services"
  ADD COLUMN IF NOT EXISTS "delivery_ready_notified_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "delivery_install_notified_at" timestamptz;

-- 2. Extend pterodactyl_accounts with UUID, sync status, verification metadata
ALTER TABLE "pterodactyl_accounts"
  ADD COLUMN IF NOT EXISTS "pterodactyl_uuid" text,
  ADD COLUMN IF NOT EXISTS "verified_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "last_synced_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "sync_status" text NOT NULL DEFAULT 'synced',
  ADD COLUMN IF NOT EXISTS "sync_error" text,
  ADD COLUMN IF NOT EXISTS "updated_at" timestamptz NOT NULL DEFAULT now();

ALTER TABLE "pterodactyl_accounts"
  DROP CONSTRAINT IF EXISTS "ptero_accounts_via_check";

ALTER TABLE "pterodactyl_accounts"
  ADD CONSTRAINT "ptero_accounts_via_check" CHECK (
    "linked_via" = ANY (ARRAY['auto_provision'::text, 'claim_verified'::text, 'owner_linked'::text, 'panel_login'::text])
  );

ALTER TABLE "pterodactyl_accounts"
  DROP CONSTRAINT IF EXISTS "ptero_accounts_sync_status_check";

ALTER TABLE "pterodactyl_accounts"
  ADD CONSTRAINT "ptero_accounts_sync_status_check" CHECK (
    "sync_status" = ANY (ARRAY['synced'::text, 'syncing'::text, 'error'::text, 'needs_review'::text])
  );

-- 3. Cached snapshot of Pterodactyl panel users & servers for Owner sync/import dashboards
CREATE TABLE IF NOT EXISTS "pterodactyl_servers_cache" (
  "pterodactyl_server_id" integer PRIMARY KEY,
  "uuid" text NOT NULL,
  "identifier" text NOT NULL,
  "external_id" text,
  "name" text NOT NULL,
  "owner_pterodactyl_user_id" integer NOT NULL,
  "owner_username" text,
  "owner_email" text,
  "owner_uuid" text,
  "owner_root_admin" boolean NOT NULL DEFAULT false,
  "node_id" integer NOT NULL,
  "node_name" text,
  "location_id" integer,
  "location_short" text,
  "nest_id" integer NOT NULL,
  "nest_name" text,
  "egg_id" integer NOT NULL,
  "egg_name" text,
  "allocation_id" integer,
  "connection_address" text,
  "memory_mb" integer NOT NULL DEFAULT 0,
  "disk_mb" integer NOT NULL DEFAULT 0,
  "cpu_percent" integer NOT NULL DEFAULT 0,
  "database_limit" integer NOT NULL DEFAULT 0,
  "backup_limit" integer NOT NULL DEFAULT 0,
  "allocation_limit" integer NOT NULL DEFAULT 0,
  "status" text,
  "suspended" boolean NOT NULL DEFAULT false,
  "installed" boolean NOT NULL DEFAULT false,
  "install_failed" boolean NOT NULL DEFAULT false,
  "synced_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "ptero_servers_cache_owner_idx" ON "pterodactyl_servers_cache" ("owner_pterodactyl_user_id");
CREATE INDEX IF NOT EXISTS "ptero_servers_cache_ident_idx" ON "pterodactyl_servers_cache" ("identifier");

-- 4. Sync run history
CREATE TABLE IF NOT EXISTS "pterodactyl_sync_runs" (
  "id" text PRIMARY KEY,
  "kind" text NOT NULL,
  "status" text NOT NULL DEFAULT 'running',
  "actor_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "target_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "accounts_checked" integer NOT NULL DEFAULT 0,
  "servers_seen" integer NOT NULL DEFAULT 0,
  "servers_updated" integer NOT NULL DEFAULT 0,
  "servers_imported" integer NOT NULL DEFAULT 0,
  "ready_notifications_sent" integer NOT NULL DEFAULT 0,
  "errors_count" integer NOT NULL DEFAULT 0,
  "summary" text,
  "details_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "started_at" timestamptz NOT NULL DEFAULT now(),
  "finished_at" timestamptz,
  CONSTRAINT "ptero_sync_runs_kind_check" CHECK ("kind" IN ('auto', 'manual', 'customer', 'link', 'import')),
  CONSTRAINT "ptero_sync_runs_status_check" CHECK ("status" IN ('running', 'completed', 'partial', 'failed'))
);

CREATE INDEX IF NOT EXISTS "ptero_sync_runs_started_idx" ON "pterodactyl_sync_runs" ("started_at" DESC);

-- 5. Customer missing-server import / link review requests
CREATE TABLE IF NOT EXISTS "pterodactyl_link_requests" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "pterodactyl_user_id" integer,
  "server_identifier" text,
  "panel_email" text,
  "notes" text NOT NULL DEFAULT '',
  "status" text NOT NULL DEFAULT 'pending',
  "review_reason" text,
  "reviewed_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "reviewed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "ptero_link_requests_status_check" CHECK ("status" IN ('pending', 'approved', 'rejected', 'resolved'))
);

CREATE INDEX IF NOT EXISTS "ptero_link_requests_status_idx" ON "pterodactyl_link_requests" ("status", "created_at" DESC);

-- 6. Pterodactyl SSO audit log (never stores raw tickets or tokens!)
CREATE TABLE IF NOT EXISTS "pterodactyl_sso_logs" (
  "id" text PRIMARY KEY,
  "user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "pterodactyl_user_id" integer,
  "service_id" text REFERENCES "services" ("id") ON DELETE SET NULL,
  "server_identifier" text,
  "event" text NOT NULL,
  "outcome" text NOT NULL,
  "reason" text,
  "ip_address" text,
  "user_agent" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "ptero_sso_logs_event_check" CHECK ("event" IN ('ticket_issued', 'ticket_denied', 'link_claimed', 'link_denied'))
);

CREATE INDEX IF NOT EXISTS "ptero_sso_logs_user_idx" ON "pterodactyl_sso_logs" ("user_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "ptero_sso_logs_created_idx" ON "pterodactyl_sso_logs" ("created_at" DESC);
