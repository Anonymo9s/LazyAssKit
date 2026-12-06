import { afterEach, describe, expect, it, vi } from "vitest"
import { createSsmssProvider } from "./ssmss"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("ssmss user_info (read-only health)", () => {
  it("parses credit/lines defensively and never calls sms_send", async () => {
    const fetchMock = vi.fn(async (url: string | URL) => {
      expect(String(url)).toContain("user_info")
      expect(String(url)).not.toContain("sms_send")
      return new Response(
        JSON.stringify({
          result: true,
          credit: 12345,
          numbers: ["3000100", "9992100"],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    })
    vi.stubGlobal("fetch", fetchMock)
    const provider = createSsmssProvider({ apiKey: "k", sender: "3000100", dargah: "9992100" })
    await expect(provider.fetchCredit()).resolves.toBe(12345)
    await expect(provider.fetchLines()).resolves.toEqual(["3000100", "9992100"])
    expect(fetchMock.mock.calls.every((c) => String(c[0]).includes("user_info"))).toBe(true)
  })

  it("returns null on soft failure without throwing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ result: false, error: "nope" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    )
    const provider = createSsmssProvider({ apiKey: "k", sender: "3000100" })
    await expect(provider.fetchCredit()).resolves.toBeNull()
    await expect(provider.fetchLines()).resolves.toBeNull()
  })
})

describe("ssmss sms_send params", () => {
  it("posts documented immediate ok/no flags (not onlysend=1)", async () => {
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      expect(String(url)).toContain("sms_send")
      const body = String(init?.body)
      expect(body).toContain("onlysend=no")
      expect(body).toContain("flash=no")
      expect(body).toContain("show_faktor=no")
      expect(body).not.toMatch(/onlysend=1\b/)
      return new Response(JSON.stringify({ result: true, list: ["id1"] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    })
    vi.stubGlobal("fetch", fetchMock)
    const provider = createSsmssProvider({ apiKey: "k", sender: "3000100" })
    await expect(provider.send("09120000510", "hi")).resolves.toMatchObject({ ok: true })
  })
})

describe("ssmss fetchDelivery", () => {
  it("returns an empty list for an empty sms id input without HTTP", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const provider = createSsmssProvider({ apiKey: "k", sender: "3000100", dargah: "9992100" })
    await expect(provider.fetchDelivery?.([])).resolves.toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("prefers sms_deliver_online object-map list and omits archive params", async () => {
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      expect(String(url)).toContain("sms_deliver_online")
      expect(String(url)).not.toContain("sms_send")
      const body = String(init?.body)
      expect(body).toContain("dargah=9992100")
      expect(body).toContain("smsid")
      expect(body).not.toContain("archive_year")
      expect(body).not.toContain("archive_month")
      // Recorded live shape: list is id → status map, not an array.
      return new Response(
        JSON.stringify({
          result: true,
          list: { "787075_6b10c1d85b738_0": "1" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    })
    vi.stubGlobal("fetch", fetchMock)
    const provider = createSsmssProvider({ apiKey: "k", sender: "3000100", dargah: "9992100" })
    const statuses = await provider.fetchDelivery?.(["787075_6b10c1d85b738_0"])
    expect(statuses).toEqual([
      { smsId: "787075_6b10c1d85b738_0", status: 1, label: "delivered" },
    ])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls.every((c) => !String(c[0]).includes("sms_send"))).toBe(true)
  })

  it("maps array rows and falls back to sms_deliver when online soft-fails", async () => {
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url)
      const body = String(init?.body)
      expect(body).toContain("dargah=9992100")
      expect(body).not.toContain("archive_year")
      if (href.includes("sms_deliver_online")) {
        return new Response("Query error", {
          status: 200,
          headers: { "content-type": "text/html" },
        })
      }
      expect(href).toContain("/sms_deliver")
      expect(href).not.toContain("sms_deliver_online")
      return new Response(
        JSON.stringify({
          result: true,
          list: [
            { smsid: "10", status: 1 },
            { smsid: "11", status: 2 },
            { smsid: "12", status: 3 },
            { smsid: "13", status: 4 },
            { smsid: "14", status: 5 },
            { smsid: "15", status: 10 },
            { smsid: "16", status: -1 },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    })
    vi.stubGlobal("fetch", fetchMock)
    const provider = createSsmssProvider({ apiKey: "k", sender: "3000100", dargah: "9992100" })
    const statuses = await provider.fetchDelivery?.(["10", "11", "12", "13", "14", "15", "16"])
    expect(statuses).toEqual([
      { smsId: "10", status: 1, label: "delivered" },
      { smsId: "11", status: 2, label: "undelivered" },
      { smsId: "12", status: 3, label: "not_sent_to_telecom" },
      { smsId: "13", status: 4, label: "sent_to_telecom" },
      { smsId: "14", status: 5, label: "telecom_blacklist" },
      { smsId: "15", status: 10, label: "send_queue" },
      { smsId: "16", status: -1, label: "not_found_maybe_archived" },
    ])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("falls back when sms_deliver_online rejects (timeout/network) and returns pending status", async () => {
    const fetchMock = vi.fn(async (url: string | URL) => {
      if (String(url).includes("sms_deliver_online")) {
        throw new Error("timeout")
      }
      return new Response(
        JSON.stringify({
          result: true,
          list: { "pending-id": "0" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    })
    vi.stubGlobal("fetch", fetchMock)
    const provider = createSsmssProvider({ apiKey: "k", sender: "3000100", dargah: "9992100" })
    await expect(provider.fetchDelivery?.(["pending-id"])).resolves.toEqual([
      { smsId: "pending-id", status: 0, label: "no_status" },
    ])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("falls back when sms_deliver_online returns an HTTP error payload", async () => {
    const fetchMock = vi.fn(async (url: string | URL) => {
      if (String(url).includes("sms_deliver_online")) {
        return new Response(JSON.stringify({ result: false, error: "bad gateway" }), {
          status: 502,
          headers: { "content-type": "application/json" },
        })
      }
      return new Response(
        JSON.stringify({
          result: true,
          list: { "failed-id": "2" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    })
    vi.stubGlobal("fetch", fetchMock)
    const provider = createSsmssProvider({ apiKey: "k", sender: "3000100", dargah: "9992100" })
    await expect(provider.fetchDelivery?.(["failed-id"])).resolves.toEqual([
      { smsId: "failed-id", status: 2, label: "undelivered" },
    ])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("falls back when sms_deliver_online payload is malformed or empty", async () => {
    const fetchMock = vi.fn(async (url: string | URL) => {
      if (String(url).includes("sms_deliver_online")) {
        return new Response(
          JSON.stringify({
            result: true,
            list: {},
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )
      }
      return new Response(
        JSON.stringify({
          result: true,
          list: [{ smsid: "fallback-id", status: 1 }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    })
    vi.stubGlobal("fetch", fetchMock)
    const provider = createSsmssProvider({ apiKey: "k", sender: "3000100", dargah: "9992100" })
    await expect(provider.fetchDelivery?.(["fallback-id"])).resolves.toEqual([
      { smsId: "fallback-id", status: 1, label: "delivered" },
    ])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("returns unknown labels for unrecognized ids or statuses that still parse", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            result: true,
            list: { "mystery-id": "99" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      ),
    )
    const provider = createSsmssProvider({ apiKey: "k", sender: "3000100", dargah: "9992100" })
    await expect(provider.fetchDelivery?.(["requested-id"])).resolves.toEqual([
      { smsId: "mystery-id", status: 99, label: "status:99" },
    ])
  })

  it("returns null when both endpoints return non-JSON without throwing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response("Query error", {
          status: 200,
          headers: { "content-type": "text/html" },
        }),
      ),
    )
    const provider = createSsmssProvider({ apiKey: "k", sender: "3000100", dargah: "9992100" })
    await expect(provider.fetchDelivery?.(["787075_6b10c1d85b738_0"])).resolves.toBeNull()
  })
})
