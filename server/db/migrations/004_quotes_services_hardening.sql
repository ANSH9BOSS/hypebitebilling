-- HypeBite Hosting: Hardened API Persistence (Quotes, Services, Distributed Rate Limits, Audit Request IDs)

CREATE TABLE IF NOT EXISTS "checkout_quotes" (
  "id" text PRIMARY KEY,
  "user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "quote_version" text NOT NULL,
  "product_kind" text NOT NULL,
  "plan_id" text NOT NULL,
  "service_summary" text NOT NULL,
  "location" text NOT NULL,
  "selection_json" jsonb NOT NULL,
  "line_items_json" jsonb NOT NULL,
  "subtotal_paise" integer NOT NULL,
  "taxes_paise" integer NOT NULL DEFAULT 0,
  "fees_paise" integer NOT NULL DEFAULT 0,
  "discount_paise" integer NOT NULL DEFAULT 0,
  "total_paise" integer NOT NULL,
  "currency" text NOT NULL DEFAULT 'INR',
  "expires_at" timestamptz NOT NULL,
  "consumed_invoice_id" text REFERENCES "invoices" ("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "checkout_quotes_currency_check" CHECK ("currency" = 'INR'),
  CONSTRAINT "checkout_quotes_location_check" CHECK ("location" IN ('Delhi', 'Mumbai', 'Noida')),
  CONSTRAINT "checkout_quotes_amount_check" CHECK ("subtotal_paise" >= 0 AND "total_paise" >= 0)
);

CREATE INDEX IF NOT EXISTS "checkout_quotes_user_idx" ON "checkout_quotes" ("user_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "checkout_quotes_expires_idx" ON "checkout_quotes" ("expires_at");

CREATE TABLE IF NOT EXISTS "services" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  "invoice_id" text REFERENCES "invoices" ("id") ON DELETE SET NULL,
  "product_kind" text NOT NULL,
  "plan_id" text NOT NULL,
  "service_name" text NOT NULL,
  "location" text NOT NULL,
  "status" text NOT NULL DEFAULT 'pending_payment',
  "configuration_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "services_status_check" CHECK (
    "status" IN ('pending_payment', 'provisioning', 'active', 'suspended', 'terminated')
  )
);

CREATE INDEX IF NOT EXISTS "services_user_created_idx" ON "services" ("user_id", "created_at" DESC);

-- Multi-process PostgreSQL-backed rate limiting buckets
CREATE TABLE IF NOT EXISTS "api_rate_limits" (
  "bucket_key" text PRIMARY KEY,
  "count" integer NOT NULL DEFAULT 1,
  "window_reset_at" timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS "api_rate_limits_reset_idx" ON "api_rate_limits" ("window_reset_at");

-- Add request correlation ID to audit logs
ALTER TABLE "security_audit_logs"
  ADD COLUMN IF NOT EXISTS "request_id" text;

CREATE INDEX IF NOT EXISTS "security_audit_logs_request_idx" ON "security_audit_logs" ("request_id")
  WHERE "request_id" IS NOT NULL;
