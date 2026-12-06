/**
 * Persian-aware search normalization for service pickers.
 * Unifies ی/ي and ک/ك, Arabic presentation forms, and common Latin case.
 */

const YE_RE = /[\u064A\u06D2\u06CC]/g // ي ے ی
const KAF_RE = /[\u0643\u06A9]/g // ك ک
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩"
const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹"
const LATIN_DIGITS = "0123456789"

function mapDigits(s: string): string {
  let out = ""
  for (const ch of s) {
    const a = ARABIC_DIGITS.indexOf(ch)
    if (a >= 0) {
      out += LATIN_DIGITS[a]
      continue
    }
    const p = PERSIAN_DIGITS.indexOf(ch)
    if (p >= 0) {
      out += LATIN_DIGITS[p]
      continue
    }
    out += ch
  }
  return out
}

/** Normalize a free-text query or catalog label for inclusive matching. */
export function normalizePersianSearch(input: string): string {
  return mapDigits(input)
    .normalize("NFC")
    .replace(YE_RE, "ی")
    .replace(KAF_RE, "ک")
    .replace(/\u200c/g, " ") // ZWNJ → space so «بوتاکس‌لب» matches «بوتاکس لب»
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
}

/** True when haystack contains needle after Persian/Latin normalization. */
export function persianIncludes(haystack: string, needle: string): boolean {
  const n = normalizePersianSearch(needle)
  if (!n) return true
  return normalizePersianSearch(haystack).includes(n)
}
