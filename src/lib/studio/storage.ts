// ذخیره‌سازی استودیو روی دیسک — آینهٔ `src/lib/photos.ts`.
//
// ⚠️ عکس پس‌زمینهٔ استودیو دادهٔ بیمار **نیست**، ولی سه قاعدهٔ `photos.ts` باز هم
// برقرارند و به همان دلیل‌ها:
//   ۱. فایل زیر `data/` می‌نشیند که هم در `.gitignore` است و در فایل نادیده‌گیری استقرار
//   ۲. هیچ‌وقت فایل ایستا سرو نمی‌شود — فقط از مسیر `API` با چک نقش و `tenantId`
//   ۳. نام فایل از ورودی کاربر ساخته **نمی‌شود** (`uuid` سرور)، وگرنه `../..`
//      در نام، نوشتن را از پوشه بیرون می‌برد
//
// روی پلتفرم میزبانی دیسک `studio` روی `/app/data/studio` سوار است و
// `STUDIO_STORAGE_DIR` باید همان را نشان بدهد — دقیقاً همان‌طور که
// `PHOTO_STORAGE_DIR` دیسک `photos` را دنبال می‌کند. بدون دیسک دائم، هر دیپلوی
// کل انبار و خروجی‌ها را پاک می‌کند.
import { randomUUID } from "node:crypto"
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises"
import path from "node:path"

import {
  type Composition,
  type ImageType,
  type MediaIndex,
  type PhotoEntry,
  type TextBank,
  type VideoEntry,
  type VideoType,
} from "./types"

export { ALLOWED_IMAGE_TYPES, ALLOWED_VIDEO_TYPES } from "./types"
export type { ImageType, VideoType } from "./types"

/** ۸ مگابایت — همان `MAX_PHOTO_BYTES` */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024
/** ۲۴ مگابایت — کلیپ `b-roll` ده‌ثانیه‌ای زیر این می‌ماند */
export const MAX_VIDEO_BYTES = 24 * 1024 * 1024

const IMAGE_EXTENSION: Record<ImageType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
}

/**
 * ریشهٔ ذخیره. متغیر محیطی برای استقرار است؛ پیش‌فرض کنار خودِ برنامه می‌ماند.
 * `path.resolve` تا مسیر نسبی به `cwd` وابسته نماند.
 */
export function studioRoot(): string {
  return path.resolve(/* turbopackIgnore: true */ process.env.STUDIO_STORAGE_DIR ?? "data/studio")
}

/**
 * کلید نسبی را به مسیر مطلق تبدیل می‌کند و **بیرون‌زدن از ریشه را رد می‌کند**.
 * دفاع در عمق: کلید از فایل فهرست می‌آید، و یک فهرستِ دستکاری‌شده نباید بتواند
 * `/etc/passwd` را سرو کند.
 */
export function studioAbsolutePath(storageKey: string): string | null {
  const root = studioRoot()
  const full = path.resolve(root, storageKey)
  const prefix = root + path.sep
  return full.startsWith(prefix) ? full : null
}

/**
 * `tenantId` از نشست می‌آید نه از ورودی، ولی چون مستقیم وارد مسیر می‌شود باز هم
 * چک می‌شود: هر چیزی جز `uuid` رد است.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(value: string): boolean {
  return UUID.test(value)
}

function tenantKey(tenantId: string): string {
  if (!isUuid(tenantId)) throw new Error("شناسهٔ مجموعه نامعتبر است")
  return tenantId
}

export const studioKeys = {
  photoIndex: (t: string) => `${tenantKey(t)}/bg/index.json`,
  photoFile: (t: string, id: string, mimeType: ImageType) =>
    `${tenantKey(t)}/bg/${id}.${IMAGE_EXTENSION[mimeType]}`,
  videoIndex: (t: string) => `${tenantKey(t)}/video/index.json`,
  videoFile: (t: string, id: string) => `${tenantKey(t)}/video/${id}.mp4`,
  textBank: (t: string) => `${tenantKey(t)}/text-bank.json`,
  outputDir: (t: string, id: string) => `${tenantKey(t)}/outputs/${id}`,
  outputSet: (t: string, id: string) => `${tenantKey(t)}/outputs/${id}/set.json`,
  outputsRoot: (t: string) => `${tenantKey(t)}/outputs`,
}

// ── خواندن و نوشتن اتمیک ──────────────────────────────────────────────

export async function readJson<T>(storageKey: string, fallback: T): Promise<T> {
  const absolute = studioAbsolutePath(storageKey)
  if (!absolute) throw new Error("مسیر ذخیره نامعتبر است")
  const raw = await readFile(absolute, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null
    throw error
  })
  if (raw === null) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    // فایل خراب بهتر است صدا کند تا اینکه بی‌صدا به فهرست خالی برگردد و
    // نوشتن بعدی رویش بنویسد.
    throw new Error(`فایل ${path.basename(storageKey)} خوانا نیست`)
  }
}

/**
 * نوشتن اتمیک: فایل موقت، بعد `rename`.
 *
 * ⚠️ بدون این، دو آپلود هم‌زمان فهرست را نصفه‌کاره روی هم می‌نویسند و
 * `index.json` خراب می‌شود. `rename` روی همان `volume` اتمیک است، پس فایل موقت
 * عمداً **کنار** مقصد ساخته می‌شود نه در `os.tmpdir()`.
 *
 * ⚠️ روی ویندوز `rename` روی فایل موجود گاهی `EPERM` می‌دهد وقتی فرآیند دیگری
 * همان لحظه مقصد را باز دارد — با دو نوشتن هم‌زمان در تست دیده شد، نه با
 * خواندن کد. لینوکس (پلتفرم میزبانی) این مشکل را ندارد، ولی توسعه روی ویندوز است و
 * نباید بترکد. چند تلاش کوتاه کافی است؛ پنجرهٔ تداخل چند میلی‌ثانیه است.
 */
const RENAME_RETRIES = 5

export async function writeJsonAtomic(storageKey: string, value: unknown): Promise<void> {
  const absolute = studioAbsolutePath(storageKey)
  if (!absolute) throw new Error("مسیر ذخیره نامعتبر است")
  await mkdir(path.dirname(absolute), { recursive: true })
  const tmp = `${absolute}.${randomUUID()}.tmp`
  await writeFile(tmp, JSON.stringify(value, null, 2), "utf8")
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(tmp, absolute)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      const transient = code === "EPERM" || code === "EACCES" || code === "EBUSY"
      if (!transient || attempt >= RENAME_RETRIES) {
        await unlink(tmp).catch(() => undefined)
        throw error
      }
      await new Promise((r) => setTimeout(r, 10 * (attempt + 1)))
    }
  }
}

export async function writeBytes(storageKey: string, bytes: Uint8Array): Promise<void> {
  const absolute = studioAbsolutePath(storageKey)
  if (!absolute) throw new Error("مسیر ذخیره نامعتبر است")
  await mkdir(path.dirname(absolute), { recursive: true })
  await writeFile(absolute, bytes)
}

export function readPhotoIndex(tenantId: string): Promise<MediaIndex<PhotoEntry>> {
  return readJson<MediaIndex<PhotoEntry>>(studioKeys.photoIndex(tenantId), { items: [] })
}

export function readVideoIndex(tenantId: string): Promise<MediaIndex<VideoEntry>> {
  return readJson<MediaIndex<VideoEntry>>(studioKeys.videoIndex(tenantId), { items: [] })
}

export function readTextBank(tenantId: string): Promise<TextBank> {
  return readJson<TextBank>(studioKeys.textBank(tenantId), { sets: [] })
}

// ── تشخیص نوع فایل از بایت‌های خودش ───────────────────────────────────

/**
 * نوع فایل **از بایت‌های خودش** درمی‌آید، نه از پسوند و نه از `Content-Type`.
 * هر دوی آن‌ها را فرستنده تعیین می‌کند؛ یک `HTML` با نام `.jpg` و
 * `Content-Type: image/jpeg` وگرنه روی دیسک می‌نشست.
 */
export function sniffImageType(bytes: Uint8Array): ImageType | null {
  if (bytes.length < 12) return null
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg"
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return "image/png"
  }
  const ascii = (i: number, s: string) =>
    s.split("").every((c, k) => bytes[i + k] === c.charCodeAt(0))
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp"
  return null
}

/** `mp4` با `ftyp` در بایت چهار — همان چک `KICKOFF-STUDIO.md` */
export function sniffVideoType(bytes: Uint8Array): VideoType | null {
  if (bytes.length < 12) return null
  const ftyp = "ftyp".split("").every((c, k) => bytes[4 + k] === c.charCodeAt(0))
  return ftyp ? "video/mp4" : null
}

/**
 * `PNG` اسلاید از مرورگر به‌صورت `data:` `URI` می‌آید. **هم پیشوند و هم بایت
 * جادویی** چک می‌شود: پیشوند را فرستنده می‌نویسد، پس تنها ضمانت واقعی بایت است.
 */
export function decodePngDataUrl(dataUrl: string): Uint8Array | null {
  const prefix = "data:image/png;base64,"
  if (!dataUrl.startsWith(prefix)) return null
  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(Buffer.from(dataUrl.slice(prefix.length), "base64"))
  } catch {
    return null
  }
  if (bytes.length > MAX_IMAGE_BYTES) return null
  return sniffImageType(bytes) === "image/png" ? bytes : null
}

// ── نام قانونی عکس ────────────────────────────────────────────────────

const SAFE_SEGMENT = /^[a-z][a-z0-9-]{0,31}$/

/**
 * نام معنادار عکس را **سرور** می‌سازد، از لاین و ترکیب‌بندیِ فرم — نه از نام
 * فایل کاربر.
 *
 * ⚠️ چرا نام معنادار اصلاً لازم است: `pickPhoto` در `compose.ts` عیناً روی رشتهٔ
 * نام تطبیق می‌زند (`-top-`، `-bottom-`، `-quiet-`، `texture-full-`). اگر نام
 * `uuid` باشد، چیدن خودکار عکس کور می‌شود و همهٔ اسلایدها به پلهٔ آخر می‌افتند.
 * فایل روی دیسک همچنان `uuid` است؛ این فقط ابرداده است.
 */
export function canonicalPhotoName(input: {
  line: string
  composition: Composition
  face: boolean
  mimeType: ImageType
  existing: readonly string[]
}): string {
  const line = input.line.trim().toLowerCase()
  if (!SAFE_SEGMENT.test(line)) throw new Error("نام لاین باید حروف لاتین کوچک باشد")
  const stem = `${line}-${input.face ? "face-" : ""}${input.composition}`
  const taken = new Set(input.existing)
  for (let n = 1; n < 1000; n++) {
    const candidate = `${stem}-${String(n).padStart(2, "0")}.${IMAGE_EXTENSION[input.mimeType]}`
    if (!taken.has(candidate)) return candidate
  }
  throw new Error("شمار عکس‌های این ترکیب‌بندی پر شده است")
}

/**
 * نام کلیپ — پاک‌سازی‌شدهٔ نام فایل کاربر، با پسوندی که **سرور** می‌گذارد.
 *
 * ⚠️ برخلاف عکس، نام کلیپ در هیچ منطقی تفسیر نمی‌شود؛ فقط برچسبِ رابط است. ولی
 * باید **پایدار** بماند: اگر هر آپلود نام تازه بگیرد، اجرای دوبارهٔ اسکریپت
 * بارگذاری نمی‌تواند بفهمد کلیپ از قبل هست و انبار دوتایی می‌شود.
 *
 * پاک‌سازی سخت‌گیرانه است — فقط حروف کوچک لاتین و رقم و خط تیره — پس نه `../`
 * می‌ماند نه نقطهٔ اضافه. فایل روی دیسک همچنان `uuid` نام دارد.
 */
export function videoDisplayName(clientName: string, line: string): string {
  const stem = String(clientName)
    .split(/[\/]/)
    .pop()!
    .replace(/\.[a-z0-9]+$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60)
  const base = stem || line.toLowerCase().replace(/[^a-z0-9-]+/g, "-") || "broll"
  return `${base}.mp4`
}

/** نام اسلاید داخل پوشهٔ خروجی — `n` از یک */
export function slideFileName(n: number, kind: "png" | "mp4"): string {
  return `slide-${String(n).padStart(2, "0")}.${kind}`
}
