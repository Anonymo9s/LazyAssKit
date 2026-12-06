import { describe, expect, it } from "vitest"
import { KeyRound, UserCog } from "lucide-react"

import { visible, type NavLink } from "./app-nav"

const ownerLinks: NavLink[] = [
  { href: "/users", label: "کاربران", icon: UserCog, roles: ["management"], owner: true },
  { href: "/api-tokens", label: "توکن‌های API", icon: KeyRound, roles: ["management"], owner: true },
  { href: "/settings", label: "تنظیمات کلینیک", icon: UserCog, roles: ["management"] },
]

describe("visible — owner API token links (LAZ-33)", () => {
  it("hides owner-only links from non-owners", () => {
    const hrefs = visible(ownerLinks, "management", false, []).map((l) => l.href)
    expect(hrefs).toEqual(["/settings"])
  })

  it("keeps api-tokens for owners even when hiddenTabs lists it", () => {
    const hrefs = visible(ownerLinks, "management", true, ["/api-tokens", "/users", "/settings"]).map(
      (l) => l.href,
    )
    expect(hrefs).toContain("/api-tokens")
    expect(hrefs).toContain("/users")
    // settings is not owner-only, so hiddenTabs still applies
    expect(hrefs).not.toContain("/settings")
  })
})
