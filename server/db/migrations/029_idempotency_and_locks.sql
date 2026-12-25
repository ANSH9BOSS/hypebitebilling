-- Durable Idempotency Keys & Distributed Scheduling Locks (029)
-- Safe for multi-instance horizontal scaling across multiple API/worker nodes.

CREATE TABLE IF NOT EXISTS "idempotency_keys" (
  "principal_id" text NOT NULL,
  "operation" text NOT NULL,
  "idempotency_key" text NOT NULL,
  "request_hash" text NOT NULL,
  "status" text NOT NULL DEFAULT 'processing' CHECK ("status" IN ('processing','completed','uncertain','failed')),
  "response_status" integer,
  "response_json" jsonb,
  "expires_at" timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("principal_id", "operation", "idempotency_key")
);

CREATE INDEX IF NOT EXISTS "idempotency_keys_expires_idx" ON "idempotency_keys" ("expires_at");

CREATE TABLE IF NOT EXISTS "distributed_locks" (
  "lock_key" text PRIMARY KEY,
  "owner_instance" text NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "acquired_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "distributed_locks_expires_idx" ON "distributed_locks" ("expires_at");
