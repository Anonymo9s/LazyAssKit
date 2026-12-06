/**
 * Bundle src/db/wallet-cutover.ts into a plain Node CJS file under the Next
 * distDir so hosting's standalone /app ships it (tsx/src/db/drizzle-orm are
 * absent in prod standalone node_modules — only pg is importable there).
 * Fail loud: esbuild error, missing outfile, or standalone-only --help probe.
 */
import * as esbuild from "esbuild"
import { spawnSync } from "node:child_process"
import {
  cpSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  statSync,
} from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const distDir = process.env.NEXT_DIST_DIR || ".next"
const outRel = path.join(distDir, "wallet-cutover.cjs")
const outfile = path.join(root, outRel)
const entry = path.join(root, "src/db/wallet-cutover.ts")
const nextStub = path.join(root, "scripts/wallet-cutover-next-server-stub.cjs")

if (!existsSync(entry)) {
  console.error(`[build-wallet-cutover] missing entry: ${entry}`)
  process.exit(1)
}
if (!existsSync(nextStub)) {
  console.error(`[build-wallet-cutover] missing next/server stub: ${nextStub}`)
  process.exit(1)
}

mkdirSync(path.dirname(outfile), { recursive: true })

try {
  await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node22",
    outfile,
    absWorkingDir: root,
    alias: {
      "@": path.join(root, "src"),
      // Cutover pulls api-utils → next/server; never call it. Stub throws if used.
      "next/server": nextStub,
    },
    // hosting standalone ships pg (and next) but NOT drizzle-orm / date-fns-jalali.
    external: ["pg"],
    logLevel: "info",
  })
} catch (err) {
  console.error("[build-wallet-cutover] esbuild failed")
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
}

const st = statSync(outfile)
if (!st.isFile() || st.size < 1024) {
  console.error(`[build-wallet-cutover] outfile missing or too small: ${outfile}`)
  process.exit(1)
}

const standaloneRoot = path.join(root, distDir, "standalone")
const standaloneOut = path.join(standaloneRoot, ".next", "wallet-cutover.cjs")
if (!existsSync(standaloneRoot)) {
  console.error(
    `[build-wallet-cutover] missing ${path.relative(root, standaloneRoot)} — run after next build (output:standalone)`,
  )
  process.exit(1)
}
mkdirSync(path.dirname(standaloneOut), { recursive: true })
copyFileSync(outfile, standaloneOut)
console.log(`[build-wallet-cutover] copied → ${path.relative(root, standaloneOut)}`)

// Prove load from a standalone-ONLY tree in os.tmpdir (no parent node_modules).
const probeDir = mkdtempSync(path.join(os.tmpdir(), "wallet-cutover-standalone-"))
try {
  cpSync(standaloneRoot, probeDir, { recursive: true })
  const probeBundle = path.join(probeDir, ".next", "wallet-cutover.cjs")
  if (!existsSync(probeBundle)) {
    console.error("[build-wallet-cutover] probe copy missing .next/wallet-cutover.cjs")
    process.exit(1)
  }
  const probe = spawnSync(process.execPath, [".next/wallet-cutover.cjs", "--help"], {
    cwd: probeDir,
    encoding: "utf8",
    env: { ...process.env, SMS_PROVIDER: "disabled", SMS_SEND_ENABLED: "" },
  })
  if (probe.status !== 0) {
    console.error("[build-wallet-cutover] standalone-only node --help probe failed")
    console.error(probe.stderr || probe.stdout)
    process.exit(probe.status ?? 1)
  }
} finally {
  rmSync(probeDir, { recursive: true, force: true })
}

console.log(`[build-wallet-cutover] wrote ${outRel} (${st.size} bytes); standalone probe OK`)
