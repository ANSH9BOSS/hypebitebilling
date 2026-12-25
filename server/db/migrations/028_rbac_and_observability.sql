-- Enterprise RBAC + Deployment Release Tracking Migration (028)
-- Backward-compatible: preserves existing "user"."role" ('customer' | 'owner') and never auto-promotes users.

CREATE TABLE IF NOT EXISTS "rbac_roles" (
  "id" text PRIMARY KEY,
  "slug" text NOT NULL UNIQUE,
  "name" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "is_system" boolean NOT NULL DEFAULT false,
  "is_owner_equivalent" boolean NOT NULL DEFAULT false,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "rbac_permissions" (
  "key" text PRIMARY KEY,
  "category" text NOT NULL,
  "description" text NOT NULL
);

CREATE TABLE IF NOT EXISTS "rbac_role_permissions" (
  "role_id" text NOT NULL REFERENCES "rbac_roles" ("id") ON DELETE CASCADE,
  "permission_key" text NOT NULL REFERENCES "rbac_permissions" ("key") ON DELETE CASCADE,
  "granted_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("role_id", "permission_key")
);

CREATE TABLE IF NOT EXISTS "rbac_user_roles" (
  "user_id" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "role_id" text NOT NULL REFERENCES "rbac_roles" ("id") ON DELETE CASCADE,
  "assigned_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "assigned_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("user_id", "role_id")
);
CREATE INDEX IF NOT EXISTS "rbac_user_roles_role_idx" ON "rbac_user_roles" ("role_id");

CREATE TABLE IF NOT EXISTS "rbac_permission_history" (
  "id" text PRIMARY KEY,
  "actor_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "target_type" text NOT NULL CHECK ("target_type" IN ('role','user')),
  "target_id" text NOT NULL,
  "action" text NOT NULL,
  "details_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "rbac_permission_history_created_idx" ON "rbac_permission_history" ("created_at" DESC, "id" DESC);

CREATE TABLE IF NOT EXISTS "deployment_releases" (
  "id" text PRIMARY KEY,
  "version" text NOT NULL,
  "git_sha" text NOT NULL DEFAULT '',
  "environment" text NOT NULL DEFAULT 'production',
  "status" text NOT NULL CHECK ("status" IN ('deploying','healthy','failed','rolled_back')),
  "previous_version" text,
  "health_ok" boolean NOT NULL DEFAULT false,
  "deployed_by" text NOT NULL DEFAULT 'system',
  "notes" text NOT NULL DEFAULT '',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "finished_at" timestamptz
);
CREATE INDEX IF NOT EXISTS "deployment_releases_created_idx" ON "deployment_releases" ("created_at" DESC);

-- Seed 18 Granular Permissions
INSERT INTO "rbac_permissions" ("key", "category", "description") VALUES
  ('customers.manage', 'Customers', 'View, edit, suspend, and manage customer accounts'),
  ('orders.manage', 'Commerce', 'View and manage customer orders'),
  ('invoices.manage', 'Commerce', 'Create, void, and manage invoices'),
  ('wallet.adjust', 'Finance', 'Credit or debit customer wallet balances with mandatory reason'),
  ('refunds.manage', 'Finance', 'Approve and process refunds'),
  ('products.manage', 'Catalog', 'Create, edit, publish, and archive products, plans, and pricing'),
  ('coupons.manage', 'Catalog', 'Create, edit, enable, and disable promo coupons'),
  ('servers.provision', 'Infrastructure', 'Create and provision customer game/bot/VPS servers'),
  ('servers.suspend', 'Infrastructure', 'Suspend and unsuspend customer servers'),
  ('servers.terminate', 'Infrastructure', 'Permanently terminate servers (requires reauth)'),
  ('tickets.manage', 'Support', 'View, reply, assign, close, and manage support tickets'),
  ('referrals.manage', 'Growth', 'Manage referral settings, flags, and payouts'),
  ('analytics.view', 'Observability', 'View financial, customer, and P95 performance analytics'),
  ('backups.manage', 'Reliability', 'Trigger, inspect, and manage encrypted backups & DR tests'),
  ('maintenance.manage', 'Reliability', 'Toggle global maintenance mode and schedule windows'),
  ('staff.manage', 'Security', 'Manage RBAC roles, permissions, and staff assignments'),
  ('settings.manage', 'System', 'Modify platform, gateway, Discord, and SMTP settings'),
  ('audit_logs.view', 'Security', 'View immutable audit logs, traces, and security alerts')
ON CONFLICT ("key") DO UPDATE SET "category" = EXCLUDED."category", "description" = EXCLUDED."description";

-- Seed 8 Standard Roles
INSERT INTO "rbac_roles" ("id", "slug", "name", "description", "is_system", "is_owner_equivalent") VALUES
  ('role_owner', 'owner', 'Owner', 'Unrestricted full platform ownership. Last active Owner cannot be removed.', true, true),
  ('role_administrator', 'administrator', 'Administrator', 'Broad operations access across customers, commerce, support, and infrastructure.', true, false),
  ('role_manager', 'manager', 'Manager', 'Day-to-day operations, catalog, coupons, tickets, and reporting.', true, false),
  ('role_support_agent', 'support_agent', 'Support Agent', 'Support tickets, basic customer lookup, and read-only server status.', true, false),
  ('role_billing_manager', 'billing_manager', 'Billing Manager', 'Orders, invoices, refunds, wallet adjustments, and coupons.', true, false),
  ('role_infrastructure_manager', 'infrastructure_manager', 'Infrastructure Manager', 'Server provisioning, suspension, maintenance, backups, and monitoring.', true, false),
  ('role_read_only_auditor', 'read_only_auditor', 'Read-only Auditor', 'Read-only access to analytics and security audit logs.', true, false),
  ('role_customer', 'customer', 'Customer', 'Standard customer access scoped strictly to owned resources.', true, false)
ON CONFLICT ("slug") DO NOTHING;

-- Seed Role → Permission Matrix
INSERT INTO "rbac_role_permissions" ("role_id", "permission_key")
SELECT r."id", p."key" FROM "rbac_roles" r CROSS JOIN "rbac_permissions" p
WHERE r."slug" = 'owner'
ON CONFLICT DO NOTHING;

INSERT INTO "rbac_role_permissions" ("role_id", "permission_key")
SELECT 'role_administrator', unnest(ARRAY[
  'customers.manage','orders.manage','invoices.manage','wallet.adjust','refunds.manage',
  'products.manage','coupons.manage','servers.provision','servers.suspend',
  'tickets.manage','referrals.manage','analytics.view','backups.manage','maintenance.manage','audit_logs.view'
]) ON CONFLICT DO NOTHING;

INSERT INTO "rbac_role_permissions" ("role_id", "permission_key")
SELECT 'role_manager', unnest(ARRAY[
  'customers.manage','orders.manage','invoices.manage','products.manage','coupons.manage',
  'tickets.manage','referrals.manage','analytics.view'
]) ON CONFLICT DO NOTHING;

INSERT INTO "rbac_role_permissions" ("role_id", "permission_key")
SELECT 'role_support_agent', unnest(ARRAY['tickets.manage']) ON CONFLICT DO NOTHING;

INSERT INTO "rbac_role_permissions" ("role_id", "permission_key")
SELECT 'role_billing_manager', unnest(ARRAY[
  'orders.manage','invoices.manage','wallet.adjust','refunds.manage','coupons.manage','analytics.view'
]) ON CONFLICT DO NOTHING;

INSERT INTO "rbac_role_permissions" ("role_id", "permission_key")
SELECT 'role_infrastructure_manager', unnest(ARRAY[
  'servers.provision','servers.suspend','servers.terminate','backups.manage','maintenance.manage','analytics.view'
]) ON CONFLICT DO NOTHING;

INSERT INTO "rbac_role_permissions" ("role_id", "permission_key")
SELECT 'role_read_only_auditor', unnest(ARRAY['analytics.view','audit_logs.view']) ON CONFLICT DO NOTHING;

-- Auto-link existing Owner accounts to role_owner so zero legitimate access is ever lost
INSERT INTO "rbac_user_roles" ("user_id", "role_id")
SELECT "id", 'role_owner' FROM "user" WHERE "role" = 'owner'
ON CONFLICT DO NOTHING;
