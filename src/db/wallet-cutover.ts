/**
 * T-21 phase 3: idempotent legacy deposit → wallet cutover.
 * Source entry for local/sandbox (`npm run db:wallet-cutover` → tsx).
 * In production the hosting platform ships the postbuild CJS at `.next/wallet-cutover.cjs`
 * (plain `node`; no tsx).
 *
 * Sandbox (default — synthetic DB only):
 *   npm run db:wallet-cutover -- --dry-run
 *   npm run db:wallet-cutover -- --enable-at <iso>≤now
 *   npm run db:wallet-cutover -- --migrate-only
 *
 * Production (inside the app container; opt-in):
 *   env SMS_PROVIDER=disabled SMS_SEND_ENABLED= node .next/wallet-cutover.cjs --production
 *   ... --production --repair --confirm-tenant=<id>
 *   ... --production --enable-at <iso>≤now --confirm-tenant=<id>
 *   ... --production --disable --confirm-tenant=<id>
 *
 * Production dry-run is READ-ONLY. Enable is ONE admin transaction
 * (migrate+repair under RLS + tenants.config flag + verify).
 * --disable sets walletEnabledAt=false for that tenant only (no wallet rows).
 * Never send SMS. Production prints counts/sums only (JSON + timestamps).
 */
import { eq } from "drizzle-orm"
import { writeFileSync } from "node:fs"
import {
  assertConfirmTenantMatch,
  assertCutoverCliArgs,
  assertProductionSmsSafe,
  assertSandboxDatabase,
  countsOnlyEvidence,
  CUTOVER_HELP,
  parseCutoverCliArgs,
  resolveProductionAction,
} from "@/lib/patient-wallet-cutover-cli"

async function main() {
  const args = parseCutoverCliArgs(process.argv.slice(2))
  if (args.help) {
    console.log(CUTOVER_HELP)
    return
  }
  assertCutoverCliArgs(args)

  if (args.production) {
    assertProductionSmsSafe(process.env)
  } else {
    assertSandboxDatabase(process.env)
  }

  const productionAction = args.production ? resolveProductionAction(args) : null
  const dryRun = args.production ? productionAction === "dry-run" : args.dryRun
  const enableAt = args.enableAt
  const reportPath = args.reportPath
  const confirmTenant = args.confirmTenant
  const doRepair = args.production && productionAction === "repair"
  const doDisable = args.production && productionAction === "disable"

  const { adminDb, schema, withTenant } = await import("@/db")
  const {
    applyWalletDepositCutover,
    disableWalletEnabledAt,
    dryRunWalletDepositCutover,
    enableWalletCutoverAtomic,
    enableWalletWithCutover,
    repairWalletCutoverAtomic,
  } = await import("@/lib/patient-wallet-cutover")

  const tenants = await adminDb
    .select({ id: schema.tenants.id, config: schema.tenants.config })
    .from(schema.tenants)
  const summary: Record<string, unknown>[] = []
  const mode = args.production ? "production" : "sandbox"

  for (const tenant of tenants) {
    if (args.production && confirmTenant) {
      if (tenant.id !== confirmTenant) continue
      assertConfirmTenantMatch(confirmTenant, tenant.id)
    }

    if (doDisable) {
      const result = await disableWalletEnabledAt({ tenantId: tenant.id })
      summary.push(
        countsOnlyEvidence({
          mode: "production",
          action: "disable",
          tenantId: tenant.id,
          walletEnabledAt: result.walletEnabledAt,
        }),
      )
      continue
    }

    if (doRepair) {
      const result = await repairWalletCutoverAtomic({ tenantId: tenant.id })
      summary.push(
        countsOnlyEvidence({
          mode: "production",
          action: "repair",
          tenantId: tenant.id,
          migrated: 0,
          skipped: 0,
          repaired: result.repaired,
          blockingCount: result.blockingCount,
          unmigratedCount: result.unmigratedCount,
        }),
      )
      continue
    }

    if (enableAt && !dryRun) {
      if (args.production) {
        const result = await enableWalletCutoverAtomic({
          tenantId: tenant.id,
          config: (tenant.config as Record<string, unknown> | null) ?? {},
          enabledAtIso: enableAt,
        })
        summary.push(
          countsOnlyEvidence({
            mode: "production",
            action: "migrate+enable",
            tenantId: tenant.id,
            migrated: result.migrated,
            skipped: result.skipped,
            repaired: result.repaired,
            walletEnabledAt: result.walletEnabledAt,
          }),
        )
        continue
      }

      // Sandbox: withTenant migrate then adminDb flag (synthetic only; prod uses atomic)
      const result = await withTenant(tenant.id, async (tx) =>
        enableWalletWithCutover(tx, {
          tenantId: tenant.id,
          config: (tenant.config as Record<string, unknown> | null) ?? {},
          enabledAtIso: enableAt,
        }),
      )
      await adminDb
        .update(schema.tenants)
        .set({ config: result.config, updatedAt: new Date() })
        .where(eq(schema.tenants.id, tenant.id))
      const [verify] = await adminDb
        .select({ config: schema.tenants.config })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenant.id))
        .limit(1)
      const enabledAt = (verify?.config as { walletEnabledAt?: string } | null)?.walletEnabledAt
      if (enabledAt !== result.config.walletEnabledAt) {
        throw new Error(
          `walletEnabledAt failed to persist for ${tenant.id} (got ${JSON.stringify(verify?.config)})`,
        )
      }
      summary.push(
        countsOnlyEvidence({
          mode: "sandbox",
          action: "migrate+enable",
          tenantId: tenant.id,
          migrated: result.migrated,
          skipped: result.skipped,
          repaired: result.repaired,
          walletEnabledAt: result.config.walletEnabledAt as string,
        }),
      )
      continue
    }

    if (enableAt && dryRun) {
      await withTenant(tenant.id, async (tx) => {
        const report = await dryRunWalletDepositCutover(tx)
        summary.push(
          countsOnlyEvidence({
            mode,
            action: "enable-dry-run",
            tenantId: tenant.id,
            unmigratedCount: report.unmigratedCount,
            shortfallTotal: report.shortfallTotal,
            blockingCount: report.blockingCount,
            blocking: report.blocking,
            wouldEnableAt: enableAt,
          }),
        )
      })
      continue
    }

    if (dryRun) {
      // Production dry-run: read-only — only dryRunWalletDepositCutover (no apply/enable).
      await withTenant(tenant.id, async (tx) => {
        const report = await dryRunWalletDepositCutover(tx)
        if (args.production) {
          summary.push(
            countsOnlyEvidence({
              mode: "production",
              action: "dry-run",
              tenantId: tenant.id,
              unmigratedCount: report.unmigratedCount,
              shortfallTotal: report.shortfallTotal,
              blockingCount: report.blockingCount,
              blocking: report.blocking,
            }),
          )
        } else {
          summary.push({
            ...countsOnlyEvidence({
              mode: "sandbox",
              action: "dry-run",
              tenantId: tenant.id,
              unmigratedCount: report.unmigratedCount,
              shortfallTotal: report.shortfallTotal,
              blockingCount: report.blockingCount,
              blocking: report.blocking,
            }),
            appointments: report.unmigrated.map((h) => ({
              appointmentId: h.appointmentId,
              heldAmount: h.heldAmount,
              shortfall: h.shortfall,
              phase: h.phase,
            })),
          })
        }
      })
      continue
    }

    // --migrate-only (synthetic): leaves flag OFF — money path unsafe until enable.
    console.warn(
      "[wallet-cutover] --migrate-only leaves walletEnabledAt OFF after zeroing prepaid; enable ASAP via --enable-at",
    )
    const result = await withTenant(tenant.id, async (tx) =>
      applyWalletDepositCutover(tx, { tenantId: tenant.id }),
    )
    summary.push(
      countsOnlyEvidence({
        mode: "sandbox",
        action: "migrate-only",
        tenantId: tenant.id,
        unmigratedCount: result.unmigratedCount,
        shortfallTotal: result.shortfallTotal,
        blockingCount: result.blockingCount,
        migrated: result.migrated,
        skipped: result.skipped,
        repaired: result.repaired,
      }),
    )
  }

  if (args.production && confirmTenant && summary.length === 0) {
    throw new Error(`No tenant matched --confirm-tenant=${confirmTenant}`)
  }

  const text = JSON.stringify(summary, null, 2)
  console.log(text)
  if (reportPath) writeFileSync(reportPath, text)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
