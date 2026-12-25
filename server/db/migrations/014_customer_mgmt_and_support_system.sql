-- Module 5: Complete Account & Customer Management
-- Module 6: Advanced Real-Time Support Ticket, Departments, Templates, Automation, Ratings & In-App Notifications

-- 1. Enrich "user" & "account_invitations" with customer metadata & role support
ALTER TABLE "account_invitations"
  ADD COLUMN IF NOT EXISTS "role" text NOT NULL DEFAULT 'customer';

ALTER TABLE "user"
  ADD COLUMN IF NOT EXISTS "username" text,
  ADD COLUMN IF NOT EXISTS "customer_code" text,
  ADD COLUMN IF NOT EXISTS "force_password_reset" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "login_locked_until" timestamptz,
  ADD COLUMN IF NOT EXISTS "last_login_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "deletion_requested_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "deletion_scheduled_for" timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS "user_username_uniq_idx" ON "user" (lower("username")) WHERE "username" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "user_customer_code_uniq_idx" ON "user" ("customer_code") WHERE "customer_code" IS NOT NULL;

-- Backfill unique HB-CUS codes for existing users
CREATE SEQUENCE IF NOT EXISTS "customer_code_seq" START WITH 1001 INCREMENT BY 1;
UPDATE "user"
SET "customer_code" = 'HB-CUS-' || lpad(nextval('customer_code_seq')::text, 5, '0')
WHERE "customer_code" IS NULL;

-- 2. Granular account restrictions (separate from server suspension)
CREATE TABLE IF NOT EXISTS "account_restrictions" (
  "user_id" text PRIMARY KEY REFERENCES "user" ("id") ON DELETE CASCADE,
  "block_purchases" boolean NOT NULL DEFAULT false,
  "block_coupons" boolean NOT NULL DEFAULT false,
  "block_hourly_lab" boolean NOT NULL DEFAULT false,
  "block_upgrades" boolean NOT NULL DEFAULT false,
  "block_tickets" boolean NOT NULL DEFAULT false,
  "require_extra_verification" boolean NOT NULL DEFAULT false,
  "disable_login" boolean NOT NULL DEFAULT false,
  "require_password_reset" boolean NOT NULL DEFAULT false,
  "restrict_billing_edits" boolean NOT NULL DEFAULT false,
  "reason" text NOT NULL DEFAULT '',
  "customer_message" text NOT NULL DEFAULT '',
  "expires_at" timestamptz,
  "updated_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

-- 3. Account deletion requests & recovery window
CREATE TABLE IF NOT EXISTS "account_deletion_requests" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "status" text NOT NULL DEFAULT 'pending',
  "reason" text NOT NULL DEFAULT '',
  "admin_reason" text NOT NULL DEFAULT '',
  "dependency_snapshot_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "requested_at" timestamptz NOT NULL DEFAULT now(),
  "scheduled_for" timestamptz,
  "reviewed_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "reviewed_at" timestamptz,
  CONSTRAINT "adr_status_check" CHECK ("status" IN ('pending', 'scheduled', 'cancelled', 'completed'))
);
CREATE INDEX IF NOT EXISTS "adr_status_idx" ON "account_deletion_requests" ("status", "requested_at" DESC);

-- 4. Enrich internal customer notes (private Owner-only)
ALTER TABLE "customer_internal_notes"
  ADD COLUMN IF NOT EXISTS "category" text NOT NULL DEFAULT 'general',
  ADD COLUMN IF NOT EXISTS "pinned" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "follow_up_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "linked_ticket_id" text,
  ADD COLUMN IF NOT EXISTS "linked_invoice_id" text,
  ADD COLUMN IF NOT EXISTS "linked_service_id" text,
  ADD COLUMN IF NOT EXISTS "revisions_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "updated_at" timestamptz NOT NULL DEFAULT now();

-- 5. Support departments (dynamic without frontend rebuild)
CREATE TABLE IF NOT EXISTS "support_departments" (
  "id" text PRIMARY KEY,
  "slug" text NOT NULL UNIQUE,
  "name" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "default_priority" text NOT NULL DEFAULT 'normal',
  "enabled" boolean NOT NULL DEFAULT true,
  "allow_attachments" boolean NOT NULL DEFAULT true,
  "expected_response_minutes" integer NOT NULL DEFAULT 60,
  "auto_ack_message" text NOT NULL DEFAULT '',
  "display_order" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

INSERT INTO "support_departments" ("id","slug","name","description","default_priority","display_order") VALUES
  ('dept-general', 'general', 'General Support', 'General questions and account help', 'normal', 1),
  ('dept-minecraft', 'minecraft', 'Minecraft Hosting', 'Paper, Purpur, Forge, Fabric & lag troubleshooting', 'normal', 2),
  ('dept-discord-bot', 'discord-bot', 'Discord Bot Hosting', 'Node.js & Python bot runtime support', 'normal', 3),
  ('dept-game', 'game', 'Game Hosting', 'Rust, ARK, Valheim & other game servers', 'normal', 4),
  ('dept-vps', 'vps', 'VPS and VDS', 'Custom VPS/VDS inquiries and networking', 'normal', 5),
  ('dept-billing', 'billing', 'Billing and Payments', 'Invoices, Cashfree payments & renewals', 'normal', 6),
  ('dept-technical', 'technical', 'Technical Support', 'Console, backups, databases & SFTP', 'normal', 7),
  ('dept-security', 'security', 'Account Security', 'MFA, Discord link & suspicious activity', 'high', 8),
  ('dept-refund', 'refund', 'Refund Requests', 'Verified payment refund review', 'normal', 9),
  ('dept-abuse', 'abuse', 'Abuse Reports', 'Security and ToS abuse reports', 'high', 10),
  ('dept-partnerships', 'partnerships', 'Partnerships', 'Creator and community partnerships', 'low', 11),
  ('dept-migration', 'migration', 'Server Migration', 'Transfers between locations or hosts', 'normal', 12),
  ('dept-other', 'other', 'Other', 'Anything else not listed above', 'normal', 13)
ON CONFLICT ("slug") DO NOTHING;

-- 6. Broaden support_tickets to support all 10 statuses, 5 priorities, 13+ departments & inbox metrics
ALTER TABLE "support_tickets" DROP CONSTRAINT IF EXISTS "support_tickets_dept_check";
ALTER TABLE "support_tickets" DROP CONSTRAINT IF EXISTS "support_tickets_priority_check";
ALTER TABLE "support_tickets" DROP CONSTRAINT IF EXISTS "support_tickets_status_check";

ALTER TABLE "support_tickets"
  ADD CONSTRAINT "support_tickets_priority_check"
    CHECK ("priority" IN ('low','normal','high','urgent','critical')),
  ADD CONSTRAINT "support_tickets_status_check"
    CHECK ("status" IN ('new','open','in_progress','awaiting_owner','awaiting_staff','awaiting_customer','on_hold','escalated','resolved','closed','archived'));

ALTER TABLE "support_tickets"
  ADD COLUMN IF NOT EXISTS "assigned_owner_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "tags" text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS "pinned" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "merged_into_ticket_id" text REFERENCES "support_tickets" ("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "first_response_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "resolved_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "reopened_count" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "unread_owner" boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "unread_customer" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "preferred_channel" text NOT NULL DEFAULT 'both';

-- 7. Enrich support_ticket_messages (quotes, revisions, dedup client_msg_id, read receipts)
ALTER TABLE "support_ticket_messages"
  ADD COLUMN IF NOT EXISTS "reply_to_message_id" text REFERENCES "support_ticket_messages" ("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "client_msg_id" text,
  ADD COLUMN IF NOT EXISTS "edited_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "revisions_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "read_by_owner_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "read_by_customer_at" timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS "stm_client_msg_uniq_idx"
  ON "support_ticket_messages" ("ticket_id", "client_msg_id")
  WHERE "client_msg_id" IS NOT NULL;

-- 8. Support ticket event timeline
CREATE TABLE IF NOT EXISTS "support_ticket_events" (
  "id" text PRIMARY KEY,
  "ticket_id" text NOT NULL REFERENCES "support_tickets" ("id") ON DELETE CASCADE,
  "actor_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "actor_name" text NOT NULL DEFAULT 'System',
  "event_type" text NOT NULL,
  "detail" text NOT NULL,
  "visibility" text NOT NULL DEFAULT 'public',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "ste_vis_check" CHECK ("visibility" IN ('public', 'internal'))
);
CREATE INDEX IF NOT EXISTS "ste_ticket_idx" ON "support_ticket_events" ("ticket_id", "created_at" ASC);

-- 9. Private ticket attachments metadata
CREATE TABLE IF NOT EXISTS "support_ticket_attachments" (
  "id" text PRIMARY KEY,
  "ticket_id" text NOT NULL REFERENCES "support_tickets" ("id") ON DELETE CASCADE,
  "message_id" text REFERENCES "support_ticket_messages" ("id") ON DELETE SET NULL,
  "uploaded_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "original_name" text NOT NULL,
  "storage_key" text NOT NULL UNIQUE,
  "mime_type" text NOT NULL,
  "size_bytes" integer NOT NULL,
  "is_internal" boolean NOT NULL DEFAULT false,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "sta_ticket_idx" ON "support_ticket_attachments" ("ticket_id", "created_at" DESC);

-- 10. Customer satisfaction ratings (one per ticket resolution)
CREATE TABLE IF NOT EXISTS "support_ticket_ratings" (
  "id" text PRIMARY KEY,
  "ticket_id" text NOT NULL UNIQUE REFERENCES "support_tickets" ("id") ON DELETE CASCADE,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "rating" integer NOT NULL CHECK ("rating" BETWEEN 1 AND 5),
  "resolved" boolean NOT NULL DEFAULT true,
  "feedback" text NOT NULL DEFAULT '',
  "created_at" timestamptz NOT NULL DEFAULT now()
);

-- 11. Enrich saved replies / support templates
ALTER TABLE "ticket_saved_replies"
  ADD COLUMN IF NOT EXISTS "category" text NOT NULL DEFAULT 'general',
  ADD COLUMN IF NOT EXISTS "is_favorite" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "shortcut" text;

INSERT INTO "ticket_saved_replies" ("id","title","department","category","body","is_favorite") VALUES
  ('tpl-ack', 'Acknowledgement', 'general', 'general', 'Hi {{customer_name}}, we received ticket {{ticket_id}} and are looking into it now. We will update you shortly.', true),
  ('tpl-payment-ok', 'Payment confirmed', 'billing', 'billing', 'Hi {{customer_name}}, your payment for invoice {{invoice_number}} has been verified. View updates in your dashboard.', true),
  ('tpl-discord-link', 'Discord linking help', 'security', 'security', 'Hi {{customer_name}}, please open Account Security in your dashboard and click Link Discord to authorize your account.', false),
  ('tpl-resolved', 'Ticket resolved', 'general', 'closure', 'Hi {{customer_name}}, we have marked {{ticket_id}} as resolved. Reply within 7 days if you need anything else.', true)
ON CONFLICT ("id") DO NOTHING;

-- 12. Support automation & anti-spam settings
CREATE TABLE IF NOT EXISTS "support_automation_settings" (
  "id" text PRIMARY KEY DEFAULT 'default',
  "first_unanswered_alert_minutes" integer NOT NULL DEFAULT 30,
  "follow_up_alert_minutes" integer NOT NULL DEFAULT 120,
  "customer_inactivity_reminder_hours" integer NOT NULL DEFAULT 24,
  "auto_close_awaiting_customer_hours" integer NOT NULL DEFAULT 72,
  "reopen_window_days" integer NOT NULL DEFAULT 7,
  "round_robin_enabled" boolean NOT NULL DEFAULT true,
  "max_open_tickets_per_customer" integer NOT NULL DEFAULT 10,
  "max_messages_per_minute" integer NOT NULL DEFAULT 15,
  "max_attachment_size_mb" integer NOT NULL DEFAULT 5,
  "updated_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
INSERT INTO "support_automation_settings" ("id") VALUES ('default') ON CONFLICT ("id") DO NOTHING;

-- 13. In-app Notification Center (customer & Owner real-time alerts)
CREATE TABLE IF NOT EXISTS "in_app_notifications" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "category" text NOT NULL DEFAULT 'support',
  "title" text NOT NULL,
  "body" text NOT NULL,
  "href" text NOT NULL DEFAULT '/dashboard',
  "read_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "ian_cat_check" CHECK ("category" IN ('support','billing','security','service','announcement','maintenance','account'))
);
CREATE INDEX IF NOT EXISTS "ian_user_unread_idx" ON "in_app_notifications" ("user_id", "created_at" DESC);
