/** Opt-in synthetic integration test; never loads a production connection. */
import { readFile } from "node:fs/promises"
import { randomBytes } from "node:crypto"
import pg from "pg"
import { drizzle } from "drizzle-orm/node-postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import type { Tx } from "@/db"
const state = vi.hoisted(() => ({ tx: null as Tx | null, client: null as pg.Client | null, role: "" }))
vi.mock("@/db", async () => ({ schema: await import("@/db/schema"),
  withTenant: async (tenant: string, fn: (tx: Tx) => Promise<unknown>) => {
    await state.client!.query(`SET LOCAL ROLE "${state.role}"`)
    await state.client!.query("select set_config('app.tenant_id',$1,true)", [tenant])
    return fn(state.tx!)
  } }))
vi.mock("./audit", () => ({ logAudit: vi.fn() }))
import { activePairing, queueTelegramReply, readTelegram } from "./telegram-relay-store"
import { contextFor, encryptRelay } from "./telegram-relay"

const raw = process.env.TELEGRAM_RELAY_TEST_DATABASE_URL
const enabled = Boolean(raw && process.env.TELEGRAM_RELAY_TEST_DISPOSABLE === "1")
const T = "11111111-1111-4111-8111-111111111111", TOKEN = "22222222-2222-4222-8222-222222222222"
const SECOND = "33333333-3333-4333-8333-333333333333", OWNER = "44444444-4444-4444-8444-444444444444"
const PAIR = "55555555-5555-4555-8555-555555555555", MESSAGE = "66666666-6666-4666-8666-666666666666"
const p = { tid: T, tokenId: TOKEN }
describe.skipIf(!enabled)("real PostgreSQL application token isolation (synthetic fixtures)", () => {
  beforeAll(async () => {
    const url = new URL(raw!)
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      || url.pathname !== '/vishnu_relay_test' || !url.port || url.port === '5432') throw new Error("disposable_loopback_test_database_required")
    vi.stubEnv("TELEGRAM_RELAY_ENABLED", "1"); vi.stubEnv("TELEGRAM_RELAY_TENANT_ID", T)
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "123456:" + "a".repeat(40)); vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "b".repeat(40))
    vi.stubEnv("TELEGRAM_RELAY_ENCRYPTION_KEY", Buffer.alloc(32, 9).toString("base64"))
    state.role = "vishnu_relay_test_" + randomBytes(6).toString("hex")
    state.client = new pg.Client({ connectionString: raw, connectionTimeoutMillis: 3000, statement_timeout: 5000 })
    await state.client.connect()
    const occupied = await state.client.query("select tablename from pg_tables where schemaname='public'")
    expect(occupied.rows).toHaveLength(0)
    await state.client.query("BEGIN")
    await state.client.query(`CREATE ROLE "${state.role}" NOLOGIN NOSUPERUSER NOBYPASSRLS;
      CREATE TABLE tenants(id uuid primary key);
      CREATE TABLE api_tokens(id uuid primary key, tenant_id uuid not null references tenants(id), active boolean, scope text, name text);
      CREATE TABLE users(id uuid primary key, tenant_id uuid not null references tenants(id), active boolean, is_owner boolean, role text);`)
    const migration = (await readFile(new URL("../../drizzle/0063_telegram_relay.sql", import.meta.url), "utf8"))
      .replaceAll('"lazyass_app"', `"${state.role}"`)
    for (const statement of migration.split("--> statement-breakpoint").filter((s) => s.trim())) await state.client.query(statement)
    // Match the existing runtime role; PostgreSQL FOR SHARE also needs UPDATE.
    await state.client.query(`GRANT SELECT, UPDATE ON api_tokens TO "${state.role}";
      GRANT SELECT ON users TO "${state.role}"; GRANT UPDATE(active) ON users TO "${state.role}"`)
    await state.client.query("insert into tenants values ($1)", [T])
    await state.client.query("insert into api_tokens values ($1,$3,true,'baryon','ChatGPT MCP'),($2,$3,true,'baryon','ChatGPT MCP')", [TOKEN, SECOND, T])
    await state.client.query("insert into users values ($1,$2,true,true,'management')", [OWNER, T])
    await state.client.query(`insert into telegram_pairings(id,tenant_id,token_id,approved_by,sender_id,chat_id,challenge_expires_at,confirmed_at)
      values($1,$2,$3,$4,'1234','1234',now(),now())`, [PAIR,T,TOKEN,OWNER])
    await state.client.query(`insert into telegram_messages(id,tenant_id,token_id,pairing_id,update_id,source_id,text_cipher,occurred_at,expires_at)
      values($1,$2,$3,$4,'1','1',$5,now(),now()+interval '1 day')`, [MESSAGE,T,TOKEN,PAIR,encryptRelay("Suggest a fun idea",contextFor(p,`message:${MESSAGE}`))])
    state.tx = drizzle(state.client) as unknown as Tx
  })
  afterAll(async () => {
    await state.client?.query("ROLLBACK").catch(() => {})
    await state.client?.end().catch(() => {})
    vi.unstubAllEnvs()
  })
  it("runs actual store SQL under a non-bypass RLS role and denies another token's pairing, message and reply", async () => {
    expect((await readTelegram(p,{messageId:MESSAGE})).text).toBe("Suggest a fun idea")
    const other = { tid:T,tokenId:SECOND }
    await expect(readTelegram(other,{messageId:MESSAGE})).rejects.toThrow("message_unavailable")
    await expect(queueTelegramReply(other,{messageId:MESSAGE,text:"Try a short walk",idempotencyKey:"synthetic-reply"})).rejects.toThrow("message_unavailable")
    await expect(activePairing(state.tx!,other,PAIR)).rejects.toThrow("pairing_unavailable")
    const queued = await queueTelegramReply(p,{messageId:MESSAGE,text:"Try a short walk",idempotencyKey:"synthetic-reply"})
    expect(queued.status).toBe("pending")
    await state.client!.query("RESET ROLE")
    await state.client!.query("update api_tokens set active=false where id=$1",[TOKEN])
    await expect(readTelegram(p,{messageId:MESSAGE})).rejects.toThrow("relay_access_revoked")
    await state.client!.query("RESET ROLE")
    await state.client!.query("update api_tokens set active=true where id=$1",[TOKEN])
    await state.client!.query("update users set active=false where id=$1",[OWNER])
    await expect(readTelegram(p,{messageId:MESSAGE})).rejects.toThrow("relay_access_revoked")
  })
})
