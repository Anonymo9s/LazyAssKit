import { describe, expect, it } from "vitest"
import {
  clinicShareIdentity,
  computeSettlements,
  deskReductions,
  finalSettlement,
  jalaliPeriodOf,
  packagePaymentPeriodAts,
  packageSettlementAt,
  periodWindow,
  pickServiceContract,
  type SettlementContract,
  type SettlementRecord,
} from "./settlement"

const D = (s: string) => new Date(s)
const FROM = D("2026-07-23T00:00:00+03:30") // 1405/05/01
const TO = D("2026-08-23T00:00:00+03:30")

const base = {
  lineId: "L1",
  patientOriginLineId: "L1",
  serviceCategory: null as string | null,
  locationContext: null as string | null,
  performedAt: D("2026-08-01T10:00:00Z"),
  discount: 0,
  consumableCost: 0,
}

const contract = (over: Partial<SettlementContract>): SettlementContract => ({
  providerId: "pv1",
  ruleType: "service_pct",
  rate: 30,
  serviceCategory: null,
  locationContext: null,
  effectiveFrom: D("2026-01-01T00:00:00Z"),
  effectiveTo: null,
  ...over,
})

describe("packageSettlementAt", () => {
  const at = new Date("2026-08-01T09:00:00+03:30")
  it("settles cash methods on the receipt instant", () => {
    expect(packageSettlementAt({ method: "pos", createdAt: at, dueDate: null })?.toISOString()).toBe(at.toISOString())
    expect(packageSettlementAt({ method: "cash", createdAt: at, dueDate: null })?.toISOString()).toBe(at.toISOString())
    expect(packageSettlementAt({ method: "transfer", createdAt: at, dueDate: null })?.toISOString()).toBe(at.toISOString())
  })
  it("keeps an undated cheque or credit out of settlement", () => {
    expect(packageSettlementAt({ method: "cheque", kind: "payment", createdAt: at, dueDate: null })).toBeNull()
    expect(packageSettlementAt({ method: "credit", kind: "payment", createdAt: at, dueDate: null })).toBeNull()
  })
  it("settles a refund on the receipt instant even when the method is a cheque", () => {
    expect(packageSettlementAt({ method: "cheque", kind: "refund", createdAt: at, dueDate: null })?.toISOString()).toBe(
      at.toISOString(),
    )
  })
  it("settles a dated cheque at Tehran noon on the due date", () => {
    expect(packageSettlementAt({ method: "cheque", createdAt: at, dueDate: "2026-09-01" })?.toISOString()).toBe(
      "2026-09-01T08:30:00.000Z",
    )
  })
})

describe("packagePaymentPeriodAts", () => {
  const at = new Date("2026-08-01T09:00:00+03:30")

  it("guards only the receipt instant for cash and undated deferred rows", () => {
    expect(packagePaymentPeriodAts({ method: "pos", createdAt: at, dueDate: null })).toEqual([at])
    expect(packagePaymentPeriodAts({ method: "cheque", kind: "payment", createdAt: at, dueDate: null })).toEqual([
      at,
    ])
  })

  it("guards receipt and due-date settlement for a dated cheque (DELETE must match PATCH)", () => {
    const ats = packagePaymentPeriodAts({ method: "cheque", createdAt: at, dueDate: "2026-09-01" })
    expect(ats).toHaveLength(2)
    expect(ats[0]?.toISOString()).toBe(at.toISOString())
    expect(ats[1]?.toISOString()).toBe("2026-09-01T08:30:00.000Z")
  })
})

describe("periodWindow", () => {
  it("maps Jalali month to Tehran-midnight window", () => {
    const w = periodWindow("1405-05")!
    expect(w.from.getTime()).toBe(Date.parse("2026-07-23T00:00:00+03:30"))
    expect(w.to.getTime()).toBe(Date.parse("2026-08-23T00:00:00+03:30"))
  })
  it("wraps year for Esfand", () => {
    const w = periodWindow("1404-12")!
    expect(w.to.getTime()).toBe(periodWindow("1405-01")!.from.getTime())
  })
  it("rejects invalid", () => {
    expect(periodWindow("1405-13")).toBeNull()
    expect(periodWindow("140505")).toBeNull()
    // سال میلادی پنج‌رقمی — نباید Invalid Date برگردد
    expect(periodWindow("9400-05")).toBeNull()
  })
})

describe("jalaliPeriodOf", () => {
  it("maps an instant to its Tehran Jalali month", () => {
    // ۲۳:۳۰ آخر تیر به وقت تهران — هنوز 1405-04
    expect(jalaliPeriodOf(new Date("2026-07-22T23:30:00+03:30"))).toBe("1405-04")
    // نیم ساعت بعد، اول مرداد
    expect(jalaliPeriodOf(new Date("2026-07-23T00:30:00+03:30"))).toBe("1405-05")
  })
  it("round-trips with periodWindow", () => {
    const w = periodWindow("1405-05")!
    expect(jalaliPeriodOf(w.from)).toBe("1405-05")
    expect(jalaliPeriodOf(new Date(w.to.getTime() - 1))).toBe("1405-05")
    expect(jalaliPeriodOf(w.to)).toBe("1405-06")
  })
})

describe("pickServiceContract", () => {
  it("location-specific beats generic (same line scope)", () => {
    const generic = contract({ rate: 30, lineId: null })
    const specific = contract({ rate: 40, lineId: null, locationContext: "hospital" })
    const rec: SettlementRecord = {
      ...base,
      id: "r1",
      providerId: "pv1",
      amount: 100,
      locationContext: "hospital",
    }
    expect(pickServiceContract([generic, specific], rec)).toBe(specific)
  })
  it("mismatched location is skipped, generic applies", () => {
    const specific = contract({ rate: 40, locationContext: "hospital" })
    const generic = contract({ rate: 30 })
    const rec: SettlementRecord = { ...base, id: "r1", providerId: "pv1", amount: 100, locationContext: "in_office" }
    expect(pickServiceContract([specific, generic], rec)).toBe(generic)
  })
  it("expired contract is ignored", () => {
    const old = contract({ effectiveTo: D("2026-01-02T00:00:00Z") })
    const rec: SettlementRecord = { ...base, id: "r1", providerId: "pv1", amount: 100 }
    expect(pickServiceContract([old], rec)).toBeNull()
  })
})

describe("computeSettlements", () => {
  // پولِ دوره (۲۰۲۶-۱۰-۱۱): قسط مثبت و استرداد منفی با همان درصدِ قرارداد
  it("package money: an instalment and a refund settle at the contract rate", () => {
    const recs: SettlementRecord[] = [
      { ...base, id: "pp1", providerId: "pv1", serviceCategory: null, amount: 40_000_000 },
      { ...base, id: "pp2", providerId: "pv1", serviceCategory: null, amount: -10_000_000 },
    ]
    const [s] = computeSettlements(recs, [contract({ rate: 40 })], FROM, TO)
    expect(s.providerShare).toBe(18_000_000)
    expect(s.clinicShare).toBe(12_000_000)
  })

  it("package cash with no provider stays entirely in the clinic share", () => {
    const recs: SettlementRecord[] = [
      { ...base, id: "cash", providerId: null, lineId: "L1", patientOriginLineId: "L1", amount: 5_000_000 },
      { ...base, id: "refund", providerId: null, lineId: "L1", patientOriginLineId: "L1", amount: -1_000_000 },
      // Clinic-pool patient so ownsClients does not exempt the visit (LAZ-67)
      { ...base, id: "visit", providerId: "pv1", amount: 1_000_000, patientOriginLineId: null },
    ]
    const rows = computeSettlements(recs, [contract({ rate: 40 })], FROM, TO, new Set(["L1"]))
    const clinic = rows.find((r) => r.providerId === null)
    const provider = rows.find((r) => r.providerId === "pv1")
    expect(clinic?.providerShare).toBe(0)
    expect(clinic?.clinicShare).toBe(4_000_000)
    expect(clinic?.gross).toBe(4_000_000)
    expect(clinic?.detail.noContractCount).toBe(0)
    expect(clinic?.detail.lines.map((l) => l.type)).toEqual(["clinic_package", "clinic_package"])
    expect(provider?.providerShare).toBe(600_000)
    expect(provider?.clinicShare).toBe(400_000)
  })

  // ⚠️ `rate` سهم **کلینیک** است (تصمیم مالک ۲۰۲۶-۰۸-۱۷)، پس ۳۰ یعنی کلینیک ۳۰
  // و ارائه‌دهنده ۷۰. تا آن روز وارونه بود.
  it("service_pct: rate% is the clinic's, the rest is the provider's", () => {
    const recs: SettlementRecord[] = [{ ...base, id: "r1", providerId: "pv1", amount: 1_000_000 }]
    const [s] = computeSettlements(recs, [contract({ rate: 30 })], FROM, TO)
    expect(s.clinicShare).toBe(300_000)
    expect(s.providerShare).toBe(700_000)
  })

  /**
   * تخفیف تماماً پای کلینیک است (تصمیم مالک ۲۰۲۶-۰۸-۱۷). اعداد خودِ مالک:
   * ارجاعیِ ۱۰٬۰۰۰٬۰۰۰ ریال با ۲٬۰۰۰٬۰۰۰ تخفیف و نرخ کلینیک ۴۰.
   */
  it("a discount comes out of the clinic's share, never the provider's", () => {
    const recs: SettlementRecord[] = [
      { ...base, id: "r1", providerId: "pv1", amount: 10_000_000, discount: 2_000_000 },
    ]
    const [s] = computeSettlements(recs, [contract({ rate: 40 })], FROM, TO)
    expect(s.gross).toBe(8_000_000)
    // ۶۰٪ کلِ مبلغ، انگار تخفیفی نبوده
    expect(s.providerShare).toBe(6_000_000)
    // ۴۰٪ یعنی 4000000، منهای کلِ تخفیف
    expect(s.clinicShare).toBe(2_000_000)
    expect(s.providerShare + s.clinicShare + s.consumableCost).toBe(s.gross)
  })

  it("a discount bigger than the clinic's cut turns its share negative", () => {
    const recs: SettlementRecord[] = [
      { ...base, id: "r1", providerId: "pv1", amount: 10_000_000, discount: 5_000_000 },
    ]
    const [s] = computeSettlements(recs, [contract({ rate: 40 })], FROM, TO)
    expect(s.providerShare).toBe(6_000_000)
    expect(s.clinicShare).toBe(-1_000_000)
  })

  it("profit_split_after_cost: 50% of (net - consumables); balance holds", () => {
    const recs: SettlementRecord[] = [
      { ...base, id: "r1", providerId: "pv1", amount: 1_000_000, consumableCost: 300_000 },
    ]
    const [s] = computeSettlements(recs, [contract({ ruleType: "profit_split_after_cost", rate: 50 })], FROM, TO)
    expect(s.providerShare).toBe(350_000)
    expect(s.clinicShare).toBe(350_000)
    expect(s.providerShare + s.clinicShare + s.consumableCost).toBe(s.gross)
  })

  it("loss on profit_split goes negative, not clamped", () => {
    const recs: SettlementRecord[] = [
      { ...base, id: "r1", providerId: "pv1", amount: 100_000, consumableCost: 300_000 },
    ]
    const [s] = computeSettlements(recs, [contract({ ruleType: "profit_split_after_cost", rate: 50 })], FROM, TO)
    expect(s.providerShare).toBe(-100_000)
  })

  // کمیسیون ارجاع برچیده شد (تصمیم مالک ۲۰۲۶-۰۸-۰۹): مالکیت مشتری هیچ اثری
  // روی پول ندارد و قرارداد ارجاعِ باقی‌مانده از گذشته هم نادیده گرفته می‌شود.
  it("customer ownership no longer changes the split", () => {
    const [own] = computeSettlements(
      [{ ...base, id: "r1", providerId: "pv1", amount: 1_000_000 }],
      [contract({ rate: 30 })],
      FROM,
      TO,
    )
    const [crossLine] = computeSettlements(
      [{ ...base, id: "r1", providerId: "pv1", amount: 1_000_000, lineId: "L9" }],
      [contract({ rate: 30 })],
      FROM,
      TO,
    )
    expect(crossLine.providerShare).toBe(own.providerShare)
    expect(crossLine.clinicShare).toBe(own.clinicShare)
    expect(crossLine.referralCommission).toBe(0)
  })

  it("a leftover referral contract is ignored entirely", () => {
    const recs: SettlementRecord[] = [{ ...base, id: "r1", providerId: "pv1", amount: 1_000_000 }]
    const cs = [contract({ rate: 30 }), contract({ ruleType: "referral_pct", rate: 10 })]
    const [s] = computeSettlements(recs, cs, FROM, TO)
    expect(s.referralCommission).toBe(0)
    expect(s.clinicShare).toBe(300_000)
    expect(s.providerShare).toBe(700_000)
    expect(s.providerShare + s.clinicShare + s.consumableCost).toBe(s.gross)
  })

  // مالکیت لاین (تصمیم مالک ۲۰۲۶-۰۸-۰۹): فقط لیزر، فیشال و اسکالپ‌واسکراب.
  describe("own-client full share", () => {
    const OWNING = new Set(["L1"])

    /**
     * بازماندهٔ سازگاری: لاینِ `owns_clients` که **هیچ** قراردادی ندارد.
     * محمدی و فاضل امروز همین‌اند و نباید بی‌صدا صفر شوند.
     */
    it("own client on an owning line with no contract at all: provider takes 100%", () => {
      const recs: SettlementRecord[] = [{ ...base, id: "r1", providerId: "pv1", amount: 1_000_000 }]
      const [s] = computeSettlements(recs, [], FROM, TO, OWNING)
      expect(s.providerShare).toBe(1_000_000)
      expect(s.clinicShare).toBe(0)
      expect(s.detail.lines).toContainEqual({
        type: "own_client_full",
        recordId: "r1",
        amount: 1_000_000,
        exempt: true,
      })
      // چون قرارداد هست‌ونیست، «بدون قرارداد» هم علامت نمی‌خورد
      expect(s.detail.noContractCount).toBe(0)
    })

    it("ownsClients exempts own client on every percent contract (LAZ-67)", () => {
      const recs: SettlementRecord[] = [{ ...base, id: "r1", providerId: "pv1", amount: 1_000_000 }]
      const referral = contract({
        ruleType: "rent_plus_referral_pct",
        rate: 30,
        rentAmount: 5_000_000,
      })
      const [exemptRentPlus] = computeSettlements(recs, [referral], FROM, TO, OWNING)
      expect(exemptRentPlus.providerShare).toBe(1_000_000)

      // sales_pct / service_pct also exempt when ownsClients (Owner redesign)
      const [exemptSales] = computeSettlements(recs, [contract({ rate: 30 })], FROM, TO, OWNING)
      expect(exemptSales.providerShare).toBe(1_000_000)
      expect(exemptSales.clinicShare).toBe(0)

      // Without ownsClients, plain percentage still charges every client
      const [charged] = computeSettlements(recs, [contract({ rate: 30 })], FROM, TO, new Set())
      expect(charged.providerShare).toBe(700_000)
      expect(charged.clinicShare).toBe(300_000)
    })

    it("clinic-owned customer in the same line still pays the contract percentage", () => {
      const recs: SettlementRecord[] = [
        { ...base, id: "r1", providerId: "pv1", amount: 1_000_000, patientOriginLineId: null },
      ]
      const [s] = computeSettlements(recs, [contract({ rate: 30 })], FROM, TO, OWNING)
      expect(s.clinicShare).toBe(300_000)
      expect(s.providerShare).toBe(700_000)
    })

    it("own customer served by a different line pays that line's contract", () => {
      const recs: SettlementRecord[] = [
        { ...base, id: "r1", providerId: "pv1", amount: 1_000_000, lineId: "L9" },
      ]
      const [s] = computeSettlements(recs, [contract({ rate: 30 })], FROM, TO, OWNING)
      expect(s.clinicShare).toBe(300_000)
      expect(s.providerShare).toBe(700_000)
    })

    /**
     * Owner (2026-11-23) for line G after ownsClients=true (same as F/L/S):
     * own client + her line service → no clinic %; that client on clinic lines → clinic share.
     * OWNING here stands for G once the prepare script flips the flag.
     */
    it("Owner/G: own client on owning line with no contract is 100% provider", () => {
      const G = new Set(["G"])
      const ownOnG: SettlementRecord = {
        ...base,
        id: "r1",
        providerId: "provider-g",
        lineId: "G",
        patientOriginLineId: "G",
        amount: 2_000_000,
      }
      const [s] = computeSettlements([ownOnG], [], FROM, TO, G)
      expect(s.providerShare).toBe(2_000_000)
      expect(s.clinicShare).toBe(0)
    })

    it("Owner/G: owning-line patient on a clinic line still pays clinic %", () => {
      const G = new Set(["G"])
      const onClinicLine: SettlementRecord = {
        ...base,
        id: "r1",
        providerId: "pv-clinic-line",
        lineId: "B",
        patientOriginLineId: "G",
        amount: 2_000_000,
      }
      const [s] = computeSettlements(
        [onClinicLine],
        [contract({ providerId: "pv-clinic-line", rate: 40 })],
        FROM,
        TO,
        G,
      )
      expect(s.providerShare).toBe(1_200_000)
      expect(s.clinicShare).toBe(800_000)
    })

    // #30 scenario (legacy profit_split_after_cost + ownsClients): pre-#34 did
    // NOT exempt; LAZ-67 closes that gap — all percent types exempt own clients.
    it("Owner/G: profit_split_after_cost also exempts own client when ownsClients (LAZ-67)", () => {
      const G = new Set(["G"])
      const ownOnG: SettlementRecord = {
        ...base,
        id: "r1",
        providerId: "provider-g",
        lineId: "G",
        patientOriginLineId: "G",
        amount: 1_000_000,
        consumableCost: 0,
      }
      const [s] = computeSettlements(
        [ownOnG],
        [contract({ providerId: "provider-g", ruleType: "profit_split_after_cost", rate: 30 })],
        FROM,
        TO,
        G,
      )
      expect(s.providerShare).toBe(1_000_000)
      expect(s.clinicShare).toBe(0)
    })

    // LAZ-67 (#34): profit_pct exempts own client when ownsClients.
    it("Owner/G: profit_pct also exempts own client when ownsClients (LAZ-67)", () => {
      const G = new Set(["G"])
      const ownOnG: SettlementRecord = {
        ...base,
        id: "r1",
        providerId: "provider-g",
        lineId: "G",
        patientOriginLineId: "G",
        amount: 1_000_000,
        consumableCost: 0,
      }
      const [s] = computeSettlements(
        [ownOnG],
        [contract({ providerId: "provider-g", ruleType: "profit_pct", rate: 30 })],
        FROM,
        TO,
        G,
      )
      expect(s.providerShare).toBe(1_000_000)
      expect(s.clinicShare).toBe(0)
    })

    it("a line without independent ownership never gets 100%", () => {
      const recs: SettlementRecord[] = [{ ...base, id: "r1", providerId: "pv1", amount: 1_000_000 }]
      const [s] = computeSettlements(recs, [contract({ rate: 30 })], FROM, TO, new Set())
      expect(s.providerShare).toBe(700_000)
      expect(s.clinicShare).toBe(300_000)
    })

    it("rent contract still wins over the ownership rule", () => {
      const recs: SettlementRecord[] = [{ ...base, id: "r1", providerId: "pv1", amount: 1_000_000 }]
      const [s] = computeSettlements(
        recs,
        [contract({ ruleType: "fixed_rent", rate: 5_000_000 })],
        FROM,
        TO,
        OWNING,
      )
      expect(s.clinicShare).toBe(5_000_000)
      expect(s.providerShare).toBe(1_000_000)
    })

    it("consumables on an own-client record stay with the line, clinic share untouched", () => {
      const recs: SettlementRecord[] = [
        { ...base, id: "r1", providerId: "pv1", amount: 1_000_000, consumableCost: 200_000 },
      ]
      const [s] = computeSettlements(recs, [], FROM, TO, OWNING)
      expect(s.providerShare).toBe(1_000_000)
      expect(s.clinicShare).toBe(0)
      expect(s.detail.lines).toContainEqual({
        type: "own_client_consumables",
        recordId: "r1",
        amount: 200_000,
        exempt: true,
      })
    })
  })

  it("fixed_rent: monthly line only, records go fully to provider", () => {
    const recs: SettlementRecord[] = [{ ...base, id: "r1", providerId: "pv1", amount: 1_000_000 }]
    const [s] = computeSettlements(recs, [contract({ ruleType: "fixed_rent", rate: 5_000_000 })], FROM, TO)
    expect(s.clinicShare).toBe(5_000_000)
    expect(s.providerShare).toBe(1_000_000)
    expect(s.detail.lines).toContainEqual({ type: "fixed_rent", amount: 5_000_000 })
  })

  it("fixed_rent with no records still produces a settlement", () => {
    const [s] = computeSettlements([], [contract({ ruleType: "fixed_rent", rate: 5_000_000 })], FROM, TO)
    expect(s.gross).toBe(0)
    expect(s.clinicShare).toBe(5_000_000)
  })

  it("rent contract ended before period is skipped", () => {
    const ended = contract({ ruleType: "fixed_rent", rate: 5_000_000, effectiveTo: D("2026-01-01T00:00:00Z") })
    expect(computeSettlements([], [ended], FROM, TO)).toHaveLength(0)
  })

  /**
   * گذر از «درصدی» به «اجارهٔ خالص» وسط ماه: قرارداد درصدی باید **بسته** شود.
   * پیش از ۲۰۲۶-۰۸-۱۷ اجاره خودش همه‌چیز را کوتاه می‌کرد و قرارداد درصدیِ باز
   * هم بی‌اثر بود؛ حالا اجارهٔ خالص یعنی «اجاره بدون قرارداد درصدیِ فعال»، پس
   * بستنِ قرارداد قبلی همان چیزی است که تاریخ را درست نگه می‌دارد.
   */
  it("switching from percentage to pure rent mid-period: close the percentage contract", () => {
    const switchAt = D("2026-08-06T00:00:00+03:30")
    const rent = contract({ ruleType: "fixed_rent", rate: 5_000_000, effectiveFrom: switchAt })
    const svc = contract({ rate: 30, effectiveTo: switchAt })
    const before: SettlementRecord = { ...base, id: "r1", providerId: "pv1", amount: 1_000_000, performedAt: D("2026-08-01T10:00:00Z") }
    const after: SettlementRecord = { ...base, id: "r2", providerId: "pv1", amount: 1_000_000, performedAt: D("2026-08-10T10:00:00Z") }
    const [s] = computeSettlements([before, after], [rent, svc], FROM, TO)
    // r1: کلینیک ۳۰٪ پس ارائه‌دهنده 700000؛ r2: اجارهٔ خالص، تماماً مستأجر
    expect(s.providerShare).toBe(1_700_000)
    expect(s.clinicShare).toBe(5_000_000 + 300_000)
  })

  /**
   * قرارداد ارائه‌دهندهٔ نمونه از ۲۰۲۶-۰۸-۱۷ **یک** ردیف است، نه دو: اجاره و درصد
   * با هم، و درصد فقط روی ارجاعیِ کلینیک. معافیتِ «مشتری خودش» از خودِ نوعِ
   * قرارداد می‌آید، پس `owningLineIds` هم لازم نیست.
   */
  it("rent_plus_referral_pct: rent stands, referrals split, own clients stay whole", () => {
    const c = contract({ ruleType: "rent_plus_referral_pct", rate: 40, rentAmount: 100_000_000 })
    const referred: SettlementRecord = {
      ...base,
      id: "r1",
      providerId: "pv1",
      amount: 17_000_000,
      patientOriginLineId: null, // مشتری خودِ کلینیک — ارجاعی
    }
    const ownClient: SettlementRecord = { ...base, id: "r2", providerId: "pv1", amount: 5_000_000 }
    const [s] = computeSettlements([referred, ownClient], [c], FROM, TO)
    // ارجاعی: کلینیک ۴۰٪ = 6800000، ارائه‌دهنده 10200000. مشتری خودش: کامل.
    expect(s.clinicShare).toBe(100_000_000 + 6_800_000)
    expect(s.providerShare).toBe(10_200_000 + 5_000_000)
    expect(finalSettlement(s)).toBe(100_000_000 - 15_200_000)
  })

  /**
   * بدون ownsClients: درصد روی کل مراجعین (خداوردی / Amini).
   * با ownsClients: مشتری خود لاین معاف است (LAZ-67).
   */
  it("sales_pct without ownsClients hits every client including own", () => {
    const own: SettlementRecord = { ...base, id: "r1", providerId: "pv1", amount: 1_000_000 }
    const referred: SettlementRecord = {
      ...base,
      id: "r2",
      providerId: "pv1",
      amount: 1_000_000,
      patientOriginLineId: null,
    }
    const [s] = computeSettlements([own, referred], [contract({ rate: 30 })], FROM, TO, new Set())
    expect(s.clinicShare).toBe(600_000)
    expect(s.providerShare).toBe(1_400_000)
  })

  it("sales_pct with ownsClients exempts own client only", () => {
    const OWNING = new Set(["L1"])
    const own: SettlementRecord = { ...base, id: "r1", providerId: "pv1", amount: 1_000_000 }
    const referred: SettlementRecord = {
      ...base,
      id: "r2",
      providerId: "pv1",
      amount: 1_000_000,
      patientOriginLineId: null,
    }
    const [s] = computeSettlements([own, referred], [contract({ rate: 30 })], FROM, TO, OWNING)
    expect(s.providerShare).toBe(1_000_000 + 700_000)
    expect(s.clinicShare).toBe(300_000)
    expect(s.detail.exempt.totalNet).toBe(1_000_000)
  })

  describe("finalSettlement", () => {
    /** همان عددی که روی دادهٔ واقعیِ تاجداری سنجیده شد (۲۰۲۶-۰۸-۱۷) */
    it("rent minus the provider's share — the clinic's own cut is already in the till", () => {
      const rent = contract({ ruleType: "fixed_rent", rate: 100_000_000 })
      const svc = contract({ rate: 40 })
      const recs: SettlementRecord[] = [
        { ...base, id: "r1", providerId: "pv1", amount: 10_000_000, patientOriginLineId: null },
        { ...base, id: "r2", providerId: "pv1", amount: 7_000_000, patientOriginLineId: null },
      ]
      const [s] = computeSettlements(recs, [rent, svc], FROM, TO)
      expect(s.providerShare).toBe(10_200_000)
      expect(finalSettlement(s)).toBe(89_800_000)
    })

    it("percentage only: the clinic owes the provider, so it goes negative", () => {
      const recs: SettlementRecord[] = [{ ...base, id: "r1", providerId: "pv1", amount: 1_000_000 }]
      const [s] = computeSettlements(recs, [contract({ rate: 30 })], FROM, TO)
      expect(finalSettlement(s)).toBe(-700_000)
    })

    it("pure rent with no work: the provider owes the whole rent", () => {
      const [s] = computeSettlements([], [contract({ ruleType: "fixed_rent", rate: 5_000_000 })], FROM, TO)
      expect(finalSettlement(s)).toBe(5_000_000)
    })
  })

  it("overlapping rent contracts: newest wins regardless of array order", () => {
    const oldRent = contract({ id: "c1", ruleType: "fixed_rent", rate: 5_000_000, effectiveFrom: D("2025-01-01T00:00:00Z") })
    const newRent = contract({ id: "c2", ruleType: "fixed_rent", rate: 7_000_000, effectiveFrom: D("2026-02-01T00:00:00Z") })
    for (const order of [[oldRent, newRent], [newRent, oldRent]]) {
      const [s] = computeSettlements([], order, FROM, TO)
      expect(s.clinicShare).toBe(7_000_000)
      expect(s.detail.lines).toHaveLength(1)
    }
  })

  it("record without any contract is flagged with zero share", () => {
    const recs: SettlementRecord[] = [{ ...base, id: "r1", providerId: "pvX", amount: 500_000 }]
    const [s] = computeSettlements(recs, [], FROM, TO)
    expect(s.providerShare).toBe(0)
    expect(s.clinicShare).toBe(500_000)
    expect(s.detail.noContractRecordIds).toEqual(["r1"])
  })

  it("clinic-owned laser unit without contract is 100% clinic and not flagged", () => {
    const recs: SettlementRecord[] = [
      {
        ...base,
        id: "laser1",
        providerId: "laser-unit",
        lineId: "line-L",
        patientOriginLineId: "line-L",
        amount: 2_000_000,
        consumableCost: 100_000,
      },
    ]
    const [s] = computeSettlements(
      recs,
      [],
      FROM,
      TO,
      new Set(["line-L"]),
      [],
      new Set(["laser-unit"]),
    )
    expect(s.providerShare).toBe(0)
    expect(s.clinicShare).toBe(1_900_000)
    expect(s.detail.noContractCount).toBe(0)
    expect(s.detail.noContractRecordIds).toEqual([])
    expect(s.detail.lines).toContainEqual({ type: "clinic_owned", recordId: "laser1", amount: 2_000_000 })
    // Must not take own_client_full even when line owns clients
    expect(s.detail.lines.some((l) => l.type === "own_client_full")).toBe(false)
  })

  it("clinic-owned laser beats leftover fixed_rent for service money", () => {
    const rent = contract({
      providerId: "laser-unit",
      ruleType: "fixed_rent",
      rate: 100_000_000,
    })
    const recs: SettlementRecord[] = [
      {
        ...base,
        id: "laser1",
        providerId: "laser-unit",
        lineId: "line-L",
        patientOriginLineId: "line-L",
        amount: 2_000_000,
        consumableCost: 0,
      },
    ]
    const [s] = computeSettlements(
      recs,
      [rent],
      FROM,
      TO,
      new Set(["line-L"]),
      [],
      new Set(["laser-unit"]),
    )
    expect(s.providerShare).toBe(0)
    expect(s.clinicShare).toBe(100_000_000 + 2_000_000)
    expect(s.detail.noContractCount).toBe(0)
    expect(s.detail.lines.some((l) => l.type === "clinic_owned")).toBe(true)
    expect(s.detail.lines.some((l) => l.type === "renter_consumables")).toBe(false)
  })

  it("rounding: the provider gets the complement, the clinic absorbs the remainder", () => {
    const recs: SettlementRecord[] = [{ ...base, id: "r1", providerId: "pv1", amount: 100 }]
    const [s] = computeSettlements(recs, [contract({ rate: 33.33 })], FROM, TO)
    expect(s.providerShare).toBe(67)
    expect(s.clinicShare).toBe(33)
    expect(s.providerShare + s.clinicShare + s.consumableCost).toBe(s.gross)
  })
})

/**
 * تخفیف درصدی تا سقفِ سهم کلینیک (تصمیم مالک ۲۰۲۶-۰۸-۱۷). خودِ محاسبه در فرم
 * است، ولی معنیِ سقف اینجا اثبات می‌شود: تا وقتی درصدِ تخفیف از سهم کلینیک
 * بیشتر نشود، سهم کلینیک منفی نمی‌شود و ارائه‌دهنده دست‌نخورده می‌ماند.
 */
describe("percentage discount capped at the clinic's cut", () => {
  const CLINIC_PCT = 40
  const AMOUNT = 10_000_000
  const withDiscountPct = (p: number) =>
    computeSettlements(
      [
        {
          ...base,
          id: "r1",
          providerId: "pv1",
          amount: AMOUNT,
          discount: Math.round((AMOUNT * p) / 100),
          patientOriginLineId: null,
        },
      ],
      [contract({ rate: CLINIC_PCT })],
      FROM,
      TO,
    )[0]

  it("at the cap the clinic gives away exactly its whole cut", () => {
    const s = withDiscountPct(CLINIC_PCT)
    expect(s.providerShare).toBe(6_000_000)
    expect(s.clinicShare).toBe(0)
  })

  it("under the cap the clinic keeps the remainder and the provider is untouched", () => {
    const s = withDiscountPct(10)
    expect(s.providerShare).toBe(6_000_000)
    expect(s.clinicShare).toBe(3_000_000)
  })

  it("over the cap — which the form prevents — would eat into the clinic's own pocket", () => {
    const s = withDiscountPct(50)
    expect(s.providerShare).toBe(6_000_000)
    expect(s.clinicShare).toBe(-1_000_000)
  })
})

/**
 * تعدیل دستی (تصمیم مالک ۲۰۲۶-۰۸-۱۸): «۱۰ میلیون حساب پزشک را مثبت یا منفی
 * بزنیم». علامت از دید ارائه‌دهنده است، پس مثبت از بدهی‌اش کم می‌کند.
 */
describe("manual settlement adjustments", () => {
  const rented = () =>
    computeSettlements([], [contract({ ruleType: "fixed_rent", rate: 100_000_000 })], FROM, TO)[0]

  it("no adjustment leaves the figure alone", () => {
    expect(finalSettlement({ ...rented(), adjustments: 0 })).toBe(100_000_000)
    expect(finalSettlement(rented())).toBe(100_000_000)
  })

  it("crediting the provider lowers what they owe", () => {
    expect(finalSettlement({ ...rented(), adjustments: 10_000_000 })).toBe(90_000_000)
  })

  it("debiting the provider raises it", () => {
    expect(finalSettlement({ ...rented(), adjustments: -10_000_000 })).toBe(110_000_000)
  })

  it("a credit past the debt flips who pays whom", () => {
    expect(finalSettlement({ ...rented(), adjustments: 150_000_000 })).toBe(-50_000_000)
  })

  it("it stacks on a percentage provider the same way", () => {
    const [s] = computeSettlements(
      [{ ...base, id: "r1", providerId: "pv1", amount: 1_000_000, patientOriginLineId: null }],
      [contract({ rate: 30 })],
      FROM,
      TO,
    )
    // کلینیک ۷۰۰٬۰۰۰ به او بدهکار بود؛ ۲۰۰٬۰۰۰ بدهکارکردنش می‌رساندش به ۵۰۰٬۰۰۰
    expect(finalSettlement({ ...s, adjustments: -200_000 })).toBe(-500_000)
  })
})

describe("deskReductions (cash-desk discount and refund)", () => {
  const rec = (id: string, net: number, paidAmount = 0, fromPackage = false) => ({ id, net, paidAmount, fromPackage })

  it("spreads a desk discount across the visit's records by net", () => {
    const m = deskReductions({
      prepaid: 0,
      records: [rec("a", 3_000_000), rec("b", 1_000_000)],
      payments: [{ kind: "discount", amount: 400_001 }],
    })
    expect(m.get("a")! + m.get("b")!).toBe(400_001)
    expect(m.get("a")).toBe(300_000)
    expect(m.get("b")).toBe(100_001)
  })

  it("a refund that only returns an overpayment costs the clinic nothing", () => {
    const m = deskReductions({
      prepaid: 0,
      records: [rec("a", 1_000_000)],
      payments: [
        { kind: "payment", amount: 10_000_000 },
        { kind: "refund", amount: 9_000_000 },
      ],
    })
    expect(m.size).toBe(0)
  })

  it("a refund below the price reduces revenue", () => {
    const m = deskReductions({
      prepaid: 200_000,
      records: [rec("a", 1_000_000)],
      payments: [
        { kind: "payment", amount: 800_000 },
        { kind: "refund", amount: 300_000 },
      ],
    })
    expect(m.get("a")).toBe(300_000)
  })

  it("package sessions are not part of the visit money", () => {
    const m = deskReductions({
      prepaid: 0,
      records: [rec("p", 5_000_000, 0, true), rec("a", 1_000_000)],
      payments: [{ kind: "discount", amount: 100_000 }],
    })
    expect(m.get("p")).toBeUndefined()
    expect(m.get("a")).toBe(100_000)
  })

  it("never reduces more than the visit total", () => {
    const m = deskReductions({
      prepaid: 0,
      records: [rec("a", 1_000_000)],
      payments: [{ kind: "discount", amount: 5_000_000 }],
    })
    expect(m.get("a")).toBe(1_000_000)
  })
})

describe("computeSettlements with desk discount", () => {
  it("comes only out of the clinic share (owner decision 2026-09-26)", () => {
    const [s] = computeSettlements(
      [{ ...base, id: "r1", providerId: "pv1", amount: 10_000_000, deskDiscount: 1_000_000 }],
      [contract({ rate: 40 })],
      FROM,
      TO,
    )
    expect(s.providerShare).toBe(6_000_000)
    expect(s.clinicShare).toBe(3_000_000)
    expect(s.gross).toBe(9_000_000)
    expect(s.detail.lines).toContainEqual({ type: "desk_discount", recordId: "r1", amount: 1_000_000 })
  })

  it("hits the clinic share even on a pure renter's record", () => {
    const [s] = computeSettlements(
      [{ ...base, id: "r1", providerId: "pv1", amount: 10_000_000, deskDiscount: 500_000 }],
      [contract({ ruleType: "fixed_rent", rate: 20_000_000 })],
      FROM,
      TO,
    )
    expect(s.providerShare).toBe(10_000_000)
    expect(s.clinicShare).toBe(20_000_000 - 500_000)
  })
})

describe("clinic-share identity vs exempt category (LAZ-57)", () => {
  /**
   * Owner lock: own-line / pure-rent money belongs to the provider — do NOT force
   * `provider + clinic + consumables = gross` on those rows. List them under
   * `detail.exempt` and require the identity only on the non-exempt remainder.
   */
  it("lists own-client rows as exempt with totals; full-row identity may break", () => {
    const [s] = computeSettlements(
      [
        {
          ...base,
          id: "own1",
          providerId: "pv1",
          amount: 10_000_000,
          consumableCost: 1_200_000,
        },
      ],
      [],
      FROM,
      TO,
      new Set(["L1"]),
    )
    expect(s.detail.exempt.records).toEqual([
      {
        recordId: "own1",
        reason: "own_client",
        net: 10_000_000,
        consumableCost: 1_200_000,
        deskDiscount: 0,
      },
    ])
    expect(s.detail.exempt.totalNet).toBe(10_000_000)
    expect(s.detail.exempt.totalConsumableCost).toBe(1_200_000)
    // Intentional: consumables sit with the line, so naive identity fails
    expect(s.providerShare + s.clinicShare + s.consumableCost).not.toBe(s.gross)
    expect(clinicShareIdentity(s).holds).toBe(true)
  })

  it("lists pure-rent visit rows as exempt and still balances the non-exempt side", () => {
    const [s] = computeSettlements(
      [
        {
          ...base,
          id: "rent1",
          providerId: "pv1",
          amount: 8_000_000,
          consumableCost: 500_000,
        },
      ],
      [contract({ ruleType: "fixed_rent", rate: 53_000_000 })],
      FROM,
      TO,
    )
    expect(s.detail.lines).toContainEqual({
      type: "pure_rent_full",
      recordId: "rent1",
      amount: 8_000_000,
      exempt: true,
    })
    expect(s.detail.exempt.records).toEqual([
      {
        recordId: "rent1",
        reason: "pure_rent",
        net: 8_000_000,
        consumableCost: 500_000,
        deskDiscount: 0,
      },
    ])
    expect(s.detail.exempt.totalNet).toBe(8_000_000)
    expect(clinicShareIdentity(s).holds).toBe(true)
  })

  it("keeps clinic-share identity on mixed service_pct + own-client month", () => {
    // Referral (clinic client): 17_000_000 @ 40% clinic → provider 10_200_000, clinic 6_800_000
    // Own-line client: 12_000_000 + 800_000 materials → exempt, 100% provider
    const [s] = computeSettlements(
      [
        {
          ...base,
          id: "ref1",
          providerId: "pv1",
          amount: 17_000_000,
          patientOriginLineId: null,
          consumableCost: 0,
        },
        {
          ...base,
          id: "own1",
          providerId: "pv1",
          amount: 12_000_000,
          consumableCost: 800_000,
        },
      ],
      [
        contract({
          ruleType: "rent_plus_referral_pct",
          rate: 40,
          rentAmount: 100_000_000,
        }),
      ],
      FROM,
      TO,
    )
    expect(s.detail.exempt.totalNet).toBe(12_000_000)
    expect(s.detail.exempt.totalConsumableCost).toBe(800_000)
    expect(s.providerShare).toBe(10_200_000 + 12_000_000)
    expect(clinicShareIdentity(s).holds).toBe(true)
    // Non-exempt remainder alone still matches gross − exempt
    const id = clinicShareIdentity(s)
    expect(id.left).toBe(id.right)
  })

  it("treats missing material cost as 0 on profit_split (does not block)", () => {
    const [s] = computeSettlements(
      [{ ...base, id: "r1", providerId: "pv1", amount: 10_000_000, consumableCost: 0 }],
      [contract({ ruleType: "profit_split_after_cost", rate: 50 })],
      FROM,
      TO,
    )
    expect(s.consumableCost).toBe(0)
    expect(s.providerShare).toBe(5_000_000)
    expect(s.clinicShare).toBe(5_000_000)
    expect(clinicShareIdentity(s).holds).toBe(true)
    expect(s.detail.exempt.records).toEqual([])
  })
})

/** Canonical Owner fixture: 10M / 1M shared / 1M clinic / 2M materials / 40% clinic */
describe("LAZ-67 dual discounts + sales/profit (canonical fixture)", () => {
  const fixture: SettlementRecord = {
    ...base,
    id: "fix1",
    providerId: "pv1",
    patientOriginLineId: null,
    amount: 10_000_000,
    discount: 2_000_000,
    discountShared: 1_000_000,
    discountClinic: 1_000_000,
    consumableCost: 2_000_000,
  }

  it("SALES_PCT: provider 5.4M; clinicShare 2.6M; clinicNetAfterMaterials 0.6M", () => {
    const [s] = computeSettlements(
      [fixture],
      [contract({ ruleType: "sales_pct", rate: 40 })],
      FROM,
      TO,
    )
    expect(s.providerShare).toBe(5_400_000)
    expect(s.clinicShare).toBe(2_600_000)
    expect(s.clinicNetAfterMaterials).toBe(600_000)
    expect(clinicShareIdentity(s).holds).toBe(true)
  })

  it("PROFIT_PCT: provider 4.2M; clinicShare 1.8M (period pool)", () => {
    const [s] = computeSettlements(
      [fixture],
      [contract({ ruleType: "profit_pct", rate: 40 })],
      FROM,
      TO,
    )
    expect(s.providerShare).toBe(4_200_000)
    expect(s.clinicShare).toBe(1_800_000)
    expect(s.clinicNetAfterMaterials).toBe(1_800_000)
    expect(clinicShareIdentity(s).holds).toBe(true)
  })

  it("legacy discount-only maps to clinic type on sales (open-period equality)", () => {
    const legacy: SettlementRecord = {
      ...base,
      id: "leg1",
      providerId: "pv1",
      patientOriginLineId: null,
      amount: 10_000_000,
      discount: 2_000_000,
      consumableCost: 0,
    }
    const [s] = computeSettlements([legacy], [contract({ rate: 40 })], FROM, TO)
    // Provider on amount (clinic absorbs discount) — pre-LAZ-67 sales behaviour
    expect(s.providerShare).toBe(6_000_000)
    expect(s.clinicShare).toBe(2_000_000)
  })
})

describe("LAZ-84 line scope beats global", () => {
  it("line-specific contract beats global for that line", () => {
    const global = contract({
      id: "c-global",
      ruleType: "sales_pct",
      rate: 50,
      lineId: null,
    })
    const lineB = contract({
      id: "c-line-b",
      ruleType: "sales_pct",
      rate: 30,
      lineId: "B",
    })
    const rec: SettlementRecord = {
      ...base,
      id: "r1",
      providerId: "pv1",
      lineId: "B",
      patientOriginLineId: null,
      amount: 10_000_000,
    }
    const picked = pickServiceContract([global, lineB], rec)
    expect(picked?.id).toBe("c-line-b")
    const [s] = computeSettlements([rec], [global, lineB], FROM, TO)
    expect(s.clinicShare).toBe(3_000_000)
    expect(s.providerShare).toBe(7_000_000)
  })

  it("category fields do not affect matching (LAZ-84)", () => {
    const lineScoped = contract({
      id: "c-b",
      ruleType: "profit_pct",
      rate: 50,
      lineId: "B",
      serviceCategory: "ignored",
      categoryId: "ignored",
    })
    const onB: SettlementRecord = {
      ...base,
      id: "r1",
      providerId: "pv1",
      lineId: "B",
      patientOriginLineId: null,
      amount: 10_000_000,
      serviceCategory: "فیلر",
      categoryId: "other-root",
    }
    expect(pickServiceContract([lineScoped], onB)?.id).toBe("c-b")
    const onO: SettlementRecord = { ...onB, id: "r2", lineId: "O" }
    expect(pickServiceContract([lineScoped], onO)).toBeNull()
  })
})

describe("LAZ-72/84 ProviderG rent + dual line PROFIT scopes", () => {
  const owningG = new Set(["G"])
  const rent = contract({
    id: "m-rent",
    providerId: "provider-g",
    ruleType: "rent",
    rate: 530_000_000,
  })
  const lineB = contract({
    id: "m-line-b",
    providerId: "provider-g",
    ruleType: "profit_pct",
    rate: 50,
    lineId: "B",
  })
  const lineG = contract({
    id: "m-line-g",
    providerId: "provider-g",
    ruleType: "profit_pct",
    rate: 30,
    lineId: "G",
  })
  const contracts = [rent, lineB, lineG]

  const providerGRec = (
    over: Partial<SettlementRecord> & { id: string },
  ): SettlementRecord => ({
    ...base,
    providerId: "provider-g",
    lineId: "G",
    patientOriginLineId: null,
    consumableCost: 0,
    amount: 10_000_000,
    ...over,
  })

  it("clinic-referred line B → clinic 50% of profit base", () => {
    const [s] = computeSettlements(
      [providerGRec({ id: "r1", lineId: "B" })],
      contracts,
      FROM,
      TO,
      owningG,
    )
    expect(s.providerShare).toBe(5_000_000)
    expect(s.clinicShare).toBe(530_000_000 + 5_000_000)
  })

  it("clinic-referred line G → clinic 30%", () => {
    const [s] = computeSettlements(
      [providerGRec({ id: "r1", lineId: "G" })],
      contracts,
      FROM,
      TO,
      owningG,
    )
    expect(s.providerShare).toBe(7_000_000)
    expect(s.clinicShare).toBe(530_000_000 + 3_000_000)
  })

  it("own G client on G with ownsClients → clinic 0% on visit (rent still posts)", () => {
    const [s] = computeSettlements(
      [
        providerGRec({
          id: "r1",
          patientOriginLineId: "G",
          lineId: "G",
        }),
      ],
      contracts,
      FROM,
      TO,
      owningG,
    )
    expect(s.providerShare).toBe(10_000_000)
    expect(s.clinicShare).toBe(530_000_000)
    expect(s.detail.lines).toContainEqual({
      type: "own_client_full",
      recordId: "r1",
      amount: 10_000_000,
      exempt: true,
    })
  })

  it("line O service → no matching percent → provider 0 + noContract (100% clinic)", () => {
    const [s] = computeSettlements(
      [providerGRec({ id: "r1", lineId: "O" })],
      contracts,
      FROM,
      TO,
      owningG,
    )
    expect(s.providerShare).toBe(0)
    expect(s.detail.noContractCount).toBe(1)
    expect(s.clinicShare).toBe(530_000_000 + 10_000_000)
  })

  it("G client served by another provider uses that provider's rule", () => {
    const other = contract({
      providerId: "other",
      ruleType: "sales_pct",
      rate: 40,
    })
    const [s] = computeSettlements(
      [
        {
          ...base,
          id: "r1",
          providerId: "other",
          lineId: "B",
          patientOriginLineId: "G",
          amount: 10_000_000,
          consumableCost: 0,
        },
      ],
      [other],
      FROM,
      TO,
      owningG,
    )
    expect(s.providerShare).toBe(6_000_000)
    expect(s.clinicShare).toBe(4_000_000)
  })

  it("rent-only provider still gets pure_rent_full on visits", () => {
    const [s] = computeSettlements(
      [providerGRec({ id: "r1", providerId: "nail", lineId: "N" })],
      [contract({ providerId: "nail", ruleType: "rent", rate: 200_000_000 })],
      FROM,
      TO,
    )
    expect(s.providerShare).toBe(10_000_000)
    expect(s.detail.lines).toContainEqual({
      type: "pure_rent_full",
      recordId: "r1",
      amount: 10_000_000,
      exempt: true,
    })
  })
})
