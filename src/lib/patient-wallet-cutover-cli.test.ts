import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { describe, expect, it } from "vitest"
import {
  assertConfirmTenantMatch,
  assertCutoverCliArgs,
  assertEnableAtNotFuture,
  assertProductionSmsSafe,
  assertSandboxDatabase,
  countsOnlyEvidence,
  parseCutoverCliArgs,
  resolveProductionAction,
} from "@/lib/patient-wallet-cutover-cli"

const sandboxEnv = {
  DATABASE_URL: "postgresql://vishnu_test:vishnu_test_only@127.0.0.1:55433/vishnu_test",
  SMS_PROVIDER: "disabled",
  SMS_SEND_ENABLED: "",
}

const pastIso = "2020-01-01T00:00:00.000Z"
const nowMs = Date.parse("2026-12-05T00:00:00.000Z")

describe("patient-wallet-cutover-cli guards", () => {
  it("parses production dry-run default (read-only action)", () => {
    const args = parseCutoverCliArgs(["--production"])
    expect(resolveProductionAction(args)).toBe("dry-run")
  })

  it("refuses production standalone --migrate", () => {
    const args = parseCutoverCliArgs(["--production", "--migrate", "--confirm-tenant=t1"])
    expect(() => assertCutoverCliArgs(args)).toThrow(/Refuse production --migrate/)
  })

  it("refuses --enable-at without --confirm-tenant in production", () => {
    const args = parseCutoverCliArgs(["--production", "--enable-at", pastIso])
    expect(() => assertCutoverCliArgs(args, nowMs)).toThrow(/confirm-tenant/)
  })

  it("refuses --repair without --confirm-tenant in production", () => {
    const args = parseCutoverCliArgs(["--production", "--repair"])
    expect(() => assertCutoverCliArgs(args, nowMs)).toThrow(/confirm-tenant/)
  })

  it("refuses --enable-at with a future timestamp", () => {
    const future = "2099-01-01T00:00:00.000Z"
    expect(() => assertEnableAtNotFuture(future, nowMs)).toThrow(/≤ now/)
    const args = parseCutoverCliArgs([
      "--production",
      "--enable-at",
      future,
      "--confirm-tenant=t1",
    ])
    expect(() => assertCutoverCliArgs(args, nowMs)).toThrow(/≤ now/)
  })

  it("refuses --enable-at with --dry-run in production", () => {
    const args = parseCutoverCliArgs([
      "--production",
      "--dry-run",
      "--enable-at",
      pastIso,
      "--confirm-tenant",
      "t1",
    ])
    expect(() => assertCutoverCliArgs(args, nowMs)).toThrow(/Refuse/)
  })

  it("accepts production enable with confirm-tenant and past iso", () => {
    const args = parseCutoverCliArgs([
      "--production",
      "--enable-at",
      pastIso,
      "--confirm-tenant",
      "t1",
    ])
    expect(() => assertCutoverCliArgs(args, nowMs)).not.toThrow()
    expect(resolveProductionAction(args)).toBe("enable")
  })

  it("accepts production --repair with confirm-tenant", () => {
    const args = parseCutoverCliArgs(["--production", "--repair", "--confirm-tenant=t1"])
    expect(resolveProductionAction(args)).toBe("repair")
  })

  it("accepts production --disable with confirm-tenant", () => {
    const args = parseCutoverCliArgs(["--production", "--disable", "--confirm-tenant=t1"])
    expect(() => assertCutoverCliArgs(args)).not.toThrow()
    expect(resolveProductionAction(args)).toBe("disable")
  })

  it("refuses --disable without --confirm-tenant", () => {
    const args = parseCutoverCliArgs(["--production", "--disable"])
    expect(() => assertCutoverCliArgs(args)).toThrow(/confirm-tenant/)
  })

  it("refuses --disable outside production", () => {
    const args = parseCutoverCliArgs(["--disable", "--dry-run"])
    expect(() => assertCutoverCliArgs(args)).toThrow(/production-only/)
  })

  it("refuses combining --disable with --enable-at", () => {
    const args = parseCutoverCliArgs([
      "--production",
      "--disable",
      "--enable-at",
      pastIso,
      "--confirm-tenant=t1",
    ])
    expect(() => assertCutoverCliArgs(args, nowMs)).toThrow(/combined/)
  })

  it("confirm-tenant mismatch throws", () => {
    expect(() => assertConfirmTenantMatch("a", "b")).toThrow(/mismatch/)
    expect(() => assertConfirmTenantMatch("a", "a")).not.toThrow()
  })

  it("sandbox default still refused outside sandbox DB", () => {
    expect(() =>
      assertSandboxDatabase({
        ...sandboxEnv,
        DATABASE_URL: "postgresql://u:p@db-host:5432/clinic_db",
      }),
    ).toThrow(/isolated synthetic/)
    expect(() => assertSandboxDatabase(sandboxEnv)).not.toThrow()
  })

  it("production SMS assert refuses SMS_SEND_ENABLED=true", () => {
    expect(() =>
      assertProductionSmsSafe({ SMS_PROVIDER: "disabled", SMS_SEND_ENABLED: "true" }),
    ).toThrow(/SMS_SEND_ENABLED/)
  })

  it("production SMS assert refuses live provider", () => {
    expect(() =>
      assertProductionSmsSafe({ SMS_PROVIDER: "kavenegar", SMS_SEND_ENABLED: "" }),
    ).toThrow(/SMS_PROVIDER/)
  })

  it("counts-only evidence has no patient PII fields", () => {
    const row = countsOnlyEvidence({
      mode: "production",
      action: "dry-run",
      tenantId: "tenant-1",
      unmigratedCount: 0,
      blockingCount: 1,
      blocking: [
        {
          appointmentId: "a1",
          phase: "held",
          heldAmount: 2_000_000,
          shortfall: 0,
          prepaidAmount: 2_000_000,
          reason: "prepaid_dirty",
        },
      ],
      at: "2020-01-01T00:00:00.000Z",
    })
    expect(JSON.stringify(row)).not.toMatch(/phone|patientId|"name"/i)
  })

  it("shipped cutover entry does not import SMS modules", () => {
    const entry = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../src/db/wallet-cutover.ts",
    )
    const src = readFileSync(entry, "utf8")
    expect(src).not.toMatch(/from\s+["'][^"']*sms[^"']*["']/)
    expect(src).not.toMatch(/import\(["'][^"']*sms[^"']*["']\)/)
    expect(src).toContain("enableWalletCutoverAtomic")
  })

  it("production dry-run path is read-only", () => {
    const entry = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../src/db/wallet-cutover.ts",
    )
    const src = readFileSync(entry, "utf8")
    const marker = "Production dry-run: read-only"
    const start = src.indexOf(marker)
    expect(start).toBeGreaterThan(-1)
    const end = src.indexOf("// --migrate-only", start)
    const dryBlock = src.slice(start, end)
    expect(dryBlock).toContain("dryRunWalletDepositCutover")
    expect(dryBlock).not.toContain("enableWalletCutoverAtomic")
    expect(dryBlock).not.toContain("applyWalletDepositCutover")
  })

  it("sandbox still requires an action flag", () => {
    expect(() => assertCutoverCliArgs(parseCutoverCliArgs([]))).toThrow(/Refuse migrate-without-enable/)
  })

  it("refuses unknown flags", () => {
    expect(() => assertCutoverCliArgs(parseCutoverCliArgs(["--production", "--explode"]))).toThrow(
      /Unknown/,
    )
  })
})
