import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import { Pool } from 'pg';
import * as schema from './schema';

const appPool = new Pool({ connectionString: process.env.APP_DATABASE_URL, connectionTimeoutMillis: 5000 });

/** اتصال runtime — نقش lazyass_app، RLS اعمال می‌شود */
export const db = drizzle(appPool, { schema });

/** تراکنشی که `withTenant` به callback می‌دهد */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** هر کوئری داده مستأجر باید داخل این helper اجرا شود */
export async function withTenant<T>(
  tenantId: string,
  fn: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
    return fn(tx);
  });
}

/** فقط برای migration/seed — نقش admin، RLS را دور می‌زند. در کد اپ استفاده نشود. */
export const adminDb = drizzle(new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 }), { schema });

export { schema };
