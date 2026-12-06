/**
 * T-21 phase 3: migrate legacy ص2 held deposits into wallet before enable.
 * Does not dual-write cash (till already has deposit: payment).
 *
 * Production enable MUST use `enableWalletCutoverAtomic` so migrate + tenants.config
 * flag write commit in ONE admin transaction (SET LOCAL ROLE for RLS writes).
 */
import { eq, sql } from "drizzle-orm"
import { adminDb, schema, type Tx } from "@/db"
import { HttpError } from "@/lib/api-utils"
import { depositDeterministicUuid, readDepositCustom, writeDepositCustom } from "@/lib/cash-deposit"
import { appointmentBusinessDay, type PaymentMethodName } from "@/lib/cash-ledger"
import { isWalletEnabled, sumEarmarkedTopupForAppointment, writeWalletEntry } from "@/lib/patient-wallet"
import type { SessionPayload } from "@/lib/session"

const appts = schema.appointments

export type UnmigratedHold = {
  appointmentId: string
  patientId: string
  startsAt: Date
  phase: "held" | "pending_no_show"
  heldAmount: number
  earmarked: number
  shortfall: number
  method: string | null
  prepaidAmount: number
}

/** Counts-only blocked row for dry-run / ops (no patient name/phone). */
export type CutoverBlockedRow = {
  appointmentId: string
  phase: "held" | "pending_no_show"
  heldAmount: number
  shortfall: number
  prepaidAmount: number
  reason: "shortfall" | "prepaid_dirty"
}

export type WalletCutoverReport = {
  unmigrated: UnmigratedHold[]
  unmigratedCount: number
  shortfallTotal: number
  blocking: CutoverBlockedRow[]
  blockingCount: number
}

function methodOrCash(method: string | null | undefined): PaymentMethodName {
  if (
    method === "pos" ||
    method === "cash" ||
    method === "transfer" ||
    method === "credit" ||
    method === "cheque"
  ) {
    return method
  }
  return "cash"
}

export function walletCutoverHoldKey(tenantId: string, appointmentId: string): string {
  return depositDeterministicUuid(`wallet-cutover-hold:${tenantId}:${appointmentId}`)
}

export function readWalletMigratedAt(custom: unknown): string | null {
  if (!custom || typeof custom !== "object") return null
  const deposit = (custom as Record<string, unknown>).deposit
  if (!deposit || typeof deposit !== "object") return null
  const at = (deposit as Record<string, unknown>).walletMigratedAt
  return typeof at === "string" && at.length > 0 ? at : null
}

/** Prefer wallet cancel when flag ON, or when a prior cutover left earmarks/stamp under flag OFF. */
export function shouldUseWalletDepositCancel(input: {
  walletEnabled: boolean
  custom: unknown
  earmarked: number
}): boolean {
  if (input.walletEnabled) return true
  if (input.earmarked > 0) return true
  return readWalletMigratedAt(input.custom) != null
}

async function scanOpenHolds(tx: Tx): Promise<UnmigratedHold[]> {
  const rows = await tx
    .select({
      id: appts.id,
      patientId: appts.patientId,
      startsAt: appts.startsAt,
      prepaidAmount: appts.prepaidAmount,
      custom: appts.custom,
    })
    .from(appts)

  const out: UnmigratedHold[] = []
  for (const row of rows) {
    const d = readDepositCustom(row.custom)
    if (d.phase !== "held" && d.phase !== "pending_no_show") continue
    const heldAmount = d.amount > 0 ? d.amount : row.prepaidAmount > 0 ? row.prepaidAmount : 0
    if (!(heldAmount > 0)) continue
    const earmarked = await sumEarmarkedTopupForAppointment(tx, row.id)
    out.push({
      appointmentId: row.id,
      patientId: row.patientId,
      startsAt: row.startsAt,
      phase: d.phase,
      heldAmount,
      earmarked,
      shortfall: Math.max(0, heldAmount - earmarked),
      method: d.method ?? null,
      prepaidAmount: row.prepaidAmount,
    })
  }
  return out
}

function toBlockedRows(holds: UnmigratedHold[]): CutoverBlockedRow[] {
  return holds
    .filter((h) => h.shortfall > 0 || h.prepaidAmount > 0)
    .map((h) => ({
      appointmentId: h.appointmentId,
      phase: h.phase,
      heldAmount: h.heldAmount,
      shortfall: h.shortfall,
      prepaidAmount: h.prepaidAmount,
      reason: h.shortfall > 0 ? ("shortfall" as const) : ("prepaid_dirty" as const),
    }))
}

/** Open holds still missing earmark coverage (migrate candidates). */
export async function listUnmigratedHeldDeposits(tx: Tx): Promise<UnmigratedHold[]> {
  return (await scanOpenHolds(tx)).filter((h) => h.shortfall > 0)
}

/**
 * Blocks enable: earmark shortfall OR prepaid mirror still > 0 on an open hold
 * (migrate must zero prepaid; restored prepaid under flag OFF is dirty).
 */
export async function listEnableBlockingHolds(tx: Tx): Promise<UnmigratedHold[]> {
  return (await scanOpenHolds(tx)).filter((h) => h.shortfall > 0 || h.prepaidAmount > 0)
}

export async function dryRunWalletDepositCutover(tx: Tx): Promise<WalletCutoverReport> {
  const open = await scanOpenHolds(tx)
  const unmigrated = open.filter((h) => h.shortfall > 0)
  const blocking = toBlockedRows(open)
  return {
    unmigrated,
    unmigratedCount: unmigrated.length,
    shortfallTotal: unmigrated.reduce((s, h) => s + h.shortfall, 0),
    blocking,
    blockingCount: blocking.length,
  }
}

export async function assertWalletCutoverReady(tx: Tx): Promise<void> {
  const blocking = await listEnableBlockingHolds(tx)
  if (blocking.length > 0) {
    const shortfallTotal = blocking.reduce((s, h) => s + h.shortfall, 0)
    const prepaidDirty = blocking.filter((h) => h.prepaidAmount > 0).length
    throw new HttpError(
      409,
      `کیف پول تا cutover کامل روشن نمی‌شود (${blocking.length} نوبت باز؛ کمبود earmark ${shortfallTotal}؛ prepaid مانده ${prepaidDirty}). dry-run را ببینید؛ برای prepaid دوباره پرشده --repair یا --enable-at (با ترمیم) بزنید.`,
      "wallet_cutover_incomplete",
    )
  }
}

export function assertWalletNotAlreadyEnabled(
  config: Record<string, unknown> | null | undefined,
): void {
  if (isWalletEnabled(config)) {
    const at = (config as { walletEnabledAt?: unknown }).walletEnabledAt
    throw new HttpError(
      409,
      `کیف پول از قبل روشن است (${String(at)}). دوباره enable نکنید.`,
      "wallet_already_enabled",
    )
  }
}

/**
 * Zero prepaid mirror on open holds that already have wallet earmark coverage
 * (secretary re-entered prepaid under flag OFF after a prior migrate).
 * Never migrates unmigrated deposits and never creates a wallet topup.
 */
export async function repairDirtyPrepaidMirrors(
  tx: Tx,
): Promise<{ repaired: number }> {
  // earmarked > 0 ⇒ already migrated; unmigrated holds (earmarked 0) are left alone.
  const dirty = (await scanOpenHolds(tx)).filter(
    (h) => h.earmarked > 0 && h.shortfall === 0 && h.prepaidAmount > 0,
  )
  let repaired = 0
  for (const hold of dirty) {
    const [row] = await tx
      .select({ custom: appts.custom })
      .from(appts)
      .where(eq(appts.id, hold.appointmentId))
      .limit(1)
    const previous = readDepositCustom(row?.custom)
    const base = writeDepositCustom((row?.custom as Record<string, unknown> | null) ?? {}, {
      phase: hold.phase,
      amount: hold.heldAmount,
      method: hold.method ?? previous.method ?? "cash",
      paymentId: previous.paymentId ?? null,
      decision: previous.decision ?? null,
    })
    const prevAt = readWalletMigratedAt(row?.custom)
    const stamped = {
      ...base,
      deposit: {
        ...((base.deposit as Record<string, unknown> | undefined) ?? {}),
        walletMigratedAt: prevAt ?? new Date().toISOString(),
      },
    }
    await tx
      .update(appts)
      .set({ prepaidAmount: 0, custom: stamped, updatedAt: new Date() })
      .where(eq(appts.id, hold.appointmentId))
    repaired++
  }
  return { repaired }
}

/**
 * Migrate open holds then set walletEnabledAt in the same caller transaction.
 * Prefer `enableWalletCutoverAtomic` for production (flag write included).
 */
export async function enableWalletWithCutover(
  tx: Tx,
  input: {
    tenantId: string
    config: Record<string, unknown> | null | undefined
    enabledAtIso: string
    session?: Pick<SessionPayload, "role" | "uid">
  },
): Promise<{
  config: Record<string, unknown>
  migrated: number
  skipped: number
  repaired: number
}> {
  assertWalletNotAlreadyEnabled(input.config)
  const cut = await applyWalletDepositCutover(tx, {
    tenantId: input.tenantId,
    session: input.session,
  })
  const config = await mergeWalletEnabledAt(tx, input.config, input.enabledAtIso)
  return { config, migrated: cut.migrated, skipped: cut.skipped, repaired: cut.repaired }
}

/**
 * Merge walletEnabledAt into tenant config only when cutover is clean.
 * Caller persists the returned config. Prefer `enableWalletCutoverAtomic`.
 */
export async function mergeWalletEnabledAt(
  tx: Tx,
  config: Record<string, unknown> | null | undefined,
  enabledAtIso: string,
): Promise<Record<string, unknown>> {
  const ms = Date.parse(enabledAtIso)
  if (Number.isNaN(ms) || ms > Date.now()) {
    throw new HttpError(400, "walletEnabledAt باید timestamp معتبر ≤ now باشد")
  }
  await assertWalletCutoverReady(tx)
  return { ...(config ?? {}), walletEnabledAt: new Date(ms).toISOString() }
}

export async function migrateHeldDepositToWallet(
  tx: Tx,
  input: {
    tenantId: string
    hold: UnmigratedHold
    session: Pick<SessionPayload, "role" | "uid">
  },
): Promise<{ created: boolean; prepaidAmount: number }> {
  const { hold } = input
  if (!(hold.shortfall > 0)) {
    return { created: false, prepaidAmount: 0 }
  }

  // writeWalletEntry gates on input.walletEnabled (ops cutover before tenant flag).
  const written = await writeWalletEntry(tx, {
    tenantId: input.tenantId,
    patientId: hold.patientId,
    kind: "topup",
    amount: hold.shortfall,
    appointmentId: hold.appointmentId,
    method: methodOrCash(hold.method),
    businessDay: appointmentBusinessDay(hold.startsAt),
    idempotencyKey: walletCutoverHoldKey(input.tenantId, hold.appointmentId),
    createdBy: input.session.uid,
    session: input.session,
    walletEnabled: true,
    reason: "مهاجرت بیعانهٔ ص۲ به کیف پول",
    skipCashLedger: true,
  })

  const [row] = await tx
    .select({ custom: appts.custom })
    .from(appts)
    .where(eq(appts.id, hold.appointmentId))
    .limit(1)
  const previous = readDepositCustom(row?.custom)
  const custom = writeDepositCustom((row?.custom as Record<string, unknown> | null) ?? {}, {
    phase: hold.phase,
    amount: hold.heldAmount,
    method: hold.method ?? previous.method ?? "cash",
    paymentId: previous.paymentId ?? null,
    decision: previous.decision ?? null,
  })
  const stamped = {
    ...custom,
    deposit: {
      ...((custom.deposit as Record<string, unknown> | undefined) ?? {}),
      walletMigratedAt: new Date().toISOString(),
    },
  }

  await tx
    .update(appts)
    .set({ prepaidAmount: 0, custom: stamped, updatedAt: new Date() })
    .where(eq(appts.id, hold.appointmentId))

  return { created: written.created, prepaidAmount: 0 }
}

export async function resolveCutoverActor(
  tx: Tx,
): Promise<Pick<SessionPayload, "role" | "uid">> {
  const [mgr] = await tx
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.role, "management"))
    .limit(1)
  if (!mgr) {
    throw new HttpError(409, "برای cutover کیف پول حداقل یک کاربر management لازم است")
  }
  return { role: "management", uid: mgr.id }
}

export async function applyWalletDepositCutover(
  tx: Tx,
  input: {
    tenantId: string
    session?: Pick<SessionPayload, "role" | "uid">
  },
): Promise<WalletCutoverReport & { migrated: number; skipped: number; repaired: number }> {
  const session = input.session ?? (await resolveCutoverActor(tx))
  const report = await dryRunWalletDepositCutover(tx)
  let migrated = 0
  let skipped = 0
  for (const hold of report.unmigrated) {
    const r = await migrateHeldDepositToWallet(tx, {
      tenantId: input.tenantId,
      hold,
      session,
    })
    if (r.created) migrated++
    else skipped++
  }
  const { repaired } = await repairDirtyPrepaidMirrors(tx)
  const after = await dryRunWalletDepositCutover(tx)
  return { ...after, migrated, skipped, repaired }
}

export type EnableAtomicResult = {
  config: Record<string, unknown>
  migrated: number
  skipped: number
  repaired: number
  walletEnabledAt: string
}

/**
 * ONE real DB transaction: lock tenant → re-check flag → RLS migrate/repair →
 * admin update of tenants.config.walletEnabledAt → verify.
 * `afterMigrate` is test-only — throw to prove rollback.
 */
export async function enableWalletCutoverAtomic(input: {
  tenantId: string
  config?: Record<string, unknown> | null | undefined
  enabledAtIso: string
  session?: Pick<SessionPayload, "role" | "uid">
  afterMigrate?: () => void
}): Promise<EnableAtomicResult> {
  const ms = Date.parse(input.enabledAtIso)
  if (Number.isNaN(ms) || ms > Date.now()) {
    throw new HttpError(400, "walletEnabledAt باید timestamp معتبر ≤ now باشد")
  }
  const enabledAtIso = new Date(ms).toISOString()

  return adminDb.transaction(async (tx) => {
    const [locked] = await tx
      .select({ id: schema.tenants.id, config: schema.tenants.config })
      .from(schema.tenants)
      .where(eq(schema.tenants.id, input.tenantId))
      .for("update")
      .limit(1)
    if (!locked) {
      throw new HttpError(404, "مستأجر پیدا نشد")
    }
    const liveConfig = (locked.config as Record<string, unknown> | null) ?? {}
    assertWalletNotAlreadyEnabled(liveConfig)

    await tx.execute(sql`select set_config('app.tenant_id', ${input.tenantId}, true)`)
    await tx.execute(sql.raw("SET LOCAL ROLE lazyass_app"))

    const cut = await applyWalletDepositCutover(tx, {
      tenantId: input.tenantId,
      session: input.session,
    })
    await assertWalletCutoverReady(tx)
    input.afterMigrate?.()

    await tx.execute(sql.raw("RESET ROLE"))

    const nextConfig = { ...liveConfig, walletEnabledAt: enabledAtIso }
    await tx
      .update(schema.tenants)
      .set({ config: nextConfig, updatedAt: new Date() })
      .where(eq(schema.tenants.id, input.tenantId))

    const [verify] = await tx
      .select({ config: schema.tenants.config })
      .from(schema.tenants)
      .where(eq(schema.tenants.id, input.tenantId))
      .limit(1)
    const got = (verify?.config as { walletEnabledAt?: string } | null)?.walletEnabledAt
    if (got !== enabledAtIso) {
      throw new Error(
        `walletEnabledAt failed to persist for ${input.tenantId} (got ${JSON.stringify(verify?.config)})`,
      )
    }

    return {
      config: nextConfig,
      migrated: cut.migrated,
      skipped: cut.skipped,
      repaired: cut.repaired,
      walletEnabledAt: enabledAtIso,
    }
  })
}

/**
 * Repair-only: zero dirty re-entered prepaid on already-migrated holds.
 * Never migrates unmigrated deposits and never creates wallet topups.
 */
export async function repairWalletCutoverAtomic(input: {
  tenantId: string
}): Promise<{
  migrated: number
  skipped: number
  repaired: number
  blockingCount: number
  unmigratedCount: number
}> {
  return adminDb.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${input.tenantId}, true)`)
    await tx.execute(sql.raw("SET LOCAL ROLE lazyass_app"))
    const { repaired } = await repairDirtyPrepaidMirrors(tx)
    const after = await dryRunWalletDepositCutover(tx)
    return {
      migrated: 0,
      skipped: 0,
      repaired,
      blockingCount: after.blockingCount,
      unmigratedCount: after.unmigratedCount,
    }
  })
}

/**
 * Production rollback helper: set walletEnabledAt=false for one tenant.
 * Idempotent. Never touches patient_wallet_entries / appointments.
 */
export async function disableWalletEnabledAt(input: {
  tenantId: string
}): Promise<{ walletEnabledAt: false }> {
  return adminDb.transaction(async (tx) => {
    const [locked] = await tx
      .select({ id: schema.tenants.id, config: schema.tenants.config })
      .from(schema.tenants)
      .where(eq(schema.tenants.id, input.tenantId))
      .for("update")
      .limit(1)
    if (!locked) {
      throw new HttpError(404, "مستأجر پیدا نشد")
    }
    const liveConfig = (locked.config as Record<string, unknown> | null) ?? {}
    const nextConfig = { ...liveConfig, walletEnabledAt: false as const }
    await tx
      .update(schema.tenants)
      .set({ config: nextConfig, updatedAt: new Date() })
      .where(eq(schema.tenants.id, input.tenantId))
    return { walletEnabledAt: false as const }
  })
}
