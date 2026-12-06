ALTER TABLE "articles" ADD COLUMN "read_seconds_total" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "api_tokens_token_hash" ON "api_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "recalls_tenant_due" ON "recalls" USING btree ("tenant_id","due_date");