import { toLatinDigits, toPersianDigits } from "@/lib/digits"

/**
 * Parse a typed/pasted rial amount: Persian/Arabic digits, commas, ٬,
 * and optional trailing «ریال» / «rial».
 * Returns null when empty or not a positive integer.
 */
export function parseRialInput(raw: string): number | null {
  let cleaned = toLatinDigits(raw.trim())
  cleaned = cleaned.replace(/rial/gi, "").replace(/ریال/g, "")
  cleaned = cleaned.replace(/[,٬\s]/g, "")
  if (!cleaned) return null
  if (!/^\d+$/.test(cleaned)) return null
  const n = Number(cleaned)
  if (!Number.isSafeInteger(n) || n <= 0) return null
  return n
}

/** Display amount with Persian digits + ٬ thousands (no unit). */
export function formatRialGrouped(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return ""
  return toPersianDigits(Math.round(amount).toLocaleString("en-US").replaceAll(",", "٬"))
}
