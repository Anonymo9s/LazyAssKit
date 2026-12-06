// Test double for application lifecycle tests. This does NOT simulate PostgreSQL
// locking or prove RLS; the separate opt-in SQL check exercises real RLS.
import { randomUUID } from "node:crypto"
import { getTableColumns, getTableName, type SQL } from "drizzle-orm"
import { PgDialect, type PgColumn, type PgTable } from "drizzle-orm/pg-core"
type Row = Record<string, unknown>
const dialect = new PgDialect()
export class MemoryRelayDb {
  rows = new Map<string, Row[]>()
  statements: { tenant: string; table: string; where?: SQL }[] = []
  table(name: string) { if (!this.rows.has(name)) this.rows.set(name, []); return this.rows.get(name)! }
  async transaction<T>(tenant: string, fn: (tx: ReturnType<MemoryRelayDb["tx"]>) => Promise<T>): Promise<T> {
    const backup = structuredClone(this.rows)
    try { return await fn(this.tx(tenant)) } catch (e) { this.rows = backup; throw e }
  }
  tx(tenant: string) {
    return {
      select: (columns?: Record<string, unknown>) => new Query(this, tenant, "select", columns),
      insert: (table: unknown) => new Query(this, tenant, "insert").from(table),
      update: (table: unknown) => new Query(this, tenant, "update").from(table),
      execute: async (_sql: SQL) => { void _sql; return { rows: [] } },
    }
  }
}
class Query implements PromiseLike<Row[]> {
  private table!: PgTable
  private predicate?: SQL
  private max = Infinity
  private inserts: Row[] = []
  private changes: Row = {}
  private conflict: "nothing" | "update" | null = null
  private conflictChanges: Row = {}
  private returningColumns?: Record<string, unknown>
  constructor(private db: MemoryRelayDb, private tenant: string, private operation: "select" | "insert" | "update", private columns?: Record<string, unknown>) {}
  from(table: unknown) { this.table = table as PgTable; return this }
  where(predicate: SQL) { this.predicate = predicate; return this }
  limit(max: number) { this.max = max; return this }
  for(_mode: string, _options?: unknown) { void _mode; void _options; return this }
  orderBy(..._columns: unknown[]) { void _columns; return this }
  values(values: Row | Row[]) { this.inserts = Array.isArray(values) ? values : [values]; return this }
  set(changes: Row) { this.changes = changes; return this }
  returning(columns?: Record<string, unknown>) { this.returningColumns = columns; return this }
  onConflictDoNothing() { this.conflict = "nothing"; return this }
  onConflictDoUpdate(options: { set: Row }) { this.conflict = "update"; this.conflictChanges = options.set; return this }
  private matches(row: Row) {
    if (row.tenantId !== this.tenant) return false
    if (!this.predicate) return true
    const query = dialect.sqlToQuery(this.predicate), columns = getTableColumns(this.table)
    const keys = new Map(Object.entries(columns).map(([key, column]) => [column.name, key]))
    const comparisons = [...query.sql.matchAll(/"[^"]+"\."([^"]+)"\s*(is not null|is null|>=|<=|=|>|<)\s*(?:\$(\d+))?/gi)]
    if (!comparisons.length) throw new Error("unsupported mock predicate: " + query.sql)
    return comparisons.every((m) => {
      const value = row[keys.get(m[1])!], op = m[2].toLowerCase()
      if (op === "is null") return value === null || value === undefined
      if (op === "is not null") return value !== null && value !== undefined
      const supplied = query.params[Number(m[3]) - 1]
      const a = value instanceof Date ? value.toISOString() : value
      const b = supplied instanceof Date ? supplied.toISOString() : supplied
      if (op === "=") return a === b
      if (a == null || b == null) return false
      if (op === ">") return a > b
      if (op === "<") return a < b
      if (op === ">=") return a >= b
      if (op === "<=") return a <= b
      throw new Error("unsupported mock comparison")
    })
  }
  private project(row: Row, columns?: Record<string, unknown>) {
    if (!columns) return { ...row }
    const keys = new Map(Object.entries(getTableColumns(this.table)).map(([key, column]) => [column.name, key]))
    return Object.fromEntries(Object.entries(columns).map(([key, column]) => [key, row[keys.get((column as PgColumn).name)!]]))
  }
  private execute() {
    const name = getTableName(this.table), all = this.db.table(name)
    this.db.statements.push({ tenant: this.tenant, table: name, where: this.predicate })
    if (this.operation === "select") return all.filter((r) => this.matches(r)).slice(0, this.max).map((r) => this.project(r, this.columns))
    if (this.operation === "update") return all.filter((r) => this.matches(r)).map((r) => { Object.assign(r, this.changes); return this.project(r, this.returningColumns) })
    const result: Row[] = []
    for (const input of this.inserts) {
      if (input.tenantId !== this.tenant) throw new Error("mock tenant write denied")
      const row: Row = { id: randomUUID(), active: true, status: "pending", attempts: 0, leaseUntil: null,
        createdAt: new Date(), updatedAt: new Date(), nextAttemptAt: new Date(), confirmedAt: null, revokedAt: null,
        previousSecretCipher: null, rotationUntil: null, ...input }
      const existing = all.find((r) => r.id === row.id || name === "telegram_messages" && r.tenantId === row.tenantId && r.updateId === row.updateId
        || name === "telegram_pairings" && r.tenantId === row.tenantId && r.tokenId === row.tokenId && r.revokedAt === null && row.revokedAt === null
        || name === "telegram_deliveries" && r.tenantId === row.tenantId && (r.tokenId === row.tokenId && r.kind === row.kind && r.idempotencyKey === row.idempotencyKey
          || r.kind === "reply" && row.kind === "reply" && r.messageId === row.messageId))
      if (existing) {
        if (this.conflict === "nothing") continue
        if (this.conflict === "update") { Object.assign(existing, this.conflictChanges); result.push(this.project(existing, this.returningColumns)); continue }
        throw new Error("mock unique violation")
      }
      all.push(row); result.push(this.project(row, this.returningColumns))
    }
    return result
  }
  then<TResult1 = Row[], TResult2 = never>(fulfilled?: ((value: Row[]) => TResult1 | PromiseLike<TResult1>) | null,
    rejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve().then(() => this.execute()).then(fulfilled, rejected)
  }
}
