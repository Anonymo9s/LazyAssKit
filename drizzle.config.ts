import { defineConfig } from 'drizzle-kit';

process.loadEnvFile('.env');

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: { url: process.env.DATABASE_URL! },
  // نقش lazyass_app در migration دستی ساخته می‌شود، نه توسط drizzle-kit
  entities: { roles: { exclude: ['lazyass_app'] } },
});
