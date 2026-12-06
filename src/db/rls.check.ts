// چک RLS: npx tsx src/db/rls.check.ts
import assert from 'node:assert/strict';
import { sql } from 'drizzle-orm';

process.loadEnvFile('.env');

/** کد و متن خطا از همه لایه‌های cause (drizzle خطای pg را wrap می‌کند) */
function errInfo(e: unknown): { codes: string[]; text: string } {
  const codes: string[] = [];
  let text = '';
  let cur = e as { code?: string; message?: string; cause?: unknown } | undefined;
  for (let i = 0; cur && i < 5; i++) {
    if (cur.code) codes.push(cur.code);
    if (cur.message) text += ` ${cur.message}`;
    cur = cur.cause as typeof cur;
  }
  return { codes, text };
}

/** فقط خطای RLS قبول است — خطای اتصال یا syntax نباید چک را سبز کند */
function isRlsDenial(e: unknown): boolean {
  const { codes, text } = errInfo(e);
  return codes.includes('42501') || text.includes('row-level security');
}

/**
 * پوششِ `RLS`، نه فقط درستیِ آن.
 *
 * چکِ رفتاریِ پایین‌تر `patients` را می‌آزماید و همیشه سبز می‌ماند — حتی اگر
 * جدولِ تازه‌ای بدون `tenantPolicy` اضافه شود. این تابع سؤال را برعکس می‌پرسد:
 * **هر** جدولی که ستون `tenant_id` دارد باید هم `RLS` روشن داشته باشد، هم
 * `FORCE` (وگرنه مالکِ جدول از سیاست عبور می‌کند)، هم دست‌کم یک سیاست.
 */
async function assertRlsCoverage(adminDb: {
  execute: (q: ReturnType<typeof sql>) => Promise<{ rows: Record<string, unknown>[] }>;
}) {
  const { rows } = await adminDb.execute(sql`
    select c.relname                                        as table_name,
           c.relrowsecurity                                 as enabled,
           c.relforcerowsecurity                            as forced,
           (select count(*) from pg_policies p
             where p.schemaname = 'public' and p.tablename = c.relname) as policies
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'r'
      and exists (
        select 1 from pg_attribute a
        where a.attrelid = c.oid and a.attname = 'tenant_id' and a.attnum > 0 and not a.attisdropped
      )
      and not (c.relrowsecurity and c.relforcerowsecurity and (
        select count(*) from pg_policies p
        where p.schemaname = 'public' and p.tablename = c.relname
      ) > 0)
    order by c.relname
  `);
  assert.equal(
    rows.length,
    0,
    `every table with tenant_id needs RLS + FORCE + a policy — missing: ${rows
      .map((r) => `${r.table_name}(enabled=${r.enabled},forced=${r.forced},policies=${r.policies})`)
      .join(', ')}`,
  );
  console.log('RLS coverage OK');
}

async function main() {
  const { adminDb, db, withTenant, schema } = await import('./index');
  const { tenants, serviceLines, patients } = schema;

  // اول پوشش، بعد رفتار: جدولِ بی‌سیاست باید همین‌جا بیفتد، نه بعد از ساختِ داده
  await assertRlsCoverage(adminDb);

  const mk = async (name: string) => {
    const [t] = await adminDb.insert(tenants).values({ name }).returning();
    const [l] = await adminDb
      .insert(serviceLines)
      .values({ tenantId: t.id, code: name[0].toUpperCase(), name })
      .returning();
    await adminDb
      .insert(patients)
      .values({ tenantId: t.id, code: `${l.code}1`, originLineId: l.id, name: `${name}-p` });
    return t.id;
  };

  const a = await mk(`rlsa${Date.now()}`);
  const b = await mk(`rlsb${Date.now()}`);

  try {
    // با tenant ست‌شده: فقط ردیف‌های همان مستأجر
    const seen = await withTenant(a, (tx) => tx.select().from(patients));
    assert.equal(seen.length, 1, 'tenant A must see exactly its own patient');
    assert.equal(seen[0].tenantId, a);

    // بدون set_config: باید با خطای current_setting/RLS بیفتد، نه خطای دیگر
    const bare = await db
      .select()
      .from(patients)
      .then(
        (rows) => ({ ok: rows.length === 0, why: `rows=${rows.length}` }),
        (e) => {
          const { codes, text } = errInfo(e);
          // بدون set_config سه حالت fail-closed داریم: رد RLS (42501)،
          // پارامتر ناشناخته (42704)، یا cast رشته خالی به uuid در عبارت پالیسی (22P02)
          return {
            ok:
              isRlsDenial(e) ||
              codes.includes('42704') ||
              codes.includes('22P02') ||
              text.includes('unrecognized configuration parameter') ||
              text.includes('invalid input syntax for type uuid'),
            why: text,
          };
        },
      );
    assert.ok(bare.ok, `no tenant context must deny/leak nothing — got: ${bare.why}`);

    // نوشتن برای مستأجر دیگر باید دقیقاً با خطای RLS رد شود
    const crossWrite = await withTenant(a, (tx) =>
      tx
        .insert(patients)
        .values({ tenantId: b, code: 'X1', originLineId: seen[0].originLineId, name: 'x' }),
    ).then(
      () => 'allowed',
      (e) => (isRlsDenial(e) ? 'blocked' : `wrong-error: ${e}`),
    );
    assert.equal(crossWrite, 'blocked', 'cross-tenant insert must be blocked by RLS');

    // نقش اپ نباید بتواند tenant بسازد
    const tenantWrite = await withTenant(a, (tx) => tx.insert(tenants).values({ name: 'nope' })).then(
      () => 'allowed',
      (e) => (isRlsDenial(e) ? 'blocked' : `wrong-error: ${e}`),
    );
    assert.equal(tenantWrite, 'blocked', 'app role must not create tenants');

    console.log('RLS OK');
  } finally {
    // پاکسازی حتی وقتی assert شکست
    await adminDb.execute(sql`delete from patients where tenant_id in (${a}, ${b})`);
    await adminDb.execute(sql`delete from service_lines where tenant_id in (${a}, ${b})`);
    await adminDb.execute(sql`delete from tenants where id in (${a}, ${b})`);
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
