import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import {
  canonicalPhotoName,
  decodePngDataUrl,
  isUuid,
  readJson,
  slideFileName,
  sniffImageType,
  sniffVideoType,
  studioAbsolutePath,
  studioKeys,
  writeJsonAtomic,
} from "./storage"

const TENANT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
let root = ""
const previous = process.env.STUDIO_STORAGE_DIR

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "studio-test-"))
  process.env.STUDIO_STORAGE_DIR = root
})

afterAll(async () => {
  process.env.STUDIO_STORAGE_DIR = previous
  await rm(root, { recursive: true, force: true })
})

describe("مسیر ذخیره", () => {
  it("کلید عادی به مسیر مطلق داخل ریشه می‌رسد", () => {
    const p = studioAbsolutePath(studioKeys.photoIndex(TENANT))
    expect(p).not.toBeNull()
    expect(p!.startsWith(path.resolve(root))).toBe(true)
  })

  it("پیمایش مسیر رد می‌شود", () => {
    expect(studioAbsolutePath("../../etc/passwd")).toBeNull()
    expect(studioAbsolutePath(`${TENANT}/../../../secrets.json`)).toBeNull()
  })

  it("شناسهٔ غیر uuid اصلاً کلید نمی‌سازد", () => {
    expect(isUuid(TENANT)).toBe(true)
    expect(isUuid("../evil")).toBe(false)
    expect(() => studioKeys.photoIndex("../evil")).toThrow()
  })
})

describe("نوشتن اتمیک", () => {
  it("does not treat read errors other than ENOENT as an empty bank", async () => {
    const key = `${TENANT}/directory-instead-of-json`
    const { mkdir } = await import("node:fs/promises")
    await mkdir(studioAbsolutePath(key)!, { recursive: true })
    await expect(readJson(key, { sets: [] })).rejects.toThrow()
  })
  it("می‌نویسد، می‌خواند، و فایل موقت جا نمی‌گذارد", async () => {
    const key = studioKeys.photoIndex(TENANT)
    await writeJsonAtomic(key, { items: [{ id: "a" }] })
    expect(await readJson(key, { items: [] })).toEqual({ items: [{ id: "a" }] })

    const dir = path.dirname(studioAbsolutePath(key)!)
    const { readdir } = await import("node:fs/promises")
    expect((await readdir(dir)).filter((f) => f.endsWith(".tmp"))).toHaveLength(0)
  })

  it("فایل که نباشد، مقدار جایگزین برمی‌گردد", async () => {
    expect(await readJson(studioKeys.videoIndex(TENANT), { items: [] })).toEqual({ items: [] })
  })

  it("فایل خراب صدا می‌کند، بی‌صدا خالی نمی‌شود", async () => {
    const key = studioKeys.textBank(TENANT)
    const absolute = studioAbsolutePath(key)!
    const { mkdir, writeFile } = await import("node:fs/promises")
    await mkdir(path.dirname(absolute), { recursive: true })
    await writeFile(absolute, "{ این JSON نیست", "utf8")
    await expect(readJson(key, { sets: [] })).rejects.toThrow()
  })

  it("نوشتن پشت سر هم آخرین مقدار را می‌گذارد", async () => {
    const key = studioKeys.photoIndex(TENANT)
    await Promise.all([1, 2, 3, 4, 5].map((n) => writeJsonAtomic(key, { items: [{ id: n }] })))
    const raw = await readFile(studioAbsolutePath(key)!, "utf8")
    // نکتهٔ اصلی: فایل هرگز نصفه نیست — قابل `parse` است، هر کدام که برنده شود
    expect(() => JSON.parse(raw)).not.toThrow()
  })
})

describe("تشخیص نوع از بایت", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
  const webp = new Uint8Array([
    ...[..."RIFF"].map((c) => c.charCodeAt(0)),
    0, 0, 0, 0,
    ...[..."WEBP"].map((c) => c.charCodeAt(0)),
  ])
  const mp4 = new Uint8Array([0, 0, 0, 0x20, ...[..."ftyp"].map((c) => c.charCodeAt(0)), 0, 0, 0, 0])

  it("سه قالب عکس شناخته می‌شوند", () => {
    expect(sniffImageType(jpeg)).toBe("image/jpeg")
    expect(sniffImageType(png)).toBe("image/png")
    expect(sniffImageType(webp)).toBe("image/webp")
  })

  it("پسوند و Content-Type نقشی ندارند — HTML رد می‌شود", () => {
    const html = new Uint8Array([..."<!DOCTYPE html>"].map((c) => c.charCodeAt(0)))
    expect(sniffImageType(html)).toBeNull()
    expect(sniffVideoType(html)).toBeNull()
  })

  it("mp4 از ftyp شناخته می‌شود، عکس نه", () => {
    expect(sniffVideoType(mp4)).toBe("video/mp4")
    expect(sniffVideoType(jpeg)).toBeNull()
  })

  it("data URI هم پیشوند و هم بایت را می‌خواهد", () => {
    const b64 = Buffer.from(png).toString("base64")
    expect(decodePngDataUrl("data:image/png;base64," + b64)).not.toBeNull()
    // پیشوند درست، بایت دروغ
    expect(decodePngDataUrl("data:image/png;base64," + Buffer.from(jpeg).toString("base64"))).toBeNull()
    // بایت درست، پیشوند دروغ
    expect(decodePngDataUrl("data:image/jpeg;base64," + b64)).toBeNull()
  })
})

describe("نام قانونی عکس", () => {
  const base = { composition: "top", face: false, mimeType: "image/jpeg", existing: [] } as const

  it("نام را از لاین و ترکیب‌بندی می‌سازد، نه از نام کاربر", () => {
    expect(canonicalPhotoName({ ...base, line: "injections" })).toBe("injections-top-01.jpg")
    expect(canonicalPhotoName({ ...base, line: "injections", face: true })).toBe(
      "injections-face-top-01.jpg",
    )
  })

  it("نام تکراری شماره می‌گیرد", () => {
    expect(
      canonicalPhotoName({ ...base, line: "laser", existing: ["laser-top-01.jpg", "laser-top-02.jpg"] }),
    ).toBe("laser-top-03.jpg")
  })

  it("لاین با کاراکتر خطرناک رد می‌شود", () => {
    expect(() => canonicalPhotoName({ ...base, line: "../etc" })).toThrow()
    expect(() => canonicalPhotoName({ ...base, line: "لاین" })).toThrow()
  })
})

describe("نام فایل اسلاید", () => {
  it("از یک شروع می‌شود و صفر جلو می‌گیرد", () => {
    expect(slideFileName(1, "png")).toBe("slide-01.png")
    expect(slideFileName(12, "mp4")).toBe("slide-12.mp4")
  })
})
