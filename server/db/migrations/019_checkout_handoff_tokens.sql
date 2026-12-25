-- Short-lived, single-use, SHA-256-hashed checkout handoff tokens for cross-domain
-- redirect from billing.hypebite.host -> approved main site hypebite.host/pay.

CREATE TABLE IF NOT EXISTS "checkout_handoff_tokens" (
  "id" text PRIMARY KEY,
  "token_hash" text NOT NULL UNIQUE,
  "invoice_id" text NOT NULL REFERENCES "invoices"("id") ON DELETE CASCADE,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "payment_order_id" text NOT NULL REFERENCES "payment_orders"("id") ON DELETE CASCADE,
  "environment" text NOT NULL CHECK ("environment" IN ('sandbox', 'production')),
  "expires_at" timestamptz NOT NULL,
  "consumed_at" timestamptz,
  "ip_hash" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "cht_invoice_idx" ON "checkout_handoff_tokens" ("invoice_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "cht_expires_idx" ON "checkout_handoff_tokens" ("expires_at");
