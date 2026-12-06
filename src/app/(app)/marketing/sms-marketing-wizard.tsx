"use client"

/**
 * ویزارد ارسال SMS — دو مرحله:
 * ۱) کمپین + خط + مخاطب (بانک؛ بیماران در فاز ۴)
 * ۲) کد CTA + متن + اندازهٔ دسته (شمار/بودجه/اعتبار) + صف/تأیید انسانی
 *
 * Phase 1: خالی‌بودن منطقه = هیچ‌کس؛ سقف ۱۰۰۰ برداشته؛ هزینه>اعتبار مسدود.
 * صف ≠ ارسال. تأیید انسانی تغییر نکرده.
 */
import * as React from "react"
import Link from "next/link"
import { Check, Loader2, Wallet } from "lucide-react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { formatRial } from "@/components/money"
import { SmsSendConfirmation } from "@/components/sms-send-confirmation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { type BatchSizeMode, resolveBatchSize } from "@/lib/campaign-batch-size"
import { toLatinDigits, toPersianDigits } from "@/lib/digits"
import { CampaignDialog } from "./campaign-dialog"
import { SegmentBrowser, type Facet, type ZoneSummary } from "../campaigns/segment-browser"

type Campaign = { id: string; name: string; channel: string; ctaCode: string | null; active: boolean }
type Lines = {
  lines: string[] | null
  credit: number | null
  serviceLine: string
  marketingLine: string
  partPrice: Record<string, number>
}
type AudienceSource = "bank" | "patients"

const fa = (n: number) => toPersianDigits(new Intl.NumberFormat("en-US").format(n))

const STEPS = [
  { id: 1, label: "کمپین، خط، مخاطب" },
  { id: 2, label: "کد، متن، اندازه، قیمت" },
] as const

function segmentsOf(body: string): number {
  const length = Array.from(body).length
  if (length === 0) return 0
  return length <= 70 ? 1 : Math.ceil(length / 67)
}

function priceForLine(partPrice: Record<string, number> | undefined, line: string): number | undefined {
  if (!partPrice || !line) return undefined
  const want = toLatinDigits(line)
  if (typeof partPrice[want] === "number") return partPrice[want]
  for (const [key, value] of Object.entries(partPrice)) {
    if (toLatinDigits(key) === want) return value
  }
  return undefined
}

export function SmsMarketingWizard() {
  const [step, setStep] = React.useState<1 | 2>(1)
  const [campaigns, setCampaigns] = React.useState<Campaign[]>([])
  const [lines, setLines] = React.useState<Lines | null>(null)
  const [campaignId, setCampaignId] = React.useState("")
  const [line, setLine] = React.useState("")
  const [ctaDraft, setCtaDraft] = React.useState("")
  const [ctaSaving, setCtaSaving] = React.useState(false)
  const [source, setSource] = React.useState<AudienceSource>("bank")
  const [mode, setMode] = React.useState<"segment" | "list">("segment")
  const [zoneData, setZoneData] = React.useState<{ facets: Facet[]; zones: ZoneSummary[] } | null>(null)
  const [gender, setGender] = React.useState<string | null>(null)
  const [ageBand, setAgeBand] = React.useState<string | null>(null)
  const [selectedZones, setSelectedZones] = React.useState<string[]>([])
  const [allZones, setAllZones] = React.useState(false)
  const [phoneText, setPhoneText] = React.useState("")
  const [body, setBody] = React.useState("")
  const [batchMode, setBatchMode] = React.useState<BatchSizeMode>("count")
  const [customCount, setCustomCount] = React.useState(100)
  const [budgetRials, setBudgetRials] = React.useState(0)
  const [counts, setCounts] = React.useState<{ total: number; remaining: number } | null>(null)
  const [countsKey, setCountsKey] = React.useState("")
  const [countsError, setCountsError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [newOpen, setNewOpen] = React.useState(false)
  const [nonce, setNonce] = React.useState(0)
  const [savedSegments, setSavedSegments] = React.useState<
    { id: string; name: string; source: string; filters: { bank?: { gender?: string; ageBand?: string; zones?: string[]; allZones?: boolean } } }[]
  >([])
  const [segmentPick, setSegmentPick] = React.useState("")
  const [segmentNameDraft, setSegmentNameDraft] = React.useState("")
  const [segmentBusy, setSegmentBusy] = React.useState(false)
  const [patientMinAge, setPatientMinAge] = React.useState("")
  const [patientMaxAge, setPatientMaxAge] = React.useState("")
  const [patientLastVisitDays, setPatientLastVisitDays] = React.useState("")
  const [patientMinVisits, setPatientMinVisits] = React.useState("")
  const [patientMinSpend, setPatientMinSpend] = React.useState("")
  const [includeClinicPool, setIncludeClinicPool] = React.useState(true)
  const [excludeRecentDays, setExcludeRecentDays] = React.useState("30")
  const [suppressions, setSuppressions] = React.useState<
    { id: string; phoneMasked: string; reason: string | null; source: string }[]
  >([])
  const [suppressionPhone, setSuppressionPhone] = React.useState("")
  const [suppressionBusy, setSuppressionBusy] = React.useState(false)
  const refresh = React.useCallback(() => setNonce((n) => n + 1), [])

  const bankAudienceReady = allZones || selectedZones.length > 0
  const excludeDaysPayload = React.useMemo(() => {
    const excludeMessagedWithinDays = excludeRecentDays ? Number(excludeRecentDays) : undefined
    return Number.isFinite(excludeMessagedWithinDays) && excludeMessagedWithinDays! > 0
      ? { excludeMessagedWithinDays: excludeMessagedWithinDays as number }
      : {}
  }, [excludeRecentDays])
  const bankAudiencePayload = React.useMemo(
    () => ({
      ...(gender ? { gender: gender as "male" | "female" } : {}),
      ...(ageBand ? { ageBand } : {}),
      ...(allZones ? { allZones: true as const } : { zones: selectedZones }),
      ...excludeDaysPayload,
      respectSuppressions: true as const,
    }),
    [gender, ageBand, allZones, selectedZones, excludeDaysPayload],
  )
  const patientAudiencePayload = React.useMemo(() => {
    const minAge = patientMinAge ? Number(patientMinAge) : undefined
    const maxAge = patientMaxAge ? Number(patientMaxAge) : undefined
    const lastVisitWithinDays = patientLastVisitDays ? Number(patientLastVisitDays) : undefined
    const minVisitCount = patientMinVisits ? Number(patientMinVisits) : undefined
    const minSpendRials = patientMinSpend ? Number(patientMinSpend) : undefined
    return {
      ...(Number.isFinite(minAge) ? { minAge } : {}),
      ...(Number.isFinite(maxAge) ? { maxAge } : {}),
      ...(Number.isFinite(lastVisitWithinDays) ? { lastVisitWithinDays } : {}),
      ...(Number.isFinite(minVisitCount) ? { minVisitCount } : {}),
      ...(Number.isFinite(minSpendRials) ? { minSpendRials } : {}),
      ...(includeClinicPool ? { includeClinicPool: true } : {}),
      ...excludeDaysPayload,
      requireValidPhone: true,
      respectSuppressions: true,
    }
  }, [
    patientMinAge,
    patientMaxAge,
    patientLastVisitDays,
    patientMinVisits,
    patientMinSpend,
    includeClinicPool,
    excludeDaysPayload,
  ])
  const audienceReady =
    mode === "list" ||
    (source === "bank" ? bankAudienceReady : true) /* patients: phone-valid alone is ready */

  React.useEffect(() => {
    let dropped = false
    apiFetch<{ rows: Campaign[] }>("/api/v1/campaigns?channel=sms&active=1&pageSize=100")
      .then(({ rows }) => {
        if (dropped) return
        setCampaigns(rows)
        setCampaignId((id) => id || (rows[0]?.id ?? ""))
      })
      .catch((e: Error) => !dropped && toast.error(e.message))
    apiFetch<Lines>("/api/v1/sms/lines")
      .then((l) => {
        if (dropped) return
        setLines(l)
        setLine((current) => current || l.marketingLine)
      })
      .catch((e: Error) => !dropped && toast.error(e.message))
    apiFetch<{ rows: typeof savedSegments }>("/api/v1/marketing-segments")
      .then(({ rows }) => {
        if (!dropped) setSavedSegments(rows)
      })
      .catch(() => {
        /* بخش‌ها اختیاری‌اند؛ خطای لیست را بی‌صدا رد می‌کنیم تا ویزارد نشکند */
      })
    apiFetch<{ rows: typeof suppressions }>("/api/v1/sms/marketing-suppressions")
      .then(({ rows }) => {
        if (!dropped) setSuppressions(rows)
      })
      .catch(() => {
        /* لیست سیاه اختیاری؛ خطا ویزارد را نمی‌شکند */
      })
    return () => {
      dropped = true
    }
  }, [nonce])

  const campaign = campaigns.find((c) => c.id === campaignId) ?? null
  const ctaFromCampaign = campaign?.ctaCode ?? ""
  const ctaKey = `${campaign?.id ?? ""}\0${ctaFromCampaign}`
  const [ctaKeySeen, setCtaKeySeen] = React.useState(ctaKey)
  if (ctaKey !== ctaKeySeen) {
    setCtaKeySeen(ctaKey)
    setCtaDraft(ctaFromCampaign)
  }

  React.useEffect(() => {
    if (source !== "bank" || mode !== "segment") return
    let dropped = false
    const query = new URLSearchParams()
    if (gender) query.set("gender", gender)
    if (ageBand) query.set("ageBand", ageBand)
    apiFetch<{ facets: Facet[]; zones: ZoneSummary[] }>(`/api/v1/marketing-contacts/zones?${query}`)
      .then((data) => {
        if (dropped) return
        setZoneData(data)
        // جنسیت/سن مناطق را پاک نمی‌کنند؛ فقط مناطق ناموجود را هرس می‌کنیم
        setSelectedZones((current) => current.filter((z) => data.zones.some((row) => row.zone === z)))
      })
      .catch((e: Error) => {
        if (dropped) return
        toast.error(e.message)
        setZoneData({ facets: [], zones: [] })
      })
    return () => {
      dropped = true
    }
  }, [source, mode, gender, ageBand])

  const filterKey = [
    campaignId,
    source,
    JSON.stringify(source === "bank" ? bankAudiencePayload : patientAudiencePayload),
    String(nonce),
  ].join("|")

  React.useEffect(() => {
    if (!campaignId || mode !== "segment" || !audienceReady) return
    let dropped = false
    const key = filterKey
    const body =
      source === "bank"
        ? { source: "bank" as const, audience: bankAudiencePayload }
        : { source: "patients" as const, patientAudience: patientAudiencePayload }
    void apiFetch<{ total: number; remaining: number }>(`/api/v1/campaigns/${campaignId}/audience/count`, {
      method: "POST",
      body,
    })
      .then((c) => {
        if (dropped) return
        setCounts(c)
        setCountsKey(key)
        setCountsError(null)
      })
      .catch((e: Error) => {
        if (dropped) return
        setCounts(null)
        setCountsKey(key)
        setCountsError(e.message)
        toast.error(e.message)
      })
    return () => {
      dropped = true
    }
  }, [
    campaignId,
    mode,
    source,
    bankAudiencePayload,
    patientAudiencePayload,
    audienceReady,
    filterKey,
  ])

  const countsMatch = audienceReady && countsKey === filterKey
  const liveCounts = countsMatch ? counts : null
  const liveCountsError = countsMatch ? countsError : null
  const liveCountsLoading = Boolean(audienceReady && !countsMatch)

  const phones = React.useMemo(
    () => phoneText.split(/[\s,;،]+/).map((s) => toLatinDigits(s.trim())).filter(Boolean),
    [phoneText],
  )
  const segments = segmentsOf(body)
  const price = priceForLine(lines?.partPrice, line)
  const remainingAudience = mode === "list" ? phones.length : (liveCounts?.remaining ?? 0)

  const batch = resolveBatchSize({
    mode: batchMode,
    customCount,
    budgetRials,
    creditRials: lines?.credit ?? null,
    partPriceRials: price,
    segmentsPerMessage: Math.max(segments, 1),
    remainingAudience: mode === "list" ? phones.length : remainingAudience,
  })

  const targets = mode === "list" ? phones.length : batch.recipients
  const parts = segments * targets
  const cost = batch.costRials
  const overCredit = Boolean(batch.blockedReason?.includes("اعتبار"))

  const step1Ok =
    Boolean(campaignId && line) &&
    (mode === "list"
      ? phones.length > 0
      : audienceReady && Boolean(liveCounts && liveCounts.remaining > 0) && !liveCountsError)

  const canQueue =
    step1Ok &&
    body.trim().length > 0 &&
    targets > 0 &&
    !busy &&
    !batch.blockedReason &&
    (mode === "list" || !overCredit)

  function buildAudience() {
    return bankAudiencePayload
  }

  function buildQueueAudiencePayload() {
    if (source === "patients") {
      return { source: "patients" as const, patientAudience: patientAudiencePayload, count: targets }
    }
    return { source: "bank" as const, audience: bankAudiencePayload, count: targets }
  }

  async function addSuppression() {
    const phone = suppressionPhone.trim()
    if (!phone) return
    setSuppressionBusy(true)
    try {
      await apiFetch("/api/v1/sms/marketing-suppressions", {
        method: "POST",
        body: { phone, source: "manual" },
      })
      toast.success("به لیست سیاه اضافه شد")
      setSuppressionPhone("")
      refresh()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSuppressionBusy(false)
    }
  }

  async function removeSuppression(id: string) {
    setSuppressionBusy(true)
    try {
      await apiFetch(`/api/v1/sms/marketing-suppressions/${id}`, { method: "DELETE" })
      toast.success("از لیست سیاه حذف شد")
      refresh()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSuppressionBusy(false)
    }
  }

  async function saveCta() {
    if (!campaignId) return
    const next = toLatinDigits(ctaDraft.trim())
    if (next && !/^\d{1,4}$/.test(next)) {
      toast.error("کد CTA باید ۱ تا ۴ رقم باشد")
      return
    }
    const current = campaign?.ctaCode ?? ""
    if (next === (current || "")) return
    setCtaSaving(true)
    try {
      await apiFetch(`/api/v1/campaigns/${campaignId}`, {
        method: "PATCH",
        body: { ctaCode: next || null },
      })
      setCampaigns((rows) => rows.map((c) => (c.id === campaignId ? { ...c, ctaCode: next || null } : c)))
      toast.success(next ? `کد CTA ${toPersianDigits(next)} ذخیره شد` : "کد CTA برداشته شد")
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setCtaSaving(false)
    }
  }

  async function queueBatch() {
    if (!canQueue) return
    setBusy(true)
    try {
      const payload =
        mode === "list" ? { body, line, phones } : { body, line, ...buildQueueAudiencePayload() }
      const result = await apiFetch<{
        queued: number
        duplicates: number
        invalid: number
        remaining: number
      }>(`/api/v1/campaigns/${campaignId}/queue-batch`, { method: "POST", body: payload })
      const notes = [`${fa(result.queued)} پیام صف شد`]
      if (result.duplicates) notes.push(`${fa(result.duplicates)} تکراری`)
      if (result.invalid) notes.push(`${fa(result.invalid)} نامعتبر`)
      if (mode === "segment") notes.push(`${fa(result.remaining)} مانده برای ادامه`)
      toast.success(notes.join(" · "))
      refresh()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <ol className="flex flex-wrap gap-2">
        {STEPS.map((s) => {
          const done = s.id < step || (s.id === 1 && step1Ok && step === 2)
          const current = s.id === step
          return (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => {
                  if (s.id === 2 && !step1Ok) return
                  setStep(s.id)
                }}
                className={[
                  "flex items-center gap-2 rounded-full border px-3 py-1.5 text-[12px] transition max-md:min-h-[44px]",
                  current
                    ? "border-primary bg-primary text-primary-foreground"
                    : done
                      ? "border-primary/30 bg-primary/5 text-foreground"
                      : "border-border text-muted-foreground",
                ].join(" ")}
              >
                {done && !current ? <Check className="size-3.5" /> : <span>{toPersianDigits(String(s.id))}</span>}
                {s.label}
              </button>
            </li>
          )
        })}
      </ol>

      {step === 1 && (
        <div className="grid gap-4 xl:grid-cols-2">
          <section className="space-y-4 rounded-2xl border bg-card p-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="sms-campaign">کمپین</Label>
                <button type="button" onClick={() => setNewOpen(true)} className="text-xs text-primary hover:underline">
                  کمپین تازه
                </button>
              </div>
              <select
                id="sms-campaign"
                value={campaignId}
                onChange={(e) => setCampaignId(e.target.value)}
                className="h-10 w-full rounded-xl border bg-background px-3 text-sm"
              >
                {campaigns.length === 0 && <option value="">کمپین پیامکی فعالی نیست</option>}
                {campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.ctaCode ? ` — کد ${toPersianDigits(c.ctaCode)}` : ""}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="sms-line">خط ارسال</Label>
              <select
                id="sms-line"
                value={line}
                onChange={(e) => setLine(e.target.value)}
                className="h-10 w-full rounded-xl border bg-background px-3 text-sm"
              >
                {(lines?.lines ?? ([lines?.marketingLine, lines?.serviceLine].filter(Boolean) as string[])).map((l) => (
                  <option key={l} value={l}>
                    {toPersianDigits(l)}
                    {l === lines?.marketingLine ? " — تبلیغاتی" : ""}
                    {l === lines?.serviceLine ? " — خدماتی" : ""}
                  </option>
                ))}
              </select>
              {lines && (
                <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Wallet className="size-3.5" />
                  اعتبار (فقط خواندن): {lines.credit === null ? "خوانده نشد" : formatRial(lines.credit)}
                  {price !== undefined ? ` · قطعه ${formatRial(price)}` : ""}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label>منبع مخاطب</Label>
              <div className="flex flex-wrap gap-2">
                <Chip active={source === "bank"} onClick={() => setSource("bank")}>
                  بانک مخاطبان
                </Chip>
                <Chip
                  active={source === "patients"}
                  onClick={() => {
                    setSource("patients")
                    setMode("segment")
                  }}
                >
                  بیماران کلینیک
                </Chip>
              </div>
            </div>

            {mode === "segment" && source === "bank" && (
              <div className="space-y-2 rounded-xl border border-dashed p-3">
                <Label>بخش ذخیره‌شده</Label>
                <select
                  value={segmentPick}
                  onChange={(e) => {
                    const id = e.target.value
                    setSegmentPick(id)
                    const seg = savedSegments.find((s) => s.id === id)
                    if (!seg?.filters?.bank) return
                    const bank = seg.filters.bank
                    setGender(bank.gender ?? null)
                    setAgeBand(bank.ageBand ?? null)
                    setAllZones(Boolean(bank.allZones))
                    setSelectedZones(bank.allZones ? [] : (bank.zones ?? []))
                    setMode("segment")
                    toast.success(`بخش «${seg.name}» بار شد`)
                  }}
                  className="h-10 w-full rounded-xl border bg-background px-3 text-sm"
                >
                  <option value="">انتخاب بخش…</option>
                  {savedSegments
                    .filter((s) => s.source === "bank")
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                </select>
                <div className="flex flex-wrap gap-2">
                  <Input
                    placeholder="نام بخش تازه"
                    value={segmentNameDraft}
                    onChange={(e) => setSegmentNameDraft(e.target.value)}
                    className="min-w-[10rem] flex-1"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={segmentBusy || !segmentNameDraft.trim() || !audienceReady}
                    onClick={() => {
                      void (async () => {
                        setSegmentBusy(true)
                        try {
                          await apiFetch("/api/v1/marketing-segments", {
                            method: "POST",
                            body: {
                              name: segmentNameDraft.trim(),
                              source: "bank",
                              filters: { bank: buildAudience() },
                            },
                          })
                          toast.success("بخش ذخیره شد")
                          setSegmentNameDraft("")
                          refresh()
                        } catch (e) {
                          toast.error((e as Error).message)
                        } finally {
                          setSegmentBusy(false)
                        }
                      })()
                    }}
                  >
                    ذخیره صافی فعلی
                  </Button>
                </div>
              </div>
            )}
          </section>

          <section className="space-y-4 rounded-2xl border bg-card p-4">
            <div className="flex gap-2">
              <Chip active={mode === "segment"} onClick={() => setMode("segment")}>
                بخش بانک
              </Chip>
              <Chip active={mode === "list"} onClick={() => setMode("list")}>
                فهرست دستی
              </Chip>
            </div>
            {mode === "segment" ? (
              <>
                {source === "bank" ? (
                  <SegmentBrowser
                    facets={zoneData?.facets ?? []}
                    zones={zoneData?.zones ?? []}
                    gender={gender}
                    ageBand={ageBand}
                    selectedZones={selectedZones}
                    allZones={allZones}
                    onGender={setGender}
                    onAgeBand={setAgeBand}
                    onZones={setSelectedZones}
                    onAllZones={setAllZones}
                    loading={zoneData === null}
                  />
                ) : (
                  <div className="space-y-3">
                    <p className="text-xs text-muted-foreground">
                      سن از تاریخ تولد جلالی/میلادی پرونده (وقت تهران). فقط تلفن معتبر ۹۰۹.
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="p-min-age">حداقل سن</Label>
                        <Input
                          id="p-min-age"
                          type="number"
                          min={0}
                          max={120}
                          value={patientMinAge}
                          onChange={(e) => setPatientMinAge(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="p-max-age">حداکثر سن</Label>
                        <Input
                          id="p-max-age"
                          type="number"
                          min={0}
                          max={120}
                          value={patientMaxAge}
                          onChange={(e) => setPatientMaxAge(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="p-last-visit">آخرین ویزیت در N روز</Label>
                        <Input
                          id="p-last-visit"
                          type="number"
                          min={1}
                          value={patientLastVisitDays}
                          onChange={(e) => setPatientLastVisitDays(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="p-min-visits">حداقل تعداد ویزیت</Label>
                        <Input
                          id="p-min-visits"
                          type="number"
                          min={1}
                          value={patientMinVisits}
                          onChange={(e) => setPatientMinVisits(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1 sm:col-span-2">
                        <Label htmlFor="p-min-spend">حداقل جمع هزینه خدمات (ریال)</Label>
                        <Input
                          id="p-min-spend"
                          type="number"
                          min={0}
                          value={patientMinSpend}
                          onChange={(e) => setPatientMinSpend(e.target.value)}
                        />
                      </div>
                    </div>
                    <label className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={includeClinicPool}
                        onChange={(e) => setIncludeClinicPool(e.target.checked)}
                      />
                      شامل استخر مشترک کلینیک (بدون لاین مالک)
                    </label>
                  </div>
                )}
                <div className="flex flex-wrap items-end gap-2">
                  <div className="space-y-1">
                    <Label htmlFor="exclude-recent">حذف پیام‌گرفته در N روز اخیر</Label>
                    <Input
                      id="exclude-recent"
                      type="number"
                      min={0}
                      className="w-28"
                      value={excludeRecentDays}
                      onChange={(e) => setExcludeRecentDays(e.target.value)}
                    />
                  </div>
                  <p className="pb-2 text-[11px] text-muted-foreground">لیست سیاه همیشه اعمال می‌شود.</p>
                </div>
                <div className="space-y-2 rounded-xl border border-dashed p-3">
                  <p className="text-xs font-medium">لیست سیاه / انصراف</p>
                  <div className="flex flex-wrap gap-2">
                    <Input
                      dir="ltr"
                      inputMode="tel"
                      placeholder="09xxxxxxxxx"
                      value={suppressionPhone}
                      onChange={(e) => setSuppressionPhone(e.target.value)}
                      className="min-w-[10rem] flex-1"
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={suppressionBusy || !suppressionPhone.trim()}
                      onClick={() => void addSuppression()}
                    >
                      افزودن
                    </Button>
                  </div>
                  {suppressions.length > 0 ? (
                    <ul className="max-h-28 space-y-1 overflow-y-auto text-xs">
                      {suppressions.slice(0, 50).map((row) => (
                        <li key={row.id} className="flex items-center justify-between gap-2">
                          <span dir="ltr">{row.phoneMasked}</span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2"
                            disabled={suppressionBusy}
                            onClick={() => void removeSuppression(row.id)}
                          >
                            حذف
                          </Button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[11px] text-muted-foreground">هنوز شماره‌ای در لیست سیاه نیست.</p>
                  )}
                </div>
                <div className="rounded-xl bg-muted/50 p-3 text-sm" aria-live="polite">
                  {source === "bank" && !audienceReady ? (
                    <p className="text-destructive">مخاطب: ۰ — منطقه یا «همه‌ی مناطق» لازم است.</p>
                  ) : liveCountsLoading ? (
                    <p className="flex items-center gap-2 text-muted-foreground">
                      <Loader2 className="size-3.5 animate-spin" /> در حال شمارش…
                    </p>
                  ) : liveCountsError ? (
                    <p className="text-destructive">شمارش نشد: {liveCountsError}</p>
                  ) : liveCounts ? (
                    <p>
                      <span className="text-[15px] font-medium">{fa(liveCounts.remaining)}</span>
                      <span className="text-muted-foreground"> نفر باقی‌مانده در این بخش</span>
                      <span className="mt-1 block text-[11px] text-muted-foreground">
                        از کل {fa(liveCounts.total)} · ادامه از جایی که همین کمپین مانده (ضدتکرار تلفن)
                      </span>
                    </p>
                  ) : (
                    <p className="text-muted-foreground">شمارش آماده نیست.</p>
                  )}
                </div>
              </>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="sms-phones">شماره‌ها</Label>
                <Textarea
                  id="sms-phones"
                  rows={8}
                  value={phoneText}
                  onChange={(e) => setPhoneText(e.target.value)}
                  placeholder="هر شماره در یک خط یا با کاما"
                />
                <p className="text-[11px] text-muted-foreground">{fa(phones.length)} شماره خوانده شد.</p>
              </div>
            )}
          </section>

          <div className="flex justify-end xl:col-span-2">
            <Button type="button" disabled={!step1Ok} onClick={() => setStep(2)}>
              مرحله بعد — کد، متن، اندازه
            </Button>
          </div>
        </div>
      )}

      {step === 2 && (
        <section className="mx-auto max-w-2xl space-y-4 rounded-2xl border bg-card p-4">
          <p className="rounded-xl bg-muted/50 p-2.5 text-xs text-muted-foreground">
            {campaign?.name ?? "کمپین"}
            {line ? ` · خط ${toPersianDigits(line)}` : ""}
            {mode === "segment" && liveCounts ? ` · ${fa(liveCounts.remaining)} باقی‌مانده در بخش` : ""}
          </p>

          <div className="space-y-1.5">
            <Label htmlFor="sms-cta">کد پاسخ CTA</Label>
            <div className="flex gap-2">
              <Input
                id="sms-cta"
                dir="ltr"
                inputMode="numeric"
                placeholder="مثلاً 7"
                value={ctaDraft}
                disabled={!campaignId || ctaSaving}
                onChange={(e) => setCtaDraft(e.target.value)}
                onBlur={() => void saveCta()}
              />
              <Button type="button" variant="secondary" disabled={!campaignId || ctaSaving} onClick={() => void saveCta()}>
                {ctaSaving ? <Loader2 className="size-4 animate-spin" /> : "ذخیره"}
              </Button>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="sms-body">متن پیام</Label>
            <Textarea id="sms-body" rows={5} value={body} onChange={(e) => setBody(e.target.value)} />
            <p className="text-[11px] text-muted-foreground">
              {fa(Array.from(body).length)} نویسه · {fa(segments)} قطعه
            </p>
          </div>

          {mode === "segment" && (
            <div className="space-y-3 rounded-xl border p-3">
              <div className="text-[12.5px] font-medium">اندازهٔ این دسته</div>
              <div className="flex flex-wrap gap-2">
                <Chip active={batchMode === "count"} onClick={() => setBatchMode("count")}>
                  تعداد سفارشی
                </Chip>
                <Chip active={batchMode === "budget"} onClick={() => setBatchMode("budget")}>
                  با بودجه
                </Chip>
                <Chip active={batchMode === "balance"} onClick={() => setBatchMode("balance")}>
                  کل اعتبار پنل
                </Chip>
              </div>
              {batchMode === "count" && (
                <div className="space-y-1.5">
                  <Label htmlFor="sms-count">تعداد گیرنده (حداکثر {fa(remainingAudience)})</Label>
                  <Input
                    id="sms-count"
                    type="number"
                    min={1}
                    max={Math.max(1, remainingAudience)}
                    value={customCount}
                    onChange={(e) => setCustomCount(Math.max(1, Math.trunc(Number(e.target.value) || 1)))}
                    className="w-40"
                  />
                </div>
              )}
              {batchMode === "budget" && (
                <div className="space-y-1.5">
                  <Label htmlFor="sms-budget">بودجه (ریال — همان واحد قیمت قطعه)</Label>
                  <Input
                    id="sms-budget"
                    type="number"
                    min={0}
                    value={budgetRials}
                    onChange={(e) => setBudgetRials(Math.max(0, Math.trunc(Number(e.target.value) || 0)))}
                    className="w-48"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    با توجه به {fa(segments || 1)} قطعه و قیمت خط محاسبه می‌شود.
                  </p>
                </div>
              )}
              {batchMode === "balance" && (
                <p className="text-[11px] text-muted-foreground">
                  اندازه از اعتبار خوانده‌شدهٔ پنل به‌دست می‌آید — فقط خواندن؛ خرج نمی‌کند تا ارسال تأیید شود.
                </p>
              )}
            </div>
          )}

          <div className="rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs" aria-live="polite">
            <div className="text-[12.5px] font-medium">قبل از تأیید — خلاصهٔ هزینه</div>
            <div className="mt-2 flex justify-between">
              <span>گیرندهٔ این دسته</span>
              <span className="font-medium">{fa(targets)} نفر</span>
            </div>
            <div className="mt-1 flex justify-between">
              <span>قطعهٔ کل</span>
              <span className="font-medium">{fa(parts)}</span>
            </div>
            <div className="mt-1 flex justify-between">
              <span>هزینهٔ تخمینی</span>
              <span className="font-medium">
                {price === undefined ? (
                  <span className="text-muted-foreground">
                    قیمت قطعه نیست —{" "}
                    <Link href="/settings" className="underline">
                      تنظیمات SMS
                    </Link>
                  </span>
                ) : targets === 0 ? (
                  <span className="text-muted-foreground">—</span>
                ) : (
                  formatRial(cost ?? 0)
                )}
              </span>
            </div>
            <div className="mt-1 flex justify-between">
              <span>اعتبار فعلی</span>
              <span className="font-medium">
                {lines?.credit === null || lines === null ? "خوانده نشد" : formatRial(lines.credit)}
              </span>
            </div>
            <div className="mt-1 flex justify-between border-t pt-1">
              <span>مانده بعد از ارسال</span>
              <span className="font-medium">
                {batch.balanceAfterRials === null ? "—" : formatRial(batch.balanceAfterRials)}
              </span>
            </div>
            {batch.blockedReason && (
              <p className="mt-2 rounded-lg bg-destructive/10 p-2 text-[11px] text-destructive">{batch.blockedReason}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" onClick={() => setStep(1)}>
              قبلی
            </Button>
            <Button type="button" onClick={() => void queueBatch()} disabled={!canQueue}>
              {busy && <Loader2 className="size-4 animate-spin" />}
              صف‌کردن این دسته
            </Button>
            <SmsSendConfirmation
              key={campaignId || "no-campaign"}
              scope="campaign"
              campaignId={campaignId || undefined}
              disabled={!campaignId || busy}
              onSent={refresh}
              label="پیش‌نمایش و تأیید ارسال"
            />
          </div>
          <p className="text-[11px] text-muted-foreground">
            صف‌کردن ارسال نیست. یک تأیید انسانی کل صف همین کمپین را تدریجی می‌فرستد (آهنگ محدود؛ در
            dev بدون SMS واقعی). صافی بخش پس از اولین صف قفل می‌شود تا ادامه از همان جا باشد.
          </p>
        </section>
      )}

      <CampaignDialog
        key={newOpen ? "open" : "closed"}
        open={newOpen}
        onOpenChange={setNewOpen}
        editing={null}
        onSaved={() => {
          setNewOpen(false)
          refresh()
        }}
      />
    </div>
  )
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "rounded-xl px-3 py-1.5 text-xs transition max-md:min-h-[44px]",
        active ? "bg-primary text-primary-foreground" : "bg-muted hover:bg-muted/70",
      ].join(" ")}
    >
      {children}
    </button>
  )
}
