-- HypeBite Hosting: Customer Dashboard (Services fields, Staff-Issued Quotes, Support Tickets, Announcements)

-- Optional lifecycle/provisioning columns on services (NULL until provisioned)
ALTER TABLE "services"
  ADD COLUMN IF NOT EXISTS "billing_cycle" text,
  ADD COLUMN IF NOT EXISTS "renewal_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "panel_url" text,
  ADD COLUMN IF NOT EXISTS "specs_json" jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Staff-issued & customer-specific quotes (separate from ephemeral checkout_quotes)
CREATE SEQUENCE IF NOT EXISTS "quote_number_seq" START WITH 1001 INCREMENT BY 1;

CREATE TABLE IF NOT EXISTS "customer_quotes" (
  "id" text PRIMARY KEY,
  "quote_number" text NOT NULL UNIQUE,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  "created_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "title" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "product_kind" text NOT NULL DEFAULT 'custom',
  "location" text NOT NULL DEFAULT 'Delhi',
  "line_items_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "subtotal_paise" integer NOT NULL,
  "taxes_paise" integer NOT NULL DEFAULT 0,
  "fees_paise" integer NOT NULL DEFAULT 0,
  "discount_paise" integer NOT NULL DEFAULT 0,
  "total_paise" integer NOT NULL,
  "currency" text NOT NULL DEFAULT 'INR',
  "status" text NOT NULL DEFAULT 'draft',
  "expires_at" timestamptz NOT NULL,
  "converted_invoice_id" text REFERENCES "invoices" ("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "customer_quotes_status_check" CHECK (
    "status" IN ('draft', 'ready_for_review', 'accepted', 'expired', 'cancelled')
  ),
  CONSTRAINT "customer_quotes_currency_check" CHECK ("currency" = 'INR'),
  CONSTRAINT "customer_quotes_location_check" CHECK ("location" IN ('Delhi', 'Mumbai', 'Noida')),
  CONSTRAINT "customer_quotes_amount_check" CHECK ("subtotal_paise" >= 0 AND "total_paise" >= 0)
);

CREATE INDEX IF NOT EXISTS "customer_quotes_user_idx" ON "customer_quotes" ("user_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "customer_quotes_status_idx" ON "customer_quotes" ("status", "expires_at");

-- Support tickets & messages (internal notes strictly hidden from customers)
CREATE SEQUENCE IF NOT EXISTS "ticket_number_seq" START WITH 1001 INCREMENT BY 1;

CREATE TABLE IF NOT EXISTS "support_tickets" (
  "id" text PRIMARY KEY,
  "ticket_number" text NOT NULL UNIQUE,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  "subject" text NOT NULL,
  "department" text NOT NULL DEFAULT 'general',
  "priority" text NOT NULL DEFAULT 'normal',
  "status" text NOT NULL DEFAULT 'open',
  "linked_service_id" text REFERENCES "services" ("id") ON DELETE SET NULL,
  "linked_invoice_id" text REFERENCES "invoices" ("id") ON DELETE SET NULL,
  "last_reply_at" timestamptz NOT NULL DEFAULT now(),
  "last_reply_by" text NOT NULL DEFAULT 'customer',
  "closed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "support_tickets_dept_check" CHECK ("department" IN ('billing', 'technical', 'sales', 'general')),
  CONSTRAINT "support_tickets_priority_check" CHECK ("priority" IN ('low', 'normal', 'high')),
  CONSTRAINT "support_tickets_status_check" CHECK (
    "status" IN ('open', 'awaiting_customer', 'awaiting_staff', 'closed')
  ),
  CONSTRAINT "support_tickets_last_reply_by_check" CHECK ("last_reply_by" IN ('customer', 'staff'))
);

CREATE INDEX IF NOT EXISTS "support_tickets_user_idx" ON "support_tickets" ("user_id", "last_reply_at" DESC);
CREATE INDEX IF NOT EXISTS "support_tickets_status_idx" ON "support_tickets" ("status", "last_reply_at" DESC);

CREATE TABLE IF NOT EXISTS "support_ticket_messages" (
  "id" text PRIMARY KEY,
  "ticket_id" text NOT NULL REFERENCES "support_tickets" ("id") ON DELETE CASCADE,
  "author_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "author_role" text NOT NULL,
  "author_name" text NOT NULL,
  "body" text NOT NULL,
  "is_internal_note" boolean NOT NULL DEFAULT false,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "support_ticket_messages_role_check" CHECK ("author_role" IN ('customer', 'staff'))
);

CREATE INDEX IF NOT EXISTS "support_ticket_messages_ticket_idx" ON "support_ticket_messages" ("ticket_id", "created_at" ASC);

-- Published HypeBite announcements
CREATE TABLE IF NOT EXISTS "announcements" (
  "id" text PRIMARY KEY,
  "slug" text NOT NULL UNIQUE,
  "title" text NOT NULL,
  "summary" text NOT NULL,
  "body" text NOT NULL,
  "category" text NOT NULL DEFAULT 'update',
  "status" text NOT NULL DEFAULT 'draft',
  "published_at" timestamptz,
  "author_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "announcements_category_check" CHECK ("category" IN ('maintenance', 'update', 'incident', 'billing')),
  CONSTRAINT "announcements_status_check" CHECK ("status" IN ('draft', 'published'))
);

CREATE INDEX IF NOT EXISTS "announcements_published_idx" ON "announcements" ("status", "published_at" DESC);
