import { z } from "zod"
import { HttpError } from "@/lib/api-utils"
import { exportKey } from "@/lib/export-options"

const dateSchema = z.iso.date()

/** Wire dates are Gregorian; UI uses Jalali. Both boundary days are included. */
export function parseExportParams(params: URLSearchParams) {
  if ([...params.keys()].some((key) => !["section", "from", "to", "chunk", "after", "line"].includes(key) || params.getAll(key).length !== 1)) {
    throw new HttpError(400, "پارامتر خروجی نامعتبر است")
  }
  const key = exportKey(params.get("section"))
  if (!key) throw new HttpError(400, "بخش خروجی نامعتبر است")
  const chunk = params.get("chunk") === "1"
  const after = params.get("after")
  const line = params.get("line")
  if ((params.has("chunk") && !chunk) || (after !== null && (!chunk || !z.uuid().safeParse(after).success)) ||
    (line !== null && (!z.uuid().safeParse(line).success || !["patients", "services", "service-records"].includes(key)))) {
    throw new HttpError(400, "فیلتر یا ادامه خروجی نامعتبر است")
  }
  const from = params.get("from")
  const to = params.get("to")
  if ((from !== null && !dateSchema.safeParse(from).success) || (to !== null && !dateSchema.safeParse(to).success) || (from && to && from > to)) {
    throw new HttpError(400, "بازه تاریخ نامعتبر است")
  }
  return {
    key, from, to, chunk, after, line,
    start: from ? new Date(`${from}T00:00:00+03:30`) : undefined,
    until: to ? new Date(new Date(`${to}T00:00:00+03:30`).getTime() + 86_400_000) : undefined,
  }
}
