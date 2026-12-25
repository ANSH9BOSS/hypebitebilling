-- Phase 3-8 Platform Modules:
-- Analytics Expenses, Enhanced Maintenance Mode, SLA Compensation,
-- Knowledge Base (12 categories + articles + voting + search logs),
-- Advanced Referrals (codes, clicks, commissions, milestones, fraud flags),
-- and PWA Push Preferences.

-- 1. Operating Expenses (for real net profit & margin analytics in integer paise)
CREATE TABLE IF NOT EXISTS "operating_expenses" (
  "id" text PRIMARY KEY,
  "category" text NOT NULL,
  "title" text NOT NULL,
  "amount_paise" bigint NOT NULL CHECK ("amount_paise" >= 0),
  "recurring" boolean NOT NULL DEFAULT false,
  "billing_cycle" text NOT NULL DEFAULT 'monthly' CHECK ("billing_cycle" IN ('one_time','weekly','monthly','yearly')),
  "incurred_at" timestamptz NOT NULL DEFAULT now(),
  "notes" text NOT NULL DEFAULT '',
  "created_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "operating_expenses_incurred_idx" ON "operating_expenses" ("incurred_at" DESC);

-- 2. Extend existing maintenance_windows + global maintenance toggle
ALTER TABLE "maintenance_windows"
  ADD COLUMN IF NOT EXISTS "scope" text NOT NULL DEFAULT 'partial',
  ADD COLUMN IF NOT EXISTS "affected_categories" text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS "estimated_completion_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "notify_before_minutes" integer NOT NULL DEFAULT 60,
  ADD COLUMN IF NOT EXISTS "reminder_sent" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "started_notified" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "completed_notified" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "updated_at" timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS "maintenance_state" (
  "id" text PRIMARY KEY DEFAULT 'default',
  "global_enabled" boolean NOT NULL DEFAULT false,
  "title" text NOT NULL DEFAULT 'Scheduled Maintenance',
  "message" text NOT NULL DEFAULT 'HypeBite is performing brief maintenance. Running servers and payment webhooks continue safely.',
  "estimated_end_at" timestamptz,
  "staff_bypass_enabled" boolean NOT NULL DEFAULT true,
  "updated_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
INSERT INTO "maintenance_state" ("id") VALUES ('default') ON CONFLICT ("id") DO NOTHING;

-- 3. SLA Settings, Downtime Events & Compensation Claims (auto-payouts OFF by default)
CREATE TABLE IF NOT EXISTS "sla_settings" (
  "id" text PRIMARY KEY DEFAULT 'default',
  "auto_payout_enabled" boolean NOT NULL DEFAULT false,
  "target_uptime_pct" numeric(6,3) NOT NULL DEFAULT 99.900,
  "tiers_json" jsonb NOT NULL DEFAULT '[
    {"minUptime":99.90,"creditPct":0,"label":"99.90% and above"},
    {"minUptime":99.00,"creditPct":5,"label":"99.00% to below 99.90%"},
    {"minUptime":98.00,"creditPct":10,"label":"98.00% to below 99.00%"},
    {"minUptime":95.00,"creditPct":20,"label":"95.00% to below 98.00%"},
    {"minUptime":0,"creditPct":30,"label":"Below 95.00%"}
  ]'::jsonb,
  "max_credit_pct" integer NOT NULL DEFAULT 30,
  "compensation_method" text NOT NULL DEFAULT 'wallet_credit' CHECK ("compensation_method" IN ('wallet_credit','service_extension')),
  "exclude_scheduled_maintenance" boolean NOT NULL DEFAULT true,
  "exclude_customer_caused" boolean NOT NULL DEFAULT true,
  "updated_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
INSERT INTO "sla_settings" ("id") VALUES ('default') ON CONFLICT ("id") DO NOTHING;

CREATE TABLE IF NOT EXISTS "sla_downtime_events" (
  "id" text PRIMARY KEY,
  "node_id" integer,
  "service_id" text REFERENCES "services" ("id") ON DELETE SET NULL,
  "cause" text NOT NULL DEFAULT 'infrastructure' CHECK ("cause" IN ('infrastructure','network','scheduled_maintenance','customer_caused')),
  "started_at" timestamptz NOT NULL,
  "ended_at" timestamptz,
  "verified" boolean NOT NULL DEFAULT false,
  "summary" text NOT NULL DEFAULT '',
  "created_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "sla_compensation_claims" (
  "id" text PRIMARY KEY,
  "service_id" text NOT NULL REFERENCES "services" ("id") ON DELETE CASCADE,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  "period_key" text NOT NULL,
  "uptime_pct" numeric(6,3) NOT NULL,
  "downtime_minutes" integer NOT NULL DEFAULT 0,
  "eligible_fee_paise" integer NOT NULL,
  "credit_pct" integer NOT NULL,
  "credit_paise" integer NOT NULL,
  "method" text NOT NULL DEFAULT 'wallet_credit',
  "status" text NOT NULL DEFAULT 'pending_approval' CHECK ("status" IN ('pending_approval','approved','paid','rejected','disputed')),
  "dispute_note" text,
  "wallet_tx_id" text,
  "reviewed_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "reviewed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("service_id", "period_key")
);

-- 4. Knowledge Base (12 categories, articles, version history, votes, search logs)
CREATE TABLE IF NOT EXISTS "kb_categories" (
  "id" text PRIMARY KEY,
  "slug" text NOT NULL UNIQUE,
  "name" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "sort_order" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "kb_articles" (
  "id" text PRIMARY KEY,
  "slug" text NOT NULL UNIQUE,
  "category_slug" text NOT NULL REFERENCES "kb_categories" ("slug") ON DELETE RESTRICT,
  "title" text NOT NULL,
  "summary" text NOT NULL DEFAULT '',
  "content_md" text NOT NULL,
  "seo_title" text,
  "seo_description" text,
  "status" text NOT NULL DEFAULT 'published' CHECK ("status" IN ('draft','published','archived')),
  "views" integer NOT NULL DEFAULT 0,
  "helpful_yes" integer NOT NULL DEFAULT 0,
  "helpful_no" integer NOT NULL DEFAULT 0,
  "version" integer NOT NULL DEFAULT 1,
  "author_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "published_at" timestamptz DEFAULT now(),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "kb_articles_cat_idx" ON "kb_articles" ("category_slug", "status");

CREATE TABLE IF NOT EXISTS "kb_article_versions" (
  "id" text PRIMARY KEY,
  "article_id" text NOT NULL REFERENCES "kb_articles" ("id") ON DELETE CASCADE,
  "version" integer NOT NULL,
  "title" text NOT NULL,
  "content_md" text NOT NULL,
  "edited_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "kb_search_logs" (
  "id" text PRIMARY KEY,
  "query" text NOT NULL,
  "results_count" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

-- 5. Advanced Referral & Affiliate System (rewards DISABLED by default until Owner approves)
CREATE TABLE IF NOT EXISTS "referral_settings" (
  "id" text PRIMARY KEY DEFAULT 'default',
  "enabled" boolean NOT NULL DEFAULT false,
  "rewards_approved" boolean NOT NULL DEFAULT false,
  "commission_pct" integer NOT NULL DEFAULT 10,
  "fixed_reward_paise" integer NOT NULL DEFAULT 0,
  "referred_discount_pct" integer NOT NULL DEFAULT 5,
  "min_purchase_paise" integer NOT NULL DEFAULT 10000,
  "max_commission_paise" integer NOT NULL DEFAULT 500000,
  "hold_days" integer NOT NULL DEFAULT 7,
  "attribution_days" integer NOT NULL DEFAULT 30,
  "recurring_enabled" boolean NOT NULL DEFAULT false,
  "withdrawals_enabled" boolean NOT NULL DEFAULT false,
  "milestones_json" jsonb NOT NULL DEFAULT '[
    {"count":5,"tier":"Bronze","bonusPaise":10000},
    {"count":10,"tier":"Silver","bonusPaise":25000},
    {"count":25,"tier":"Gold","bonusPaise":75000},
    {"count":50,"tier":"Platinum","bonusPaise":200000},
    {"count":100,"tier":"Diamond","bonusPaise":500000}
  ]'::jsonb,
  "updated_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
INSERT INTO "referral_settings" ("id") VALUES ('default') ON CONFLICT ("id") DO NOTHING;

CREATE TABLE IF NOT EXISTS "referral_codes" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL UNIQUE REFERENCES "user" ("id") ON DELETE CASCADE,
  "code" text NOT NULL UNIQUE,
  "clicks" integer NOT NULL DEFAULT 0,
  "unique_visitors" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "referral_attributions" (
  "id" text PRIMARY KEY,
  "referrer_user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "referred_user_id" text NOT NULL UNIQUE REFERENCES "user" ("id") ON DELETE CASCADE,
  "code" text NOT NULL,
  "flagged" boolean NOT NULL DEFAULT false,
  "flag_reason" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "ref_no_self" CHECK ("referrer_user_id" <> "referred_user_id")
);

CREATE TABLE IF NOT EXISTS "referral_commissions" (
  "id" text PRIMARY KEY,
  "referrer_user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  "referred_user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  "invoice_id" text NOT NULL UNIQUE REFERENCES "invoices" ("id") ON DELETE RESTRICT,
  "order_amount_paise" integer NOT NULL,
  "commission_paise" integer NOT NULL,
  "status" text NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending','approved','paid','rejected','reversed','flagged')),
  "available_at" timestamptz NOT NULL,
  "wallet_tx_id" text,
  "review_reason" text,
  "reviewed_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

-- 6. PWA Push Notification Preferences
CREATE TABLE IF NOT EXISTS "push_preferences" (
  "user_id" text PRIMARY KEY REFERENCES "user" ("id") ON DELETE CASCADE,
  "invoices" boolean NOT NULL DEFAULT true,
  "payments" boolean NOT NULL DEFAULT true,
  "services" boolean NOT NULL DEFAULT true,
  "tickets" boolean NOT NULL DEFAULT true,
  "maintenance" boolean NOT NULL DEFAULT true,
  "referrals" boolean NOT NULL DEFAULT true,
  "sla" boolean NOT NULL DEFAULT true,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
