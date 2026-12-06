// شکل ردیف `GET /api/v1/visits` — چهار صفحه (جریان امروز، پنل پزشک، صندوق و
// موبایل پزشک) همین را می‌خوانند، پس تایپش یک‌جا می‌ماند.
import type { AppointmentStatus } from "./appointment"

export type VisitRecord = {
  id: string
  /** شناسهٔ کاتالوگی — «انجام شد»ِ پنل ویزیت با همین مقایسه می‌شود، نه با نام (v1.30) */
  serviceId: string
  serviceName: string
  providerName: string
  amount: number
  discount: number
  /** LAZ-67 — تخفیف مشترک (قبل از پایهٔ درصد) */
  discountShared?: number
  /** LAZ-67 — تخفیف کلینیک (از سهم کلینیک) */
  discountClinic?: number
  /** پذیرش تأییدش کرده؟ خدمتِ ثبت‌شدهٔ پزشک تا تأیید `false` است (v1.15) */
  confirmed: boolean
  /** شرح ویزیت (v1.40) — دفترِ الحاقی با سربرگِ نام و تاریخ، نه متنِ ویرایش‌شدنی */
  note: string | null
}

export type VisitPayment = {
  id: string
  /** `refund` (v1.30): استرداد/اصلاح مدیر — از «گرفته‌شده» کم می‌شود */
  kind: "payment" | "discount" | "refund"
  method: "pos" | "cash" | "transfer" | "credit" | "cheque" | null
  amount: number
  /** سررسید چک یا نسیه (۲۰۲۶-۰۸-۱۷)؛ برای بقیهٔ روش‌ها همیشه `null` */
  dueDate: string | null
  /** شمارهٔ چک یا ارجاع بیرونی */
  reference: string | null
  createdAt: string
}

/** دریافتیِ دورهٔ همین روز (v1.30) — پول واقعی صندوق که به نوبتی نمی‌چسبد */
export type DayPackagePayment = {
  id: string
  patientPackageId: string
  amount: number
  method: "pos" | "cash" | "transfer" | "credit" | "cheque"
  /** `refund` = استردادِ لغو دوره (فاز ۶) — از دریافتی کم می‌شود */
  kind?: "payment" | "refund"
  createdAt: string
  patientName: string
  packageName: string | null
}

export type VisitRow = {
  id: string
  startsAt: string
  endsAt: string
  status: AppointmentStatus
  visitStartedAt: string | null
  visitEndedAt: string | null
  /** نقش «لاین» ردیف لاین دیگر را بی‌نام و بی‌مبلغ می‌بیند («رزرو») */
  restricted: boolean
  patient: {
    id: string
    name: string
    code: string
    phone: string | null
    /** LAZ-36 — `partial` یعنی خدمت/ویزیت/صندوق تا تکمیل پرونده قفل است */
    fileStatus?: "partial" | "complete"
    originLineId?: string | null
  } | null
  /** `id` خالی = نوبتِ بی‌خدمت (۲۰۲۶-۱۰-۱۰)؛ `name` آن‌وقت همان توضیح است */
  service: { id: string | null; name: string }
  /** توضیحِ منشی هنگام نوبت‌دادن */
  note?: string | null
  /** خدمت‌های همراهِ نوبت (۲۰۲۶-۱۰-۰۱) */
  extraServices?: { id: string; name: string }[]
  provider: { id: string; name: string; lineId: string | null } | null
  prepaidAmount: number
  /**
   * «مراجع خود لاین» (v2.06 / T-19): نوبت بدون اثر حسابداری؛ پنل ویزیت بدون خدمت
   * هم می‌تواند تمام شود و هر خدمت الصاقی سرور مبلغش را صفر می‌کند.
   */
  ownLineClient?: boolean
  /**
   * ص2: فاز بیعانه از `appointment.custom.deposit` — برای تصمیم مدیر روی غیبت.
   * `pending_no_show` یعنی هنوز عودت/نگه‌داری قطعی نشده.
   */
  depositPhase?: "none" | "held" | "pending_no_show" | "refunded" | "retained"
  /**
   * مبلغ بیعانه از custom.deposit (زیر کیف پول prepaidAmount آینه ۰ است).
   */
  depositAmount?: number
  /** فقط «بدهی روزهای قبل»: خدمتِ بی‌نوبت — `id` همان شناسهٔ رکورد است، نه نوبت */
  walkInRecordId?: string
  records: VisitRecord[]
  payments: VisitPayment[]
  totals: {
    total: number
    paid: number
    discount: number
    remaining: number
    unconfirmed: number
    settled: boolean
  }
}

export type VisitsResponse = {
  day: string
  rows: VisitRow[]
  /** نقش «لاین» همیشه خالی می‌گیرد (fail-closed) */
  packagePayments: DayPackagePayment[]
  /**
   * جمعِ دفتریِ روز (v1.30): پرداخت/استردادِ ثبت‌شده در این روز روی **هر**
   * نوبتی (بدهیِ دیروز که امروز تسویه شد همین‌جاست)، بعلاوهٔ پولِ گرفته‌شده
   * روی رکوردهای غیر دوره‌ایِ همین روز. نقش «لاین» صفر می‌گیرد.
   */
  /** `deferred` = چک و نسیهٔ همین روز — دریافتیِ کشو نیست */
  /** `olderVisits` = پرداختِ امروز بابت نوبت‌های روزهای قبل — جزو `payments` هست، جدا هم گزارش می‌شود */
  dayLedger: {
    payments: number
    deferred?: number
    refunds: number
    recordPaid: number
    olderVisits?: number
    /** پرداختِ نوبت + قسطِ دوره به تفکیکِ روش، استرداد منفی (۲۰۲۶-۱۰-۱۱) */
    byMethod?: Record<"pos" | "cash" | "transfer" | "cheque" | "credit", number>
    /** ص1: دفتر مشترک فعال است */
    cutover?: boolean
    /** ص1 ledger-backed received when cutover */
    received?: number
    /** ص3: held + pending_no_show بیعانه (breakdown; never add into received) */
    depositHeld?: number
    /** ص3: daily panel ON (default); false → exact legacy strip */
    dailyPanel?: boolean
    /** ص4: closing redesign ON (default OFF) */
    dailyClose?: boolean
    /** ص6: package ledger sync / method-required gates (default OFF) */
    moduleConnect?: boolean
  }
}

export const PAYMENT_METHOD_LABEL = {
  pos: "کارت‌خوان",
  /** Kept for historical rows / reports / Excel — not offered on new entry UIs */
  cash: "نقدی",
  transfer: "کارت‌به‌کارت",
  // «اعتبار مراجع» بود؛ مالک همیشه «نسیه» می‌گویدش و همان دقیق‌تر است (۲۰۲۶-۰۸-۱۷)
  credit: "نسیه",
  cheque: "چک",
} as const

export type PaymentMethodKey = keyof typeof PAYMENT_METHOD_LABEL

/**
 * Methods offered on new payment-entry toggles (LAZ-165 follow-up).
 * Clinic no longer accepts cash; `cash` stays in `PAYMENT_METHOD_LABEL` for display.
 */
export const PAYMENT_ENTRY_METHODS = (
  Object.keys(PAYMENT_METHOD_LABEL) as PaymentMethodKey[]
).filter((m) => m !== "cash")

/** Immediate till choosers (no deferred, no cash): کارت‌خوان + کارت‌به‌کارت */
export const TILL_ENTRY_METHODS = ["pos", "transfer"] as const satisfies readonly PaymentMethodKey[]

/** روش‌هایی که پول را همان لحظه نمی‌آورند، پس سررسید می‌خواهند */
export const DEFERRED_METHODS = ["credit", "cheque"] as const
export const isDeferredMethod = (m: string | null | undefined): boolean =>
  (DEFERRED_METHODS as readonly string[]).includes(m ?? "")
