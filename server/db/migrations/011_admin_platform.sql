-- HypeBite Admin Platform (/admin + /api/admin/*)
-- Adds internal notes, ticket saved replies, website CMS settings, media metadata, Hourly Lab settings & backup records.

CREATE TABLE IF NOT EXISTS "customer_internal_notes" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "author_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "note" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "cin_user_idx" ON "customer_internal_notes" ("user_id", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "ticket_saved_replies" (
  "id" text PRIMARY KEY,
  "title" text NOT NULL,
  "department" text NOT NULL DEFAULT 'general',
  "body" text NOT NULL,
  "created_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "website_settings" (
  "key" text PRIMARY KEY,
  "value_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "updated_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "admin_media_assets" (
  "id" text PRIMARY KEY,
  "filename" text NOT NULL,
  "storage_key" text NOT NULL UNIQUE,
  "mime_type" text NOT NULL,
  "size_bytes" integer NOT NULL,
  "alt_text" text NOT NULL DEFAULT '',
  "uploaded_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "hourly_lab_settings" (
  "id" text PRIMARY KEY DEFAULT 'default',
  "budget_rate_paise" integer NOT NULL DEFAULT 100,
  "standard_rate_paise" integer NOT NULL DEFAULT 200,
  "premium_rate_paise" integer NOT NULL DEFAULT 300,
  "min_ram_gb" integer NOT NULL DEFAULT 1,
  "max_ram_gb" integer NOT NULL DEFAULT 128,
  "min_hours" integer NOT NULL DEFAULT 1,
  "max_hours" integer NOT NULL DEFAULT 24,
  "retention_hours" integer NOT NULL DEFAULT 24,
  "updated_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

INSERT INTO "hourly_lab_settings" ("id") VALUES ('default') ON CONFLICT ("id") DO NOTHING;

INSERT INTO "website_settings" ("key", "value_json") VALUES
  ('seo', '{"title":"HypeBite Hosting — Game & Cloud Infrastructure","description":"High-performance Minecraft, Discord bot, game server, and VPS hosting in India."}'::jsonb),
  ('maintenance', '{"enabled":false,"message":"Scheduled maintenance is underway. Check status.hypebite.host for updates."}'::jsonb),
  ('social', '{"discord":"https://discord.gg/z9HHWfQ5Bm","statusUrl":"https://status.hypebite.host","supportEmail":"support@hypebite.host"}'::jsonb)
ON CONFLICT ("key") DO NOTHING;
