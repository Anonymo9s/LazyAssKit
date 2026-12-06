import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { agentTool } from "./agent-tools"
import { checkMcpPath } from "./mcp"

const root = join(process.cwd(), "src")

describe("over-price wiring (LAZ-86)", () => {
  it("POST and PATCH service-records call the over-price guard", () => {
    const post = readFileSync(join(root, "app/api/v1/service-records/route.ts"), "utf8")
    const patch = readFileSync(join(root, "app/api/v1/service-records/[id]/route.ts"), "utf8")
    for (const src of [post, patch]) {
      expect(src).toContain("checkOverPrice")
      expect(src).toContain("OVER_PRICE_CODE")
      expect(src).toContain('action: "over_price"')
    }
  })

  it("exposes GET /service-records/over-price and day-summary overPrice section", () => {
    const list = readFileSync(
      join(root, "app/api/v1/service-records/over-price/route.ts"),
      "utf8",
    )
    const day = readFileSync(join(root, "app/api/v1/day-summary/route.ts"), "utf8")
    expect(list).toContain("patientInitials")
    expect(list).toContain("overPriceExplanation")
    expect(day).toContain("overPrice")
    expect(day).toContain("patientInitials")
  })

  it("MCP allowlist and Keeper tool reach the over-price path", () => {
    expect(checkMcpPath("/service-records/over-price", false)).toEqual({
      ok: true,
      path: "/service-records/over-price",
    })
    const tool = agentTool("service_records_over_price")
    expect(tool).toBeTruthy()
    expect(tool!.write).toBe(false)
    const built = tool!.build({ from: "2026-09-03", to: "2026-09-03" })
    expect(built).toMatchObject({
      method: "GET",
      path: "/service-records/over-price",
    })
  })

  it("manager drilldown nets after discount (not raw amount)", () => {
    const src = readFileSync(
      join(root, "app/api/v1/manager-dashboard/drilldown/route.ts"),
      "utf8",
    )
    expect(src).toContain("${records.amount} - ${records.discount}")
    // Old bug: summary net was sum(amount) with no discount subtraction
    expect(src).not.toContain("coalesce(sum(${records.amount}), 0)` }).from(records).where(where)")
  })

  it("migration 0081 is additive only", () => {
    const sql = readFileSync(
      join(process.cwd(), "drizzle/0081_service_record_over_price.sql"),
      "utf8",
    )
    expect(sql).toContain('ADD COLUMN "over_price_explanation"')
    expect(sql).toContain('ADD COLUMN "over_price_catalog_amount"')
    expect(sql).not.toMatch(/\bDROP\b/i)
    expect(sql).not.toMatch(/\bALTER COLUMN\b/i)
  })
})
