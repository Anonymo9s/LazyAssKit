import { smsConfigured } from "./sms"

/** صریح: هرگز به سرویس‌دهنده نزن (تست/لوکال) */
export function smsDeliveryDryRun(): boolean {
  const v = process.env.SMS_DRY_RUN
  return v === "1" || v === "true"
}

/**
 * اجازهٔ «ارسال ساختگی» برای کمپین: SMS_DRY_RUN یا (غیرprod و بدون پیکربندی).
 * اعتبار پنل را خرج نمی‌کند؛ فقط وضعیت outbox را جلو می‌برد.
 */
export function allowSmsDryDelivery(): boolean {
  if (smsDeliveryDryRun()) return true
  return process.env.NODE_ENV !== "production" && !smsConfigured()
}
