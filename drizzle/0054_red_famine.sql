CREATE TYPE "public"."recall_priority" AS ENUM('normal', 'high', 'urgent');--> statement-breakpoint
ALTER TABLE "recalls" ADD COLUMN "priority" "recall_priority" DEFAULT 'normal' NOT NULL;--> statement-breakpoint
CREATE INDEX "recalls_tenant_priority_due" ON "recalls" USING btree ("tenant_id","priority","due_date");