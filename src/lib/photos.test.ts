import { describe, expect, it } from "vitest"
import { isAllowedPhotoType, photoAbsolutePath, photoRoot, photoStorageKey } from "./photos"

describe("photos", () => {
  it("فقط قالب‌های تصویری مجاز را می‌پذیرد", () => {
    expect(isAllowedPhotoType("image/jpeg")).toBe(true)
    expect(isAllowedPhotoType("image/png")).toBe(true)
    expect(isAllowedPhotoType("image/webp")).toBe(true)
    expect(isAllowedPhotoType("image/svg+xml")).toBe(false) // `SVG` اسکریپت اجرا می‌کند
    expect(isAllowedPhotoType("application/pdf")).toBe(false)
    expect(isAllowedPhotoType("text/html")).toBe(false)
  })

  it("کلید از شناسه‌های سرور ساخته می‌شود، نه نام ارسالی", () => {
    const key = photoStorageKey({
      tenantId: "11111111-1111-1111-1111-111111111111",
      patientId: "22222222-2222-2222-2222-222222222222",
      photoId: "33333333-3333-3333-3333-333333333333",
      mimeType: "image/jpeg",
    })
    expect(key).toBe(
      "11111111-1111-1111-1111-111111111111/22222222-2222-2222-2222-222222222222/33333333-3333-3333-3333-333333333333.jpg",
    )
  })

  it("مسیر داخل ریشه حل می‌شود", () => {
    const abs = photoAbsolutePath("tenant/patient/photo.jpg")
    expect(abs).not.toBeNull()
    expect(abs!.startsWith(photoRoot())).toBe(true)
  })

  it("پیمایش مسیر رد می‌شود، نه اینکه بیرون از ریشه بخواند", () => {
    expect(photoAbsolutePath("../../../etc/passwd")).toBeNull()
    expect(photoAbsolutePath("../secrets.env")).toBeNull()
    // ریشه‌ی خودش هم مسیر فایل نیست
    expect(photoAbsolutePath("")).toBeNull()
  })
})
