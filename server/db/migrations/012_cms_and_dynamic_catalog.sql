-- HypeBite Dynamic Website CMS, Announcements/Offers, Product/Category/Addon/Pricing Catalog & History

-- 1. Extend storefront_content_versions for scheduled publishing + rich hero config
ALTER TABLE "storefront_content_versions"
  ADD COLUMN IF NOT EXISTS "scheduled_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "hero_config_json" jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 2. Homepage Section Manager (drag-and-drop / reorderable, enable/disable, schedule)
CREATE TABLE IF NOT EXISTS "homepage_sections" (
  "id" text PRIMARY KEY,
  "section_key" text NOT NULL UNIQUE,
  "title" text NOT NULL,
  "enabled" boolean NOT NULL DEFAULT true,
  "sort_order" integer NOT NULL DEFAULT 0,
  "layout" text NOT NULL DEFAULT 'default',
  "content_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "artwork_url" text,
  "scheduled_at" timestamptz,
  "updated_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

INSERT INTO "homepage_sections" ("id","section_key","title","enabled","sort_order") VALUES
  ('sec-hero', 'hero', 'Hero', true, 1),
  ('sec-categories', 'categories', 'Hosting Categories', true, 2),
  ('sec-minecraft', 'minecraft', 'Minecraft Hosting', true, 3),
  ('sec-games', 'games', 'Game Hosting', true, 4),
  ('sec-bots', 'discord-bots', 'Discord Bot Hosting', true, 5),
  ('sec-vps', 'vps', 'VPS Hosting', true, 6),
  ('sec-vds', 'vds', 'VDS Hosting', true, 7),
  ('sec-hourly', 'hourly-lab', 'Hourly Testing Lab', true, 8),
  ('sec-featured', 'featured-plans', 'Featured Plans', true, 9),
  ('sec-offers', 'offers', 'Special Offers', true, 10),
  ('sec-features', 'features', 'Features', true, 11),
  ('sec-locations', 'locations', 'Locations', true, 12),
  ('sec-faq', 'faq', 'FAQ', true, 13),
  ('sec-announcements', 'announcements', 'Announcements & Offers', true, 14),
  ('sec-footer', 'footer', 'Footer', true, 15)
ON CONFLICT ("section_key") DO NOTHING;

-- 3. Extend announcements for full promotional/coupon/position/countdown support
DO $$ BEGIN
  ALTER TABLE "announcements" DROP CONSTRAINT IF EXISTS "announcements_category_check";
  ALTER TABLE "announcements" DROP CONSTRAINT IF EXISTS "announcements_status_check";
  ALTER TABLE "announcements" ADD CONSTRAINT "announcements_status_check"
    CHECK ("status" IN ('draft', 'scheduled', 'published', 'hidden', 'archived'));
END $$;

ALTER TABLE "announcements"
  ADD COLUMN IF NOT EXISTS "announcement_type" text NOT NULL DEFAULT 'general',
  ADD COLUMN IF NOT EXISTS "cover_image" text,
  ADD COLUMN IF NOT EXISTS "icon" text NOT NULL DEFAULT 'bell',
  ADD COLUMN IF NOT EXISTS "accent_color" text NOT NULL DEFAULT 'silver',
  ADD COLUMN IF NOT EXISTS "priority" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "display_positions" text[] NOT NULL DEFAULT ARRAY['homepage','dashboard']::text[],
  ADD COLUMN IF NOT EXISTS "cta_label" text,
  ADD COLUMN IF NOT EXISTS "cta_href" text,
  ADD COLUMN IF NOT EXISTS "dismissible" boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "pinned" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "starts_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "expires_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "coupon_code" text,
  ADD COLUMN IF NOT EXISTS "product_id" text,
  ADD COLUMN IF NOT EXISTS "show_countdown" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "target_audience" text NOT NULL DEFAULT 'all';

-- Add public visibility toggle on coupons so private codes are NEVER advertised publicly
ALTER TABLE "coupons"
  ADD COLUMN IF NOT EXISTS "is_public" boolean NOT NULL DEFAULT false;

-- 4. Database-backed hosting categories
CREATE TABLE IF NOT EXISTS "catalog_categories" (
  "id" text PRIMARY KEY,
  "slug" text NOT NULL UNIQUE,
  "name" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "image_url" text,
  "route_path" text NOT NULL DEFAULT '/',
  "parent_id" text REFERENCES "catalog_categories" ("id") ON DELETE SET NULL,
  "sort_order" integer NOT NULL DEFAULT 0,
  "enabled" boolean NOT NULL DEFAULT true,
  "visible" boolean NOT NULL DEFAULT true,
  "default_specs_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "default_provisioning_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

INSERT INTO "catalog_categories" ("id","slug","name","description","route_path","sort_order") VALUES
  ('cat-minecraft', 'minecraft', 'Minecraft Hosting', 'Budget, Standard, and Premium Minecraft plans across 12 planetary sizes.', '/minecraft/budget', 1),
  ('cat-hourly-lab', 'hourly-lab', 'Hourly Testing Lab', 'Flexible hourly RAM bookings from 1 to 128 GB for testing and events.', '/minecraft/testing', 2),
  ('cat-discord-bot', 'discord-bot', 'Discord Bot Hosting', 'Fixed NVMe compute plans for Discord bots and automation.', '/discord-bots', 3),
  ('cat-games', 'games', 'Game Hosting', '91 optimized plans across 15 multiplayer titles.', '/games', 4),
  ('cat-vps', 'vps', 'VPS Hosting', 'AMD Ryzen, Intel Xeon, and Intel Gold VPS inquiry plans.', '/vps', 5),
  ('cat-vds', 'vds', 'VDS Hosting', 'Dedicated resource VDS scoped via Discord.', '/#vds-hosting', 6)
ON CONFLICT ("slug") DO NOTHING;

-- 5. Extend catalog_plans for full 7-step plan editor & pricing matrix
ALTER TABLE "catalog_plans"
  ADD COLUMN IF NOT EXISTS "slug" text,
  ADD COLUMN IF NOT EXISTS "category_id" text REFERENCES "catalog_categories" ("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "subcategory" text,
  ADD COLUMN IF NOT EXISTS "short_description" text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "image_url" text,
  ADD COLUMN IF NOT EXISTS "display_order" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "badge" text,
  ADD COLUMN IF NOT EXISTS "featured" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "recommended" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "visibility" text NOT NULL DEFAULT 'public',
  ADD COLUMN IF NOT EXISTS "availability_status" text NOT NULL DEFAULT 'in_stock',
  ADD COLUMN IF NOT EXISTS "pricing_model" text NOT NULL DEFAULT 'fixed',
  ADD COLUMN IF NOT EXISTS "setup_fee_paise" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "quarterly_paise" integer,
  ADD COLUMN IF NOT EXISTS "half_yearly_paise" integer,
  ADD COLUMN IF NOT EXISTS "promo_price_paise" integer,
  ADD COLUMN IF NOT EXISTS "stock_limit" integer,
  ADD COLUMN IF NOT EXISTS "max_per_customer" integer,
  ADD COLUMN IF NOT EXISTS "swap_mb" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "io_weight" integer NOT NULL DEFAULT 500,
  ADD COLUMN IF NOT EXISTS "specs_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS "features_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "lifecycle_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS "version" integer NOT NULL DEFAULT 1;

-- 6. Product Add-ons
CREATE TABLE IF NOT EXISTS "catalog_addons" (
  "id" text PRIMARY KEY,
  "slug" text NOT NULL UNIQUE,
  "name" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "addon_type" text NOT NULL DEFAULT 'custom',
  "price_paise" integer NOT NULL DEFAULT 0,
  "billing_cycle" text NOT NULL DEFAULT 'monthly',
  "eligible_categories" text[] NOT NULL DEFAULT '{}'::text[],
  "max_qty" integer NOT NULL DEFAULT 10,
  "resource_delta_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "renewal_behavior" text NOT NULL DEFAULT 'recurring',
  "auto_provision" boolean NOT NULL DEFAULT false,
  "enabled" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

-- 7. Catalog & Website Version History (with Rollback)
CREATE TABLE IF NOT EXISTS "catalog_change_history" (
  "id" text PRIMARY KEY,
  "entity_type" text NOT NULL,
  "entity_id" text NOT NULL,
  "action" text NOT NULL,
  "actor_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "reason" text NOT NULL DEFAULT '',
  "previous_json" jsonb,
  "updated_json" jsonb,
  "affected_count" integer NOT NULL DEFAULT 1,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "cch_entity_idx" ON "catalog_change_history" ("entity_type", "created_at" DESC);
