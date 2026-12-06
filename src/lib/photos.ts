// گالری قبل/بعد پرونده (طرح `1e`، تصمیم مالک ۲۰۲۶-۰۸-۱۴).
//
// ⚠️ عکس بیمار حساس‌ترین دادهٔ این سیستم است. سه قاعده که نباید شکسته شوند:
//   ۱. فایل زیر `data/` می‌نشیند که هم در `.gitignore` است و در فایل نادیده‌گیری استقرار
//   ۲. هیچ‌وقت به‌صورت فایل ایستا سرو نمی‌شود — فقط از مسیر `API` با چک نقش
//   ۳. نام فایل از ورودی کاربر ساخته **نمی‌شود** (`uuid` سرور)، وگرنه
//      `../..` در نام، نوشتن را از پوشه بیرون می‌برد
import path from "node:path"

import { type PhotoType } from "@/lib/photos-shared"

export {
  ALLOWED_PHOTO_TYPES,
  isAllowedPhotoType,
  MAX_PHOTO_BYTES,
  type PhotoType,
} from "@/lib/photos-shared"

const EXTENSION: Record<PhotoType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
}

/**
 * ریشهٔ ذخیره. متغیر محیطی برای استقرار است؛ پیش‌فرض کنار خودِ برنامه می‌ماند.
 * `path.resolve` تا مسیر نسبی به `cwd` وابسته نماند.
 */
export function photoRoot(): string {
  return path.resolve(/* turbopackIgnore: true */ process.env.PHOTO_STORAGE_DIR ?? "data/photos")
}

/**
 * کلیدِ نسبی یک عکس. نام فایل `uuid` سرور است، نه نام ارسالی کاربر —
 * تنها راهی که پیمایش مسیر (`../`) را از ریشه غیرممکن می‌کند.
 */
export function photoStorageKey(input: {
  tenantId: string
  patientId: string
  photoId: string
  mimeType: PhotoType
}): string {
  return `${input.tenantId}/${input.patientId}/${input.photoId}.${EXTENSION[input.mimeType]}`
}

/**
 * کلید نسبی را به مسیر مطلق تبدیل می‌کند و **بیرون‌زدن از ریشه را رد می‌کند**.
 * کلید از پایگاه داده می‌آید، ولی دفاع در عمق: یک ردیف دستکاری‌شده نباید
 * بتواند `/etc/passwd` را سرو کند.
 */
export function photoAbsolutePath(storageKey: string): string | null {
  const root = photoRoot()
  const full = path.resolve(root, storageKey)
  const prefix = root + path.sep
  return full.startsWith(prefix) ? full : null
}
