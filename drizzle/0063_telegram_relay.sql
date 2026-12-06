CREATE TABLE "mcp_event_subscriptions" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"token_id" uuid NOT NULL,
	"pairing_id" uuid NOT NULL,
	"callback_url" text NOT NULL,
	"secret_cipher" text NOT NULL,
	"previous_secret_cipher" text,
	"rotation_until" timestamp with time zone,
	"verified_until" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mcp_event_subscriptions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "telegram_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"token_id" uuid NOT NULL,
	"pairing_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"subscription_id" text,
	"kind" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"payload_hash" text NOT NULL,
	"payload_cipher" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_until" timestamp with time zone,
	"last_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "telegram_deliveries_idempotency" UNIQUE("tenant_id","token_id","kind","idempotency_key"),
	CONSTRAINT "telegram_delivery_kind" CHECK ("telegram_deliveries"."kind" in ('event','reply')),
	CONSTRAINT "telegram_delivery_status" CHECK ("telegram_deliveries"."status" in ('pending','sending','delivered','failed','cancelled','ambiguous'))
);
--> statement-breakpoint
ALTER TABLE "telegram_deliveries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "telegram_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"token_id" uuid NOT NULL,
	"pairing_id" uuid NOT NULL,
	"update_id" text NOT NULL,
	"source_id" text NOT NULL,
	"text_cipher" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "telegram_messages_tenant_update" UNIQUE("tenant_id","update_id")
);
--> statement-breakpoint
ALTER TABLE "telegram_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "telegram_pairings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"token_id" uuid NOT NULL,
	"approved_by" uuid NOT NULL,
	"sender_id" text NOT NULL,
	"chat_id" text NOT NULL,
	"challenge_hash" text,
	"challenge_expires_at" timestamp with time zone NOT NULL,
	"confirmed_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "telegram_pairings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "mcp_event_subscriptions" ADD CONSTRAINT "mcp_event_subscriptions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_event_subscriptions" ADD CONSTRAINT "mcp_event_subscriptions_token_id_api_tokens_id_fk" FOREIGN KEY ("token_id") REFERENCES "public"."api_tokens"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_event_subscriptions" ADD CONSTRAINT "mcp_event_subscriptions_pairing_id_telegram_pairings_id_fk" FOREIGN KEY ("pairing_id") REFERENCES "public"."telegram_pairings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telegram_deliveries" ADD CONSTRAINT "telegram_deliveries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telegram_deliveries" ADD CONSTRAINT "telegram_deliveries_token_id_api_tokens_id_fk" FOREIGN KEY ("token_id") REFERENCES "public"."api_tokens"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telegram_deliveries" ADD CONSTRAINT "telegram_deliveries_pairing_id_telegram_pairings_id_fk" FOREIGN KEY ("pairing_id") REFERENCES "public"."telegram_pairings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telegram_deliveries" ADD CONSTRAINT "telegram_deliveries_message_id_telegram_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."telegram_messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telegram_deliveries" ADD CONSTRAINT "telegram_deliveries_subscription_id_mcp_event_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."mcp_event_subscriptions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telegram_messages" ADD CONSTRAINT "telegram_messages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telegram_messages" ADD CONSTRAINT "telegram_messages_token_id_api_tokens_id_fk" FOREIGN KEY ("token_id") REFERENCES "public"."api_tokens"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telegram_messages" ADD CONSTRAINT "telegram_messages_pairing_id_telegram_pairings_id_fk" FOREIGN KEY ("pairing_id") REFERENCES "public"."telegram_pairings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telegram_pairings" ADD CONSTRAINT "telegram_pairings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telegram_pairings" ADD CONSTRAINT "telegram_pairings_token_id_api_tokens_id_fk" FOREIGN KEY ("token_id") REFERENCES "public"."api_tokens"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telegram_pairings" ADD CONSTRAINT "telegram_pairings_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mcp_event_subscriptions_tenant_token" ON "mcp_event_subscriptions" USING btree ("tenant_id","token_id");--> statement-breakpoint
CREATE UNIQUE INDEX "telegram_deliveries_one_reply" ON "telegram_deliveries" USING btree ("tenant_id","message_id") WHERE kind = 'reply';--> statement-breakpoint
CREATE INDEX "telegram_deliveries_due" ON "telegram_deliveries" USING btree ("tenant_id","status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "telegram_messages_tenant_expiry" ON "telegram_messages" USING btree ("tenant_id","expires_at");--> statement-breakpoint
CREATE INDEX "telegram_pairings_tenant_token" ON "telegram_pairings" USING btree ("tenant_id","token_id");--> statement-breakpoint
CREATE UNIQUE INDEX "telegram_pairings_live_token" ON "telegram_pairings" USING btree ("tenant_id","token_id") WHERE revoked_at is null;--> statement-breakpoint
CREATE POLICY "mcp_event_subscriptions_tenant" ON "mcp_event_subscriptions" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
CREATE POLICY "telegram_deliveries_tenant" ON "telegram_deliveries" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
CREATE POLICY "telegram_messages_tenant" ON "telegram_messages" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
CREATE POLICY "telegram_pairings_tenant" ON "telegram_pairings" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);
--> statement-breakpoint
-- Drizzle generates ENABLE RLS. Runtime isolation also requires FORCE and grants.
ALTER TABLE "mcp_event_subscriptions" FORCE ROW LEVEL SECURITY;
ALTER TABLE "telegram_deliveries" FORCE ROW LEVEL SECURITY;
ALTER TABLE "telegram_messages" FORCE ROW LEVEL SECURITY;
ALTER TABLE "telegram_pairings" FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON "mcp_event_subscriptions", "telegram_deliveries", "telegram_messages", "telegram_pairings" TO "lazyass_app";
