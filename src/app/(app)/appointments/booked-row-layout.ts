/** Overflow menu: small chrome; ≥44px hit on mobile (`min-h/w-11`), compact on sm+. */
export const BOOKED_ROW_MENU_BTN_CLASS =
  "flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border bg-card text-muted-foreground transition-colors hover:border-primary hover:text-accent-foreground sm:min-h-7 sm:min-w-7"

/** Compact chip text: prefer the real service/provider name; CSS truncate adds … */
export function bookedRowMetaChipLabel(input: {
  restricted?: boolean
  cancelReason?: string | null
  serviceName?: string | null
  providerName?: string | null
  fallback?: string
}): string {
  if (input.restricted) return "لاین دیگر"
  if (input.cancelReason) return "علت لغو"
  const service = input.serviceName?.trim()
  if (service) return service
  const provider = input.providerName?.trim()
  if (provider) return provider
  return input.fallback?.trim() || ""
}
