import { inflateRawSync } from "node:zlib"
import { describe, expect, it } from "vitest"
import { makeXlsx, XlsxError } from "./xlsx"

/** Read ZIP central directory, including archives with data descriptors. */
export function unzipEntries(zip: Buffer): Record<string, string> {
  const files: Record<string, string> = {}
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  let cursor = zip.readUInt32LE(end + 16)
  for (let count = zip.readUInt16LE(end + 10); count > 0; count--) {
    const method = zip.readUInt16LE(cursor + 10)
    const size = zip.readUInt32LE(cursor + 20)
    const nameSize = zip.readUInt16LE(cursor + 28)
    const name = zip.subarray(cursor + 46, cursor + 46 + nameSize).toString()
    const local = zip.readUInt32LE(cursor + 42)
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
    const data = zip.subarray(start, start + size)
    files[name] = (method === 8 ? inflateRawSync(data) : data).toString()
    cursor += 46 + nameSize + zip.readUInt16LE(cursor + 30) + zip.readUInt16LE(cursor + 32)
  }
  return files
}

describe("real XLSX file", () => {
  it("creates complete OOXML relationships, styles, RTL, header freeze and filters", async () => {
    const files = unzipEntries(await makeXlsx("بیماران", ["نام", "تلفن", "مبلغ"], [["ساختگی", "09000000001", -1250.5]]))
    expect(Object.keys(files)).toHaveLength(6)
    expect(files["[Content_Types].xml"]).toContain("spreadsheetml.sheet.main+xml")
    expect(files["[Content_Types].xml"]).toContain("styles.xml")
    expect(files["xl/_rels/workbook.xml.rels"]).toContain('Target="worksheets/sheet1.xml"')
    expect(files["xl/_rels/workbook.xml.rels"]).toContain('Target="styles.xml"')
    expect(files["xl/styles.xml"]).toContain('formatCode="#,##0.###"')
    const sheet = files["xl/worksheets/sheet1.xml"]
    expect(sheet).toContain('rightToLeft="1"')
    expect(sheet).toContain('state="frozen"')
    expect(sheet).toContain('autoFilter ref="A1:C2"')
    expect(sheet).toContain('r="A1" s="1" t="inlineStr"')
    expect(sheet).toContain('r="B2" t="inlineStr"')
    expect(sheet).toContain("09000000001")
    expect(sheet).toContain('r="C2" s="2" t="n"><v>-1250.5</v>')
  })
  it("treats formulas, XML and leading zeroes strictly as text", async () => {
    const values = ['=HYPERLINK("https://invalid.test")', "+1+1", "-1+1", "@SUM(1)", "\t=1", "<>&\"'\u0001", "000012"]
    const files = unzipEntries(await makeXlsx("ایمن", ["متن"], values.map((value) => [value])))
    const sheet = files["xl/worksheets/sheet1.xml"]
    expect(sheet).not.toContain("<f")
    expect(sheet).not.toContain("\u0001")
    expect(sheet).toContain("&lt;&gt;&amp;&quot;&apos;")
    expect(sheet).toContain("000012")
    expect(Object.keys(files).some((name) => name.includes("external"))).toBe(false)
  })
  it("supports empty files and booleans without inventing data", async () => {
    const empty = unzipEntries(await makeXlsx("خالی", ["نام"], []))
    expect(empty["xl/worksheets/sheet1.xml"]).toContain('ref="A1:A1"')
    const sheet = unzipEntries(await makeXlsx("گزینه", ["الف", "ب", "ج"], [[true, false, null]]))["xl/worksheets/sheet1.xml"]
    expect(sheet).toContain("بله")
    expect(sheet).toContain("خیر")
    expect(sheet).toContain('<c r="C2"/>')
  })
  it("rejects oversized cells and unsafe numbers rather than truncating", async () => {
    await expect(makeXlsx("بزرگ", ["متن"], [["x".repeat(32768)]])).rejects.toBeInstanceOf(XlsxError)
    await expect(makeXlsx("عدد", ["عدد"], [[Infinity]])).rejects.toThrow()
    await expect(makeXlsx("عدد", ["عدد"], [[Number.MAX_SAFE_INTEGER + 1]])).rejects.toThrow()
  })
})
