// اجرای مهاجرت‌های معلق — همان دفترداریِ `drizzle`، بدون `drizzle-kit`.
//
// چرا دوباره نوشته شد و از `drizzle-kit` استفاده نشد: `drizzle-kit` همهٔ
// فایل‌های معلق را در **یک** تراکنش می‌ریزد و `Postgres` اجازه نمی‌دهد مقداری
// که با `ALTER TYPE … ADD VALUE` در یک تراکنش اضافه شده در همان تراکنش
// استفاده شود. این مخزن دقیقاً همان الگو را دارد (`0043` مقدار `cheque` را
// می‌سازد، `0044` در `CHECK` مصرفش می‌کند). این‌جا هر فایل تراکنش خودش را
// دارد، پس مسئله ناپدید می‌شود.
//
// شکل ردیف‌های `drizzle.__drizzle_migrations` عمداً همان است (`sha256` متنِ
// فایل بعلاوهٔ `when` ژورنال) تا `drizzle-kit` بعداً این‌ها را «اعمال‌شده»
// بشناسد و دوباره نزند.
import { readFile } from "node:fs/promises"
import path from "node:path"
import { Pool } from "pg"
import {
  planPendingMigrations,
  type MigrationJournalEntry,
  type MigrationLedgerRow,
  type MigrationSource,
} from "./migration-plan"

/**
 * قفلِ مشورتی — دو نمونهٔ هم‌زمانِ برنامه نباید با هم مهاجرت بزنند.
 * امروز یک نمونه بیشتر نیست، ولی این دو خط ارزانِ بیمه‌اند و روزی که نمونه
 * دوم اضافه شود کسی یادش نمی‌ماند.
 */
const LOCK_KEY = 0x1a2ac0de

export type MigrateResult = { applied: string[]; alreadyApplied: number }

export async function runPendingMigrations(connectionString: string): Promise<MigrateResult> {
  const dir = path.join(process.cwd(), "drizzle")
  const journal = JSON.parse(await readFile(path.join(dir, "meta", "_journal.json"), "utf8")) as {
    entries: MigrationJournalEntry[]
  }
  const sources: MigrationSource[] = await Promise.all(
    journal.entries.map(async (entry) => ({
      entry,
      sql: await readFile(path.join(dir, `${entry.tag}.sql`), "utf8"),
    })),
  )

  const pool = new Pool({ connectionString, max: 1 })
  const client = await pool.connect()
  try {
    await client.query("select pg_advisory_lock($1)", [LOCK_KEY])
    await client.query("CREATE SCHEMA IF NOT EXISTS drizzle")
    await client.query(`CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (
      id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)`)

    const { rows } = await client.query<MigrationLedgerRow>(
      'select hash, created_at::text as "createdAt" from drizzle.__drizzle_migrations',
    )
    // Plan the whole journal before executing SQL. This catches a rewritten
    // applied migration before any pending migration can make partial progress.
    const plan = planPendingMigrations(sources, rows)

    const applied: string[] = []
    for (const migration of plan.pending) {
      const statements = migration.sql
        .split("--> statement-breakpoint")
        .map((s) => s.trim())
        .filter(Boolean)

      await client.query("BEGIN")
      try {
        for (const statement of statements) await client.query(statement)
        await client.query(
          "insert into drizzle.__drizzle_migrations (hash, created_at) values ($1, $2)",
          [migration.hash, migration.entry.when],
        )
        await client.query("COMMIT")
      } catch (error) {
        await client.query("ROLLBACK")
        throw new Error(
          `مهاجرت ${migration.entry.tag} شکست خورد: ${(error as Error).message}`,
        )
      }
      applied.push(migration.entry.tag)
    }
    return { applied, alreadyApplied: plan.alreadyApplied }
  } finally {
    await client.query("select pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => {})
    client.release()
    await pool.end()
  }
}
