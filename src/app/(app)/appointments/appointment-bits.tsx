// تایپ و جدول‌های مشترک نوبت. کارتِ قدیمیِ تقویم حذف شد — صفحهٔ نوبت‌ها حالا
// ردیف‌های ساعت طرح `3b` را نشان می‌دهد، نه کارت.
import type { AppointmentStatus } from "@/lib/appointment"

export type Appointment = {
  id: string
  patientId: string
  patientName: string
  patientCode: string
  serviceName: string
  providerName: string | null
  startsAt: string
  endsAt: string
  status: AppointmentStatus
}

export const STATUS_LABEL: Record<AppointmentStatus, string> = {
  booked: "رزرو",
  confirmed: "تأیید شده",
  done: "انجام شد",
  no_show: "غیبت",
  canceled: "لغو شده",
  arrived: "در صف",
  in_visit: "در ویزیت",
  expired: "منقضی",
}

/**
 * وضعیت پایانی دیگر دکمه ندارد. جدول **همان جدول سرور** است، نه کپی‌اش: نسخهٔ
 * تکراری قبلی `in_visit → canceled` را نداشت، پس نوبتی که بیمارش وسط ویزیت
 * رفته بود از رابط اصلاً قابل لغو نبود هرچند سرور می‌پذیرفت.
 */
export { NEXT as NEXT_STATUS } from "@/lib/appointment"
