// پورت `selfcheck`ِ `web/compose.js` از `the earlier loyalty prototype` به `vitest`.
//
// هیچ ادعای تازه‌ای اینجا نیست — همان تک‌تک ادعاهای مخزن مبدأ است. ارزشش همین
// است: اگر پورت `TypeScript` رفتاری را عوض کرده باشد، اینجا می‌شکند.
import { describe, expect, it } from "vitest"
import {
  composeManual,
  inferType,
  pickPhoto,
  slideFromText,
  slideToText,
  splitBody,
  splitSlideTexts,
  type Slide,
  type SlideType,
} from "./compose"

const PH = [
  "assets/lines/injections/injections-face-top-01.jpg",
  "assets/lines/injections/injections-top-01.jpg",
  "assets/lines/injections/injections-quiet-01.jpg",
  "assets/lines/injections/injections-bottom-01.jpg",
  "assets/lines/facial/facial-quiet-01.jpg",
  "assets/texture/texture-full-01.jpg",
]

describe("inferType", () => {
  it("پنج شاخه", () => {
    expect(inferType("هرچی", 0, 5)).toBe("cover")
    expect(inferType("هرچی", 4, 5)).toBe("cta")
    expect(inferType("عنوان\n- یک\n- دو", 1, 5)).toBe("list")
    expect(inferType("عنوان\n۱. یک\n۲. دو", 1, 5)).toBe("list")
    expect(inferType("«نتیجه طبیعی بمونه»", 1, 5)).toBe("quote")
    expect(inferType("یک خط ساده", 1, 5)).toBe("text")
  })

  it("گویندهٔ بعد از خط تیره هنوز نقل‌قول است", () => {
    expect(inferType("«نتیجه طبیعی بمونه» — ویشنو", 1, 5)).toBe("quote")
  })

  it("یک بند تنها فهرست نیست", () => {
    expect(inferType("عنوان\n- فقط یک بند", 1, 5)).toBe("text")
  })
})

describe("splitBody", () => {
  const lng = "این یک خط خیلی طولانی است که از چهل و پنج کاراکتر رد می‌شود"

  it("خط اول کوتاه عنوان می‌شود", () => {
    expect(splitBody("جواب کوتاه\nمتن بدنه")).toEqual({ h2: "جواب کوتاه", body: "متن بدنه" })
  })

  it("خط اول نقطه‌دار عنوان نیست", () => {
    expect(splitBody("جواب کوتاه.\nمتن بدنه").h2).toBe("")
  })

  it("خط اول بلند عنوان نیست و در بدنه می‌ماند", () => {
    expect(splitBody(lng + "\nدوم").h2).toBe("")
    expect(splitBody(lng + "\nدوم").body.indexOf("دوم")).toBeGreaterThan(0)
  })
})

describe("pickPhoto", () => {
  it("ترکیب‌بندی دلخواه هر نوع", () => {
    expect(pickPhoto("cover", "filler", PH, [])).toBe(PH[0])
    expect(pickPhoto("cta", "filler", PH, [])).toBe(PH[3])
    expect(pickPhoto("quote", "filler", PH, [])).toBe(PH[5])
    // پنل روی عکس شیشه‌ای است، پس `text` و `list` هم عکس می‌گیرند — ترکیب `quiet`
    expect(pickPhoto("text", "filler", PH, [null, null])).toBe(PH[2])
    expect(pickPhoto("list", "filler", PH, [null, null])).toBe(PH[2])
  })

  it("لاین بی‌عکس یعنی null، نه عکس بی‌ربط", () => {
    expect(pickPhoto("cover", "scalp", PH, [])).toBeNull()
    expect(pickPhoto("text", "scalp", PH, [])).toBeNull()
  })

  it("عکس مصرف‌شده دوباره نمی‌آید", () => {
    expect(pickPhoto("cover", "filler", PH, [PH[0]])).toBe(PH[1])
  })

  it("ترکیب دلخواه که نبود، هر عکس دیگرِ همان لاین", () => {
    // `facial` عکس `bottom` ندارد، به `quiet` عقب می‌نشیند
    expect(pickPhoto("cta", "facial", PH, [])).toBe(PH[4])
  })

  it("پلهٔ سوم: کم‌استفاده‌ترین عکس همان لاین تکرار می‌شود", () => {
    expect(pickPhoto("text", "facial", PH, [PH[4]])).toBe(PH[4])
    expect(pickPhoto("cover", "filler", PH, [PH[0], PH[1], PH[2], PH[3], PH[0]])).toBe(PH[1])
  })
})

describe("composeManual — عکس", () => {
  const eight = ["قلاب", "یک", "دو", "سه", "چهار", "پنج", "شش", "دعوت\nفیلر"]
  const one = "assets/lines/injections/injections-quiet-01.jpg"

  it("لاین کم‌عکس: تکرار آری، اسلاید بی‌عکس نه", () => {
    const thin = ["assets/lines/facial/facial-top-01.jpg", "assets/lines/facial/facial-quiet-01.jpg"]
    const doc = composeManual({
      texts: ["قلاب", "یک", "دو", "سه", "دعوت\nفیشیال"],
      photos: thin,
      format: "story",
      line: "facial",
    })
    expect(doc.slides).toHaveLength(5)
    expect(doc.slides.filter((s) => s.photo)).toHaveLength(5)
  })

  it("یک عکس انتخابی روی هر هشت اسلاید می‌نشیند", () => {
    const doc = composeManual({ texts: eight, photos: [one], format: "post", line: "filler" })
    expect(doc.slides.map((s) => s.photo)).toEqual(new Array(8).fill(one))
  })

  it("عکس بی‌لاین یا لاین دیگر هم نباید بیفتد", () => {
    for (const line of ["facial", ""]) {
      const doc = composeManual({ texts: eight, photos: [one], format: "post", line })
      expect(doc.slides.map((s) => s.photo)).toEqual(new Array(8).fill(one))
    }
  })

  it("ترتیب انتخاب محترم است و فهرست دور می‌زند", () => {
    const two = ["assets/texture/texture-full-01.jpg", "assets/texture/texture-full-02.jpg"]
    const doc = composeManual({ texts: eight, photos: two, format: "post", line: "scalp" })
    expect(doc.slides.map((s) => s.photo)).toEqual([
      two[0], two[1], two[0], two[1], two[0], two[1], two[0], two[1],
    ])
  })

  it("بدون انتخاب عکس، هیچ عکسی از هوا ساخته نمی‌شود", () => {
    const doc = composeManual({ texts: eight, format: "post", line: "filler" })
    expect(doc.slides.filter((s) => s.photo)).toHaveLength(0)
  })
})

describe("slideToText معکوس slideFromText است", () => {
  const cases: [string, number, number][] = [
    ["حق توئه\nجعبه‌ش رو بخواه", 0, 5],
    ["چرا مهمه؟\nچون اسم دارد", 1, 5],
    ["عنوان فهرست\n- یک\n- دو", 1, 5],
    ["«یک نقل‌قول»", 1, 5],
    ["«یک نقل‌قول» — ویشنو", 1, 5],
    ["سوالت رو داری؟\nاصالت", 4, 5],
    ["سوالت رو داری؟\nاصالت — دایرکت کن", 4, 5],
  ]

  it.each(cases)("رفت‌وبرگشت %s", (text, i, n) => {
    const t = inferType(text, i, n)
    expect(slideToText(slideFromText(t, text))).toBe(text)
  })
})

describe("composeManual — خروجی معتبر", () => {
  const man = composeManual({
    texts: [
      "حق توئه\nجعبه‌ش رو بخواه",
      "عنوان فهرست\n- یک\n- دو",
      "«یک نقل‌قول»",
      "سوالت رو داری؟\nاصالت",
    ],
    photos: PH,
    format: "post",
    line: "filler",
  })

  it("نوع و کلیدهای هر اسلاید", () => {
    expect(man.slides.map((s) => s.type)).toEqual(["cover", "list", "quote", "cta"])
    expect(man.slides[0]).toMatchObject({ kicker: "حق توئه" })
    expect(man.slides[1]).toMatchObject({ items: ["یک", "دو"] })
    expect(man.slides[2]).toMatchObject({ text: "یک نقل‌قول" })
    expect(man.slides[3]).toMatchObject({ keyword: "اصالت" })
  })

  it("عکس هر نوع سر جای خودش", () => {
    expect(man.slides[3].photo).toBe(PH[3])
    expect(man.slides[1].photo).toBe(PH[2])
  })

  it("جداکنندهٔ --- نباید عنوان یا کلمهٔ کلیدی را بپراند", () => {
    const raw = splitSlideTexts(
      "حق توئه\nجعبه‌ش رو بخواه\n---\nچرا مهمه؟\nچون اسم دارد\n---\nسوالت رو داری؟\nاصالت",
    )
    const doc = composeManual({ texts: raw, photos: PH, format: "post", line: "filler" })
    expect(doc.slides).toHaveLength(3)
    expect(doc.slides[1]).toMatchObject({ h2: "چرا مهمه؟" })
    expect(doc.slides[2]).toMatchObject({ keyword: "اصالت" })
  })

  it("هر اسلاید تولیدی کلید اجباری قرارداد را دارد", () => {
    const NEED: Record<SlideType, keyof Slide | string> = {
      cover: "hook",
      text: "body",
      list: "items",
      quote: "text",
      cta: "keyword",
    }
    for (const s of man.slides) {
      const key = NEED[s.type]
      const value = (s as unknown as Record<string, unknown>)[key]
      expect(value, `${s.type} کلید ${key} ندارد`).toBeDefined()
      expect(value).not.toBe("")
    }
  })
})
