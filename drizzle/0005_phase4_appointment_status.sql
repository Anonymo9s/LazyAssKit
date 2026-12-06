CREATE TYPE "public"."appointment_status" AS ENUM('booked', 'confirmed', 'done', 'no_show', 'canceled');--> statement-breakpoint
ALTER TABLE "appointments" ALTER COLUMN "status" SET DEFAULT 'booked'::"public"."appointment_status";--> statement-breakpoint
ALTER TABLE "appointments" ALTER COLUMN "status" SET DATA TYPE "public"."appointment_status" USING "status"::"public"."appointment_status";--> statement-breakpoint
CREATE INDEX "appointments_tenant_starts" ON "appointments" USING btree ("tenant_id","starts_at");