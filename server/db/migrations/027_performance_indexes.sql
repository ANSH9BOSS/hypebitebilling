-- Performance Optimization Migration: Composite & Partial Indexes
-- Supports deterministic server-side pagination (sort_col, id tie-breakers)
-- and eliminates sequential scans during batched N+1 notification lookups.

CREATE INDEX IF NOT EXISTS "invoices_user_created_id_idx"
  ON "invoices" ("user_id", "created_at" DESC, "id" DESC);

CREATE INDEX IF NOT EXISTS "invoices_status_created_id_idx"
  ON "invoices" ("status", "created_at" DESC, "id" DESC);

CREATE INDEX IF NOT EXISTS "invoices_created_id_idx"
  ON "invoices" ("created_at" DESC, "id" DESC);

CREATE INDEX IF NOT EXISTS "notification_jobs_billing_invoice_idx"
  ON "notification_jobs" (("payload"->>'invoiceId'))
  WHERE "domain" = 'billing' AND "event_type" = 'billing.invoice_created';

CREATE INDEX IF NOT EXISTS "services_user_created_id_idx"
  ON "services" ("user_id", "created_at" DESC, "id" DESC);

CREATE INDEX IF NOT EXISTS "services_status_created_id_idx"
  ON "services" ("status", "created_at" DESC, "id" DESC);

CREATE INDEX IF NOT EXISTS "security_audit_logs_created_id_idx"
  ON "security_audit_logs" ("created_at" DESC, "id" DESC);

CREATE INDEX IF NOT EXISTS "support_tickets_user_reply_id_idx"
  ON "support_tickets" ("user_id", "last_reply_at" DESC, "id" DESC);

CREATE INDEX IF NOT EXISTS "support_tickets_status_reply_id_idx"
  ON "support_tickets" ("status", "last_reply_at" DESC, "id" DESC);

CREATE INDEX IF NOT EXISTS "kb_articles_published_rank_idx"
  ON "kb_articles" ("status", "views" DESC, "updated_at" DESC, "id" ASC);

CREATE INDEX IF NOT EXISTS "kb_articles_cat_status_idx"
  ON "kb_articles" ("category_slug", "status");

CREATE INDEX IF NOT EXISTS "webhook_events_created_id_idx"
  ON "webhook_events" ("created_at" DESC, "id" DESC);

CREATE INDEX IF NOT EXISTS "payments_created_id_idx"
  ON "payments" ("created_at" DESC, "id" DESC);
