# LazyAssKit

> **Public snapshot (read-only).** This is a sanitized copy of the code of a
> private, in-production project. It contains no secrets, no deployment
> configuration, no real phone numbers, names, tenant IDs, or patient data, and
> it has no git history from the private repository. Test fixtures use
> synthetic values only. It is published as a portfolio piece, not as a
> ready-to-deploy product, and it is not accepting contributions.

LazyAssKit is a multi-tenant clinic management system (ERP) built for an
aesthetic clinic in Isfahan, Iran. The UI is Persian (right-to-left) and dates
are shown in the Jalali calendar.

It was built largely by orchestrating AI coding agents (Grok and Cursor cloud
agents) under a human owner's review: briefs, executable test scenarios, PR
review and verification, rather than hand-typed code.

## What it does

Derived from the code in `src/` and the migrations in `drizzle/`:

- **Patients and records**: patient files, birth date in Jalali with age, custom
  fields, photos, patient-file completion locks.
- **Appointments**: booking, rescheduling and cancelling, waitlist, provider
  shift schedules, and a live visit / reception flow.
- **Services and packages**: service catalog with categories and lines
  (departments), session packages and patient packages.
- **Cash register**: payments, daily cash-day close with variance reasons, a
  shared cash ledger, late entries, and Excel ledger export.
- **Patient wallet**: deposits, balance, and wallet-based payment.
- **Contracts and settlements**: provider contracts (rent, percentage and
  profit-split rules) and period settlements between the clinic and providers.
- **Inventory**: consumables with stock lots, expiry dates and low-stock warnings.
- **SMS**: appointment reminders and booking confirmations, a provider
  abstraction, a hard send lock plus quiet hours, a transactional outbox, and
  a human approval step before agents can send. Campaigns, a marketing contact
  bank with segments, and inbound reply handling.
- **Follow-ups and reviews**: recall / follow-up desk and patient survey links.
- **Dashboards and exports**: manager dashboards, revenue and profit views,
  Excel exports.
- **Agent access (MCP)**: an MCP endpoint and scoped API tokens so AI agents
  can read data and propose writes, where writes need a signed human
  confirmation. A Telegram relay is also included (disabled unless configured).
- **Roles**: management, secretary, and provider roles, with audit logging and
  PII redaction in the audit trail.

## Tech stack

- Next.js (App Router) with React and TypeScript, Tailwind CSS and Radix UI
- PostgreSQL 16 with Drizzle ORM and SQL migrations
- Multi-tenancy enforced in the database with row-level security (RLS):
  application queries run under a restricted role with `app.tenant_id` set per
  transaction, and migrations/seed use a separate admin connection
- Zod for validation, Vitest for tests, Argon2 password hashing,
  `date-fns-jalali` for the Jalali calendar

## Running it locally

This snapshot is meant for reading. If you want to try it:

```bash
cp .env.example .env      # fill in placeholder values
docker compose up -d      # local PostgreSQL 16
npm ci
npm run db:migrate
npm run db:provision
npm run db:seed
npm run dev
```

Most tests are pure logic tests: `npm test`. Some tests need a disposable
PostgreSQL database and are skipped unless the matching `*_DB_TEST` env vars are
set.

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | development server |
| `npm test` | unit tests |
| `npm run lint` | lint |
| `npm run build` | production build |
| `npm run db:generate` | generate a migration from `schema.ts` changes |
| `npm run db:migrate` | apply migrations |
| `npm run db:provision` | set the runtime role password |
| `npm run db:seed` | tenant, service lines and an admin user |
| `npm run db:check` | prove that RLS returns no rows without a tenant |

## Notes on this snapshot

- Code comments are a mix of Persian and English, left as written.
- Hostnames, bot names, sample phone numbers and IDs in tests are placeholders.
- Deployment configuration, agent notes, internal docs, one-off data scripts
  and operational tools were removed on purpose.
