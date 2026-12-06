-- Phase C: cancel / reschedule SMS kinds (additive only).
-- ADD VALUE must commit before any predicate uses the new labels — indexes are 0092.
ALTER TYPE "public"."sms_kind" ADD VALUE IF NOT EXISTS 'appointment_cancelled';--> statement-breakpoint
ALTER TYPE "public"."sms_kind" ADD VALUE IF NOT EXISTS 'appointment_rescheduled';
