import archiver from "archiver"

export type ExcelCell = string | number | boolean | null | undefined
export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
export class XlsxError extends Error {}
const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
const HEADER_STYLE = 1
const NUMBER_STYLE = 2

function xml(value: string): string {
  // XML 1.0 controls cannot occur in an Office document.
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&apos;")
}

function columnName(index: number): string {
  let name = ""
  for (let n = index + 1; n; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name
  return name
}

/** Small, real OOXML workbook using our existing ZIP dependency. No formulas,
 * macros, external links, shared strings, or CSV interpretation of user input. */
export async function makeXlsx(title: string, headers: string[], rows: ExcelCell[][]): Promise<Buffer> {
  let size = 0
  const sheetRows = [headers, ...rows].map((row, r) => {
    if (row.length !== headers.length) throw new Error("تعداد ستون‌های خروجی نامعتبر است")
    const cells = row.map((value, c) => {
      const ref = `${columnName(c)}${r + 1}`
      const style = r === 0 ? ` s="${HEADER_STYLE}"` : ""
      if (value == null) return `<c r="${ref}"${style}/>`
      if (typeof value === "number") {
        if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) throw new Error("عدد خروجی خارج از محدوده امن است")
        return `<c r="${ref}" s="${NUMBER_STYLE}" t="n"><v>${value}</v></c>`
      }
      const text = typeof value === "boolean" ? (value ? "بله" : "خیر") : value
      if (text.length > 32767) throw new XlsxError("متن یک سلول از ظرفیت اکسل بیشتر است؛ خروجی ساخته نشد")
      // inlineStr is essential: even =HYPERLINK(...) is literal text, never a formula.
      return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${xml(text)}</t></is></c>`
    }).join("")
    size += Buffer.byteLength(cells)
    if (size > 20 * 1024 * 1024) throw new XlsxError("حجم خروجی زیاد است؛ بازه تاریخ را کوچک‌تر کنید")
    return `<row r="${r + 1}">${cells}</row>`
  }).join("")
  const archive = archiver("zip", { zlib: { level: 6 } })
  const chunks: Buffer[] = []
  const ready = new Promise<Buffer>((resolve, reject) => {
    archive.on("data", (chunk: Buffer) => chunks.push(chunk))
    archive.on("error", reject)
    archive.on("end", () => resolve(Buffer.concat(chunks)))
  })
  const append = (name: string, body: string) => archive.append(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${body}`, { name })
  append("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>')
  append("_rels/.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')
  append("xl/workbook.xml", `<workbook xmlns="${NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xml(title.slice(0, 31).replace(/[\[\]:*?/\\]/g, " "))}" sheetId="1" r:id="rId1"/></sheets></workbook>`)
  append("xl/_rels/workbook.xml.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>')
  append("xl/styles.xml", `<styleSheet xmlns="${NS}"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.###"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`)
  const end = `${columnName(headers.length - 1)}${rows.length + 1}`
  append("xl/worksheets/sheet1.xml", `<worksheet xmlns="${NS}"><dimension ref="A1:${end}"/><sheetViews><sheetView workbookViewId="0" rightToLeft="1"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="${headers.length}" width="24" customWidth="1"/></cols><sheetData>${sheetRows}</sheetData><autoFilter ref="A1:${end}"/></worksheet>`)
  // Attach rejection handlers before finalization to avoid a dangling error promise.
  const [, result] = await Promise.all([archive.finalize(), ready])
  return result
}
