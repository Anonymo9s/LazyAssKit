import { describe, expect, it } from "vitest"
import type { Tx } from "@/db"
import { BULK_READ_PAGE_SIZE, diffOf, logBulkRead, redactPii, REDACTED } from "./audit"

describe("redactPii", () => {
  it("نام آدم می‌رود ولی نام چیز می‌ماند", () => {
    // بدون این تفکیک، «نام خدمت از الف به ب رفت» هم پاک می‌شد
    expect(redactPii({ name: "مریم نیک‌پور" }, "patient").name).toBe(REDACTED)
    expect(redactPii({ name: "مریم نیک‌پور" }, "lead").name).toBe(REDACTED)
    expect(redactPii({ name: "لیزر موضعی" }, "service_catalog").name).toBe("لیزر موضعی")
    expect(redactPii({ name: "توکن باریون" }, "api_token").name).toBe("توکن باریون")
  })

  it("تلفن فقط چهار رقم آخر را نگه می‌دارد", () => {
    expect(redactPii({ phone: "09121234567" }, "patient").phone).toBe("***4567")
    // رشتهٔ کوتاه‌تر از چهار رقم اصلاً ماسک‌شدنی نیست
    expect(redactPii({ phone: "912" }, "patient").phone).toBe(REDACTED)
    expect(redactPii({ phone: null }, "patient").phone).toBe(REDACTED)
  })

  it("جفتِ `[قبل, بعد]`ِ `diffOf` هر دو سرش پاک می‌شود", () => {
    const changed = diffOf(
      { phone: "09120000000", name: "الف" },
      { phone: "09121234567", name: "ب" },
    )
    expect(redactPii(changed, "patient")).toEqual({
      phone: ["***0000", "***4567"],
      name: [REDACTED, REDACTED],
    })
  })

  it("آرایهٔ دوتاییِ کلیدِ غیرحساس دست‌نخورده می‌ماند", () => {
    // تفسیرِ «جفتِ diff» فقط برای کلیدهای `PII` است
    expect(redactPii({ items: ["a", "b"] }, "patient").items).toEqual(["a", "b"])
  })

  it("متن آزاد می‌رود — می‌تواند دادهٔ سلامت باشد", () => {
    const out = redactPii(
      { note: "از تزریق ژل می‌ترسد", lostReason: "قیمت", resolution: "حل شد", status: "lost" },
      "lead",
    )
    expect(out).toEqual({
      note: REDACTED,
      lostReason: REDACTED,
      resolution: REDACTED,
      // چیزی که `PII` نیست باید بماند، وگرنه دفتر حسابرسی بی‌خاصیت است
      status: "lost",
    })
  })

  it("کلیدهای `custom` می‌مانند ولی مقدارشان نه", () => {
    // کلید را مستأجر تعریف می‌کند؛ «کدام فیلد عوض شد» باید بماند
    expect(redactPii({ custom: { nationalId: "1234567890", birthDate: "1370-01-01" } }, "patient"))
      .toEqual({ custom: { nationalId: REDACTED, birthDate: REDACTED } })
  })

  it("`undefined` اصلاً ثبت نمی‌شود", () => {
    expect(redactPii({ phone: undefined, code: "F12" }, "patient")).toEqual({ code: "F12" })
  })
})

/** `tx` قلابی: فقط چیزی را که به `values` می‌رسد نگه می‌دارد */
function fakeTx() {
  const rows: Record<string, unknown>[] = []
  return {
    rows,
    tx: {
      insert: () => ({
        values: (v: Record<string, unknown>) => {
          rows.push(v)
          return Promise.resolve()
        },
      }),
    } as unknown as Tx,
  }
}

const actor = { tid: "t1", uid: "u1" }

describe("logBulkRead", () => {
  it("زیرِ آستانه هیچ ردی نمی‌گذارد", async () => {
    for (const pageSize of [20, 25, BULK_READ_PAGE_SIZE]) {
      const f = fakeTx()
      await logBulkRead(f.tx, actor, "patient", { page: 1, pageSize, total: 900, filtered: false })
      expect(f.rows, `pageSize=${pageSize}`).toHaveLength(0)
    }
  })

  it("بالای آستانه یک ردیف `bulk_read` می‌نویسد", async () => {
    const f = fakeTx()
    await logBulkRead(f.tx, actor, "lead", { page: 4, pageSize: 100, total: 900, filtered: true })
    expect(f.rows).toHaveLength(1)
    expect(f.rows[0]).toMatchObject({
      tenantId: "t1",
      userId: "u1",
      action: "bulk_read",
      entity: "lead",
      diff: { page: 4, pageSize: 100, total: 900, filtered: true },
    })
  })

  it("متنِ جست‌وجو هرگز وارد دفتر نمی‌شود", async () => {
    // `q` می‌تواند نامِ کاملِ یک بیمار باشد و از راهی می‌آمد که `redactPii`
    // نگاهش نمی‌کند — فقط بودنِ فیلتر ثبت می‌شود
    const f = fakeTx()
    await logBulkRead(f.tx, actor, "patient", { page: 1, pageSize: 100, total: 5, filtered: true })
    expect(Object.keys(f.rows[0]!.diff as object).sort()).toEqual([
      "filtered",
      "page",
      "pageSize",
      "total",
    ])
  })
})
