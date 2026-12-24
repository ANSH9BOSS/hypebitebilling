-- HypeBite Hosting: Profile Settings & Discord Community Auto-Join Schema

CREATE TABLE IF NOT EXISTS "user_profiles" (
  "user_id" text PRIMARY KEY REFERENCES "user" ("id") ON DELETE CASCADE,
  "first_name" text NOT NULL DEFAULT '',
  "last_name" text NOT NULL DEFAULT '',
  "phone_country_code" text NOT NULL DEFAULT '+91',
  "phone_number" text NOT NULL DEFAULT '',
  "company_name" text NOT NULL DEFAULT '',
  "tax_id" text NOT NULL DEFAULT '',
  "address_line_1" text NOT NULL DEFAULT '',
  "address_line_2" text NOT NULL DEFAULT '',
  "city" text NOT NULL DEFAULT '',
  "state_region" text NOT NULL DEFAULT '',
  "postal_code" text NOT NULL DEFAULT '',
  "country" text NOT NULL DEFAULT 'India',
  "theme_preference" text NOT NULL DEFAULT 'obsidian',
  "language" text NOT NULL DEFAULT 'en',
  "billing_contact_preference" text NOT NULL DEFAULT 'account_email',
  "notify_product_updates" boolean NOT NULL DEFAULT true,
  "notify_support_updates" boolean NOT NULL DEFAULT true,
  "notify_marketing" boolean NOT NULL DEFAULT false,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "user_profiles_theme_check" CHECK ("theme_preference" IN ('obsidian', 'porcelain', 'system')),
  CONSTRAINT "user_profiles_billing_contact_check" CHECK ("billing_contact_preference" IN ('account_email', 'discord_and_email'))
);

-- Discord community guild membership tracking on existing discord_profiles table
ALTER TABLE "discord_profiles"
  ADD COLUMN IF NOT EXISTS "guild_membership_status" text NOT NULL DEFAULT 'unknown';
ALTER TABLE "discord_profiles"
  ADD COLUMN IF NOT EXISTS "guild_membership_checked_at" timestamptz;
ALTER TABLE "discord_profiles"
  ADD COLUMN IF NOT EXISTS "guild_membership_error" text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'discord_profiles_guild_status_check'
  ) THEN
    ALTER TABLE "discord_profiles"
      ADD CONSTRAINT "discord_profiles_guild_status_check" CHECK (
        "guild_membership_status" IN (
          'unknown', 'joined', 'already_member', 'pending_screening',
          'missing_scope', 'failed', 'banned', 'not_configured'
        )
      );
  END IF;
END $$;

-- Allow join_guild mode on oauth_states for existing linked users granting fresh guilds.join scope
ALTER TABLE "oauth_states" DROP CONSTRAINT IF EXISTS "oauth_states_mode_check";
ALTER TABLE "oauth_states"
  ADD CONSTRAINT "oauth_states_mode_check" CHECK ("mode" IN ('login', 'link', 'replace', 'join_guild'));

-- Preserve immutable billing profile snapshot on each invoice (nullable for legacy invoices)
ALTER TABLE "invoices"
  ADD COLUMN IF NOT EXISTS "billing_snapshot_json" jsonb;
