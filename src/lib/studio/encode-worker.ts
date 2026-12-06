// رمزگذاری خروجی ویدیویی — داخل `Worker`.
//
// چرا `Worker`: رمزگذاری ده ثانیه ویدیو چند ثانیه طول می‌کشد و روی نخ اصلی
// رابط را قفل می‌کند (`KICKOFF-STUDIO.md`).
//
// ⚠️ اینجا **هیچ فونتی لازم نیست**. متن قبلاً روی نخ اصلی کشیده شده و به‌صورت
// یک `ImageBitmap` رسیده. هر فریم فقط دو `drawImage` است: فریم ویدیو با برازش
// `cover`، بعد همان روکش. چون همهٔ لایه‌های روکش `source-over` با آلفا هستند،
// نتیجه با کشیدن مرحله‌به‌مرحله روی خودِ فریم یکی است.
//
// صدا: `mediabunny` شیار صوتی مبدأ را خودش می‌آورد. کلیپ بی‌صدا هم بی‌صدا و
// **بدون خطا** خارج می‌شود.

export type EncodeRequest = {
  /** آدرس کلیپ مبدأ — `Worker` خودش با کوکی هم‌مبدأ می‌گیردش */
  url: string
  overlay: ImageBitmap
  width: number
  height: number
  frameRate: number
  bitrate: number
}

export type EncodeMessage =
  | { type: "progress"; value: number }
  | { type: "done"; buffer: ArrayBuffer }
  | { type: "error"; message: string }

const post = (message: EncodeMessage, transfer?: Transferable[]) =>
  (self as unknown as Worker).postMessage(message, transfer ?? [])

self.onmessage = async (event: MessageEvent<EncodeRequest>) => {
  const req = event.data
  try {
    // `import` پویا: `mediabunny` فقط وقتی خروجی ویدیویی گرفته شود بار می‌شود
    const {
      ALL_FORMATS,
      BlobSource,
      BufferTarget,
      Conversion,
      Input,
      Mp4OutputFormat,
      Output,
    } = await import("mediabunny")

    const response = await fetch(req.url)
    if (!response.ok) throw new Error("کلیپ مبدأ بار نشد")
    const blob = await response.blob()

    const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) })
    const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() })

    const canvas = new OffscreenCanvas(req.width, req.height)
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new Error("بوم خروجی ساخته نشد")

    const conversion = await Conversion.init({
      input,
      output,
      video: {
        width: req.width,
        height: req.height,
        fit: "cover",
        frameRate: req.frameRate,
        codec: "avc",
        bitrate: req.bitrate,
        process: (sample: {
          draw: (ctx: OffscreenCanvasRenderingContext2D, x: number, y: number, w: number, h: number) => void
          displayWidth: number
          displayHeight: number
        }) => {
          // برازش `cover` دستی: کلیپ مبدأ `720×1280` است و باید تا `1080×1920`
          // بزرگ شود بدون اینکه کشیده شود
          const s = Math.max(req.width / sample.displayWidth, req.height / sample.displayHeight)
          const w = sample.displayWidth * s
          const h = sample.displayHeight * s
          ctx.clearRect(0, 0, req.width, req.height)
          sample.draw(ctx, (req.width - w) / 2, (req.height - h) / 2, w, h)
          ctx.drawImage(req.overlay, 0, 0)
          return canvas
        },
      },
    })

    conversion.onProgress = (value: number) => post({ type: "progress", value })

    await conversion.execute()

    const buffer = (output.target as { buffer: ArrayBuffer | null }).buffer
    if (!buffer) throw new Error("خروجی ویدیویی ساخته نشد")
    post({ type: "done", buffer }, [buffer])
  } catch (error) {
    // **فایل خراب نمی‌دهیم**: خطا برمی‌گردد تا رابط پیام فارسی روشن بدهد
    post({ type: "error", message: error instanceof Error ? error.message : "رمزگذاری شکست خورد" })
  }
}
