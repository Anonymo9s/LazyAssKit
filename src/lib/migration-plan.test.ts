import { createHash } from "node:crypto"
import { describe, expect, it } from "vitest"
import {
  canonicalMigrationHash,
  planPendingMigrations,
  type MigrationSource,
} from "./migration-plan"

const hash = (sql: string) => createHash("sha256").update(sql).digest("hex")

function source(idx: number, sql: string): MigrationSource {
  return {
    entry: { idx, when: 1_700_000_000_000 + idx, tag: `00${idx}_example` },
    sql,
  }
}

describe("migration planning", () => {
  it("accepts a stored CRLF hash for identical LF SQL", () => {
    const migration = source(49, "CREATE TABLE example (id int);\nSELECT 1;\n")
    const storedAsCrlf = migration.sql.replace(/\n/g, "\r\n")

    const plan = planPendingMigrations(
      [migration],
      [{ hash: hash(storedAsCrlf), createdAt: String(migration.entry.when) }],
    )

    expect(plan).toEqual({ pending: [], alreadyApplied: 1 })
  })

  it("accepts a stored LF hash when the packaged SQL is CRLF", () => {
    const lf = "CREATE TABLE example (id int);\nSELECT 1;\n"
    const migration = source(49, lf.replace(/\n/g, "\r\n"))

    const plan = planPendingMigrations(
      [migration],
      [{ hash: hash(lf), createdAt: migration.entry.when }],
    )

    expect(plan).toEqual({ pending: [], alreadyApplied: 1 })
  })

  it("rejects material SQL drift at an already-recorded journal timestamp", () => {
    const migration = source(49, "CREATE TABLE example (id int);\n")

    expect(() =>
      planPendingMigrations(
        [migration],
        [{ hash: hash("CREATE TABLE example (id bigint);\n"), createdAt: migration.entry.when }],
      ),
    ).toThrow(`هش مهاجرت ${migration.entry.tag}`)
  })

  it("keeps an older missing migration pending when a newer one is recorded", () => {
    const older = source(49, "SELECT 49;\n")
    const newer = source(50, "SELECT 50;\n")

    const plan = planPendingMigrations(
      [newer, older],
      [{ hash: canonicalMigrationHash(newer.sql), createdAt: newer.entry.when }],
    )

    expect(plan.alreadyApplied).toBe(1)
    expect(plan.pending.map((migration) => migration.entry.tag)).toEqual([older.entry.tag])
  })

  it("records new migrations with the canonical LF hash", () => {
    const migration = source(49, "SELECT 1;\r\nSELECT 2;\r\n")

    const plan = planPendingMigrations([migration], [])

    expect(plan.pending[0]?.hash).toBe(hash("SELECT 1;\nSELECT 2;\n"))
  })
})
