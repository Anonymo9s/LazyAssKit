ALTER TABLE "patients" ALTER COLUMN "origin_line_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "patients" ADD COLUMN "origin_provider_id" uuid;--> statement-breakpoint
ALTER TABLE "providers" ADD COLUMN "code" text;--> statement-breakpoint
ALTER TABLE "patients" ADD CONSTRAINT "patients_origin_provider_id_providers_id_fk" FOREIGN KEY ("origin_provider_id") REFERENCES "public"."providers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "providers" ADD CONSTRAINT "providers_tenant_code" UNIQUE("tenant_id","code");