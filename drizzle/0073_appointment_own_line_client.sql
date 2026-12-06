-- Own-line client booking flag (LAZ-59 / clinic-phases 06 / v2.06).
-- Additive: existing rows stay false; LINE_VISIT zero-rial services are not deleted.
ALTER TABLE "appointments" ADD COLUMN "own_line_client" boolean DEFAULT false NOT NULL;
