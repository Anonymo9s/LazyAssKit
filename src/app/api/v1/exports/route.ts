import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { isCashExcelLedger } from "@/lib/cash-excel-ledger"
import { readExport } from "@/lib/export-data"
import { EXCEL_LEDGER_EXPORT_KEYS, EXPORT_OPTIONS } from "@/lib/export-options"
import { parseExportParams } from "@/lib/export-request"
import { sessionRequests } from "@/lib/rate-limit"
import { isHumanManager } from "@/lib/session"
import { makeXlsx, XLSX_MIME, XlsxError } from "@/lib/xlsx"

export const runtime = "nodejs"
const running = new Set<string>()

const CASH_LEDGER_OFF =
  "این گزارش هنوز فعال نشده؛ از مدیر سیستم بخواهید روشنش کند"

export const GET = withAuth(async (request, { session }) => {
  // baryon is management-shaped but not a human manager; never allow bulk files.
  if (!isHumanManager(session)) return jsonError(403, "خروجی اکسل فقط برای حساب انسانی مدیریت است")
  try {
    const range = parseExportParams(new URL(request.url).searchParams)
    // Gated OFF probes must not burn the 3/min export budget (UI/smoke).
    if (EXCEL_LEDGER_EXPORT_KEYS.has(range.key)) {
      const excelLedger = await withTenant(session.tid, async (tx) => {
        const [tenant] = await tx.select({ config: schema.tenants.config }).from(schema.tenants).limit(1)
        return isCashExcelLedger(tenant?.config)
      })
      if (!excelLedger) return jsonError(400, CASH_LEDGER_OFF)
    }
    if (sessionRequests.hit(`export:${session.uid}`, 3, 60_000) || running.has(session.tid)) {
      const response = jsonError(429, "خروجی دیگری در حال آماده‌شدن است یا تعداد درخواست زیاد است؛ یک دقیقه بعد تلاش کنید")
      response.headers.set("Retry-After", "60")
      return response
    }
    running.add(session.tid)
    try {
      const title = EXPORT_OPTIONS.find((option) => option.key === range.key)!.title
      const file = await withTenant(session.tid, async (tx) => {
        const [tenant] = await tx.select({ config: schema.tenants.config }).from(schema.tenants).limit(1)
        const excelLedger = isCashExcelLedger(tenant?.config)
        const data = await readExport(tx, range.key, session.tid, range.start, range.until, range, { excelLedger })
        const buffer = await makeXlsx(title, data.headers, data.rows)
        // Only export metadata: never names, phones, search text, or file bytes.
        await logAudit(tx, session, {
          action: "export",
          entity: range.key,
          diff: { format: "xlsx", count: data.rows.length, from: range.from, to: range.to, excelLedger },
        })
        return { buffer, next: data.next }
      })
      return new Response(new Uint8Array(file.buffer), { headers: {
        ...(file.next ? { "X-Export-Next": file.next } : {}),
        "Content-Type": XLSX_MIME,
        "Content-Disposition": `attachment; filename="vishnu-${range.key}.xlsx"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store, private",
      } })
    } finally { running.delete(session.tid) }
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    if (error instanceof XlsxError) return jsonError(413, error.message)
    // Do not log query results or echo driver/SQL details containing clinic data.
    return jsonError(500, "ساخت خروجی انجام نشد؛ بازه کوچک‌تری انتخاب کنید یا دوباره تلاش کنید")
  }
}, ["management"])