-- Add explicit memory_mb on pterodactyl_plan_mappings so fulfillment uses exact configured RAM limits

ALTER TABLE "pterodactyl_plan_mappings"
  ADD COLUMN IF NOT EXISTS "memory_mb" integer NOT NULL DEFAULT 2048;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ptero_mappings_memory_check') THEN
    ALTER TABLE "pterodactyl_plan_mappings"
      ADD CONSTRAINT "ptero_mappings_memory_check" CHECK ("memory_mb" >= 128);
  END IF;
END $$;
