-- HypeBite Hosting: Cashfree Payments Integration (Orders, Payments, Webhook Deduplication)

ALTER TABLE "invoices"
  ADD COLUMN IF NOT EXISTS "paid_at" timestamptz;

CREATE TABLE IF NOT EXISTS "payment_orders" (
  "id" text PRIMARY KEY,
  "invoice_id" text NOT NULL REFERENCES "invoices" ("id") ON DELETE RESTRICT,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  "provider" text NOT NULL DEFAULT 'cashfree',
  "environment" text NOT NULL DEFAULT 'sandbox',
  "order_id" text NOT NULL UNIQUE,
  "cf_order_id" text,
  "payment_session_id" text,
  "amount_paise" integer NOT NULL,
  "currency" text NOT NULL DEFAULT 'INR',
  "status" text NOT NULL DEFAULT 'active',
  "idempotency_key" text NOT NULL UNIQUE,
  "expires_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "payment_orders_provider_check" CHECK ("provider" IN ('cashfree')),
  CONSTRAINT "payment_orders_env_check" CHECK ("environment" IN ('sandbox', 'production')),
  CONSTRAINT "payment_orders_currency_check" CHECK ("currency" = 'INR'),
  CONSTRAINT "payment_orders_amount_check" CHECK ("amount_paise" > 0),
  CONSTRAINT "payment_orders_status_check" CHECK (
    "status" IN ('created', 'active', 'paid', 'expired', 'cancelled', 'failed')
  )
);

CREATE INDEX IF NOT EXISTS "payment_orders_invoice_idx" ON "payment_orders" ("invoice_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "payment_orders_user_idx" ON "payment_orders" ("user_id", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "payments" (
  "id" text PRIMARY KEY,
  "invoice_id" text NOT NULL REFERENCES "invoices" ("id") ON DELETE RESTRICT,
  "payment_order_id" text REFERENCES "payment_orders" ("id") ON DELETE SET NULL,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  "provider" text NOT NULL DEFAULT 'cashfree',
  "environment" text NOT NULL DEFAULT 'sandbox',
  "provider_payment_id" text NOT NULL UNIQUE,
  "amount_paise" integer NOT NULL,
  "currency" text NOT NULL DEFAULT 'INR',
  "status" text NOT NULL,
  "payment_method" text,
  "flagged_for_review" boolean NOT NULL DEFAULT false,
  "flag_reason" text,
  "raw_summary_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "paid_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "payments_currency_check" CHECK ("currency" = 'INR'),
  CONSTRAINT "payments_amount_check" CHECK ("amount_paise" >= 0),
  CONSTRAINT "payments_status_check" CHECK (
    "status" IN ('pending', 'success', 'failed', 'user_dropped', 'flagged_duplicate_paid')
  )
);

CREATE INDEX IF NOT EXISTS "payments_invoice_idx" ON "payments" ("invoice_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "payments_flagged_idx" ON "payments" ("flagged_for_review") WHERE "flagged_for_review" = true;

CREATE TABLE IF NOT EXISTS "webhook_events" (
  "id" text PRIMARY KEY,
  "provider" text NOT NULL,
  "dedup_key" text NOT NULL UNIQUE,
  "event_type" text NOT NULL,
  "signature_valid" boolean NOT NULL,
  "outcome" text NOT NULL,
  "error_message" text,
  "processed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "webhook_events_provider_idx" ON "webhook_events" ("provider", "created_at" DESC);
