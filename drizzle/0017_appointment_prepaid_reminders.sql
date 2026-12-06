ALTER TABLE "appointments" ADD COLUMN "prepaid_amount" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "remind_sms" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "remind_whatsapp" boolean DEFAULT false NOT NULL;