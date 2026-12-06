// رستر اسلاید داخل مرورگر: مدل اسلاید ← `draw.ts` روی بوم ← `PNG`.
//
// پورت `web/rasterize.js` از `the earlier loyalty prototype`، **بدون** مسیر قدیمی.
// آنجا دو مسیر داشت: مسیر بوم (پیش‌فرض) و یک مسیر `foreignObject` که پشت
// `Rasterize.legacy` زنده مانده بود، به‌علاوهٔ `slideSpec` که نشانه‌گذاری
// `HTML` را دوباره به شیء اسلاید برمی‌گرداند.
//
// هیچ‌کدام اینجا معنی ندارند: در `LazyAssKit` خودِ شیء اسلاید در دست است و هیچ
// نشانه‌گذاری میانی‌ای ساخته نمی‌شود، و فونت را `next/font` نصب می‌کند نه
// `installCss`. حذف یک مسیر مرده بازنویسی منطق نیست — مسیر زنده دست‌نخورده است.
//
// ⚠️ فقط سمت کلاینت.

import { render, type RenderSpec } from "./draw"

export function blobOf(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((res, rej) => {
    canvas.toBlob((b) => (b ? res(b) : rej(new Error("ساخت PNG شکست خورد"))), "image/png")
  })
}

/**
 * بوم تک‌رنگ یعنی رندر خالی درآمده. نمونه‌برداری تُنُک است (هر ۱۰۰۹ پیکسل) تا
 * روی بوم ۱۰۸۰×۱۹۲۰ ارزان بماند؛ عدد اول است تا با هیچ الگوی تکرارشوندهٔ
 * تصویر هم‌گام نشود.
 */
export function isFlat(ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  const d = ctx.getImageData(0, 0, w, h).data
  const r = d[0]
  const g = d[1]
  const b = d[2]
  for (let i = 4; i < d.length; i += 4 * 1009) {
    if (d[i] !== r || d[i + 1] !== g || d[i + 2] !== b) return false
  }
  return true
}

/**
 * یک اسلاید را به `PNG` تبدیل می‌کند.
 *
 * **فایل خراب نمی‌دهیم:** اگر بوم تک‌رنگ درآمد (مرورگری که از پس رندر برنیامده)
 * خطای فارسی روشن می‌دهد، نه یک `PNG` خالی. همان قاعدهٔ مخزن مبدأ.
 */
export async function toPngSlide(spec: RenderSpec): Promise<Blob> {
  const canvas = document.createElement("canvas")
  await render(canvas, spec)
  const ctx = canvas.getContext("2d", { willReadFrequently: true })
  if (ctx && isFlat(ctx, canvas.width, canvas.height)) {
    throw new Error("رندر این مرورگر خالی درآمد. فایل خراب نمی‌دهیم — مرورگر دیگری امتحان کن.")
  }
  return blobOf(canvas)
}

/** `PNG` را به `data:` `URI` می‌برد — همان چیزی که مسیر `API` ذخیره می‌کند. */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const fr = new FileReader()
    fr.onload = () => res(String(fr.result))
    fr.onerror = () => rej(new Error("تبدیل PNG به data URI شکست خورد"))
    fr.readAsDataURL(blob)
  })
}
