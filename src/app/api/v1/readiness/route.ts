import { constants } from "node:fs"
import { access, stat } from "node:fs/promises"
import { sql } from "drizzle-orm"
import { withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { isHumanManager } from "@/lib/session"

export const runtime = "nodejs"

// Private diagnostics only. Public /api/health remains process liveness.
export const GET = withAuth(async (_request, { session }) => {
  if (!isHumanManager(session)) return jsonError(403, "فقط مدیریت")
  let database = false
  let storage = false
  try {
    database = await withTenant(session.tid, async (tx) => {
      await tx.execute(sql`set local statement_timeout = '3s'`)
      const result = await tx.execute(sql`select not rolsuper and not rolbypassrls as safe from pg_roles where rolname = current_user`)
      // Check deployed schema without reading any patient/payment row.
      await tx.execute(sql`select request_key, request_hash from payments limit 0`)
      await tx.execute(sql`select request_key, request_hash from package_payments limit 0`)
      return result.rows[0]?.safe === true
    })
  } catch { /* Never expose database errors or connection details. */ }
  try {
    const photos = process.env.PHOTO_STORAGE_DIR
    const studio = process.env.STUDIO_STORAGE_DIR
    if (photos && studio) {
      await Promise.all([photos, studio].map(async (directory) => {
        if (!(await stat(directory)).isDirectory()) throw new Error("Not a directory")
        await access(directory, constants.R_OK | constants.W_OK | constants.X_OK)
      }))
      storage = true
    }
  } catch { /* Return only readiness booleans. */ }
  return Response.json({ ready: database && storage, database, storage }, { status: database && storage ? 200 : 503, headers: { "Cache-Control": "no-store, private" } })
}, ["management"])
