-- Idempotency for Phase C kinds (after 0091 enum values are committed).
-- Cancel: at most one row per appointment. Reschedule: at most one row per appointment+rendered body (slot).
CREATE UNIQUE INDEX IF NOT EXISTS "sms_outbox_appointment_cancelled_unique" ON "sms_outbox" USING btree ("appointment_id") WHERE appointment_id is not null and kind = 'appointment_cancelled';--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "sms_outbox_appointment_rescheduled_slot_unique" ON "sms_outbox" USING btree ("appointment_id","body") WHERE appointment_id is not null and kind = 'appointment_rescheduled';
