-- HypeBite Hosting: Two-Role Owner Console, Storefront Versioning, Dynamic Catalog,
-- Locations/Availability, Coupons, Pterodactyl Mappings/Claims/Provisioning, and Renewals

-- 1. User suspension + audit log enrichment (actor, target, reason)
ALTER TABLE "user"
  ADD COLUMN IF NOT EXISTS "suspended_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "suspended_reason" text;

ALTER TABLE "security_audit_logs"
  ADD COLUMN IF NOT EXISTS "actor_user_id" text,
  ADD COLUMN IF NOT EXISTS "target_id" text,
  ADD COLUMN IF NOT EXISTS "reason" text;

CREATE INDEX IF NOT EXISTS "security_audit_logs_actor_idx" ON "security_audit_logs" ("actor_user_id", "created_at" DESC)
  WHERE "actor_user_id" IS NOT NULL;

-- 2. Storefront content versioning (draft -> published -> archived)
CREATE SEQUENCE IF NOT EXISTS "storefront_version_seq" START WITH 1 INCREMENT BY 1;

CREATE TABLE IF NOT EXISTS "storefront_content_versions" (
  "id" text PRIMARY KEY,
  "version_number" integer NOT NULL UNIQUE DEFAULT nextval('storefront_version_seq'),
  "status" text NOT NULL DEFAULT 'draft',
  "hero_headline" text NOT NULL,
  "hero_subcopy" text NOT NULL,
  "primary_cta_label" text NOT NULL,
  "primary_cta_href" text NOT NULL,
  "hero_artwork_key" text NOT NULL DEFAULT 'default',
  "homepage_banner_text" text NOT NULL DEFAULT '',
  "homepage_banner_href" text NOT NULL DEFAULT '',
  "created_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "published_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "storefront_content_status_check" CHECK ("status" IN ('draft', 'published', 'archived'))
);

CREATE INDEX IF NOT EXISTS "storefront_content_status_idx" ON "storefront_content_versions" ("status", "version_number" DESC);

-- 3. Owner-managed catalog plan overrides & new plans (stable plan_id)
CREATE TABLE IF NOT EXISTS "catalog_plans" (
  "plan_id" text PRIMARY KEY,
  "product_kind" text NOT NULL,
  "tier" text,
  "name" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "ram_gb" numeric(8,2),
  "cpu_percent" integer,
  "storage_gb" numeric(8,2),
  "backups" integer NOT NULL DEFAULT 0,
  "databases" integer NOT NULL DEFAULT 0,
  "ports" integer NOT NULL DEFAULT 1,
  "weekly_paise" integer,
  "monthly_paise" integer,
  "yearly_paise" integer,
  "hourly_rate_per_gb_paise" integer,
  "status" text NOT NULL DEFAULT 'published',
  "renewal_pricing_policy" text NOT NULL DEFAULT 'grandfather_existing',
  "updated_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "catalog_plans_status_check" CHECK ("status" IN ('draft', 'published', 'archived')),
  CONSTRAINT "catalog_plans_renewal_policy_check" CHECK (
    "renewal_pricing_policy" IN ('grandfather_existing', 'apply_next_cycle')
  )
);

-- 4. Location, product & plan sales switches (turning off blocks NEW sales only)
CREATE TABLE IF NOT EXISTS "sales_availability" (
  "id" text PRIMARY KEY,
  "scope_type" text NOT NULL,
  "scope_key" text NOT NULL,
  "location" text NOT NULL DEFAULT 'all',
  "enabled" boolean NOT NULL DEFAULT true,
  "reason" text NOT NULL DEFAULT '',
  "updated_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "sales_availability_scope_check" CHECK ("scope_type" IN ('location', 'product', 'plan')),
  CONSTRAINT "sales_availability_location_check" CHECK ("location" IN ('all', 'Delhi', 'Mumbai', 'Noida')),
  UNIQUE ("scope_type", "scope_key", "location")
);

-- 5. Coupons & atomic redemption reservations
CREATE TABLE IF NOT EXISTS "coupons" (
  "id" text PRIMARY KEY,
  "code" text NOT NULL UNIQUE,
  "discount_type" text NOT NULL,
  "discount_value" integer NOT NULL,
  "max_discount_paise" integer,
  "min_order_paise" integer NOT NULL DEFAULT 0,
  "allowed_product_kinds" text[] NOT NULL DEFAULT '{}'::text[],
  "allowed_cycles" text[] NOT NULL DEFAULT '{}'::text[],
  "apply_mode" text NOT NULL DEFAULT 'first_invoice_only',
  "global_limit" integer,
  "per_customer_limit" integer NOT NULL DEFAULT 1,
  "used_count" integer NOT NULL DEFAULT 0,
  "valid_from" timestamptz,
  "valid_until" timestamptz,
  "active" boolean NOT NULL DEFAULT true,
  "created_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "coupons_type_check" CHECK ("discount_type" IN ('fixed_inr', 'percent')),
  CONSTRAINT "coupons_apply_mode_check" CHECK ("apply_mode" IN ('first_invoice_only', 'recurring')),
  CONSTRAINT "coupons_value_check" CHECK (
    "discount_value" > 0 AND ("discount_type" <> 'percent' OR "discount_value" <= 100)
  )
);

CREATE TABLE IF NOT EXISTS "coupon_redemptions" (
  "id" text PRIMARY KEY,
  "coupon_id" text NOT NULL REFERENCES "coupons" ("id") ON DELETE RESTRICT,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  "invoice_id" text UNIQUE REFERENCES "invoices" ("id") ON DELETE SET NULL,
  "status" text NOT NULL DEFAULT 'reserved',
  "discount_paise" integer NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "coupon_redemptions_status_check" CHECK ("status" IN ('reserved', 'consumed', 'released'))
);

CREATE INDEX IF NOT EXISTS "coupon_redemptions_user_idx" ON "coupon_redemptions" ("coupon_id", "user_id", "status");

-- Extend invoices with coupon & renewal metadata (keeps existing rows intact!)
ALTER TABLE "invoices"
  ADD COLUMN IF NOT EXISTS "invoice_kind" text NOT NULL DEFAULT 'checkout',
  ADD COLUMN IF NOT EXISTS "service_id" text REFERENCES "services" ("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "billing_period_key" text,
  ADD COLUMN IF NOT EXISTS "coupon_code" text,
  ADD COLUMN IF NOT EXISTS "coupon_redemption_id" text REFERENCES "coupon_redemptions" ("id") ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "invoices_renewal_period_unique"
  ON "invoices" ("service_id", "billing_period_key")
  WHERE "billing_period_key" IS NOT NULL AND "invoice_kind" = 'renewal';

-- 6. Owner account invitations (never sets a password the owner knows)
CREATE TABLE IF NOT EXISTS "account_invitations" (
  "id" text PRIMARY KEY,
  "email" text NOT NULL,
  "name" text NOT NULL,
  "token_hash" text NOT NULL UNIQUE,
  "status" text NOT NULL DEFAULT 'pending',
  "invited_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "expires_at" timestamptz NOT NULL,
  "accepted_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "account_invitations_status_check" CHECK ("status" IN ('pending', 'accepted', 'revoked', 'expired'))
);

-- 7. Pterodactyl plan mappings, linked accounts, service claims & provisioning queue
CREATE TABLE IF NOT EXISTS "pterodactyl_plan_mappings" (
  "id" text PRIMARY KEY,
  "plan_id" text NOT NULL,
  "software_key" text NOT NULL DEFAULT 'paper',
  "nest_id" integer NOT NULL,
  "egg_id" integer NOT NULL,
  "egg_name" text NOT NULL DEFAULT '',
  "docker_image" text NOT NULL DEFAULT '',
  "startup" text NOT NULL DEFAULT '',
  "environment_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "eligible_location_ids" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "eligible_node_ids" integer[] NOT NULL DEFAULT '{}'::integer[],
  "cpu_percent" integer NOT NULL DEFAULT 100,
  "disk_mb" integer NOT NULL DEFAULT 10240,
  "backups" integer NOT NULL DEFAULT 2,
  "databases" integer NOT NULL DEFAULT 1,
  "extra_ports" integer NOT NULL DEFAULT 1,
  "allocation_mode" text NOT NULL DEFAULT 'auto_free',
  "verified" boolean NOT NULL DEFAULT false,
  "verified_at" timestamptz,
  "verified_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "ptero_mappings_alloc_check" CHECK ("allocation_mode" IN ('auto_free', 'port_range')),
  UNIQUE ("plan_id", "software_key")
);

CREATE TABLE IF NOT EXISTS "pterodactyl_accounts" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL UNIQUE REFERENCES "user" ("id") ON DELETE RESTRICT,
  "pterodactyl_user_id" integer NOT NULL UNIQUE,
  "pterodactyl_username" text NOT NULL,
  "pterodactyl_email" text NOT NULL,
  "linked_via" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "ptero_accounts_via_check" CHECK ("linked_via" IN ('auto_provision', 'claim_verified', 'owner_linked'))
);

CREATE TABLE IF NOT EXISTS "service_claims" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  "panel_email" text NOT NULL,
  "panel_server_identifier" text NOT NULL,
  "requested_plan_id" text,
  "notes" text NOT NULL DEFAULT '',
  "status" text NOT NULL DEFAULT 'pending_review',
  "review_reason" text,
  "reviewed_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "reviewed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "service_claims_status_check" CHECK ("status" IN ('pending_review', 'approved', 'rejected', 'ambiguous'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "service_claims_active_server_unique"
  ON "service_claims" (lower("panel_server_identifier"))
  WHERE "status" IN ('pending_review', 'approved');

-- Extend services table for Pterodactyl linking, grants, and renewals
ALTER TABLE "services"
  ADD COLUMN IF NOT EXISTS "external_id" text UNIQUE,
  ADD COLUMN IF NOT EXISTS "pterodactyl_server_id" integer,
  ADD COLUMN IF NOT EXISTS "pterodactyl_server_identifier" text,
  ADD COLUMN IF NOT EXISTS "pterodactyl_node_id" integer,
  ADD COLUMN IF NOT EXISTS "renewal_mode" text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS "renewal_price_paise" integer,
  ADD COLUMN IF NOT EXISTS "auto_renew_enabled" boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "grace_until" timestamptz,
  ADD COLUMN IF NOT EXISTS "is_complimentary" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "grant_reason" text,
  ADD COLUMN IF NOT EXISTS "grant_expires_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "claimed_unbilled" boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "provisioning_jobs" (
  "id" text PRIMARY KEY,
  "invoice_id" text REFERENCES "invoices" ("id") ON DELETE SET NULL,
  "service_id" text REFERENCES "services" ("id") ON DELETE SET NULL,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  "kind" text NOT NULL,
  "external_id" text NOT NULL UNIQUE,
  "plan_id" text NOT NULL,
  "location" text NOT NULL,
  "mapping_id" text REFERENCES "pterodactyl_plan_mappings" ("id") ON DELETE SET NULL,
  "status" text NOT NULL DEFAULT 'pending',
  "attempts" integer NOT NULL DEFAULT 0,
  "last_error" text,
  "grant_reason" text,
  "grant_expires_at" timestamptz,
  "pterodactyl_server_id" integer,
  "pterodactyl_server_identifier" text,
  "created_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "provisioning_jobs_kind_check" CHECK ("kind" IN ('provision', 'grant', 'suspend', 'unsuspend', 'terminate')),
  CONSTRAINT "provisioning_jobs_status_check" CHECK (
    "status" IN ('pending', 'processing', 'reconciling', 'completed', 'failed', 'needs_capacity')
  )
);

CREATE INDEX IF NOT EXISTS "provisioning_jobs_queue_idx" ON "provisioning_jobs" ("status", "created_at" ASC);

-- 8. Cashfree Subscriptions / Auto-Pay Mandates
CREATE TABLE IF NOT EXISTS "subscriptions" (
  "id" text PRIMARY KEY,
  "service_id" text NOT NULL UNIQUE REFERENCES "services" ("id") ON DELETE RESTRICT,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  "provider" text NOT NULL DEFAULT 'cashfree',
  "environment" text NOT NULL DEFAULT 'sandbox',
  "cf_subscription_id" text UNIQUE,
  "cf_plan_id" text,
  "status" text NOT NULL DEFAULT 'pending_auth',
  "amount_paise" integer NOT NULL,
  "billing_cycle" text NOT NULL,
  "next_charge_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "subscriptions_status_check" CHECK ("status" IN ('pending_auth', 'active', 'paused', 'cancelled', 'expired')),
  CONSTRAINT "subscriptions_env_check" CHECK ("environment" IN ('sandbox', 'production'))
);

-- 9. Non-secret owner platform settings (secrets stay in VPS .env!)
CREATE TABLE IF NOT EXISTS "owner_settings" (
  "key" text PRIMARY KEY,
  "value_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "updated_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
