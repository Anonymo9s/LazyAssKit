import { createHash } from "node:crypto"

export type MigrationJournalEntry = {
  idx: number
  when: number
  tag: string
}

export type MigrationLedgerRow = {
  hash: string
  createdAt: string | number | null
}

export type MigrationSource = {
  entry: MigrationJournalEntry
  sql: string
}

export type PlannedMigration = MigrationSource & {
  hash: string
}

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex")
}

/**
 * GitHub builds read migration files with LF, while a Windows `platform deploy
 * --path .` can package the same tracked file with CRLF. Drizzle hashes the
 * raw bytes, so both byte representations must identify the same SQL.
 *
 * Only line endings are normalized. Any other content change keeps a distinct
 * hash and is rejected when the journal timestamp already exists in the DB.
 */
export function compatibleMigrationHashes(sql: string) {
  const lf = sql.replace(/\r\n/g, "\n")
  const crlf = lf.replace(/\n/g, "\r\n")
  return new Set([sha256(sql), sha256(lf), sha256(crlf)])
}

/** New ledger rows always use the platform-independent LF representation. */
export function canonicalMigrationHash(sql: string) {
  return sha256(sql.replace(/\r\n/g, "\n"))
}

/**
 * Resolve every journal entry by its timestamp and an EOL-equivalent hash.
 * This deliberately does not use the greatest applied timestamp: a missing
 * older migration remains pending even if a newer row exists.
 */
export function planPendingMigrations(
  sources: MigrationSource[],
  ledgerRows: MigrationLedgerRow[],
) {
  const ledgerByTimestamp = new Map<string, MigrationLedgerRow[]>()
  for (const row of ledgerRows) {
    if (row.createdAt === null) continue
    const key = String(row.createdAt)
    const rows = ledgerByTimestamp.get(key) ?? []
    rows.push(row)
    ledgerByTimestamp.set(key, rows)
  }

  const pending: PlannedMigration[] = []
  let alreadyApplied = 0

  for (const source of [...sources].sort((a, b) => a.entry.idx - b.entry.idx)) {
    const recorded = ledgerByTimestamp.get(String(source.entry.when)) ?? []
    if (recorded.length === 0) {
      pending.push({ ...source, hash: canonicalMigrationHash(source.sql) })
      continue
    }

    const compatible = compatibleMigrationHashes(source.sql)
    const incompatible = recorded.filter((row) => !compatible.has(row.hash))
    if (incompatible.length > 0) {
      throw new Error(
        `هش مهاجرت ${source.entry.tag} با ردیف ثبت‌شده در زمان ${source.entry.when} هم‌خوان نیست`,
      )
    }

    alreadyApplied++
  }

  return { pending, alreadyApplied }
}
