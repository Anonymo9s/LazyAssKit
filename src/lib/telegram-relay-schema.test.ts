import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { getTableConfig } from "drizzle-orm/pg-core"
import { getTableName } from "drizzle-orm"
import { mcpEventSubscriptions, telegramDeliveries, telegramMessages, telegramPairings } from "@/db/schema"

describe("generated relay schema and migration security", () => {
  it("gives every new tenant table RLS, forced RLS, policy and narrow runtime grants", () => {
    const migration = readFileSync(new URL("../../drizzle/0063_telegram_relay.sql", import.meta.url), "utf8")
    for (const table of [mcpEventSubscriptions, telegramDeliveries, telegramMessages, telegramPairings]) {
      const config = getTableConfig(table)
      expect(config.enableRLS).toBe(true); expect(config.policies).toHaveLength(1)
      expect(migration).toContain(`ALTER TABLE "${config.name}" FORCE ROW LEVEL SECURITY`)
      expect(migration).toContain(`CREATE POLICY "${config.name}_tenant"`)
      expect(config.columns.some((c) => c.name === "tenant_id" && c.notNull)).toBe(true)
    }
    expect(migration).toContain("GRANT SELECT, INSERT, UPDATE")
    expect(migration).not.toContain("GRANT ALL"); expect(migration).not.toContain("BYPASSRLS")
  })
  it("contains no clinical foreign keys and no bearer or plaintext-message storage columns", () => {
    for (const table of [mcpEventSubscriptions, telegramDeliveries, telegramMessages, telegramPairings]) {
      const config = getTableConfig(table), columns = config.columns.map((c) => c.name)
      expect(columns).not.toContain("bearer_token"); expect(columns).not.toContain("bot_token"); expect(columns).not.toContain("text")
      for (const fk of config.foreignKeys) {
        expect(["tenants", "users", "api_tokens", "telegram_pairings", "telegram_messages", "mcp_event_subscriptions"])
          .toContain(getTableName(fk.reference().foreignTable))
      }
    }
    expect(getTableConfig(telegramDeliveries).indexes.some((i) => i.config.name === "telegram_deliveries_one_reply")).toBe(true)
  })
})
