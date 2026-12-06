ALTER TABLE "package_payments" ADD COLUMN "kind" text DEFAULT 'payment' NOT NULL;--> statement-breakpoint
ALTER TABLE "patient_packages" ADD COLUMN "canceled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "patient_packages" ADD COLUMN "canceled_by" uuid;--> statement-breakpoint
ALTER TABLE "patient_packages" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "patient_packages" ADD CONSTRAINT "patient_packages_canceled_by_users_id_fk" FOREIGN KEY ("canceled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_payments" ADD CONSTRAINT "package_payments_kind_valid" CHECK ("package_payments"."kind" IN ('payment', 'refund'));