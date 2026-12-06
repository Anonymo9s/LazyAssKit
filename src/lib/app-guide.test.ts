import { readFileSync, readdirSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { groupNavigation, matchesNavigationQuery, NAV_GROUPS, PAGE_GUIDES, pageGuideFor, pathMatches } from "./app-guide"

describe("navigation grouping and page guidance", () => {
  it("keeps every already-authorized link once and never introduces links", () => {
    const links = ["/", ...NAV_GROUPS.flatMap((group) => [...group.paths]), "/future-page"].map((href) => ({ href }))
    const paths = groupNavigation(links).flatMap((group) => group.links.map((link) => link.href))
    expect(paths.sort()).toEqual(links.map((link) => link.href).sort())
    expect(new Set(paths).size).toBe(paths.length)
    const restricted = [{ href: "/recalls" }, { href: "/services" }]
    expect(groupNavigation(restricted).flatMap((group) => group.links)).toHaveLength(2)
    expect(groupNavigation([])).toEqual([])
  })

  it("assigns every existing menu destination to a group and a guide", () => {
    const source = readFileSync(new URL("../components/app-nav.tsx", import.meta.url), "utf8")
    const menuPaths = [...source.matchAll(/href: "([^"]+)"/g)].map((match) => match[1])
    expect(menuPaths.length).toBeGreaterThan(18)
    const groupPaths = NAV_GROUPS.flatMap((group) => [...group.paths]) as readonly string[]
    expect(new Set(groupPaths).size).toBe(groupPaths.length)
    for (const path of menuPaths) {
      expect(path === "/" || groupPaths.includes(path), path).toBe(true)
      expect(pageGuideFor(path), path).toBeDefined()
    }
  })

  it("provides purpose, capabilities and instructions for every existing application page", () => {
    const pages = readdirSync(new URL("../app/(app)/", import.meta.url), { recursive: true })
      .map(String).filter((file) => /(^|[\\/])page\.tsx$/.test(file))
    expect(pages.length).toBeGreaterThan(20)
    for (const file of pages) {
      const path = "/" + file.replace(/\\/g, "/").replace(/\/?page\.tsx$/, "").replace(/\[[^\]]+\]/g, "synthetic-id")
      const guide = pageGuideFor(path)
      expect(guide, path).toBeDefined()
      expect(guide!.purpose.length, path).toBeGreaterThan(20)
      expect(guide!.features.length, path).toBeGreaterThan(0)
      expect(guide!.steps.length, path).toBeGreaterThan(1)
    }
  })

  it("matches specific pages before parent routes and respects segment boundaries", () => {
    expect(pageGuideFor("/recalls/report")).toBe(PAGE_GUIDES["/recalls/report"])
    expect(pageGuideFor("/recalls/report/?from=2026-09-01")).toBe(PAGE_GUIDES["/recalls/report"])
    expect(pageGuideFor("/patients/synthetic-id")).toBe(PAGE_GUIDES["/patients/detail"])
    expect(pageGuideFor("/patients")).toBe(PAGE_GUIDES["/patients"])
    expect(pageGuideFor("/unknown")).toBeUndefined()
    expect(pathMatches("/recalls-extra", "/recalls")).toBe(false)
    expect(pathMatches("/recalls/report", "/recalls")).toBe(true)
    expect(pathMatches("/recalls", "/")).toBe(false)
  })

  it("normalizes Persian/Arabic typing and half-spaces in menu search", () => {
    expect(matchesNavigationQuery("تنظیمات کلینیک", "كلينيك")).toBe(true)
    expect(matchesNavigationQuery("نوبت‌ها", "نوبت ها")).toBe(true)
    expect(matchesNavigationQuery("بازاریابی و محتوا", "مالی")).toBe(false)
    expect(matchesNavigationQuery("پیگیری", "  ")).toBe(true)
  })
})
