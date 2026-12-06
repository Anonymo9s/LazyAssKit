import { toMobile } from "./digits"

// خواندنِ فایل ورود مخاطبان در مرورگر (فاز ۶) — فقط شش ستونِ مجاز؛ بقیه دور ریخته می‌شوند
const COLUMNS = ["mobile", "fullName", "gender", "ageBand", "zone", "region"] as const
export type ContactRow = { mobile: string; fullName?: string | null; gender: "male" | "female"; ageBand: string; zone: string; region?: string | null }

/** `CSV` ساده با نقل‌قول دوتایی — همان چیزی که اکسل ذخیره می‌کند */
export function parseCsv(text: string): string[][] {
  const out: string[][] = []
  let row: string[] = []
  let cell = ""
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === ",") {
      row.push(cell)
      cell = ""
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++
      row.push(cell)
      if (row.some((v) => v.trim() !== "")) out.push(row)
      row = []
      cell = ""
    } else cell += c
  }
  row.push(cell)
  if (row.some((v) => v.trim() !== "")) out.push(row)
  return out
}

const GENDER: Record<string, ContactRow["gender"]> = { male: "male", female: "female", مرد: "male", زن: "female" }

export function toContactRows(table: string[][]): { rows: ContactRow[]; skipped: number; missing: string[] } {
  const header = (table[0] ?? []).map((h) => h.replace(/^﻿/, "").trim())
  const idx = Object.fromEntries(COLUMNS.map((c) => [c, header.indexOf(c)])) as Record<(typeof COLUMNS)[number], number>
  const missing = (["mobile", "gender", "ageBand", "zone"] as const).filter((c) => idx[c] < 0)
  if (missing.length) return { rows: [], skipped: 0, missing }
  const rows: ContactRow[] = []
  let skipped = 0
  for (const line of table.slice(1)) {
    const get = (c: (typeof COLUMNS)[number]) => (idx[c] >= 0 ? (line[idx[c]] ?? "").trim() : "")
    const gender = GENDER[get("gender")]
    // همان نرمال‌سازی سرور — یک شمارهٔ بد وگرنه کل دستهٔ هزارتایی را ۴۰۰ می‌کرد
    const mobile = toMobile(get("mobile"))
    if (!mobile || !gender || !get("ageBand") || !get("zone")) {
      skipped++
      continue
    }
    rows.push({
      mobile,
      fullName: get("fullName") || null,
      gender,
      ageBand: get("ageBand"),
      zone: get("zone"),
      region: get("region") || null,
    })
  }
  return { rows, skipped, missing: [] }
}
