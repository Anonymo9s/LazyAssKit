/**
 * CLI flag guards for src/db/wallet-cutover.ts.
 * Sandbox (default) stays hard-locked to synthetic DB; --production is opt-in.
 *
 * Production write paths:
 * - --enable-at + --confirm-tenant → atomic migrate+repair+flag
 * - --repair + --confirm-tenant → repair dirty prepaid only (no flag)
 * - --disable + --confirm-tenant → set walletEnabledAt=false (no wallet rows)
 * Standalone --migrate is refused.
 */

export type CutoverCliArgs = {
  production: boolean
  dryRun: boolean
  migrate: boolean
  migrateOnly: boolean
  repair: boolean
  disable: boolean
  enableAt: string | null
  confirmTenant: string | null
  reportPath: string | null
  help: boolean
  unknown: string[]
}

const KNOWN_FLAGS = new Set([
  "--production",
  "--dry-run",
  "--migrate",
  "--migrate-only",
  "--repair",
  "--disable",
  "--enable-at",
  "--confirm-tenant",
  "--report",
  "--help",
  "-h",
])

function flagValue(argv: string[], name: string): string | null {
  const eq = argv.find((a) => a.startsWith(`${name}=`))
  if (eq) return eq.slice(name.length + 1) || null
  const idx = argv.indexOf(name)
  if (idx >= 0) {
    const next = argv[idx + 1]
    if (next && !next.startsWith("--")) return next
  }
  return null
}

/** Parse argv after node/tsx script path (pass process.argv.slice(2)). */
export function parseCutoverCliArgs(argv: string[]): CutoverCliArgs {
  const unknown: string[] = []
  for (const a of argv) {
    if (!a.startsWith("--") && a !== "-h") continue
    const base = a.includes("=") ? a.slice(0, a.indexOf("=")) : a
    if (!KNOWN_FLAGS.has(base)) unknown.push(a)
  }
  return {
    production: argv.includes("--production"),
    dryRun: argv.includes("--dry-run"),
    migrate: argv.includes("--migrate"),
    migrateOnly: argv.includes("--migrate-only"),
    repair: argv.includes("--repair"),
    disable: argv.includes("--disable"),
    enableAt: flagValue(argv, "--enable-at"),
    confirmTenant: flagValue(argv, "--confirm-tenant"),
    reportPath: flagValue(argv, "--report"),
    help: argv.includes("--help") || argv.includes("-h"),
    unknown,
  }
}

/** Fail fast: enable-at must be a valid ISO ≤ now (same rule as mergeWalletEnabledAt). */
export function assertEnableAtNotFuture(enableAtIso: string, nowMs: number = Date.now()): void {
  const ms = Date.parse(enableAtIso)
  if (Number.isNaN(ms) || ms > nowMs) {
    throw new Error("--enable-at must be a valid ISO timestamp ≤ now")
  }
}

export function assertCutoverCliArgs(args: CutoverCliArgs, nowMs: number = Date.now()): void {
  if (args.help) return
  if (args.unknown.length > 0) {
    throw new Error(`Unknown cutover flag(s): ${args.unknown.join(", ")}`)
  }

  if (args.production) {
    if (args.migrate || args.migrateOnly) {
      throw new Error(
        "Refuse production --migrate / --migrate-only (zeros prepaid while walletEnabledAt OFF). Use --production --enable-at <iso>≤now --confirm-tenant=<id>",
      )
    }
    const actions = [
      args.dryRun,
      args.repair,
      args.disable,
      Boolean(args.enableAt),
    ].filter(Boolean).length
    if (actions > 1) {
      throw new Error(
        "Refuse combined production actions (pick one of --dry-run, --repair, --disable, or --enable-at)",
      )
    }
    if (args.enableAt && args.dryRun) {
      throw new Error("Refuse --enable-at with --dry-run")
    }
    if (args.enableAt && !args.confirmTenant) {
      throw new Error("--enable-at in production requires --confirm-tenant=<tenantId>")
    }
    if (args.repair && !args.confirmTenant) {
      throw new Error("--repair in production requires --confirm-tenant=<tenantId>")
    }
    if (args.disable && !args.confirmTenant) {
      throw new Error("--disable in production requires --confirm-tenant=<tenantId>")
    }
    if (args.enableAt) {
      assertEnableAtNotFuture(args.enableAt, nowMs)
    }
    return
  }

  // Sandbox path
  if (args.migrate) {
    throw new Error("Sandbox path uses --migrate-only (or --enable-at); --migrate is not supported")
  }
  if (args.confirmTenant) {
    throw new Error("--confirm-tenant is production-only")
  }
  if (args.repair) {
    throw new Error("--repair is production-only (sandbox: --enable-at includes repair)")
  }
  if (args.disable) {
    throw new Error("--disable is production-only")
  }
  if (!args.dryRun && !args.enableAt && !args.migrateOnly) {
    throw new Error(
      "Refuse migrate-without-enable (zeros prepaid while flag OFF). Use --dry-run, --enable-at <iso>, or --migrate-only (synthetic only).",
    )
  }
  if (args.enableAt) {
    assertEnableAtNotFuture(args.enableAt, nowMs)
  }
}

type EnvBag = Record<string, string | undefined>

/** Default tool path: isolated synthetic DB only. */
export function assertSandboxDatabase(env: EnvBag = process.env): void {
  const raw = env.DATABASE_URL ?? ""
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error("patient-wallet-deposit-cutover is restricted to the isolated synthetic database")
  }
  if (
    url.hostname !== "127.0.0.1" ||
    url.port !== "55433" ||
    url.pathname !== "/vishnu_test" ||
    url.username !== "vishnu_test" ||
    env.SMS_PROVIDER !== "disabled"
  ) {
    throw new Error("patient-wallet-deposit-cutover is restricted to the isolated synthetic database")
  }
}

/**
 * Production mode: never send SMS. Cutover must not import SMS modules;
 * runtime refuses when SMS_SEND_ENABLED=true or provider is a live sender.
 */
export function assertProductionSmsSafe(env: EnvBag = process.env): void {
  if (env.SMS_SEND_ENABLED === "true") {
    throw new Error("Refuse production cutover while SMS_SEND_ENABLED=true")
  }
  const provider = (env.SMS_PROVIDER ?? "").trim().toLowerCase()
  if (provider && provider !== "disabled") {
    throw new Error(
      `Refuse production cutover while SMS_PROVIDER=${provider} (set SMS_PROVIDER=disabled for this run)`,
    )
  }
}

export function resolveProductionAction(
  args: CutoverCliArgs,
): "dry-run" | "enable" | "repair" | "disable" {
  assertCutoverCliArgs(args)
  if (!args.production) throw new Error("resolveProductionAction requires --production")
  if (args.enableAt) return "enable"
  if (args.repair) return "repair"
  if (args.disable) return "disable"
  return "dry-run"
}

/** Counts/sums only — no patient names, phones. */
export type CutoverCountsEvidence = {
  at: string
  mode: "production" | "sandbox"
  action: string
  tenantId: string
  unmigratedCount?: number
  shortfallTotal?: number
  blockingCount?: number
  blocking?: Array<{
    appointmentId: string
    phase: string
    heldAmount: number
    shortfall: number
    prepaidAmount: number
    reason: string
  }>
  migrated?: number
  skipped?: number
  repaired?: number
  walletEnabledAt?: string | false
  wouldEnableAt?: string
}

export function countsOnlyEvidence(
  row: Omit<CutoverCountsEvidence, "at"> & { at?: string },
): CutoverCountsEvidence {
  return {
    at: row.at ?? new Date().toISOString(),
    mode: row.mode,
    action: row.action,
    tenantId: row.tenantId,
    ...(row.unmigratedCount !== undefined ? { unmigratedCount: row.unmigratedCount } : {}),
    ...(row.shortfallTotal !== undefined ? { shortfallTotal: row.shortfallTotal } : {}),
    ...(row.blockingCount !== undefined ? { blockingCount: row.blockingCount } : {}),
    ...(row.blocking !== undefined ? { blocking: row.blocking } : {}),
    ...(row.migrated !== undefined ? { migrated: row.migrated } : {}),
    ...(row.skipped !== undefined ? { skipped: row.skipped } : {}),
    ...(row.repaired !== undefined ? { repaired: row.repaired } : {}),
    ...(row.walletEnabledAt !== undefined ? { walletEnabledAt: row.walletEnabledAt } : {}),
    ...(row.wouldEnableAt !== undefined ? { wouldEnableAt: row.wouldEnableAt } : {}),
  }
}

export function assertConfirmTenantMatch(confirmTenant: string, tenantId: string): void {
  if (confirmTenant !== tenantId) {
    throw new Error(
      `confirm-tenant mismatch: --confirm-tenant=${confirmTenant} does not match tenant ${tenantId}`,
    )
  }
}

export const CUTOVER_HELP = `Usage:
  Sandbox (synthetic DB 127.0.0.1:55433/vishnu_test only):
    npm run db:wallet-cutover -- --dry-run
    npm run db:wallet-cutover -- --enable-at <iso>≤now
    npm run db:wallet-cutover -- --migrate-only   # DANGEROUS synthetic only

  Production (hosting container; SMS_PROVIDER=disabled; plain node, no tsx):
    node .next/wallet-cutover.cjs --production
    node .next/wallet-cutover.cjs --production --repair --confirm-tenant=<id>
    node .next/wallet-cutover.cjs --production --enable-at <iso>≤now --confirm-tenant=<id>
    node .next/wallet-cutover.cjs --production --disable --confirm-tenant=<id>

  Production dry-run is read-only.
  --repair zeros dirty prepaid on ALREADY-migrated holds only (never migrates / never topups).
  Only --enable-at writes migrate+flag (atomic; tenant row locked FOR UPDATE).
  --disable sets walletEnabledAt=false for that tenant only (no wallet row writes).
  Success after enable: dry-run shows unmigratedCount 0 AND blockingCount 0.
`
