-- ص4: POS/transfer reconcile columns on cash_day_closes (additive; nullable for legacy).
-- Prod migrate requires separate owner yes — do not auto-apply on deploy without approval.
ALTER TABLE "cash_day_closes" ADD COLUMN "pos_expected" bigint;--> statement-breakpoint
ALTER TABLE "cash_day_closes" ADD COLUMN "pos_entered" bigint;--> statement-breakpoint
ALTER TABLE "cash_day_closes" ADD COLUMN "pos_variance" bigint;--> statement-breakpoint
ALTER TABLE "cash_day_closes" ADD COLUMN "transfer_expected" bigint;--> statement-breakpoint
ALTER TABLE "cash_day_closes" ADD COLUMN "transfer_entered" bigint;--> statement-breakpoint
ALTER TABLE "cash_day_closes" ADD COLUMN "transfer_variance" bigint;--> statement-breakpoint
ALTER TABLE "cash_day_closes" ADD COLUMN "unassigned_amount" bigint;--> statement-breakpoint
ALTER TABLE "cash_day_closes" ADD COLUMN "variance_reason" text;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "cash_day_closes" TO "lazyass_app";
