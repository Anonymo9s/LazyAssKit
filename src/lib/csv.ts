// خروجی CSV گزارش‌های بیرونی (CONTRACTS §3، `?format=csv`) — منطق خالص، تست‌پذیر.
// BOM برای اکسل لازم است: بدون آن UTF-8 فارسی به‌صورت mojibake باز می‌شود.

/**
 * escape طبق RFC 4180 — نقل‌قول، کاما و خط‌جدید داخل سلول.
 *
 * بعلاوهٔ مهارِ تزریقِ فرمول: سلولی که با `= + - @` یا `tab`/`CR` شروع شود در
 * اکسل **فرمول** است نه متن. نامِ تأمین‌کننده و یادداشت متنِ آزادِ کاربرند و
 * مستقیم به همین فایل می‌روند، پس یک `'` جلوشان می‌نشیند (یافتهٔ بازبینی).
 */
export function csvCell(value: string | number | null | undefined): string {
  const raw = value == null ? "" : String(value)
  // فقط رشته: عددِ منفیِ استرداد (`-500000`) متن نیست و نباید `'` بگیرد
  const s = typeof value === "string" && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
}

/** جدول به متن CSV — ردیف اول سرستون‌ها، جداکنندهٔ ردیف `CRLF` (سازگار با اکسل) */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n")
}

/**
 * پاسخ CSV — نام فایل عمداً فقط ASCII است تا `Content-Disposition` بدون
 * encoding اضافه در هر کلاینتی کار کند. هدرهای کش را `withToken` می‌گذارد.
 */
export function csvResponse(filename: string, rows: (string | number | null | undefined)[][]): Response {
  // BOM صریح با کد کاراکتر، نه literal نامرئی — وگرنه یک فرمتر روزی حذفش می‌کند
  return new Response(String.fromCharCode(0xfeff) + toCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  })
}
