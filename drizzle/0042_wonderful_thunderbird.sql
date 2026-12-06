ALTER TYPE "public"."sms_kind" ADD VALUE 'recall';--> statement-breakpoint
ALTER TABLE "sms_outbox" ADD COLUMN "recall_id" uuid;--> statement-breakpoint
ALTER TABLE "sms_outbox" ADD CONSTRAINT "sms_outbox_recall_id_recalls_id_fk" FOREIGN KEY ("recall_id") REFERENCES "public"."recalls"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sms_outbox_recall_unique" ON "sms_outbox" USING btree ("recall_id") WHERE recall_id is not null;