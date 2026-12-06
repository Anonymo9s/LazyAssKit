ALTER TYPE "public"."recall_kind" ADD VALUE 'rebook';--> statement-breakpoint
DROP INDEX "sms_outbox_appointment_kind_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "sms_outbox_appointment_kind_unique" ON "sms_outbox" USING btree ("appointment_id","kind") WHERE appointment_id is not null and kind = 'appointment_reminder';