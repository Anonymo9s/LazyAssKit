-- LAZ-68 / ops cleanup: dedicated appointment status `expired` (Persian «منقضی»).
-- Numbering: redesign owns 0075–0077; this PR uses 0078 (#25=0073, #29=0074).
-- Ops-only terminal for never-closed stale appointments — NOT no_show/canceled
-- (those pollute cancel/no-show rates and trigger rebook recalls).
-- `IF NOT EXISTS` is manual (drizzle-kit does not emit it for ADD VALUE).
ALTER TYPE "public"."appointment_status" ADD VALUE IF NOT EXISTS 'expired';
