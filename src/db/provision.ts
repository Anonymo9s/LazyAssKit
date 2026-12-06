// ست کردن رمز نقش runtime اپ — اجرا: npm run db:provision
// نقش در migration 0000 بدون LOGIN ساخته می‌شود تا هیچ رمزی داخل فایل‌های
// migration نباشد؛ رمز فقط از متغیر محیطی APP_DB_PASSWORD خوانده می‌شود.
import { Pool } from 'pg';

process.loadEnvFile('.env');

const ROLE = 'lazyass_app';

async function main() {
  const password = process.env.APP_DB_PASSWORD;
  if (!password) {
    throw new Error('APP_DB_PASSWORD تنظیم نشده است — رمز نقش lazyass_app را در .env قرار دهید.');
  }

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    // pg در ALTER ROLE پارامتر جایگزین نمی‌کند، پس رمز به‌صورت literal با
    // دوبرابرکردن کوتیشن تکی escape می‌شود. نام نقش ثابت است، نه ورودی کاربر.
    const literal = `'${password.replace(/'/g, "''")}'`;
    await pool.query(`ALTER ROLE ${ROLE} LOGIN PASSWORD ${literal}`);
    console.log(`رمز نقش ${ROLE} تنظیم شد.`);
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
