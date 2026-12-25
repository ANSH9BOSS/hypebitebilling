-- Allow 'Wallet' and any future Owner-configured locations on invoices
-- Fixes 23514 invoices_location_check failure when creating wallet deposit invoices.
ALTER TABLE "invoices"
  DROP CONSTRAINT IF EXISTS "invoices_location_check";

ALTER TABLE "invoices"
  ADD CONSTRAINT "invoices_location_check" CHECK (length(trim("location")) > 0);
