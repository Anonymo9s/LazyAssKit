ALTER TYPE "public"."payment_method" ADD VALUE 'cheque';--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "due_date" date;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "reference" text;