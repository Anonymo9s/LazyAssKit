// هویت بصری به‌صورت داده — تنها منبع عددِ موتور نقاشی (`draw.ts`).
//
// پورت مستقیم `web/theme-tokens.js` از `the earlier loyalty prototype`. هیچ عددی عوض
// نشده و هیچ عددی اینجا اختراع نشده؛ همه از `templates/theme.css` مخزن مبدأ
// استخراج شده بودند.
//
// دو سوییچ که مالک ممکن است عوضشان کند و باید یک‌خطی بمانند:
//   panelMode  — `frame` (پیش‌فرض، خواستهٔ مالک ۲۰۲۶-۰۸-۲۵): پنل توپری در کار
//                نیست؛ فقط قاب موی‌باریک و متن مستقیم روی عکس، و خوانایی از
//                سایه‌بان موضعی (`scrim`) می‌آید. `dark` پنل تیرهٔ تمام‌قد.
//                `light` رفتار قدیمی: `text`/`list`/`quote` روی کاغذ سفید.
//                مالک `light` را رد کرد و `dark` را هم نپسندید — این دو فقط
//                برای برگشت اضطراری مانده‌اند.
//   photo      — شدت روکش تیره روی عکس. هرچه `top`/`bottom` کمتر، عکس واضح‌تر.
//                عدد فعلی بیشترین شفافیتی است که کنتراست ۴٫۵ متن بدنه را روی
//                بدترین نقطهٔ روشنِ کل انبار در هر دو فرمت نگه می‌دارد.
//   scrim      — سایه‌بان موضعی حالت `frame`. فقط پشت خودِ بلوک متن و فوتر، با
//                لبهٔ محو. `alpha` سبک‌ترین عددی است که `body` را روی ماسک
//                پیکسل‌های متن، در هر دو فرمت و چهار چیدمان، بالای ۴٫۵ نگه
//                می‌دارد (۰٫۷۵ ← ۴٫۵۴ بدترین؛ ۰٫۷۰ ← ۴٫۲۱ رد).
//                `pad` باید دست‌کم دو برابر `blur` بماند وگرنه لبهٔ متن آلفای
//                کامل نمی‌گیرد.

export type Format = "post" | "story" | "reel-cover"
export type PanelMode = "frame" | "dark" | "light"

/** رنگ‌های نام‌دار تم — `colorOf` در `draw.ts` این دو را جدا از پالت می‌خواند */
export type ColorName = "gold" | "navyOnWhite" | "canvas" | "panel" | "line" | "text" | "text2" | "edge"

export type Wash = {
  rx: number
  ry: number
  cx: number
  cy: number
  stop: number
  from: string
  to: string
}

/** یک پالت کامل — `ink` (روی سرمه‌ای) یا `paper` (روی کاغذ سفید) */
export type Palette = {
  canvas: string
  panel: string
  line: string
  text: string
  text2: string
  edge: string
  wash: Wash
  /** فقط در `paper` هست؛ `palette()` وقتی عکس دارد جای `panel` می‌گذاردش */
  panelOnPhoto?: string
}

export type TypeStyle = {
  size: number
  weight: number
  lh: number
  color: ColorName
  /** وزن جایگزین برای تکهٔ `*هایلایت‌شده*` — هست یعنی خط طلایی نمی‌خورد */
  markWeight?: number
  mark?: boolean
  alpha?: number
  /** فاصلهٔ حروف، ضریبی از `size` */
  track?: number
}

export type TypeName =
  | "kicker" | "hook" | "h2" | "quoteH2" | "body" | "li" | "liNum"
  | "quoteMark" | "cta" | "footer" | "handle"

export type SizeSpec = { w: number; h: number; padTop: number; padBottom: number; lift: boolean }

export type Overlay = { top: number; bottom: number; stop: number }

export type Tokens = {
  panelMode: PanelMode
  font: string
  color: { navy: string; steel: string; white: string; gold: string }
  pad: number
  cpad: number
  radius: number
  radiusIn: number
  size: Record<Format, SizeSpec>
  ink: Palette
  paper: Palette
  scrim: { alpha: number; blur: number; pad: number; radius: number }
  photo: Overlay
  photoLight: Overlay
  photoLightCta: Overlay
  lift: { color: string; dy: number; blur: number; inset: number }
  type: Record<TypeName, TypeStyle>
  gap: {
    kickerHook: number
    h2Body: number
    h2List: number
    h2Cta: number
    quoteWho: number
    quoteMarkBelow: number
    listItem: number
    listMarker: number
  }
  rule: { w: number; h: number; top: number }
  listN: { d: number; inset: number; spinePad: number }
  ctaBox: { padX: number; padY: number }
  mark: { h: number; pad: number }
  footerBox: { padTop: number; reserve: number }
  spacer: {
    post: { top: number; bottom: number }
    story: { fixed: number }
  }
  handle: string
  hint: { post: string; story: string }
}

export const tokens: Tokens = {
  panelMode: "frame",

  font: "'Vazirmatn', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif",
  color: {
    navy: "#204571",
    steel: "#245F89",
    white: "#FFFFFF",
    gold: "#C9A96A",
  },

  pad: 44,
  cpad: 76,
  radius: 40,
  radiusIn: 24,

  size: {
    post: { w: 1080, h: 1350, padTop: 44, padBottom: 44, lift: true },
    story: { w: 1080, h: 1920, padTop: 272, padBottom: 262, lift: false },
    "reel-cover": { w: 1080, h: 1920, padTop: 272, padBottom: 262, lift: false },
  },

  ink: {
    canvas: "#204571",
    panel: "rgba(32,69,113,0.78)",
    line: "rgba(255,255,255,0.26)",
    text: "#FFFFFF",
    text2: "rgba(255,255,255,0.80)",
    edge: "rgba(255,255,255,0.15)",
    wash: {
      rx: 0.82, ry: 0.54, cx: 0.5, cy: 0.1, stop: 0.7,
      from: "rgba(36,95,137,0.62)", to: "rgba(36,95,137,0)",
    },
  },
  paper: {
    canvas: "rgba(32,69,113,0.07)",
    panel: "#FFFFFF",
    panelOnPhoto: "rgba(255,255,255,0.86)",
    line: "rgba(32,69,113,0.13)",
    text: "#204571",
    text2: "rgba(32,69,113,0.80)",
    edge: "rgba(255,255,255,0.9)",
    wash: {
      rx: 0.9, ry: 0.55, cx: 0.5, cy: 0.0, stop: 0.72,
      from: "rgba(36,95,137,0.06)", to: "rgba(36,95,137,0)",
    },
  },

  scrim: { alpha: 0.75, blur: 40, pad: 80, radius: 80 },

  photo: { top: 0.2, bottom: 0.5, stop: 0.7 },
  photoLight: { top: 0.45, bottom: 0.92, stop: 0.76 },
  photoLightCta: { top: 0.6, bottom: 0.96, stop: 0.56 },

  lift: { color: "rgba(32,69,113,0.30)", dy: 30, blur: 68, inset: 26 },

  type: {
    kicker: { size: 30, weight: 700, lh: 1.5, color: "gold" },
    hook: { size: 74, weight: 900, lh: 1.5, color: "text" },
    h2: { size: 56, weight: 700, lh: 1.55, color: "text", markWeight: 900 },
    quoteH2: { size: 62, weight: 700, lh: 1.62, color: "text", markWeight: 900 },
    body: { size: 42, weight: 400, lh: 2, color: "text2", mark: true },
    li: { size: 42, weight: 400, lh: 1.75, color: "text2", mark: true },
    liNum: { size: 32, weight: 700, lh: 1.75, color: "text" },
    quoteMark: { size: 130, weight: 900, lh: 0.82, color: "text", alpha: 0.18 },
    cta: { size: 46, weight: 700, lh: 1.6, color: "navyOnWhite" },
    footer: { size: 28, weight: 400, lh: 1.57, color: "text2" },
    handle: { size: 28, weight: 700, lh: 1.57, color: "text", track: 0.02 },
  },

  gap: {
    kickerHook: 64,
    h2Body: 56,
    h2List: 64,
    h2Cta: 64,
    quoteWho: 40,
    quoteMarkBelow: 24,
    listItem: 40,
    listMarker: 26,
  },

  rule: { w: 72, h: 3, top: 32 },
  listN: { d: 68, inset: 34, spinePad: 34 },
  ctaBox: { padX: 64, padY: 56 },
  mark: { h: 3, pad: 4 },
  footerBox: { padTop: 40, reserve: 116 },
  spacer: { post: { top: 22, bottom: 30 }, story: { fixed: 40 } },

  handle: "@Vishnu.Beauty",
  hint: { post: "← ورق بزن", story: "ضربه بزن" },
}

/**
 * ⚠️ نام خانوادهٔ فونت در `Next` ثابت نیست.
 *
 * `layout.tsx` فونت را با `next/font/google` بار می‌کند و `Next` نام خانواده را
 * هش می‌کند (چیزی شبیه `__Vazirmatn_1a2b3c`). رشتهٔ `'Vazirmatn'` که در توکن
 * بالا نشسته — همان که در مخزن مبدأ درست بود — اینجا به **هیچ فونتی نمی‌خورد**
 * و مرورگر بی‌صدا به فونت جایگزین می‌افتد: حروف فارسی به هم نمی‌چسبند و
 * `measureText` عددِ فونت دیگری می‌دهد، پس شکستن خط هم خراب می‌شود.
 *
 * پس نام واقعی باید یک بار، سمت کلاینت، از `vazirmatn.style.fontFamily` گرفته و
 * اینجا نشانده شود. `draw.ts` عمداً `tokens.font` را در **لحظهٔ کشیدن** می‌خواند
 * (نه هنگام `import`)، پس همین جایگزینی کافی است و امضای هیچ تابعی عوض نمی‌شود.
 */
export function setFontFamily(family: string): void {
  if (family) tokens.font = family
}

/**
 * نام واقعی فونت را از **خودِ صفحه** می‌گیرد و در توکن می‌نشاند.
 *
 * چرا از `getComputedStyle(document.body)` و نه از `vazirmatn.style.fontFamily`:
 * این مقدار همان چیزی است که مرورگر واقعاً برای متن صفحه استفاده می‌کند، پس
 * حتی اگر روزی `layout.tsx` فونت را عوض کند یا `globals.css` پشته را دست ببرد،
 * بوم و صفحه از هم جدا نمی‌افتند. `body` کلاس `font-sans` دارد که به
 * `--font-sans` می‌رسد و `next/font` همان را روی `<html>` می‌گذارد.
 *
 * سمت سرور کاری نمی‌کند و رشتهٔ پیش‌فرض دست‌نخورده می‌ماند.
 */
export function syncFontFamilyFromDocument(): string {
  if (typeof document === "undefined") return tokens.font
  const family = getComputedStyle(document.body).fontFamily
  if (family) tokens.font = family
  return tokens.font
}
