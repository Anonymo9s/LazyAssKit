-- Idempotency for booking_confirmation (after 0093 enum value is committed).
-- At most one confirmation row per appointment.
CREATE UNIQUE INDEX IF NOT EXISTS "sms_outbox_booking_confirmation_unique" ON "sms_outbox" USING btree ("appointment_id") WHERE appointment_id is not null and kind = 'booking_confirmation';
