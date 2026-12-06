import { describe, expect, it } from "vitest"
import { smsKind } from "@/db/schema"
import {
  AUTO_SMS_KINDS,
  AUTO_SMS_LABELS,
  LEGACY_SMS_KINDS,
  SMS_KIND_REGISTRY,
  SMS_KINDS,
  assertSmsOutboxKindWritable,
  isLegacySmsKind,
  smsKindLabelFa,
  smsPolicyCategoryForKind,
  type SmsKind,
} from "./sms-kinds"
import { isAutoSmsEnabled } from "./sms-auto"

describe("SMS_KIND_REGISTRY (S2 / S3)", () => {
  it("covers every live sms_kind; enum extras are only explicit legacy keys", () => {
    const enumValues = [...smsKind.enumValues]
    const registryKeys = Object.keys(SMS_KIND_REGISTRY) as SmsKind[]

    expect(new Set(SMS_KINDS)).toEqual(new Set(registryKeys))
    expect(new Set(registryKeys)).toEqual(new Set(enumValues.filter((k) => !isLegacySmsKind(k))))
    expect(LEGACY_SMS_KINDS).toEqual(["payment_receipt"])
    expect(enumValues).toEqual(expect.arrayContaining([...registryKeys, ...LEGACY_SMS_KINDS]))
    expect(enumValues).toHaveLength(registryKeys.length + LEGACY_SMS_KINDS.length)

    for (const kind of registryKeys) {
      const meta = SMS_KIND_REGISTRY[kind]
      expect(typeof meta.labelFa).toBe("string")
      expect(meta.labelFa.length).toBeGreaterThan(0)
      expect(["transactional", "marketing"]).toContain(meta.consentClass)
    }
  })

  it("labels and categories for live kinds; legacy never blank", () => {
    for (const kind of AUTO_SMS_KINDS) {
      expect(AUTO_SMS_LABELS[kind]).toBe(SMS_KIND_REGISTRY[kind].labelFa)
      expect(smsKindLabelFa(kind)).toBe(SMS_KIND_REGISTRY[kind].labelFa)
    }
    // S3: queue/cost labels match pre-registry short text (not settings prose expansions)
    expect(smsKindLabelFa("recall")).toBe("پیگیری")
    expect(smsKindLabelFa("survey")).toBe("نظرسنجی")
    expect(smsKindLabelFa("waitlist_offer")).toBe("پیشنهاد صف انتظار")
    expect(smsKindLabelFa("campaign")).toBe("کمپین")
    expect(smsPolicyCategoryForKind("campaign")).toBe("marketing")
    expect(smsPolicyCategoryForKind("appointment_reminder")).toBe("operational")
    expect(smsKindLabelFa("payment_receipt")).toBe("رسید (قدیمی)")
    expect(smsKindLabelFa("payment_receipt").trim().length).toBeGreaterThan(0)
  })

  it("hard-blocks insert of payment_receipt", () => {
    expect(() => assertSmsOutboxKindWritable("payment_receipt")).toThrow(/رسید پرداخت/)
    expect(() => assertSmsOutboxKindWritable("appointment_reminder")).not.toThrow()
  })

  it("payment_receipt is not an auto-SMS toggle", () => {
    expect((AUTO_SMS_KINDS as readonly string[]).includes("payment_receipt")).toBe(false)
    expect(isAutoSmsEnabled({ sms: { auto_enabled: { payment_receipt: true } } }, "appointment_reminder")).toBe(
      false,
    )
  })
})
