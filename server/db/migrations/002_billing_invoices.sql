-- HypeBite Hosting Billing Invoices & Quotes Milestone

CREATE SEQUENCE IF NOT EXISTS "invoice_number_seq" START WITH 1001 INCREMENT BY 1;

CREATE TABLE IF NOT EXISTS "invoices" (
  "id" text PRIMARY KEY,
  "invoice_number" text NOT NULL UNIQUE,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  "idempotency_key" text NOT NULL,
  "status" text NOT NULL DEFAULT 'awaiting_payment',
  "status_label" text NOT NULL DEFAULT 'Awaiting payment',
  "currency" text NOT NULL DEFAULT 'INR',
  "location" text NOT NULL,
  "product_kind" text NOT NULL,
  "plan_id" text NOT NULL,
  "plan_name" text NOT NULL,
  "selection_json" jsonb NOT NULL,
  "line_items_json" jsonb NOT NULL,
  "subtotal_paise" integer NOT NULL,
  "taxes_paise" integer NOT NULL DEFAULT 0,
  "fees_paise" integer NOT NULL DEFAULT 0,
  "discount_paise" integer NOT NULL DEFAULT 0,
  "amount_due_paise" integer NOT NULL,
  "customer_email" text NOT NULL,
  "customer_name" text NOT NULL,
  "due_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "invoices_status_check" CHECK ("status" IN ('awaiting_payment', 'paid', 'cancelled', 'refunded')),
  CONSTRAINT "invoices_currency_check" CHECK ("currency" = 'INR'),
  CONSTRAINT "invoices_location_check" CHECK ("location" IN ('Delhi', 'Mumbai', 'Noida')),
  CONSTRAINT "invoices_amount_check" CHECK ("subtotal_paise" >= 0 AND "amount_due_paise" >= 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS "invoices_user_idempotency_unique"
  ON "invoices" ("user_id", "idempotency_key");

CREATE INDEX IF NOT EXISTS "invoices_user_created_idx"
  ON "invoices" ("user_id", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "invoices_status_idx"
  ON "invoices" ("status", "created_at" DESC);
