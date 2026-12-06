// شکل دادهٔ استودیو روی دیسک — تنها قرارداد بین مسیرهای `API` و رابط.
//
// ⚠️ هیچ‌کدام از این‌ها جدول پایگاه داده نیست و نباید بشود. `CONTRACTS.md`
// تغییر `schema` را به سشن معماری سپرده و این طرح عمداً بدون جدول تازه چیده
// شده: همه‌چیز فایل روی دیسک است، زیر `data/studio/{tenantId}/`.

import type { Slide } from "./compose"
import type { Format } from "./tokens"

export type { Format } from "./tokens"

/**
 * ترکیب‌بندی عکس — همان چیزی که در نام فایل انبار مبدأ آمده بود.
 * `pickPhoto` **از روی نام** تصمیم می‌گیرد، نه از روی این کلید؛ این فقط برای
 * نشان دادن در رابط و ساختن نام قانونی است.
 */
export const COMPOSITIONS = ["top", "bottom", "quiet", "full"] as const
export type Composition = (typeof COMPOSITIONS)[number]

/**
 * قالب‌هایی که مرورگر بدون افزونه نشان می‌دهد — همان فهرست `photos.ts`.
 * اینجا تعریف شده نه در `storage.ts`، چون `storage.ts` فقط سرور است و کلاینت
 * هم این تایپ را لازم دارد.
 */
export const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const
export type ImageType = (typeof ALLOWED_IMAGE_TYPES)[number]

export const ALLOWED_VIDEO_TYPES = ["video/mp4"] as const
export type VideoType = (typeof ALLOWED_VIDEO_TYPES)[number]

export type PhotoEntry = {
  /** `uuid` سرور — نام فایل روی دیسک هم همین است */
  id: string
  /**
   * نام قانونی و معنادار: `{line}-{face-}{composition}-{NN}.jpg`.
   *
   * ⚠️ این رشته تزئینی نیست. `pickPhoto` در `compose.ts` عیناً روی همین نام
   * تطبیق می‌زند (`-top-`، `-bottom-`، `-quiet-`، `texture-full-`). فایل روی
   * دیسک به دلیل امنیتی `uuid` نام دارد، پس نام معنادار باید اینجا بماند وگرنه
   * چیدن خودکار عکس کور می‌شود.
   */
  name: string
  /** لاین محتوا یا دستهٔ انبار (`injections`، `facial`، `texture`، ...) */
  line: string
  composition: Composition
  /** عکس شامل صورت است — پیشوند `face-` در نام */
  face: boolean
  mimeType: ImageType
  byteSize: number
  createdAt: string
}

export type VideoEntry = {
  id: string
  name: string
  line: string
  mimeType: VideoType
  byteSize: number
  createdAt: string
}

export type MediaIndex<T> = { items: T[] }

/**
 * یک سری متن کامل — یک پست یا استوری تمام، نه تکه.
 *
 * ⚠️ `reviewed` را **فقط سرور** تعیین می‌کند. هر سری‌ای که از خود سایت اضافه یا
 * ویرایش شود `false` می‌گیرد و نشان «تأیید پزشکی نشده» می‌خورد. هیچ مسیری
 * اجازه ندارد این مقدار را از بدنهٔ درخواست بخواند.
 */
export type TextSet = {
  id: string
  title: string
  line: string
  /** ستون محتوایی: اعتماد، آموزشی، تعامل، ... */
  pillar?: string
  format: Format
  /** شمار اسلایدها — از خود متن حساب می‌شود، ورودی کاربر نیست */
  slides: number
  reviewed: boolean
  /** متن کامل سری؛ اسلایدها با یک خط تنهای `---` جدا می‌شوند */
  text: string
  caption?: string
  hashtags?: string
  createdAt: string
  updatedAt: string
}

export type TextBank = { sets: TextSet[] }

/** یک فایل ساخته‌شده داخل پوشهٔ یک سری خروجی */
export type OutputAsset = {
  /** شمارهٔ اسلاید، از یک */
  slide: number
  kind: "png" | "mp4"
  /** نام فایل نسبت به پوشهٔ همان سری */
  file: string
  byteSize: number
  updatedAt: string
}

export type OutputSet = {
  id: string
  title: string
  format: Format
  line: string
  /**
   * از سری متن مبدأ به ارث می‌رسد و روی کارت خروجی هم دیده می‌شود، تا موقع
   * انتشار یادت بماند. **جلوی خروجی گرفتن را نمی‌گیرد — فقط نشان می‌دهد.**
   */
  reviewed: boolean
  /** سری متنی که از انبار برداشته شد، اگر دستی تایپ نشده باشد */
  sourceTextSetId?: string
  slides: Slide[]
  assets: OutputAsset[]
  createdAt: string
  updatedAt: string
}

export type OutputSummary = Omit<OutputSet, "slides" | "assets"> & {
  slideCount: number
  assetCount: number
}

/** پاسخ `GET /api/v1/studio/data` — یک رفت‌وبرگشت برای کل تب */
export type StudioData = {
  textBank: TextSet[]
  photos: PhotoEntry[]
  videos: VideoEntry[]
}
