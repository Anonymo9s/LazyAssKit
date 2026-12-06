/**
 * اندازهٔ دستهٔ صف کمپین — سه حالت (Owner Phase 1):
 * (a) شمار سفارشی ≤ باقی‌مانده
 * (b) بودجه (ریال) → گیرنده با قیمت قطعه × قطعات متن
 * (c) کل اعتبار پنل (فقط خواندن) → اندازهٔ دسته
 *
 * سقف ثابت ۱۰۰۰ برداشته شد. سقف عملی همان `remainingAudience` است.
 * این توابع فقط حساب می‌کنند؛ اعتبار را خرج نمی‌کنند و پیامک نمی‌فرستند.
 */

export type BatchSizeMode = "count" | "budget" | "balance"

export type BatchSizeInput = {
  mode: BatchSizeMode
  /** حالت count */
  customCount?: number
  /** حالت budget — ریال (همان واحد partPrice / credit در سامانه) */
  budgetRials?: number
  /** حالت balance — اعتبار خوانده‌شدهٔ پنل (ریال)؛ null یعنی خوانده نشد */
  creditRials?: number | null
  partPriceRials: number | undefined
  segmentsPerMessage: number
  remainingAudience: number
}

export type BatchSizeResult = {
  recipients: number
  costRials: number | null
  balanceAfterRials: number | null
  blockedReason: string | null
}

function floorNonNeg(n: number): number {
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.floor(n))
}

/** هزینهٔ یک گیرنده = قیمت قطعه × تعداد قطعات متن */
export function costPerRecipient(partPriceRials: number, segmentsPerMessage: number): number {
  if (partPriceRials <= 0 || segmentsPerMessage <= 0) return 0
  return partPriceRials * segmentsPerMessage
}

export function recipientsAffordable(
  purseRials: number,
  partPriceRials: number,
  segmentsPerMessage: number,
  remainingAudience: number,
): number {
  const per = costPerRecipient(partPriceRials, segmentsPerMessage)
  if (per <= 0) return 0
  const afford = floorNonNeg(purseRials / per)
  return Math.min(afford, floorNonNeg(remainingAudience))
}

export function estimateBatchCost(
  recipients: number,
  partPriceRials: number | undefined,
  segmentsPerMessage: number,
): number | null {
  if (partPriceRials === undefined || partPriceRials < 0 || segmentsPerMessage <= 0) return null
  return floorNonNeg(recipients) * costPerRecipient(partPriceRials, segmentsPerMessage)
}

/**
 * گیرندگان این دسته + هزینه + ماندهٔ اعتبار بعد از ارسال تخمینی.
 * اگر هزینه > اعتبار → recipients صفر و blockedReason پر.
 */
export function resolveBatchSize(input: BatchSizeInput): BatchSizeResult {
  const remaining = floorNonNeg(input.remainingAudience)
  const segments = Math.max(0, Math.trunc(input.segmentsPerMessage) || 0)
  const price = input.partPriceRials

  if (remaining <= 0) {
    return { recipients: 0, costRials: 0, balanceAfterRials: input.creditRials ?? null, blockedReason: "مخاطبی برای صف نمانده" }
  }

  let recipients = 0
  if (input.mode === "count") {
    recipients = Math.min(floorNonNeg(input.customCount ?? 0), remaining)
  } else if (input.mode === "budget") {
    if (price === undefined) {
      return {
        recipients: 0,
        costRials: null,
        balanceAfterRials: input.creditRials ?? null,
        blockedReason: "قیمت قطعه تنظیم نشده",
      }
    }
    recipients = recipientsAffordable(input.budgetRials ?? 0, price, segments, remaining)
  } else {
    // balance
    if (input.creditRials === null || input.creditRials === undefined) {
      return {
        recipients: 0,
        costRials: null,
        balanceAfterRials: null,
        blockedReason: "اعتبار پنل خوانده نشد",
      }
    }
    if (price === undefined) {
      return {
        recipients: 0,
        costRials: null,
        balanceAfterRials: input.creditRials,
        blockedReason: "قیمت قطعه تنظیم نشده",
      }
    }
    recipients = recipientsAffordable(input.creditRials, price, segments, remaining)
  }

  const costRials = estimateBatchCost(recipients, price, segments)
  const credit = input.creditRials

  if (costRials !== null && credit !== null && credit !== undefined && costRials > credit) {
    return {
      recipients: 0,
      costRials,
      balanceAfterRials: credit,
      blockedReason: "هزینه از اعتبار پنل بیشتر است",
    }
  }

  if (recipients <= 0) {
    return {
      recipients: 0,
      costRials: costRials ?? 0,
      balanceAfterRials: credit ?? null,
      blockedReason: input.mode === "count" ? "تعداد گیرنده را وارد کنید" : "با این بودجه گیرنده‌ای درنمی‌آید",
    }
  }

  return {
    recipients,
    costRials,
    balanceAfterRials: credit !== null && credit !== undefined && costRials !== null ? credit - costRials : credit ?? null,
    blockedReason: null,
  }
}
