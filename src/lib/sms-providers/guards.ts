import { toMobile } from "@/lib/digits"

/**
 * Hard send OFF by default. Exact `"true"` required for any real provider HTTP
 * send — independent of `SMS_DRY_RUN` and of which provider is selected.
 */
export function smsSendEnabled(): boolean {
  return process.env.SMS_SEND_ENABLED === "true"
}

export const SMS_SEND_DISABLED_ERROR = "ارسال پیامک خاموش است (SMS_SEND_ENABLED)"

/** Soak lock: the only mobile that may ever leave the app toward a provider. */
export const SMS_HARD_ALLOWLIST = Object.freeze(["09120000510"] as const)

/**
 * Fail-closed allowlist. Always contains only `09120000510`.
 * Env `SMS_TEST_ALLOWLIST` cannot expand the set; unknown/empty env still locks
 * to the hard entry (never “allow all”).
 */
export function smsTestAllowlist(): Set<string> {
  return new Set(SMS_HARD_ALLOWLIST)
}

export const SMS_ALLOWLIST_BLOCKED = "blocked by allowlist"

/**
 * Only hard-allowlisted mobiles may be sent. Returns an error string when
 * blocked; `null` when allowed. Never inactive.
 */
export function recipientAllowlistError(to: string): string | null {
  const allow = smsTestAllowlist()
  const mobile = toMobile(to)
  if (mobile && allow.has(mobile)) return null
  console.info("blocked by allowlist", { to: mobile ?? "(invalid)" })
  return SMS_ALLOWLIST_BLOCKED
}

/** True when every recipient is allowed. */
export function recipientsAllowlistError(mobiles: string[]): string | null {
  for (const m of mobiles) {
    const err = recipientAllowlistError(m)
    if (err) return err
  }
  return null
}
