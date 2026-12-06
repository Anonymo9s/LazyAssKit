import { describe, expect, it } from "vitest"
import { csvCell, toCsv } from "./csv"

describe("csv", () => {
  it("سلول ساده دست نمی‌خورد", () => {
    expect(csvCell("لیزر")).toBe("لیزر")
    expect(csvCell(1500)).toBe("1500")
    expect(csvCell(null)).toBe("")
    expect(csvCell(undefined)).toBe("")
  })

  it("کاما، نقل‌قول و خط‌جدید escape می‌شوند (RFC 4180)", () => {
    expect(csvCell('a,b')).toBe('"a,b"')
    expect(csvCell('گفت "بله"')).toBe('"گفت ""بله"""')
    expect(csvCell("a\nb")).toBe('"a\nb"')
  })

  it("سلولِ فرمول‌نما خنثی می‌شود ولی عددِ منفی نه", () => {
    // اکسل سلولِ `=`/`+`/`-`/`@` را فرمول می‌بیند؛ نام تأمین‌کننده متنِ آزاد است
    expect(csvCell("=1+1")).toBe("'=1+1")
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)")
    expect(csvCell("-تخفیف")).toBe("'-تخفیف")
    // عدد متن نیست: استردادِ منفی باید عدد بماند
    expect(csvCell(-500_000)).toBe("-500000")
  })

  it("جدول با CRLF می‌چسبد", () => {
    expect(toCsv([["نام", "مبلغ"], ["لاین, لیزر", 10]])).toBe('نام,مبلغ\r\n"لاین, لیزر",10')
  })
})
