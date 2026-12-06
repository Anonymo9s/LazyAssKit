/** فقط قالب‌هایی که مرورگر بدون افزونه نشان می‌دهد */
export const ALLOWED_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const
export type PhotoType = (typeof ALLOWED_PHOTO_TYPES)[number]

/** ۸ مگابایت — عکس گوشی امروزی زیر این می‌ماند و حافظهٔ سرور هم امن است */
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024

export function isAllowedPhotoType(value: string): value is PhotoType {
  return (ALLOWED_PHOTO_TYPES as readonly string[]).includes(value)
}
