-- Brief B: booking confirmation SMS kind (additive only).
-- ADD VALUE must commit before any predicate uses the new label — index is 0094.
ALTER TYPE "public"."sms_kind" ADD VALUE IF NOT EXISTS 'booking_confirmation';
