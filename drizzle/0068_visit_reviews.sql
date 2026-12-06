ALTER TYPE "public"."sms_kind" ADD VALUE IF NOT EXISTS 'survey';--> statement-breakpoint
CREATE TABLE "visit_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"appointment_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"token" text NOT NULL,
	"rating" integer,
	"comment" text,
	"submitted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "visit_reviews" ADD CONSTRAINT "visit_reviews_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_reviews" ADD CONSTRAINT "visit_reviews_appointment_id_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_reviews" ADD CONSTRAINT "visit_reviews_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "visit_reviews_token" ON "visit_reviews" USING btree ("token");--> statement-breakpoint
CREATE UNIQUE INDEX "visit_reviews_appointment" ON "visit_reviews" USING btree ("appointment_id");--> statement-breakpoint
CREATE INDEX "visit_reviews_tenant_created" ON "visit_reviews" USING btree ("tenant_id","created_at");--> statement-breakpoint
ALTER TABLE "visit_reviews" ADD CONSTRAINT "visit_reviews_rating_range" CHECK ("visit_reviews"."rating" IS NULL OR ("visit_reviews"."rating" BETWEEN 1 AND 5));--> statement-breakpoint
ALTER TABLE "visit_reviews" ADD CONSTRAINT "visit_reviews_comment_length" CHECK ("visit_reviews"."comment" IS NULL OR char_length("visit_reviews"."comment") <= 1000);--> statement-breakpoint
ALTER TABLE "visit_reviews" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "visit_reviews" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "visit_reviews_tenant" ON "visit_reviews" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "visit_reviews" TO "lazyass_app";
