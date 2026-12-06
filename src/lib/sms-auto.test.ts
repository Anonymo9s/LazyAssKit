import { describe, expect, it } from "vitest"

import {
  AUTO_SMS_KINDS,
  autoSmsEnabledOf,
  instantSmsEnabledOf,
  isAutoSmsEnabled,
  isInstantSmsEnabled,
} from "./sms-auto"

describe("auto SMS toggles", () => {
  it("defaults every kind to off when config is missing", () => {
    const map = autoSmsEnabledOf(null)
    const instant = instantSmsEnabledOf(null)
    for (const kind of AUTO_SMS_KINDS) {
      expect(map[kind]).toBe(false)
      expect(isAutoSmsEnabled({}, kind)).toBe(false)
      expect(instant[kind]).toBe(false)
      expect(isInstantSmsEnabled({}, kind)).toBe(false)
    }
    expect((AUTO_SMS_KINDS as readonly string[]).includes("payment_receipt")).toBe(false)
  })

  it("only treats explicit true as enabled", () => {
    const config = {
      sms: {
        auto_enabled: {
          appointment_reminder: true,
          recall: false,
          survey: "yes",
          waitlist_offer: 1,
          payment_receipt: true,
        },
        instant_send: {
          appointment_reminder: true,
          recall: "yes",
          survey: false,
        },
      },
    }
    expect(isAutoSmsEnabled(config, "appointment_reminder")).toBe(true)
    expect(isAutoSmsEnabled(config, "recall")).toBe(false)
    expect(isAutoSmsEnabled(config, "survey")).toBe(false)
    expect(isAutoSmsEnabled(config, "waitlist_offer")).toBe(false)
    expect(isInstantSmsEnabled(config, "appointment_reminder")).toBe(true)
    expect(isInstantSmsEnabled(config, "recall")).toBe(false)
    expect(isInstantSmsEnabled(config, "survey")).toBe(false)
  })
})
