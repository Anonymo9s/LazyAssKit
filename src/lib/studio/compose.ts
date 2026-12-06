// چیدن اسلایدها بدون هوش مصنوعی — پورت مستقیم `web/compose.js` از
// `the earlier loyalty prototype`. منطق دست‌نخورده است؛ فقط تایپ اضافه شده.
//
// یک ورودی دارد: متن خام کاربر (`composeManual`). سری‌های آمادهٔ انبار هم همین
// متن‌اند و از همین مسیر رد می‌شوند.
//
// این ماژول هیچ `API` مرورگری لمس نمی‌کند، پس هم سمت سرور و هم سمت کلاینت
// اجرا می‌شود و تستش با `vitest` بدون `DOM` می‌آید.

import type { Format } from "./tokens"

/**
 * جابه‌جایی دستی کادر متن روی پیش‌نمایش (خواستهٔ مالک).
 * واحدها **پیکسل بوم** است (عرض ۱۰۸۰)، نه درصد و نه پیکسل صفحه.
 * ارتفاع اینجا نیست چون محاسبه می‌شود: متن در عرض `w` شکسته می‌شود و هرچه
 * لازم داشت پایین می‌رود. تنها مفسرش `draw.ts` است.
 */
export type Box = { x: number; y: number; w: number; align?: "right" | "center" | "left" }

type SlideBase = {
  /**
   * **نام `compose`ی** عکس پس‌زمینه (`injections-face-top-05.jpg`)، نه `uuid` و
   * نه `URL`. `pickPhoto` روی همین رشته تطبیق می‌زند؛ رابط موقع رندر آن را از
   * روی فهرست به `/api/v1/studio/media/{id}` ترجمه می‌کند.
   */
  photo?: string
  /** نام کلیپ `b-roll`؛ بودنش یعنی خروجی این اسلاید `mp4` است نه `PNG` */
  video?: string
  box?: Box
}

export type CoverSlide = SlideBase & { type: "cover"; kicker?: string; hook: string }
export type TextSlide = SlideBase & { type: "text"; h2: string; body: string }
export type ListSlide = SlideBase & { type: "list"; h2?: string; items: string[] }
export type QuoteSlide = SlideBase & { type: "quote"; text: string; who?: string }
export type CtaSlide = SlideBase & { type: "cta"; h2: string; keyword: string; action?: string }

export type Slide = CoverSlide | TextSlide | ListSlide | QuoteSlide | CtaSlide
export type SlideType = Slide["type"]

export type ComposedDoc = { format: Format; slides: Slide[] }

// لاین محتوا با پوشهٔ انبار عکس یکی نیست: فیلر و بوتاکس هر دو `injections`.
const PHOTO_FAMILY: Record<string, string> = { filler: "injections", botox: "injections" }

// بند فهرست: «- »، «• » یا شمارهٔ فارسی/لاتین با نقطه یا پرانتز
const BULLET = /^\s*(?:[-•]\s+|[۰-۹0-9]+\s*[.)]\s*)/

// خط تیرهٔ افزوده: «کلمهٔ کلیدی — عمل» در `cta` و «متن» — گوینده در `quote`.
// خط فاصلهٔ لاتین فقط با فاصله در دو طرف، وگرنه کلمهٔ خط‌فاصله‌دار نصف می‌شود.
const DASH = /\s*[—–]\s*|\s+-\s+/
const DASH_HEAD = /^(?:\s*[—–]\s*|\s+-\s+)/
// نقل‌قول: کل متن داخل «»، با نام گوینده اختیاری بعد از خط تیره.
const QUOTE = /^«[\s\S]+»(?:\s*[—–]\s*\S[\s\S]*|\s+-\s+\S[\s\S]*)?$/

function lines(text: string): string[] {
  return String(text)
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean)
}

export function inferType(text: string, index: number, total: number): SlideType {
  if (index === 0) return "cover"
  if (index === total - 1) return "cta"
  const ls = lines(text)
  // ponytail: دو بند نشانه‌دار کافی است تا خط اولِ بی‌نشانه بتواند عنوان فهرست بماند.
  if (ls.filter((l) => BULLET.test(l)).length >= 2) return "list"
  if (QUOTE.test(String(text).trim())) return "quote"
  return "text"
}

export function splitBody(text: string): { h2: string; body: string } {
  const raw = String(text).split("\n")
  const first = raw[0].trim()
  if (first && first.length < 45 && first.charAt(first.length - 1) !== ".") {
    return { h2: first, body: raw.slice(1).join("\n").trim() }
  }
  return { h2: "", body: String(text).trim() }
}

/**
 * هر نوع اسلایدی عکس می‌گیرد — پنل روی عکس شیشه‌ای می‌شود.
 * ترکیب‌بندی دلخواه هر نوع اینجاست؛ نبودش یعنی هر عکس دیگرِ همان لاین.
 * `used` آرایهٔ عکسِ اسلایدهای قبلی است به ترتیب، با `null` برای اسلاید بی‌عکس.
 */
export function pickPhoto(
  slideType: SlideType,
  line: string,
  photos?: readonly string[] | null,
  used?: readonly (string | null)[] | null,
): string | null {
  const list = photos ?? []
  const seen = used ?? []
  const fam = PHOTO_FAMILY[line] || line
  const base = (p: string) => String(p).split(/[\\/]/).pop() as string
  const pick = (test: (name: string) => boolean) => {
    const hit = list.filter((p) => seen.indexOf(p) === -1 && test(base(p)))
    return hit.length ? hit[0] : null
  }
  const mine = (n: string) => n.indexOf(fam + "-") === 0
  // پلهٔ سوم: لاینی که عکس تازه ندارد، کم‌استفاده‌ترین عکس خودش را دوباره می‌دهد.
  // اسلاید بی‌عکس وسط پک بدتر از تکرار است؛ `null` فقط برای لاین کاملاً خالی می‌ماند.
  // ponytail: شمارش O(n²) روی چند ده عکس؛ اگر انبار هزارتایی شد، `Map` بساز.
  const again = () => {
    let best: string | null = null
    let bestN = Infinity
    list.forEach((p) => {
      if (!mine(base(p))) return
      const n = seen.filter((u) => u === p).length
      if (n < bestN) {
        bestN = n
        best = p
      }
    })
    return best
  }

  let want: (n: string) => boolean
  if (slideType === "cover") want = (n) => mine(n) && n.indexOf("-top-") !== -1
  else if (slideType === "cta") want = (n) => mine(n) && n.indexOf("-bottom-") !== -1
  else if (slideType === "quote") want = (n) => n.indexOf("texture-full-") === 0
  else want = (n) => mine(n) && n.indexOf("-quiet-") !== -1
  return pick(want) || pick(mine) || again()
}

export function slideFromText(type: SlideType, raw: string): Slide {
  if (type === "cover") {
    const s = splitBody(raw)
    return s.body
      ? { type: "cover", kicker: s.h2, hook: s.body }
      : { type: "cover", hook: s.h2 || String(raw).trim() }
  }
  if (type === "list") {
    const ls = lines(raw)
    const head = BULLET.test(ls[0]) ? "" : (ls.shift() as string)
    const out: ListSlide = { type: "list", items: ls.map((l) => l.replace(BULLET, "").trim()) }
    if (head) out.h2 = head
    return out
  }
  if (type === "quote") {
    const t = String(raw).trim()
    const end = t.lastIndexOf("»")
    const q: QuoteSlide = { type: "quote", text: t.slice(1, end).trim() }
    const who = t.slice(end + 1).replace(DASH_HEAD, "").trim()
    if (who) q.who = who
    return q
  }
  if (type === "cta") {
    const parts = String(raw).split("\n")
    const tail = (parts[1] || "").trim().split(DASH)
    const key = (tail[0] || "").trim().split(/\s+/)[0]
    // خط دوم: «کلمهٔ کلیدی — عمل». عمل نیامد، قالب خودش «کامنت کن» می‌گذارد.
    // ponytail: کلمهٔ کلیدی نبود، «مشاوره» تا کاربر در فرم عوضش کند.
    const c: CtaSlide = { type: "cta", h2: parts[0].trim(), keyword: key || "مشاوره" }
    if ((tail[1] || "").trim()) c.action = tail[1].trim()
    return c
  }
  const s = splitBody(raw)
  return { type: "text", h2: s.h2, body: s.body }
}

/**
 * معکوس `slideFromText` — تب «خروجی‌ها» متن یک اسلاید ساخته‌شده را برای ویرایش
 * نشان می‌دهد. کلید `photo` اینجا نمی‌آید؛ ویرایشگر خودش نگهش می‌دارد.
 */
export function slideToText(s: Slide): string {
  if (s.type === "cover") return (s.kicker ? s.kicker + "\n" : "") + (s.hook || "")
  if (s.type === "list") {
    return (s.h2 ? s.h2 + "\n" : "") + (s.items || []).map((x) => "- " + x).join("\n")
  }
  if (s.type === "quote") return "«" + (s.text || "") + "»" + (s.who ? " — " + s.who : "")
  if (s.type === "cta") {
    return (s.h2 || "") + "\n" + (s.keyword || "") + (s.action ? " — " + s.action : "")
  }
  return (s.h2 ? s.h2 + "\n" : "") + (s.body || "")
}

export function attachPhotos(slides: Slide[], line: string, photos?: readonly string[] | null): Slide[] {
  const used: (string | null)[] = []
  // اول اسلایدهایی که ترکیب‌بندی خاص می‌خواهند (`cover`/`quote`/`cta`)، بعد
  // `text` و `list`. وگرنه یک اسلاید متنی عکس `bottom` را برمی‌دارد و `cta`
  // ته‌مانده می‌گیرد. `sort` پایدار است، پس ترتیب داخل هر گروه حفظ می‌شود.
  const late = (s: Slide) => (s.type === "text" || s.type === "list" ? 1 : 0)
  slides
    .slice()
    .sort((a, b) => late(a) - late(b))
    .forEach((s) => {
      const p = pickPhoto(s.type, line, photos, used)
      used.push(p)
      if (p) s.photo = p
    })
  return slides
}

/**
 * عکسی که مالک صریح انتخاب کرده نباید بیفتد. چیدن خودکار (`attachPhotos`) فقط
 * عکسِ خانوادهٔ لاین را می‌شناسد، پس با لاین دیگر — یا بی‌لاین — همهٔ اسلایدها
 * بی‌عکس می‌مانند. اینجا اسلایدهای باقی‌مانده به ترتیب انتخاب پر می‌شوند و
 * فهرست عکس دور می‌زند: یک عکس یعنی هر هشت اسلاید همان یکی.
 */
export function fillPhotos(slides: Slide[], photos?: readonly string[] | null): Slide[] {
  if (!photos || !photos.length) return slides
  slides.forEach((s, i) => {
    if (!s.photo) s.photo = photos[i % photos.length]
  })
  return slides
}

export function composeManual(opt: {
  texts?: readonly string[]
  photos?: readonly string[] | null
  format?: Format
  line?: string
}): ComposedDoc {
  // `trim` اجباری است: تکه‌های حاصل از جداکنندهٔ `---` با `\n` شروع می‌شوند و
  // `splitBody` خط اول را خالی می‌بیند — عنوان می‌پرد و کلمهٔ کلیدی `cta`
  // جابه‌جا می‌شود.
  const texts = (opt.texts || []).map((t) => String(t).trim()).filter(Boolean)
  const format: Format = opt.format || "post"
  const slides = texts.map((raw, i) => slideFromText(inferType(raw, i, texts.length), raw))
  return {
    format,
    slides: fillPhotos(attachPhotos(slides, opt.line || "", opt.photos), opt.photos),
  }
}

/** جداکنندهٔ اسلاید در کادر متن: یک خط تنهای `---` */
export const SLIDE_SEPARATOR = /^\s*---\s*$/m

export function splitSlideTexts(text: string): string[] {
  return String(text).split(SLIDE_SEPARATOR)
}
