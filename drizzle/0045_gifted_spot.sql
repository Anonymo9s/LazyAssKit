ALTER TYPE "public"."contract_rule_type" ADD VALUE 'rent_plus_referral_pct';--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN "rent_amount" bigint;