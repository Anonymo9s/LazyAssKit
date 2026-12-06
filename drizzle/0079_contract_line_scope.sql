-- LAZ-84: contract percent scope by service line (not category).
-- Additive only — nullable line_id; existing rows stay valid (treated as global
-- until cutover prep writes line-scoped replacements). Categories remain for
-- display/organization; settlement ignores them after this PR's engine change.
ALTER TABLE "contracts" ADD COLUMN "line_id" uuid;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_line_id_service_lines_id_fk"
  FOREIGN KEY ("line_id") REFERENCES "public"."service_lines"("id")
  ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contracts_tenant_line_id" ON "contracts" USING btree ("tenant_id","line_id");
