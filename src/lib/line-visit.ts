// «ویزیت مراجع لاین» (v1.82، تصمیم مالک ۲۰۲۶-۰۹-۳۰) و «مراجع خود لاین» (v2.06).
//
// v1.82: پیاده‌سازی با خدمتِ صفرریالی در همان لاین (`LINE_VISIT_SERVICE_NAME`) —
// رکورد خدمت با مبلغ صفر ساخته می‌شد. این خدمت‌ها عمداً نگه داشته می‌شوند
// (تاریخچه + مسیر مهاجرت expand→migrate→contract)؛ نوبت‌های تازهٔ صریح از
// پرچم `appointments.own_line_client` می‌روند و دیگر خدمت نمی‌گیرند.
// این فایل بدون `@/db` است تا پنل نوبت (کلاینت) بتواند قاعده را وارد کند.
export const LINE_VISIT_SERVICE_NAME = "ویزیت مراجع لاین (بدون هزینه)"

/** برچسب نمایشی نوبتِ «مراجع خود لاین» وقتی توضیح خالی است */
export const OWN_LINE_CLIENT_LABEL = "مراجع خود لاین"

/**
 * خطای مالکیت (T-19 / owner): پرچم فقط وقتی مالک پرونده = لاین ارائه‌دهنده.
 * همان متن در UI hint و `400` سرور.
 */
export const OWN_LINE_CLIENT_OWNERSHIP_ERROR =
  "مراجع خود لاین فقط وقتی مالکیت پرونده با لاین ارائه‌دهنده یکی است"

/** مراجع خودِ لاین پیش ارائه‌دهندهٔ همان لاین — کلینیک (`null`) هرگز نه */
export function isOwnLineVisit(patientLineId: string | null, providerLineId: string | null): boolean {
  return patientLineId !== null && providerLineId !== null && patientLineId === providerLineId
}

/**
 * آیا پرچم «مراجع خود لاین» برای این بیمار/ارائه‌دهنده مجاز است؟
 * وقتی پرچم خاموش است همیشه true؛ وقتی روشن است فقط با مالکیت هم‌لاین.
 */
export function ownLineClientOwnershipAllowed(
  ownLineClient: boolean,
  patientOriginLineId: string | null,
  providerLineId: string | null,
): boolean {
  if (!ownLineClient) return true
  return isOwnLineVisit(patientOriginLineId, providerLineId)
}

/**
 * نوبتِ «مراجع خود لاین» (v2.06) حسابداری صفر دارد. اگر بعداً خدمتی به همان
 * نوبت بچسبد (پنل ویزیت قبلاً بدون پرچم مجبور به ثبت خدمت می‌کرد)، مبلغ باید
 * صفر بماند — کلاینت و کاتالوگ حق ندارند قیمت را زنده کنند.
 */
export function amountForOwnLineClientAppointment(ownLineClient: boolean, amount: number): number {
  return ownLineClient ? 0 : amount
}

