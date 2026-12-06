import { describe, expect, it } from "vitest"
import {
  CLINIC_LASER_LINE_CODE,
  CLINIC_LASER_PROVIDER_NAME,
  isClinicLaserLineCode,
  isClinicLaserProviderName,
  pickClinicLaserProvider,
  requiredClinicLaserProviderId,
} from "./clinic-laser"

describe("clinic-laser identity", () => {
  it("recognizes line L and واحد لیزر", () => {
    expect(isClinicLaserLineCode(CLINIC_LASER_LINE_CODE)).toBe(true)
    expect(isClinicLaserLineCode("F")).toBe(false)
    expect(isClinicLaserProviderName(CLINIC_LASER_PROVIDER_NAME)).toBe(true)
    expect(isClinicLaserProviderName("  واحد لیزر  ")).toBe(true)
    expect(isClinicLaserProviderName("لیزر ویشنو")).toBe(false)
  })
})

describe("pickClinicLaserProvider", () => {
  const line = "line-L"
  it("picks exact name on the laser line", () => {
    const pick = pickClinicLaserProvider(
      [
        { id: "a", name: "لیزر ویشنو", lineId: line },
        { id: "b", name: "واحد لیزر", lineId: line },
        { id: "c", name: "واحد لیزر", lineId: "line-F" },
      ],
      line,
    )
    expect(pick?.id).toBe("b")
  })

  it("refuses duplicates on L", () => {
    expect(
      pickClinicLaserProvider(
        [
          { id: "a", name: "واحد لیزر", lineId: line },
          { id: "b", name: "واحد لیزر", lineId: line },
        ],
        line,
      ),
    ).toBeNull()
  })
})

describe("requiredClinicLaserProviderId", () => {
  it("is not required off laser line", () => {
    expect(requiredClinicLaserProviderId("F", "line-F", [])).toEqual({ required: false })
  })

  it("requires the unit on L and returns null when missing", () => {
    expect(requiredClinicLaserProviderId("L", "line-L", [])).toEqual({
      required: true,
      providerId: null,
    })
    expect(
      requiredClinicLaserProviderId("L", "line-L", [
        { id: "u", name: "واحد لیزر", lineId: "line-L" },
      ]),
    ).toEqual({ required: true, providerId: "u" })
  })
})
