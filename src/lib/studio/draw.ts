// موتور نقاشی اسلاید روی بوم — تنها جایی که یک اسلاید به پیکسل تبدیل می‌شود.
//
// پورت مستقیم `web/draw.js` از `the earlier loyalty prototype`. چیدمان، ترتیب کشیدن و
// همهٔ عددها دست‌نخورده‌اند. دو چیز اضافه شده و هر دو در `KICKOFF-STUDIO.md`
// خواستهٔ صریح مالک‌اند: کادر متن جابه‌جاشدنی (`slide.box`) و قفل ناحیهٔ امن.
//
// چرا بوم و نه عکس‌برداری از صفحه: مالک متن را روی خودِ عکس پس‌زمینه می‌خواست،
// نه اسکرین‌شات از یک کارت سفید. با بوم، متن روی عکس می‌نشیند و عکس زنده می‌ماند.
//
// قواعد که نباید بشکنند:
//   • هیچ عدد جادویی اینجا نیست — همه از `tokens.ts` می‌آید.
//   • شکل‌دهی فارسی کار موتور متن مرورگر است. حروف را دستی نمی‌چسبانیم؛ فقط
//     `ctx.direction = 'rtl'` و رشته را یک‌جا به `fillText` می‌دهیم.
//   • فونت باید قبل از اولین کشیدن واقعاً بار شده باشد: `ready()` را `await` کن،
//     وگرنه اولین اسلاید با فونت جایگزین درمی‌آید و پیکسل‌ها فرق می‌کنند.
//
// ⚠️ این ماژول `document`، `Image` و `Canvas` می‌خواهد. فقط سمت کلاینت.

import { tokens as T, type Format, type Palette, type TypeStyle, type TypeName } from "./tokens"
import type { Box, Slide } from "./compose"

const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹"

export type RenderSpec = {
  slide: Slide
  fmt: Format
  /** جایگاه اسلاید در سری، از صفر — فقط برای «راهنمای ورق زدن» فوتر */
  i: number
  /** تعداد کل اسلایدهای سری */
  n: number
  /** آدرس عکس پس‌زمینه (`URL` یا `data:`) — `render` خودش بارش می‌کند */
  photo?: string | null
}

type Rect = { x: number; y: number; w: number; h: number }
type Geometry = {
  W: number
  H: number
  lift: boolean
  panel: Rect
  inner: Rect
  footer: { l: number; r: number; b: number }
}
type Block = { h: number; grow?: number; draw?: (y: number) => void }
type Attrs = { weight: number; color: string; ul: 0 | 1 }
type Word = { t: string; at: Attrs }
type Run = { t: string; at: Attrs }
type Align = NonNullable<Box["align"]>

// ── رنگ و هندسه ───────────────────────────────────────────────────────
function rgba(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16)
  return "rgba(" + ((n >> 16) & 255) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + a + ")"
}

export function geom(fmt: Format): Geometry {
  const S = T.size[fmt] || T.size.post
  const panel = { x: T.pad, y: S.padTop, w: S.w - 2 * T.pad, h: S.h - S.padTop - S.padBottom }
  return {
    W: S.w,
    H: S.h,
    lift: S.lift,
    panel,
    inner: {
      x: panel.x + T.cpad,
      y: panel.y + T.cpad,
      w: panel.w - 2 * T.cpad,
      h: panel.h - 2 * T.cpad - T.footerBox.reserve,
    },
    footer: { l: panel.x + T.cpad, r: panel.x + panel.w - T.cpad, b: panel.y + panel.h - T.cpad },
  }
}

/**
 * ناحیهٔ امن استوری — محتوا باید بین این دو بماند (`KICKOFF-STUDIO.md`).
 * روی `post` قفلی نیست، پس مرزها از خود هندسه می‌آیند.
 */
export function safeArea(fmt: Format): { top: number; bottom: number } {
  if (fmt === "story" || fmt === "reel-cover") return { top: 272, bottom: 1658 }
  const g = geom(fmt)
  return { top: g.panel.y, bottom: g.panel.y + g.panel.h }
}

/**
 * کادر دستی را داخل ناحیهٔ امن و داخل بوم نگه می‌دارد.
 *
 * **هم رابط و هم موتور همین یک تابع را صدا می‌زنند.** اگر ویرایشگر جای خودش
 * حساب کند، خروجی با پیش‌نمایش فرق خواهد کرد — همان تله‌ای که در مخزن مبدأ
 * خورده شد.
 */
export function clampBox(box: Box, fmt: Format): Box {
  const g = geom(fmt)
  const safe = safeArea(fmt)
  const minW = 200
  const w = Math.max(minW, Math.min(box.w, g.W - 2 * T.pad))
  const x = Math.max(T.pad, Math.min(box.x, g.W - T.pad - w))
  const y = Math.max(safe.top, Math.min(box.y, safe.bottom - 1))
  return { x, y, w, align: box.align }
}

/** کادر محتوا: `box` که باشد جای `inner` را می‌گیرد، وگرنه چیدمان پیش‌فرض قالب. */
function contentBox(g: Geometry, fmt: Format, box: Box | undefined): Rect & { align?: Align } {
  if (!box) return g.inner
  const b = clampBox(box, fmt)
  const safe = safeArea(fmt)
  return { x: b.x, y: b.y, w: b.w, h: Math.max(1, safe.bottom - b.y), align: b.align }
}

// «مرکب» برای همهٔ انواع در حالت `frame` و `dark`؛ در حالت `light` فقط
// `cover`/`quote`/`cta` مرکب می‌مانند و بقیه روی کاغذ سفید می‌روند.
const INK_TYPES: Record<string, 1> = { cover: 1, quote: 1, cta: 1 }

export function palette(type: string, hasPhoto: boolean): Palette {
  if (T.panelMode !== "light" || INK_TYPES[type]) return T.ink
  if (!hasPhoto) return T.paper
  const p: Palette = { ...T.paper }
  // پنل مات روی عکس شیشه‌ای می‌شود
  if (T.paper.panelOnPhoto) p.panel = T.paper.panelOnPhoto
  return p
}

export function overlay(type: string) {
  if (T.panelMode !== "light") return T.photo
  return type === "cta" ? T.photoLightCta : T.photoLight
}

function colorOf(name: string, pal: Palette): string {
  if (name === "gold") return T.color.gold
  if (name === "navyOnWhite") return T.color.navy
  return (pal as unknown as Record<string, string>)[name]
}

// ── فونت و متریک ──────────────────────────────────────────────────────
function fontStr(weight: number, size: number): string {
  return weight + " " + size + "px " + T.font
}

function faces(): string[] {
  const want: Record<string, 1> = {}
  for (const k of Object.keys(T.type) as TypeName[]) {
    const st = T.type[k]
    want[fontStr(st.weight, st.size)] = 1
    if (st.markWeight) want[fontStr(st.markWeight, st.size)] = 1
  }
  return Object.keys(want)
}

/** بدون این، اولین `fillText` با فونت جایگزین کشیده می‌شود. */
export async function ready(): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) return
  await Promise.all(faces().map((f) => document.fonts.load(f, "آب")))
  await document.fonts.ready
}

// ارتفاع صعود/نزول فونت — همان چیزی که `CSS` برای ساختن جعبهٔ خط به کار می‌برد،
// پس فرمول نیم‌فاصلهٔ زیر با `line-height` تم یکی درمی‌آید.
function metrics(ctx: CanvasRenderingContext2D, weight: number, size: number) {
  ctx.font = fontStr(weight, size)
  const m = ctx.measureText("آب")
  return { a: m.fontBoundingBoxAscent, d: m.fontBoundingBoxDescent }
}
function baselineIn(ctx: CanvasRenderingContext2D, st: TypeStyle, top: number): number {
  const m = metrics(ctx, st.weight, st.size)
  const lh = st.size * st.lh
  return top + (lh - (m.a + m.d)) / 2 + m.a
}
function descentOf(ctx: CanvasRenderingContext2D, st: TypeStyle): number {
  return metrics(ctx, st.weight, st.size).d
}

// ── متن غنی: «*کلمه*» و تکه‌های دست‌ساز (`cta`) ─────────────────────────
function attrsFor(st: TypeStyle, pal: Palette, marked: boolean): Attrs {
  if (!marked) return { weight: st.weight, color: colorOf(st.color, pal), ul: 0 }
  // `h2` هایلایت فقط پررنگ‌تر می‌شود (خط طلایی‌اش با خط زیر عنوان تداخل داشت)؛
  // `body`/`li` هم‌وزن می‌ماند و خط طلایی می‌گیرد.
  if (st.markWeight) return { weight: st.markWeight, color: pal.text, ul: 0 }
  return { weight: st.weight, color: pal.text, ul: 1 }
}

function wordsOf(text: string, st: TypeStyle, pal: Palette): Word[] {
  const out: Word[] = []
  const re = /\*([^*\n]+)\*/g
  let last = 0
  let m: RegExpExecArray | null
  // ⚠️ یک `attrs` برای کل تکه ساخته می‌شود و همهٔ کلمه‌های آن تکه **همان شیء**
  // را می‌گیرند. `runsOfLine` با `===` روی همین یکی‌بودن ادغام می‌کند؛ اگر
  // به‌ازای هر کلمه شیء تازه بسازی، هر کلمه یک `run` جدا می‌شود و فاصله‌ها
  // جابه‌جا درمی‌آیند.
  const push = (s: string, marked: boolean) => {
    const at = attrsFor(st, pal, marked)
    s.split(" ").forEach((w) => {
      if (w) out.push({ t: w, at })
    })
  }
  while ((m = re.exec(text))) {
    if (m.index > last) push(text.slice(last, m.index), false)
    push(m[1], true)
    last = re.lastIndex
  }
  if (last < text.length) push(text.slice(last), false)
  return out
}

// ponytail: مرزِ `*` روی مرز کلمه فرض شده. هایلایت وسط یک کلمه (`می‌*خوای*`)
// اتصال حروف را می‌شکند. ارتقا: اندازه‌گیری با یک ران واحد و کشیدن دوبارهٔ همان
// ران با کلیپ روی بازهٔ هایلایت.
function runsOfLine(words: Word[]): Run[] {
  const runs: Run[] = []
  words.forEach((w) => {
    const last = runs[runs.length - 1]
    if (last && last.at === w.at) {
      last.t += " " + w.t
      return
    }
    if (last) last.t += " "
    runs.push({ t: w.t, at: w.at })
  })
  return runs
}

function runWidth(ctx: CanvasRenderingContext2D, st: TypeStyle, run: Run): number {
  ctx.font = fontStr(run.at.weight, st.size)
  return ctx.measureText(run.t).width
}
function lineWidth(ctx: CanvasRenderingContext2D, st: TypeStyle, words: Word[]): number {
  const runs = runsOfLine(words)
  let w = 0
  for (let k = 0; k < runs.length; k++) w += runWidth(ctx, st, runs[k])
  return w
}

// ponytail: شکستن حریصانه با اندازه‌گیری دوبارهٔ کل خط در هر کلمه — O(n²).
// متن اسلاید حداکثر ۳۵ کلمه است. ارتقا: اندازه‌گیری تجمعی اگر متن بلند شد.
function wrapWords(
  ctx: CanvasRenderingContext2D,
  st: TypeStyle,
  words: Word[],
  maxW: number,
): Word[][] {
  const lines: Word[][] = []
  let cur: Word[] = []
  words.forEach((w) => {
    const next = cur.concat([w])
    if (cur.length && lineWidth(ctx, st, next) > maxW) {
      lines.push(cur)
      cur = [w]
    } else cur = next
  })
  if (cur.length) lines.push(cur)
  return lines.length ? lines : [[]]
}

function layoutText(
  ctx: CanvasRenderingContext2D,
  st: TypeStyle,
  text: string,
  pal: Palette,
  maxW: number,
): Word[][] {
  const lines: Word[][] = []
  String(text)
    .split("\n")
    .forEach((par) => {
      wrapWords(ctx, st, wordsOf(par, st, pal), maxW).forEach((l) => lines.push(l))
    })
  return lines
}

// انتهای راستِ خط جایی است که کلمهٔ اول (منطقی) می‌نشیند؛ بعد به چپ می‌رویم.
function paintLine(
  ctx: CanvasRenderingContext2D,
  st: TypeStyle,
  words: Word[],
  right: number,
  baseline: number,
): void {
  const runs = runsOfLine(words)
  let x = right
  ctx.textAlign = "right"
  ctx.textBaseline = "alphabetic"
  for (let k = 0; k < runs.length; k++) {
    const r = runs[k]
    const w = runWidth(ctx, st, r) // `runWidth` خودش `ctx.font` را می‌گذارد
    ctx.fillStyle = r.at.color
    ctx.fillText(r.t, x, baseline)
    if (r.at.ul) {
      // فاصلهٔ انتهایی ران در `rtl` سمت چپ می‌افتد؛ خط طلایی زیرش نمی‌رود.
      const tw = /\s$/.test(r.t) ? ctx.measureText(r.t.replace(/\s+$/, "")).width : w
      ctx.fillStyle = T.color.gold
      ctx.fillRect(x - tw, baseline + descentOf(ctx, st) + T.mark.pad, tw, T.mark.h)
    }
    x -= w
  }
}

/**
 * `align` فقط وقتی معنی دارد که کادر دستی باشد؛ پیش‌فرض همان `right` است و
 * دقیقاً مسیر قدیمی را می‌رود (هیچ محاسبهٔ اضافه‌ای اجرا نمی‌شود).
 */
function paintLines(
  ctx: CanvasRenderingContext2D,
  st: TypeStyle,
  lines: Word[][],
  right: number,
  top: number,
  alpha?: number,
  align?: Align,
  width?: number,
): void {
  const lh = st.size * st.lh
  if (alpha) ctx.globalAlpha = alpha
  lines.forEach((words, k) => {
    let r = right
    if (align && align !== "right" && width) {
      const lw = lineWidth(ctx, st, words)
      r = align === "center" ? right - (width - lw) / 2 : right - (width - lw)
    }
    paintLine(ctx, st, words, r, baselineIn(ctx, st, top + k * lh))
  })
  if (alpha) ctx.globalAlpha = 1
}

// ── بلوک‌ها ───────────────────────────────────────────────────────────
function blockText(
  ctx: CanvasRenderingContext2D,
  styleName: TypeName,
  text: string,
  pal: Palette,
  box: Rect & { align?: Align },
  o?: { rule?: 1 },
): Block {
  const opt = o || {}
  const st = T.type[styleName]
  // رشتهٔ خالی در `CSS` هیچ جعبهٔ خطی نمی‌سازد (ارتفاع صفر)، پس اینجا هم نباید بسازد.
  const lines = String(text) === "" ? [] : layoutText(ctx, st, text, pal, box.w)
  const h = lines.length * st.size * st.lh + (opt.rule ? T.rule.top + T.rule.h : 0)
  return {
    h,
    draw(y: number) {
      paintLines(ctx, st, lines, box.x + box.w, y, st.alpha, box.align, box.w)
      if (opt.rule) {
        ctx.fillStyle = T.color.gold
        ctx.fillRect(
          box.x + box.w - T.rule.w,
          y + lines.length * st.size * st.lh + T.rule.top,
          T.rule.w,
          T.rule.h,
        )
      }
    },
  }
}

function faDigits(n: number | string): string {
  return String(n).replace(/\d/g, (d) => FA_DIGITS[+d])
}

function blockList(
  ctx: CanvasRenderingContext2D,
  items: string[],
  pal: Palette,
  box: Rect & { align?: Align },
): Block {
  const st = T.type.li
  const num = T.type.liNum
  const lh = st.size * st.lh
  const textW = box.w - T.listN.d - T.gap.listMarker
  const rows = items.map((it) => {
    const lines = layoutText(ctx, st, it, pal, textW)
    return { lines, h: Math.max(T.listN.d, lines.length * lh) }
  })
  const h = rows.reduce((s, r) => s + r.h, 0) + T.gap.listItem * (rows.length - 1)
  return {
    h,
    draw(y: number) {
      // ستون فقرات موی‌باریک پشت شماره‌ها
      ctx.fillStyle = pal.line
      ctx.fillRect(box.x + box.w - T.listN.inset, y + T.listN.spinePad, 1, h - 2 * T.listN.spinePad)
      let cy = y
      rows.forEach((r, k) => {
        const cx = box.x + box.w - T.listN.inset
        ctx.beginPath()
        ctx.arc(cx, cy + T.listN.inset, T.listN.d / 2 - 0.5, 0, Math.PI * 2)
        ctx.fillStyle = pal.panel
        ctx.fill()
        ctx.strokeStyle = pal.line
        ctx.lineWidth = 1
        ctx.stroke()
        const top = cy + (T.listN.d - num.size * num.lh) / 2
        ctx.textAlign = "center"
        ctx.font = fontStr(num.weight, num.size)
        ctx.fillStyle = colorOf(num.color, pal)
        ctx.fillText(faDigits(k + 1), cx, baselineIn(ctx, num, top))
        paintLines(ctx, st, r.lines, box.x + box.w - T.listN.d - T.gap.listMarker, cy)
        cy += r.h + T.gap.listItem
      })
    },
  }
}

function blockCta(
  ctx: CanvasRenderingContext2D,
  s: { keyword: string; action?: string },
  pal: Palette,
  box: Rect,
): Block {
  const st = T.type.cta
  const lh = st.size * st.lh
  const plain: Attrs = { weight: st.weight, color: colorOf(st.color, pal), ul: 0 }
  const key: Attrs = { weight: 900, color: T.color.steel, ul: 1 }
  const words: Word[] = []
  const add = (text: string, at: Attrs) =>
    text.split(" ").forEach((w) => {
      if (w) words.push({ t: w, at })
    })
  add("کلمهٔ", plain)
  add("«" + s.keyword + "»", key)
  add("رو " + (s.action || "کامنت کن") + " 💬", plain)
  const innerW = box.w - 2 * T.ctaBox.padX
  const lines = wrapWords(ctx, st, words, innerW)
  const h = lines.length * lh + 2 * T.ctaBox.padY
  return {
    h,
    draw(y: number) {
      ctx.beginPath()
      roundRect(ctx, box.x, y, box.w, h, T.radiusIn)
      ctx.fillStyle = T.color.white
      ctx.fill()
      lines.forEach((ws, k) => {
        const w = lineWidth(ctx, st, ws)
        paintLine(ctx, st, ws, box.x + box.w / 2 + w / 2, baselineIn(ctx, st, y + T.ctaBox.padY + k * lh))
      })
    },
  }
}

function spacer(fmt: Format, side: "top" | "bottom"): Block {
  const sp = fmt === "post" ? T.spacer.post : T.spacer.story
  return "fixed" in sp ? { h: sp.fixed, grow: 0 } : { h: 0, grow: sp[side] }
}

function req<K extends string>(s: Record<string, unknown> & { type: string }, k: K): never | unknown {
  if (s[k] === undefined || s[k] === null) {
    throw new Error("اسلاید " + s.type + " کلید " + k + " ندارد")
  }
  return s[k]
}

// ترتیب و فاصله‌ها آینهٔ قالب مخزن مبدأ است.
function blocks(
  ctx: CanvasRenderingContext2D,
  s: Slide,
  fmt: Format,
  pal: Palette,
  box: Rect & { align?: Align },
): Block[] {
  const raw = s as unknown as Record<string, unknown> & { type: string }
  const out: Block[] = []
  if (s.type === "cover") {
    out.push(spacer(fmt, "top"))
    out.push(blockText(ctx, "kicker", s.kicker || "", pal, box))
    out.push({ h: T.gap.kickerHook })
    out.push(blockText(ctx, "hook", req(raw, "hook") as string, pal, box))
    out.push(spacer(fmt, "bottom"))
  } else if (s.type === "text") {
    out.push(blockText(ctx, "h2", s.h2 || "", pal, box, { rule: 1 }))
    out.push({ h: T.gap.h2Body })
    out.push(blockText(ctx, "body", req(raw, "body") as string, pal, box))
  } else if (s.type === "list") {
    out.push(blockText(ctx, "h2", s.h2 || "", pal, box, { rule: 1 }))
    out.push({ h: T.gap.h2List })
    out.push(blockList(ctx, req(raw, "items") as string[], pal, box))
  } else if (s.type === "quote") {
    out.push(blockText(ctx, "quoteMark", "”", pal, box))
    out.push({ h: T.gap.quoteMarkBelow })
    out.push(blockText(ctx, "quoteH2", req(raw, "text") as string, pal, box))
    if (s.who) {
      out.push({ h: T.gap.quoteWho })
      out.push(blockText(ctx, "kicker", s.who, pal, box))
    }
  } else if (s.type === "cta") {
    out.push(spacer(fmt, "top"))
    out.push(blockText(ctx, "h2", s.h2 || "", pal, box))
    out.push({ h: T.gap.h2Cta })
    req(raw, "keyword")
    out.push(blockCta(ctx, s, pal, box))
    out.push(spacer(fmt, "bottom"))
  } else {
    throw new Error("نوع اسلاید ناشناخته: " + (s as { type: string }).type)
  }
  return out
}

// همان کاری که `flex` ستونی با `justify-content:center` می‌کند: فضای آزاد به
// `spacer`های `grow` می‌رسد؛ نبودند، فضا نصف‌نصف بالا و پایین می‌ماند.
//
// دو پاس، چون سایه‌بان باید قبل از متن کشیده شود ولی ارتفاعش را فقط بعد از چیدن
// بلوک‌ها می‌دانیم. `onBox(y0, y1)` کرانهٔ عمودی بلوک‌های واقعی است (`spacer`ها
// حساب نمی‌شوند) و در حالت‌های بدون سایه‌بان `null` است.
function stack(list: Block[], box: Rect, onBox: ((y0: number, y1: number) => void) | null): void {
  const used = list.reduce((s, b) => s + b.h, 0)
  const grow = list.reduce((s, b) => s + (b.grow || 0), 0)
  const free = box.h - used
  let y = box.y + (grow > 0 && free > 0 ? 0 : free / 2)
  const pos: [Block, number][] = []
  let y0: number | null = null
  let y1 = 0
  list.forEach((b) => {
    if (b.grow && free > 0) {
      y += (free * b.grow) / grow
      return
    }
    if (b.draw) {
      pos.push([b, y])
      if (y0 === null) y0 = y
      y1 = y + b.h
    }
    y += b.h
  })
  if (onBox && y0 !== null) onBox(y0, y1)
  pos.forEach((p) => p[0].draw!(p[1]))
}

// ── پس‌زمینه، پنل، فوتر ───────────────────────────────────────────────
// به مسیر جاری اضافه می‌کند و آن را نمی‌بندد — کلیپ `evenodd` پنل به همین وابسته است.
function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  if (ctx.roundRect) {
    ctx.roundRect(x, y, w, h, r)
    return
  }
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

/** برازش `cover` — همان چیزی که `object-fit: cover` می‌کند. */
export function coverFit(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource & { width: number; height: number },
  W: number,
  H: number,
): void {
  const s = Math.max(W / img.width, H / img.height)
  const w = img.width * s
  const h = img.height * s
  ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h)
}

export function backdrop(
  ctx: CanvasRenderingContext2D,
  fmt: Format,
  type: string,
  pal: Palette,
  img: (CanvasImageSource & { width: number; height: number }) | null,
): void {
  const g = geom(fmt)
  ctx.fillStyle = pal.canvas
  ctx.fillRect(0, 0, g.W, g.H)
  if (img) {
    coverFit(ctx, img, g.W, g.H)
    const ov = overlay(type)
    const grad = ctx.createLinearGradient(0, 0, 0, g.H * ov.stop)
    grad.addColorStop(0, rgba(T.color.navy, ov.top))
    grad.addColorStop(1, rgba(T.color.navy, ov.bottom))
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, g.W, g.H)
    return
  }
  const wa = pal.wash // `radial-gradient` بیضوی تم
  ctx.save()
  ctx.translate(wa.cx * g.W, wa.cy * g.H)
  ctx.scale(1, (wa.ry * g.H) / (wa.rx * g.W))
  const rg = ctx.createRadialGradient(0, 0, 0, 0, 0, wa.rx * g.W)
  rg.addColorStop(0, wa.from)
  rg.addColorStop(wa.stop, wa.to)
  rg.addColorStop(1, wa.to)
  ctx.fillStyle = rg
  ctx.fillRect(-g.W * 2, -g.H * 4, g.W * 4, g.H * 8)
  ctx.restore()
}

// سایه‌بان موضعی حالت `frame`: مستطیل نرمِ محوشونده فقط پشت خودِ متن.
// هر دو مستطیل (بلوک متن و فوتر) در یک مسیر و یک `fill` کشیده می‌شوند، وگرنه در
// ناحیهٔ همپوشانی آلفا دو بار روی هم می‌رود و یک نوار تیره‌تر می‌سازد.
function scrim(ctx: CanvasRenderingContext2D, rects: [number, number, number, number][]): void {
  const s = T.scrim
  ctx.save()
  ctx.filter = "blur(" + s.blur + "px)"
  ctx.beginPath()
  rects.forEach((r) => {
    roundRect(ctx, r[0] - s.pad, r[1] - s.pad, r[2] + 2 * s.pad, r[3] + 2 * s.pad, s.radius)
  })
  ctx.fillStyle = rgba(T.color.navy, s.alpha)
  ctx.fill()
  ctx.restore()
}

// جعبهٔ فوتر — همان چیزی که `footer()` می‌کشد، ولی قبل از کشیدن لازم است
// (سایه‌بان باید زیر متن برود). فقط حساب است، به `ctx` نیاز ندارد.
function footerBox(g: Geometry): [number, number, number, number] {
  const st = T.type.footer
  const top = g.footer.b - st.size * st.lh - T.footerBox.padTop - 1 // ۱ = خط جداکننده
  return [g.footer.l, top, g.footer.r - g.footer.l, g.footer.b - top]
}

function panel(ctx: CanvasRenderingContext2D, g: Geometry, pal: Palette): void {
  const p = g.panel
  // `frame`: پنل توپری در کار نیست — فقط قاب موی‌باریک با همان شعاع و رنگ لبه.
  if (T.panelMode === "frame") {
    ctx.beginPath()
    roundRect(ctx, p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1, T.radius - 0.5)
    ctx.strokeStyle = pal.line
    ctx.lineWidth = 1
    ctx.stroke()
    return
  }
  if (g.lift) {
    // `box-shadow` با `spread` منفی: شکل سایه به اندازهٔ `inset` کوچک می‌شود و
    // داخل خودِ پنل کلیپ می‌شود، دقیقاً مثل سایهٔ بیرونی `CSS`.
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, g.W, g.H)
    roundRect(ctx, p.x, p.y, p.w, p.h, T.radius)
    ctx.clip("evenodd")
    ctx.shadowColor = T.lift.color
    ctx.shadowBlur = T.lift.blur
    ctx.shadowOffsetY = T.lift.dy
    ctx.fillStyle = "#000"
    ctx.beginPath()
    roundRect(
      ctx,
      p.x + T.lift.inset,
      p.y + T.lift.inset,
      p.w - 2 * T.lift.inset,
      p.h - 2 * T.lift.inset,
      Math.max(1, T.radius - T.lift.inset),
    )
    ctx.fill()
    ctx.restore()
  }
  ctx.beginPath()
  roundRect(ctx, p.x, p.y, p.w, p.h, T.radius)
  ctx.fillStyle = pal.panel
  ctx.fill()
  // ponytail: `inset 0 1px 0 --edge` با یک موی‌باریک دور تا دور تقریب زده شده، نه
  // فقط لبهٔ بالا. آلفای ۰٫۱۵ است و در خروجی دیده نمی‌شود. ارتقا: کلیپ نصف بالا.
  ctx.save()
  ctx.beginPath()
  roundRect(ctx, p.x, p.y, p.w, p.h, T.radius)
  ctx.clip()
  ctx.strokeStyle = pal.edge
  ctx.lineWidth = 2
  ctx.beginPath()
  roundRect(ctx, p.x, p.y + 1, p.w, p.h, T.radius)
  ctx.stroke()
  ctx.restore()
  ctx.beginPath()
  roundRect(ctx, p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1, T.radius - 0.5)
  ctx.strokeStyle = pal.line
  ctx.lineWidth = 1
  ctx.stroke()
}

function footer(
  ctx: CanvasRenderingContext2D,
  g: Geometry,
  pal: Palette,
  fmt: Format,
  i: number,
  n: number,
): void {
  const st = T.type.footer
  const hs = T.type.handle
  const lh = st.size * st.lh
  const top = g.footer.b - lh - T.footerBox.padTop
  ctx.fillStyle = pal.line
  ctx.fillRect(g.footer.l, top - 1, g.footer.r - g.footer.l, 1)
  const base = baselineIn(ctx, st, top + T.footerBox.padTop)

  const spaced = ctx as CanvasRenderingContext2D & { letterSpacing?: string }
  ctx.direction = "ltr" // `.handle { direction: ltr }`
  ctx.textAlign = "right"
  ctx.font = fontStr(hs.weight, hs.size)
  if ("letterSpacing" in ctx) spaced.letterSpacing = (hs.track ?? 0) * hs.size + "px"
  ctx.fillStyle = colorOf(hs.color, pal)
  ctx.fillText(T.handle, g.footer.r, base)
  if ("letterSpacing" in ctx) spaced.letterSpacing = "0px"
  ctx.direction = "rtl"

  if (i >= n - 1) return // اسلاید آخر راهنما ندارد
  ctx.textAlign = "left"
  ctx.font = fontStr(st.weight, st.size)
  ctx.fillStyle = colorOf(st.color, pal)
  ctx.fillText(fmt === "post" ? T.hint.post : T.hint.story, g.footer.l, base)
}

// ── ورودی اصلی ────────────────────────────────────────────────────────
/**
 * یک اسلاید را روی بومِ داده‌شده می‌کشد. `img` باید **از قبل بار شده** باشد.
 * ورودی می‌تواند `HTMLCanvasElement` یا `OffscreenCanvas` باشد — دومی برای
 * خروجی ویدیویی داخل `Worker` لازم است.
 */
export function paint(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  spec: RenderSpec,
  img: (CanvasImageSource & { width: number; height: number }) | null,
): HTMLCanvasElement | OffscreenCanvas {
  const fmt: Format = T.size[spec.fmt] ? spec.fmt : "post"
  const g = geom(fmt)
  const s = spec.slide
  const pal = palette(s.type, !!img)
  canvas.width = g.W
  canvas.height = g.H
  const ctx = canvas.getContext("2d", {
    willReadFrequently: true,
  }) as CanvasRenderingContext2D | null
  if (!ctx) throw new Error("بوم دوبعدی در دسترس نیست")
  ctx.direction = "rtl"
  ctx.textBaseline = "alphabetic"
  backdrop(ctx, fmt, s.type, pal, img)
  panel(ctx, g, pal)
  const box = contentBox(g, fmt, s.box)
  // سایه‌بان فقط وقتی عکس هست؛ روی بوم سرمه‌ای متن سفید خودش کنتراست دارد.
  // ⚠️ سایه‌بان از همان کادر محتوا می‌آید، پس با جابه‌جا شدن کادر جابه‌جا می‌شود.
  const onBox =
    T.panelMode === "frame" && img
      ? (y0: number, y1: number) => scrim(ctx, [[box.x, y0, box.w, y1 - y0], footerBox(g)])
      : null
  stack(blocks(ctx, s, fmt, pal, box), box, onBox)
  footer(ctx, g, pal, fmt, spec.i | 0, spec.n | 0)
  return canvas
}

/**
 * فقط **روکش** یک اسلاید را روی بوم شفاف می‌کشد: گرادیان تیره، قاب، سایه‌بان،
 * متن و فوتر — بدون پر کردن زمینه و بدون کشیدن عکس.
 *
 * برای خروجی ویدیویی است. چون همهٔ لایه‌ها `source-over` با آلفا هستند،
 * «فریم ویدیو، بعد این روکش» پیکسل‌به‌پیکسل با کشیدن مرحله‌به‌مرحله روی خودِ
 * فریم یکی است. و چون **متن ثابت است** (انیمیشن متن در دامنه نیست)، روکش یک بار
 * ساخته می‌شود و هر فریم فقط دو `drawImage` دارد.
 *
 * سود جانبی و مهم: روکش روی نخ اصلی ساخته می‌شود، جایی که `document.fonts` هست.
 * `Worker` رمزگذاری هیچ‌وقت به فونت دست نمی‌زند.
 *
 * ⚠️ `hasPhoto` عمداً `true` فرض می‌شود: پشت روکش همیشه تصویر هست (فریم ویدیو)،
 * پس همان پالت و همان سایه‌بانِ حالت عکس‌دار باید اجرا شود.
 */
export function paintOverlay(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  spec: RenderSpec,
): HTMLCanvasElement | OffscreenCanvas {
  const fmt: Format = T.size[spec.fmt] ? spec.fmt : "post"
  const g = geom(fmt)
  const s = spec.slide
  const pal = palette(s.type, true)
  canvas.width = g.W
  canvas.height = g.H
  const ctx = canvas.getContext("2d", {
    willReadFrequently: false,
  }) as CanvasRenderingContext2D | null
  if (!ctx) throw new Error("بوم دوبعدی در دسترس نیست")
  ctx.clearRect(0, 0, g.W, g.H)
  ctx.direction = "rtl"
  ctx.textBaseline = "alphabetic"

  // همان گرادیانِ `backdrop` در شاخهٔ عکس‌دار، بدون خودِ عکس
  const ov = overlay(s.type)
  const grad = ctx.createLinearGradient(0, 0, 0, g.H * ov.stop)
  grad.addColorStop(0, rgba(T.color.navy, ov.top))
  grad.addColorStop(1, rgba(T.color.navy, ov.bottom))
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, g.W, g.H)

  panel(ctx, g, pal)
  const box = contentBox(g, fmt, s.box)
  const onBox =
    T.panelMode === "frame"
      ? (y0: number, y1: number) => scrim(ctx, [[box.x, y0, box.w, y1 - y0], footerBox(g)])
      : null
  stack(blocks(ctx, s, fmt, pal, box), box, onBox)
  footer(ctx, g, pal, fmt, spec.i | 0, spec.n | 0)
  return canvas
}

function loadImage(src?: string | null): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null)
  return new Promise((res, rej) => {
    const im = new Image()
    im.onload = () => res(im)
    im.onerror = () => rej(new Error("عکس پس‌زمینه بار نشد: " + String(src).slice(0, 80)))
    im.src = src
  })
}

/** فونت را منتظر می‌ماند، عکس را بار می‌کند، بعد می‌کشد. مسیر عادی رابط. */
export async function render(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  spec: RenderSpec,
): Promise<HTMLCanvasElement | OffscreenCanvas> {
  await ready()
  const img = await loadImage(spec.photo)
  return paint(canvas, spec, img)
}

export { T as tokens }
