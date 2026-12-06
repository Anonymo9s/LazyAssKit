// منطق خالص دوره‌های خدمت — تست‌پذیر، جدا از route.
//
// تصمیم مالک (2026-08-08): درآمد دوره **جلسه‌به‌جلسه** شناسایی می‌شود، نه یکجا هنگام خرید.
// پول هنگام خرید در `patient_packages.paid_amount` ثبت می‌شود، ولی هر جلسه رکورد خدمت
// خودش را با سهم خودش می‌سازد — پس سهم ارائه‌دهنده در همان ماهی که کار کرده تسویه می‌شود.
// نتیجهٔ جانبی مهم: موتور تسویه فاز ۳ هیچ تغییری لازم ندارد.
//
// تصمیم مالک (2026-08-11، v1.16): یک دوره می‌تواند **چند خدمت** داشته باشد، هرکدام
// با تعداد جلسهٔ خودش («دورهٔ پوست» = چند جلسه فیشال بعلاوهٔ چند جلسه پزشک).
// قیمت روی خودِ دوره است و مبلغ هر جلسه از تقسیم قیمت بر **جمع جلسه‌های همهٔ
// قلم‌ها** می‌آید — همان قاعده‌ای که از اول برای دورهٔ تک‌خدمتی بود.

/** یک قلم دوره: چند جلسه از یک خدمت */
export type PackageItem = { serviceId: string; sessions: number }

/** جمع جلسه‌های همهٔ قلم‌ها — مخرجِ تقسیم قیمت */
export function totalSessions(items: PackageItem[]): number {
  return items.reduce((sum, i) => sum + Math.max(0, i.sessions), 0)
}

/**
 * سهم ریالی جلسهٔ `index`‌اُم (از صفر) از قیمت کل دوره.
 * تقسیم دقیق است: جمع همهٔ جلسه‌ها **همیشه** برابر قیمت کل می‌شود، بدون رانش گردکردن.
 * (`10_000_000` ریال روی سه جلسه یعنی `3333334 + 3333333 + 3333333`.)
 */
export function sessionAmount(price: number, sessionsTotal: number, index: number): number {
  if (sessionsTotal <= 0 || index < 0 || index >= sessionsTotal) return 0
  return Math.floor((price * (index + 1)) / sessionsTotal) - Math.floor((price * index) / sessionsTotal)
}

/** جلسه‌های مانده؛ هرگز منفی نمی‌شود حتی اگر داده قدیمی ناسازگار باشد */
export function remainingSessions(sessionsTotal: number, sessionsUsed: number): number {
  return Math.max(0, sessionsTotal - sessionsUsed)
}

/** مانده به تفکیک خدمت — خوراک فهرست دوره‌های بیمار و فرم ثبت خدمت */
export function itemsRemaining(
  items: PackageItem[],
  usedByService: Record<string, number>,
): (PackageItem & { used: number; remaining: number })[] {
  return items.map((i) => {
    const used = usedByService[i.serviceId] ?? 0
    return { ...i, used, remaining: remainingSessions(i.sessions, used) }
  })
}

export type PackageConsumption = { ok: true; amount: number } | { ok: false; error: string }

/**
 * آیا این دوره برای این خدمت و این بیمار مصرف‌شدنی است؟
 * fail-closed: هر ناسازگاری خطای روشن می‌دهد، نه مبلغ صفرِ خاموش.
 *
 * `usedByService` از شمردن `service_records` می‌آید، نه از یک شمارنده — پس
 * شمارنده و واقعیت هرگز از هم جدا نمی‌افتند.
 */
export function consumeSession(
  pkg: {
    patientId: string
    price: number
    items: PackageItem[]
    usedByService: Record<string, number>
  },
  use: { patientId: string; serviceId: string },
): PackageConsumption {
  if (pkg.patientId !== use.patientId) return { ok: false, error: "این دوره برای بیمار دیگری است" }
  const item = pkg.items.find((i) => i.serviceId === use.serviceId)
  if (!item) return { ok: false, error: "این خدمت جزو این دوره نیست" }
  const used = pkg.usedByService[use.serviceId] ?? 0
  if (remainingSessions(item.sessions, used) === 0) {
    return { ok: false, error: "جلسه‌ای از این خدمتِ دوره باقی نمانده است" }
  }
  // شمارهٔ جلسه در **کل دوره** است، نه در قلم: قیمت روی کل دوره تقسیم می‌شود
  const usedTotal = pkg.items.reduce((sum, i) => sum + (pkg.usedByService[i.serviceId] ?? 0), 0)
  return { ok: true, amount: sessionAmount(pkg.price, totalSessions(pkg.items), usedTotal) }
}

export type PackageSalePriceInput = {
  catalog: number
  /** Explicit net sale price (legacy UI). Ignored when typed discounts are present. */
  offered?: number
  discountShared?: number
  discountClinic?: number
  /** Secretary or human manager (LAZ-67 canGrantDiscount) */
  canDiscount: boolean
}

export type PackageSalePriceOk = {
  ok: true
  price: number
  discountShared: number
  discountClinic: number
}

/**
 * قیمت فروش دوره + تفکیک تخفیف (LAZ-69).
 * - خالی = کاتالوگ، بدون تخفیف.
 * - گران‌تر از کاتالوگ ممنوع.
 * - تخفیف typed: shared + clinic؛ قیمت = کاتالوگ − جمع.
 * - فقط `offered` پایین‌تر از کاتالوگ (بدون typed): کل markdown → **shared** (پیش‌فرض).
 * - هر markdown > 0 فقط با canDiscount (منشی/مدیر)؛ فروشندهٔ نقش sales و ارائه‌دهنده 403.
 */
export function packageSalePrice(
  catalogOrInput: number | PackageSalePriceInput,
  offeredArg?: number,
  humanManagerArg?: boolean,
): PackageSalePriceOk | { ok: false; status: 400 | 403; error: string } {
  // Backward-compatible call shape used by older tests/callers:
  // packageSalePrice(catalog, offered, humanManager)
  const input: PackageSalePriceInput =
    typeof catalogOrInput === "number"
      ? {
          catalog: catalogOrInput,
          offered: offeredArg,
          canDiscount: humanManagerArg === true,
        }
      : catalogOrInput

  const { catalog, canDiscount } = input
  const typed =
    input.discountShared !== undefined || input.discountClinic !== undefined

  let discountShared = 0
  let discountClinic = 0
  let price: number

  if (typed) {
    discountShared = input.discountShared ?? 0
    discountClinic = input.discountClinic ?? 0
    if (discountShared < 0 || discountClinic < 0) {
      return { ok: false, status: 400, error: "تخفیف نمی‌تواند منفی باشد" }
    }
    if (discountShared + discountClinic > catalog) {
      return { ok: false, status: 400, error: "جمع تخفیف نمی‌تواند از قیمت کاتالوگ بیشتر باشد" }
    }
    price = catalog - discountShared - discountClinic
    if (input.offered !== undefined && input.offered !== price) {
      return {
        ok: false,
        status: 400,
        error: "قیمت فروش با تخفیف‌های مشترک و کلینیک هم‌خوان نیست",
      }
    }
  } else {
    price = input.offered ?? catalog
    if (price > catalog) {
      return { ok: false, status: 400, error: "قیمت فروش نمی‌تواند از قیمت کاتالوگ دوره بیشتر باشد" }
    }
    // Untyped markdown → shared (Owner default)
    discountShared = catalog - price
    discountClinic = 0
  }

  if (price <= 0) {
    return { ok: false, status: 400, error: "قیمت فروش باید بزرگ‌تر از صفر باشد" }
  }
  if ((discountShared > 0 || discountClinic > 0) && !canDiscount) {
    return {
      ok: false,
      status: 403,
      error: "تخفیف فروش دوره فقط از دسترسی منشی یا مدیریت ثبت می‌شود",
    }
  }
  return { ok: true, price, discountShared, discountClinic }
}
