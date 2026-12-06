"use client"

import * as React from "react"
import Link from "next/link"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { JalaliDatePicker } from "@/components/jalali-date-picker"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { formatJalaliLong, formatTehranTime, tehranInstant, toUtcIso } from "@/lib/date"
import { toLatinDigits, toPersianDigits } from "@/lib/digits"

type Row = {
  id: string
  patientId: string | null
  patientName: string | null
  name: string
  phone: string
  serviceName: string | null
  providerName: string | null
  note: string | null
  status: "waiting" | "offered" | "accepted" | "canceled"
  offeredStartsAt: string | null
  providerId: string | null
  appointmentId: string | null
}

type Provider = { id: string; name: string }

const STATUS: Record<Row["status"], string> = {
  waiting: "در انتظار",
  offered: "پیشنهاد داده‌شده",
  accepted: "تبدیل به نوبت",
  canceled: "لغو",
}

export function WaitlistView() {
  const [rows, setRows] = React.useState<Row[] | null>(null)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const [providers, setProviders] = React.useState<Provider[]>([])
  const [name, setName] = React.useState("")
  const [phone, setPhone] = React.useState("")
  const [note, setNote] = React.useState("")
  const [pending, setPending] = React.useState(false)
  const loadSeq = React.useRef(0)

  const load = React.useCallback(() => {
    const seq = ++loadSeq.current
    apiFetch<{ rows: Row[] }>("/api/v1/waitlist")
      .then((r) => {
        if (loadSeq.current !== seq) return
        setRows(r.rows)
        setLoadError(null)
      })
      .catch((e: Error) => {
        if (loadSeq.current !== seq) return
        setLoadError(e.message)
        toast.error(e.message)
      })
  }, [])

  React.useEffect(() => {
    load()
    apiFetch<Provider[]>("/api/v1/providers").then(setProviders).catch(() => {})
  }, [load])

  async function addEntry(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim() || !phone.trim()) return toast.error("نام و شماره الزامی است")
    setPending(true)
    try {
      await apiFetch("/api/v1/waitlist", {
        method: "POST",
        body: { name: name.trim(), phone: toLatinDigits(phone), note: note.trim() || undefined },
      })
      setName("")
      setPhone("")
      setNote("")
      toast.success("به صف اضافه شد")
      load()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 md:p-6">
      <header>
        <h1 className="text-[20px] font-medium">صف انتظار</h1>
        <p className="mt-1 text-[12px] text-muted-foreground">
          پیشنهاد زمان → صف پیامک (بدون ارسال خودکار) → تأیید در «پیامک‌ها» → پذیرش و ساخت نوبت
        </p>
      </header>

      <form onSubmit={addEntry} className="grid gap-3 rounded-[14px] border p-4 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="wl-name">نام</Label>
          <Input id="wl-name" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div className="space-y-1">
          <Label htmlFor="wl-phone">موبایل</Label>
          <Input
            id="wl-phone"
            dir="ltr"
            className="text-right"
            value={phone}
            onChange={(e) => setPhone(toLatinDigits(e.target.value))}
            required
          />
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="wl-note">توضیح (اختیاری)</Label>
          <Input id="wl-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <Button type="submit" disabled={pending} className="sm:col-span-2">
          افزودن به صف
        </Button>
      </form>

      <ul className="flex flex-col gap-3">
        {loadError && rows === null ? (
          <li
            role="alert"
            className="flex flex-col items-center gap-3 rounded-[14px] border px-4 py-8 text-center"
          >
            <p className="text-[13.5px] font-medium">صف بارگذاری نشد</p>
            <p className="max-w-md text-[12px] text-muted-foreground">{loadError}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setLoadError(null)
                load()
              }}
            >
              تلاش دوباره
            </Button>
          </li>
        ) : rows === null ? (
          <li role="status" className="text-center text-[12px] text-muted-foreground">
            در حال خواندن…
          </li>
        ) : (
          <>
            {rows.map((row) => (
              <WaitlistRow key={row.id} row={row} providers={providers} onChanged={load} />
            ))}
            {rows.length === 0 && (
              <li className="text-center text-[12px] text-muted-foreground">صف خالی است</li>
            )}
          </>
        )}
      </ul>
    </div>
  )
}

function WaitlistRow({
  row,
  providers,
  onChanged,
}: {
  row: Row
  providers: Provider[]
  onChanged: () => void
}) {
  const [providerId, setProviderId] = React.useState(row.providerId ?? "")
  const [day, setDay] = React.useState<Date | null>(null)
  const [time, setTime] = React.useState("10:00")
  const durationMin = 60
  const [busy, setBusy] = React.useState(false)

  async function offer() {
    if (!providerId) return toast.error("ارائه‌دهنده را انتخاب کنید")
    if (!day) return toast.error("روز را انتخاب کنید")
    const start = tehranInstant(day, time)
    if (!start) return toast.error("ساعت نامعتبر است")
    const mins = Number(durationMin) || 60
    const end = new Date(start.getTime() + mins * 60_000)
    setBusy(true)
    try {
      await apiFetch(`/api/v1/waitlist/${row.id}`, {
        method: "PATCH",
        body: {
          providerId,
          startsAt: toUtcIso(start),
          endsAt: toUtcIso(end),
        },
      })
      toast.success("زمان پیشنهاد شد")
      onChanged()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function queueSms() {
    setBusy(true)
    try {
      const r = await apiFetch<{ body: string }>(`/api/v1/waitlist/${row.id}/offer-sms`, { method: "POST" })
      toast.success("در صف پیامک قرار گرفت — ارسال از صفحهٔ پیامک‌ها")
      if (r.body) toast.message(r.body.slice(0, 120))
      onChanged()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function accept() {
    setBusy(true)
    try {
      const r = await apiFetch<{ appointment: { id: string } }>(`/api/v1/waitlist/${row.id}/accept`, {
        method: "POST",
      })
      toast.success("نوبت ساخته شد")
      onChanged()
      if (r.appointment?.id) {
        toast.message(
          <Link href="/appointments" className="underline">
            مشاهده در تقویم نوبت
          </Link>,
        )
      }
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function cancel() {
    setBusy(true)
    try {
      await apiFetch(`/api/v1/waitlist/${row.id}`, { method: "PATCH", body: { status: "canceled" } })
      onChanged()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function linkPatient() {
    setBusy(true)
    try {
      const { rows } = await apiFetch<{ rows: { id: string; name: string; phone: string | null }[] }>(
        `/api/v1/patients?pageSize=5&q=${encodeURIComponent(row.phone)}`,
      )
      const digits = row.phone.replace(/\D/g, "")
      const matches = rows.filter((p) => (p.phone ?? "").replace(/\D/g, "").endsWith(digits.slice(-10)))
      const pick = matches.length === 1 ? matches[0] : rows.length === 1 ? rows[0] : null
      if (!pick) {
        toast.error("پروندهٔ یکتا پیدا نشد — از لینک ثبت بیمار استفاده کنید")
        return
      }
      await apiFetch(`/api/v1/waitlist/${row.id}`, { method: "PATCH", body: { patientId: pick.id } })
      toast.success(`وصل شد به ${pick.name}`)
      onChanged()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="rounded-[14px] border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-[14px] font-medium">
            {row.patientName ?? row.name}
            <span className="mr-2 text-[11px] font-normal text-muted-foreground">
              {STATUS[row.status]}
            </span>
          </h2>
          <p className="text-[11px] text-muted-foreground" dir="ltr">
            {toPersianDigits(row.phone)}
            {row.serviceName ? ` · ${row.serviceName}` : ""}
            {row.patientId ? " · پرونده وصل است" : ""}
          </p>
          {row.offeredStartsAt && (
            <p className="mt-1 text-[11.5px]">
              پیشنهاد: {formatJalaliLong(row.offeredStartsAt)} ساعت{" "}
              {toPersianDigits(formatTehranTime(row.offeredStartsAt))}
              {row.providerName ? ` · ${row.providerName}` : ""}
            </p>
          )}
          {row.note && <p className="mt-1 text-[11px] text-muted-foreground">{row.note}</p>}
        </div>
        {row.appointmentId && (
          <Link href="/appointments" className="text-[11px] text-accent-foreground">
            نوبت ثبت‌شده
          </Link>
        )}
      </div>

      {row.status === "waiting" || row.status === "offered" ? (
        <div className="mt-3 flex flex-col gap-2 border-t pt-3">
          <div className="grid gap-2 sm:grid-cols-3">
            <select
              className="h-9 rounded-md border bg-background px-2 text-[12px]"
              value={providerId}
              onChange={(e) => setProviderId(e.target.value)}
            >
              <option value="">ارائه‌دهنده</option>
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <JalaliDatePicker value={day} onChange={setDay} />
            <Input
              dir="ltr"
              className="text-right"
              value={time}
              onChange={(e) => setTime(toLatinDigits(e.target.value))}
              placeholder="ساعت"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={offer}>
              پیشنهاد زمان
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={busy || row.status !== "offered"} onClick={queueSms}>
              صف پیامک
            </Button>
            <Button type="button" size="sm" disabled={busy || row.status !== "offered" || !row.patientId} onClick={accept}>
              پذیرش → نوبت
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={cancel}>
              لغو
            </Button>
          </div>
          {!row.patientId && (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={linkPatient}>
                وصل به پروندهٔ موجود
              </Button>
              <Link
                href={`/patients?q=${encodeURIComponent(row.phone)}`}
                className="text-[11px] text-accent-foreground underline"
              >
                ثبت بیمار تازه با این شماره
              </Link>
              <p className="basis-full text-[10.5px] text-amber-700">
                برای «پذیرش → نوبت» باید پرونده وصل باشد.
              </p>
            </div>
          )}
        </div>
      ) : null}
    </li>
  )
}