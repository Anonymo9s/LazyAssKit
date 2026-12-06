/**
 * Over-price guard (LAZ-86): block saving a service amount above the current
 * catalog price unless a non-empty explanation (≥10 chars) is provided.
 *
 * Money is stored in **rial**; warnings show **toman** (rial ÷ 10).
 * Catalog reference today is `service_catalog.default_price` — there is no
 * provider/line absolute price override in schema; hook stays centralized so
 * one can be added later without duplicating route logic.
 */

export const OVER_PRICE_CODE = "over_price_requires_explanation" as const
export const OVER_PRICE_MIN_EXPLANATION = 10

/** Rial → toman for operator-facing copy (integer division; no float money). */
export function rialToToman(rial: number): number {
  return Math.trunc(rial / 10)
}

export function formatToman(rial: number): string {
  const toman = rialToToman(rial)
  const digits = Math.abs(toman).toLocaleString("en-US").replaceAll(",", "٬")
  // Persian digits applied by callers that already use toPersianDigits on display;
  // keep ASCII here for API messages — UI formats separately.
  return `${digits} تومان`
}

export function formatTomanPersian(rial: number, toPersianDigits: (s: string) => string): string {
  const toman = rialToToman(rial)
  const digits = toPersianDigits(
    Math.abs(toman).toLocaleString("en-US").replaceAll(",", "٬"),
  )
  return `${digits} تومان`
}

export type CatalogPriceInput = {
  /** Current catalog default (rial). Provider/line overrides would land here. */
  defaultPrice: number
}

/** Resolve the catalog ceiling for a service row. */
export function resolveCatalogPrice(input: CatalogPriceInput): number {
  return input.defaultPrice
}

export type OverPriceCheck =
  | { over: false }
  | {
      over: true
      catalogAmount: number
      enteredAmount: number
      difference: number
      explanationOk: boolean
    }

/**
 * Pure gate: amount ABOVE catalog is over-price; equal/lower is fine.
 * Package sessions (server amount 0) never trip this.
 */
export function checkOverPrice(
  enteredAmount: number,
  catalogAmount: number,
  explanation: string | null | undefined,
): OverPriceCheck {
  if (!(enteredAmount > catalogAmount)) return { over: false }
  const trimmed = (explanation ?? "").trim()
  return {
    over: true,
    catalogAmount,
    enteredAmount,
    difference: enteredAmount - catalogAmount,
    explanationOk: trimmed.length >= OVER_PRICE_MIN_EXPLANATION,
  }
}

/** Persian 400 message with both amounts in toman. */
export function overPriceBlockMessage(catalogAmount: number, enteredAmount: number): string {
  return (
    `مبلغ واردشده (${formatToman(enteredAmount)}) از قیمت کاتالوگ ` +
    `(${formatToman(catalogAmount)}) بیشتر است. برای ثبت، توضیحات حداقل ` +
    `${OVER_PRICE_MIN_EXPLANATION} نویسه لازم است.`
  )
}

export function normalizeOverPriceExplanation(
  explanation: string | null | undefined,
): string | null {
  const trimmed = (explanation ?? "").trim()
  return trimmed.length > 0 ? trimmed : null
}

/** Columns to persist when over-price is accepted; clear when not over. */
export function overPricePersistFields(
  check: OverPriceCheck,
  explanation: string | null | undefined,
): {
  overPriceExplanation: string | null
  overPriceCatalogAmount: number | null
} {
  if (!check.over) {
    return { overPriceExplanation: null, overPriceCatalogAmount: null }
  }
  return {
    overPriceExplanation: normalizeOverPriceExplanation(explanation),
    overPriceCatalogAmount: check.catalogAmount,
  }
}

/** Patient display for Keeper: initials only (no full name / phone). */
export function patientInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (parts.length === 0) return "—"
  if (parts.length === 1) return parts[0]!.slice(0, 1)
  return parts.map((p) => p.slice(0, 1)).join("‌")
}

/**
 * Gross / discount / net for dashboard & provider-share surfaces.
 * Net is always after record discounts (desk reductions stay separate).
 */
export function serviceMoneyParts(gross: number, discount: number): {
  gross: number
  discount: number
  net: number
} {
  return { gross, discount, net: gross - discount }
}
