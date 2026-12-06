/**
 * نواحی درمان (طرح `1e` — `design/V2/design_handoff_vishnu_clinic/vishnu-figure.js`).
 *
 * مقدارِ ذخیره‌شده همان **برچسب فارسی** است، نه شناسهٔ لاتین: ناحیه یک
 * `custom field` از نوع `select` روی `service_record` است و موتور فیلدهای سفارشی
 * گزینه‌ها را رشتهٔ ساده نگه می‌دارد (`options` در `jsonb`). یک منبع، دو مصرف‌کننده:
 * `seed` که تعریف فیلد را می‌سازد، و نقشهٔ بدن که شکل‌ها را می‌کشد.
 *
 * هندسه عیناً از `vishnu-figure.js` می‌آید — `README §7` می‌گوید تنها فایلی است
 * که مستقیم برداشته می‌شود. دو ناوردا از همان بند:
 * نیمهٔ راست و چپِ جفت یک برچسب دارند، و هیچ دو ناحیه‌ای روی هم نمی‌افتند.
 */
export const ZONE_FIELD_KEY = "zone"
export const ZONE_FIELD_LABEL = "ناحیهٔ درمان"

/** «حجم» فرم ثبت جلسهٔ طرح `1e` — متن آزاد چون واحدش با خدمت فرق می‌کند */
export const VOLUME_FIELD_KEY = "volume"
export const VOLUME_FIELD_LABEL = "حجم"

export type ZoneView = "face" | "body"

/** بوم هر نما — نقشه با همین `viewBox` رسم می‌شود */
export const ZONE_VIEWBOX: Record<ZoneView, string> = {
  face: "0 0 433 514",
  body: "0 0 200 400",
}

export type ZonePart =
  | { t: "path"; d: string }
  | { t: "rect"; x: number; y: number; w: number; h: number; r: number }
  | { t: "ellipse"; cx: number; cy: number; rx: number; ry: number }

export type Zone = {
  label: string
  view: ZoneView
  /** رنگ هویتِ ناحیه (نه رنگ تم) — در روشن و تیره یکی است */
  color?: string
  /** «فول فیس» قاب خط‌چین است، نه سطح رنگی */
  frame?: boolean
  /** بینی در طرح خاکستری و غیرقابل‌انتخاب است */
  disabled?: boolean
  parts: ZonePart[]
}

const FACE_OUTLINE =
  "M217 34c-72 0-122 46-128 118-4 46-2 96 6 140 8 46 22 88 42 116 20 28 48 44 80 44s60-16 80-44c20-28 34-70 42-116 8-44 10-94 6-140-6-72-56-118-128-118z"

const BODY_OUTLINE =
  "M100 72c-14 0-26 2-36 6-4 2-6 5-6 10v88c0 6 3 10 8 11 10 2 22 3 34 3s24-1 34-3c5-1 8-5 8-11v-88c0-5-2-8-6-10-10-4-22-6-36-6z"

/** پیکرهٔ خطیِ صورت — بخش «کروم» طرح: بیرون‌خط، گوش، ابرو، چشم، بینی، خط لب */
export const FACE_CHROME: { d: string; width: number; opacity: number; cap?: boolean }[] = [
  { d: FACE_OUTLINE, width: 2.4, opacity: 0.34 },
  { d: "M92 214c-10-4-18 2-18 14 0 18 10 38 26 48", width: 2, opacity: 0.22, cap: true },
  { d: "M342 214c10-4 18 2 18 14 0 18-10 38-26 48", width: 2, opacity: 0.22, cap: true },
  { d: "M126 194c22-16 50-18 66-6", width: 4, opacity: 0.34, cap: true },
  { d: "M308 194c-22-16-50-18-66-6", width: 4, opacity: 0.34, cap: true },
  { d: "M124 224c14-16 30-24 44-24s26 8 34 24c-10 14-24 22-38 22s-28-8-40-22z", width: 2.2, opacity: 0.36 },
  { d: "M310 224c-14-16-30-24-44-24s-26 8-34 24c10 14 24 22 38 22s28-8 40-22z", width: 2.2, opacity: 0.36 },
  { d: "M217 210v70c0 8-6 13-14 15M203 297c9 6 22 6 31 0", width: 2, opacity: 0.24, cap: true },
  { d: "M176 349h82", width: 2, opacity: 0.26, cap: true },
]

/** مردمک‌ها — تنها جزء پرشدهٔ کروم صورت */
export const FACE_PUPILS = [
  { cx: 166, cy: 223, r: 10 },
  { cx: 268, cy: 223, r: 10 },
]

/** پیکرهٔ خطیِ تمام‌قد */
export const BODY_CHROME: { d: string; width: number; opacity: number; cap?: boolean }[] = [
  { d: "M88 58v14M112 58v14", width: 1.3, opacity: 0.26 },
  { d: BODY_OUTLINE, width: 1.3, opacity: 0.26 },
  {
    d: "M70 190c-2 20-1 38 2 56l8 118c1 8 4 12 10 12s9-4 9-12l3-104M130 190c2 20 1 38-2 56l-8 118c-1 8-4 12-10 12s-9-4-9-12l-3-104",
    width: 1.3,
    opacity: 0.26,
    cap: true,
  },
  {
    d: "M64 80c-8 4-12 10-13 18l-8 76c-1 7 2 11 7 11s8-3 9-9l10-64M136 80c8 4 12 10 13 18l8 76c1 7-2 11-7 11s-8-3-9-9l-10-64",
    width: 1.3,
    opacity: 0.26,
    cap: true,
  },
]

/** سرِ نمای تمام‌قد */
export const BODY_HEAD = { cx: 100, cy: 34, r: 26 }

/**
 * برش نمای تمام‌قد: ناحیه‌ها از پیکره بیرون نمی‌زنند. «غبغب» در نمای صورت
 * عمداً برش نمی‌خورد (`README §7`) چون زیر چانه و بیرونِ بیرون‌خط می‌نشیند.
 */
export const BODY_CLIP: ZonePart[] = [
  { t: "ellipse", cx: 100, cy: 34, rx: 27, ry: 27 },
  { t: "rect", x: 86, y: 56, w: 28, h: 18, r: 0 },
  { t: "path", d: BODY_OUTLINE },
  { t: "path", d: "M64 78c-10 4-15 11-16 20l-8 76c-1 9 4 14 11 14s11-5 12-12l12-70z" },
  { t: "path", d: "M136 78c10 4 15 11 16 20l8 76c1 9-4 14-11 14s-11-5-12-12l-12-70z" },
  {
    t: "path",
    d: "M70 186c-3 22-2 40 1 60l8 118c1 10 5 15 12 15s11-6 11-15l3-104 3 104c0 9 4 15 11 15s11-5 12-15l8-118c3-20 4-38 1-60z",
  },
]

export const ZONES: Zone[] = [
  { label: "فول فیس", view: "face", frame: true, parts: [{ t: "path", d: FACE_OUTLINE }] },
  {
    label: "کف سر و مو",
    view: "face",
    color: "#A9C6E8",
    parts: [
      {
        t: "path",
        d: "M217 34c66 0 114 40 126 102-30-16-73-26-126-26s-96 10-126 26c12-62 60-102 126-102z",
      },
    ],
  },
  {
    label: "پیشانی",
    view: "face",
    color: "#9FE3D3",
    parts: [
      {
        t: "path",
        d: "M217 118c48 0 90 8 118 21 1 14 1 28 0 42-30-11-70-17-118-17s-88 6-118 17c-1-14-1-28 0-42 28-13 70-21 118-21z",
      },
    ],
  },
  {
    label: "شقیقه",
    view: "face",
    color: "#C0A7E8",
    parts: [
      { t: "path", d: "M96 152c10-4 20-6 28-6 2 24 2 48 0 70-12 2-22-4-27-15-4-16-5-33-1-49z" },
      { t: "path", d: "M338 152c-10-4-20-6-28-6-2 24-2 48 0 70 12 2 22-4 27-15 4-16 5-33 1-49z" },
    ],
  },
  {
    label: "خط اخم",
    view: "face",
    color: "#E9A0D4",
    parts: [
      {
        t: "path",
        d: "M217 172c11 0 18 8 19 19 1 8 3 14 6 19-8 4-16 6-25 6s-17-2-25-6c3-5 5-11 6-19 1-11 8-19 19-19z",
      },
    ],
  },
  {
    label: "زیر چشم",
    view: "face",
    color: "#9FE3D3",
    parts: [
      {
        t: "path",
        d: "M118 232c12 12 26 18 42 18 12 0 22-3 31-9-1 16-8 26-21 31-15 5-32 3-43-5-11-8-14-20-9-35z",
      },
      {
        t: "path",
        d: "M316 232c-12 12-26 18-42 18-12 0-22-3-31-9 1 16 8 26 21 31 15 5 32 3 43-5 11-8 14-20 9-35z",
      },
    ],
  },
  {
    label: "بینی",
    view: "face",
    disabled: true,
    parts: [
      {
        t: "path",
        d: "M204 208c-2 32-6 60-12 78 8 8 16 12 25 12s17-4 25-12c-6-18-10-46-12-78-8-4-18-4-26 0z",
      },
    ],
  },
  {
    label: "گونه",
    view: "face",
    color: "#E3A83C",
    parts: [
      {
        t: "path",
        d: "M108 280c18-12 38-18 54-16 10 2 16 10 16 23 0 26-2 46-7 60-18 4-38 1-52-7-13-8-19-19-20-33-1-11 2-21 9-27z",
      },
      {
        t: "path",
        d: "M326 280c-18-12-38-18-54-16-10 2-16 10-16 23 0 26 2 46 7 60 18 4 38 1 52-7 13-8 19-19 20-33 1-11-2-21-9-27z",
      },
    ],
  },
  {
    label: "خط خنده",
    view: "face",
    color: "#E9A184",
    parts: [
      { t: "path", d: "M196 286c-4 18-6 36-7 52-1 8 0 14 1 19h-14c-2-6-2-13-1-21 1-18 4-36 9-52z" },
      { t: "path", d: "M238 286c4 18 6 36 7 52 1 8 0 14-1 19h14c2-6 2-13 1-21-1-18-4-36-9-52z" },
    ],
  },
  {
    label: "لب",
    view: "face",
    color: "#E98A73",
    parts: [
      {
        t: "path",
        d: "M217 336c18-10 34-12 44-6 8 5 7 14-2 22-12 11-27 17-42 17s-30-6-42-17c-9-8-10-17-2-22 10-6 26-4 44 6z",
      },
    ],
  },
  {
    label: "خط فک",
    view: "face",
    color: "#A9B4D8",
    parts: [
      { t: "path", d: "M186 358c-6 14-16 24-30 30-9 4-18 6-24 4-4-9-7-18-9-27 11 2 22 0 32-5 12-6 22-14 27-24z" },
      { t: "path", d: "M248 358c6 14 16 24 30 30 9 4 18 6 24 4 4-9 7-18 9-27-11 2-22 0-32-5-12-6-22-14-27-24z" },
    ],
  },
  {
    label: "چانه",
    view: "face",
    color: "#9FE3D3",
    parts: [{ t: "path", d: "M217 386c17 0 30 8 30 18 0 11-13 20-30 20s-30-9-30-20c0-10 13-18 30-18z" }],
  },
  {
    label: "غبغب",
    view: "face",
    color: "#E9927A",
    parts: [
      {
        t: "path",
        d: "M150 404c6 30 19 52 39 66 9 6 18 10 28 10s19-4 28-10c20-14 33-36 39-66 4 38-5 68-26 88-13 13-26 19-41 19s-28-6-41-19c-21-20-30-50-26-88z",
      },
    ],
  },
  {
    label: "پوست سر",
    view: "body",
    parts: [{ t: "path", d: "M100 8c14 0 24 10 25 22-8-6-16-9-25-9s-17 3-25 9c1-12 11-22 25-22z" }],
  },
  {
    label: "بازو و زیربغل",
    view: "body",
    parts: [
      { t: "path", d: "M64 80c-8 4-12 10-13 18l-6 56c-1 6 3 9 8 9s8-3 9-9l10-56z" },
      { t: "path", d: "M136 80c8 4 12 10 13 18l6 56c1 6-3 9-8 9s-8-3-9-9l-10-56z" },
    ],
  },
  { label: "پشت و کمر", view: "body", parts: [{ t: "rect", x: 104, y: 84, w: 38, h: 52, r: 14 }] },
  { label: "شکم و پهلو", view: "body", parts: [{ t: "rect", x: 62, y: 138, w: 76, h: 40, r: 16 }] },
  { label: "ناحیهٔ بانوان", view: "body", parts: [{ t: "ellipse", cx: 100, cy: 190, rx: 22, ry: 14 }] },
  {
    label: "باسن و ران",
    view: "body",
    parts: [
      { t: "rect", x: 66, y: 206, w: 30, h: 60, r: 15 },
      { t: "rect", x: 104, y: 206, w: 30, h: 60, r: 15 },
    ],
  },
  {
    label: "ساق و پا",
    view: "body",
    parts: [
      { t: "rect", x: 70, y: 274, w: 24, h: 76, r: 12 },
      { t: "rect", x: 106, y: 274, w: 24, h: 76, r: 12 },
    ],
  },
]

export const ZONE_LABELS = ZONES.map((z) => z.label)
