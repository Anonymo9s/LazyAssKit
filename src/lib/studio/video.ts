// خروجی ویدیویی — متن سوخته روی کلیپ.
//
// تصمیم‌های قفل‌شدهٔ مالک (`KICKOFF-STUDIO.md`):
//   • روش: **داخل مرورگر با `WebCodecs`** — نه `ffmpeg` روی سرور. `ffmpeg` عمداً
//     رد شد: نباید در `Docker` کلینیک بنشیند، نه از نظر منابع نه سطح حمله.
//   • ابعاد: **`1080×1920`**، همان استوری. کلیپ منبع `720×1280` است و بزرگ می‌شود.
//   • **صدای کلیپ نگه داشته می‌شود** (تصمیم ۲۰۲۶-۰۸-۲۵). کلیپ بی‌صدا هم بی‌صدا و
//     بدون خطا خارج می‌شود.
//   • متن **ثابت** می‌ماند، فقط ویدیو حرکت می‌کند. انیمیشن متن در دامنه نیست.
//
// آنچه در دامنه نیست: برش، اتصال چند کلیپ، افکت گذار، موسیقی، زیرنویس
// زمان‌بندی‌شده. یک کلیپ، یک متن ثابت، یک خروجی.
//
// ⚠️ فقط کلاینت.

import { paintOverlay, ready, type RenderSpec } from "./draw"
import type { EncodeMessage, EncodeRequest } from "./encode-worker"
import { isFlat } from "./rasterize"

/** استوری اینستاگرام — تصمیم قفل‌شدهٔ مالک */
export const VIDEO_WIDTH = 1080
export const VIDEO_HEIGHT = 1920
/**
 * ۳۰ فریم و حدود ۶٫۵ مگابیت بر ثانیه: کلیپ ده‌ثانیه‌ای حدود ۸ مگابایت می‌شود،
 * زیر سقف ده مگابایتی که مالک گفت، و برای استوری اینستاگرام کافی است.
 */
export const VIDEO_FPS = 30
export const VIDEO_BITRATE = 6_500_000

export class VideoUnsupportedError extends Error {
  constructor() {
    super(
      "این مرورگر خروجی ویدیویی نمی‌گیرد (`WebCodecs` ندارد). " +
        "روی کروم دسکتاپ یا اندروید امتحان کن، یا همین اسلاید را `PNG` بگیر.",
    )
    this.name = "VideoUnsupportedError"
  }
}

/**
 * `WebCodecs` روی هر مرورگری نیست — روی `iOS` قدیمی احتمالاً نه.
 * **فایل خراب نمی‌دهیم**: اگر نبود، پیام فارسی روشن و پیشنهاد `PNG`.
 */
export function canEncodeVideo(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof VideoEncoder !== "undefined" &&
    typeof OffscreenCanvas !== "undefined" &&
    typeof createImageBitmap === "function"
  )
}

/**
 * یک اسلاید را روی یک کلیپ می‌سوزاند و `mp4` برمی‌گرداند.
 *
 * `onProgress` عددی بین صفر و یک می‌دهد — رابط نوار پیشرفت را از همین می‌سازد.
 */
export async function renderSlideVideo(
  spec: RenderSpec,
  clipUrl: string,
  onProgress?: (value: number) => void,
): Promise<Blob> {
  if (!canEncodeVideo()) throw new VideoUnsupportedError()

  // روکش **یک بار** ساخته می‌شود، روی نخ اصلی جایی که فونت هست
  await ready()
  const overlayCanvas = document.createElement("canvas")
  paintOverlay(overlayCanvas, { ...spec, fmt: "story" })
  const overlay = await createImageBitmap(overlayCanvas)

  const worker = new Worker(new URL("./encode-worker.ts", import.meta.url), { type: "module" })
  const request: EncodeRequest = {
    url: clipUrl,
    overlay,
    width: VIDEO_WIDTH,
    height: VIDEO_HEIGHT,
    frameRate: VIDEO_FPS,
    bitrate: VIDEO_BITRATE,
  }

  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<EncodeMessage>) => {
      const message = event.data
      if (message.type === "progress") onProgress?.(message.value)
      else if (message.type === "done") resolve(message.buffer)
      else reject(new Error(message.message))
    }
    worker.onerror = (event) => reject(new Error(event.message || "رمزگذاری شکست خورد"))
    worker.postMessage(request, [overlay])
  }).finally(() => worker.terminate())

  const blob = new Blob([buffer], { type: "video/mp4" })
  await assertPlayable(blob)
  return blob
}

/**
 * ⚠️ **خروجی را واقعاً باز کن و یک فریم وسطش را چک کن** — نه فقط اینکه فایل
 * ساخته شد (`KICKOFF-STUDIO.md`).
 *
 * فایلی که مرورگر نتواند بازش کند، یا فریمی که تک‌رنگ درآمده، یعنی رمزگذاری
 * شکست خورده ولی بایت تولید شده. آن فایل نباید به دست مالک برسد.
 */
async function assertPlayable(blob: Blob): Promise<void> {
  const url = URL.createObjectURL(blob)
  try {
    const video = document.createElement("video")
    video.muted = true
    video.preload = "auto"
    video.src = url
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve()
      video.onerror = () => reject(new Error("خروجی ساخته شد ولی مرورگر نتوانست بازش کند"))
      setTimeout(() => reject(new Error("خواندن خروجی ویدیویی زمان‌بر شد")), 20_000)
    })
    if (!video.duration || !Number.isFinite(video.duration)) {
      throw new Error("خروجی ویدیویی طول معتبری ندارد")
    }
    await new Promise<void>((resolve, reject) => {
      video.onseeked = () => resolve()
      video.onerror = () => reject(new Error("پرش به وسط خروجی ویدیویی شکست خورد"))
      video.currentTime = video.duration / 2
      setTimeout(() => reject(new Error("پرش به وسط خروجی ویدیویی زمان‌بر شد")), 20_000)
    })

    const canvas = document.createElement("canvas")
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    const ctx = canvas.getContext("2d", { willReadFrequently: true })
    if (!ctx) return
    ctx.drawImage(video, 0, 0)
    if (isFlat(ctx, canvas.width, canvas.height)) {
      throw new Error("فریم وسط خروجی تک‌رنگ است — فایل خراب تحویل نمی‌دهیم")
    }
  } finally {
    URL.revokeObjectURL(url)
  }
}
