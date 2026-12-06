"use client"

import * as React from "react"
import Link from "next/link"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { apiFetch } from "@/components/fetcher"
import { ListCard, ListRow, StatusPill } from "@/components/design-bits"
import { Button } from "@/components/ui/button"
import { reminderCallDayLabel } from "@/lib/appointment"
import { formatJalaliDayLong, formatTehranTime } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import { remindSmsResultCopy } from "@/lib/sms-policy"

type ReminderRow = {
  id: string
  patientId: string
  patientName: string
  patientCode: string
  patientPhone: string | null
  serviceName: string
  providerName: string | null
  startsAt: string
  remindSms: boolean
  reminderCall: "reminded" | "no_answer" | null
  reminderCallAt: string | null
  reminderCallByName: string | null
  smsStatus: "queued" | "sending" | "sent" | "failed" | null
}

/** یادآوری نوبت فردا: تماس تلفنی + دکمهٔ پیامک ردیفی (لودینگ → ارسال شد). */
export function ReminderCalls() {
  const [day, setDay] = React.useState<string | null>(null)
  const [reminderSmsEnabled, setReminderSmsEnabled] = React.useState(false)
  const [rows, setRows] = React.useState<ReminderRow[]>([])
  const [busy, setBusy] = React.useState<ReadonlySet<string>>(() => new Set())
  const [smsBusy, setSmsBusy] = React.useState<ReadonlySet<string>>(() => new Set())
  const [smsNotes, setSmsNotes] = React.useState<ReadonlyMap<string, string>>(() => new Map())
  const [batchPending, setBatchPending] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const load = React.useCallback(() => {
    return apiFetch<{ day: string; reminderSmsEnabled: boolean; rows: ReminderRow[] }>(
      "/api/v1/appointments/reminder-calls",
    )
      .then((d) => {
        setDay(d.day)
        setReminderSmsEnabled(d.reminderSmsEnabled)
        setRows(d.rows)
        setError(null)
      })
      .catch((e: Error) => setError(e.message))
  }, [])

  React.useEffect(() => {
    load()
  }, [load])

  const mark = (row: ReminderRow, result: "reminded" | "no_answer") => {
    setBusy((s) => new Set(s).add(row.id))
    apiFetch(`/api/v1/appointments/${row.id}/reminder-call`, { method: "POST", body: { result } })
      .then(load)
      .catch((e: Error) => toast.error(e.message))
      .finally(() =>
        setBusy((s) => {
          const next = new Set(s)
          next.delete(row.id)
          return next
        }),
      )
  }

  const allowSms = (row: ReminderRow) => {
    if (!reminderSmsEnabled) return
    setSmsBusy((s) => new Set(s).add(row.id))
    apiFetch(`/api/v1/appointments/${row.id}`, { method: "PATCH", body: { remindSms: true } })
      .then(() => {
        setRows((list) => list.map((r) => (r.id === row.id ? { ...r, remindSms: true } : r)))
      })
      .catch((e: Error) => toast.error(e.message))
      .finally(() =>
        setSmsBusy((s) => {
          const next = new Set(s)
          next.delete(row.id)
          return next
        }),
      )
  }

  const sendSms = (row: ReminderRow) => {
    if (!reminderSmsEnabled || !row.remindSms) return
    if (!row.patientPhone) {
      toast.error("شماره ثبت نشده")
      return
    }
    setSmsBusy((s) => new Set(s).add(row.id))
    apiFetch<{ status: string; reason?: string }>(`/api/v1/appointments/${row.id}/remind-sms`, {
      method: "POST",
    })
      .then((result) => {
        const copy = remindSmsResultCopy(result)
        setRows((list) =>
          list.map((r) =>
            r.id === row.id
              ? { ...r, smsStatus: copy.kind === "queued" ? "queued" : "sent" }
              : r,
          ),
        )
        setSmsNotes((prev) => {
          const next = new Map(prev)
          if (copy.kind === "queued") next.set(row.id, copy.text)
          else next.delete(row.id)
          return next
        })
        if (copy.kind === "queued") toast.message(copy.text)
        else toast.success(copy.text)
      })
      .catch((e: Error) => toast.error(e.message))
      .finally(() =>
        setSmsBusy((s) => {
          const next = new Set(s)
          next.delete(row.id)
          return next
        }),
      )
  }

  /** صف یادآوری برای روزِ همین فهرست — ارسال جداست (تأیید ارسال). */
  const dayLabel = reminderCallDayLabel()
  const enqueueReminders = () => {
    setBatchPending(true)
    const path = day
      ? `/api/v1/sms/enqueue-reminders?day=${encodeURIComponent(day)}`
      : "/api/v1/sms/enqueue-reminders"
    apiFetch<{ queued: number; candidates: number; disabled?: boolean }>(path, {
      method: "POST",
      body: {},
    })
      .then((r) => {
        if (r.disabled) {
          toast.message("یادآوری پیامکی در تنظیمات خاموش است")
        } else if (r.candidates === 0) {
          toast.success(`نوبتی برای یادآوری ${dayLabel} نیست`)
        } else {
          toast.success(
            `${toPersianDigits(String(r.queued))} یادآوری صف شد (${toPersianDigits(String(r.candidates))} نوبت)`,
          )
        }
        return load()
      })
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setBatchPending(false))
  }

  const reminded = rows.filter((r) => r.reminderCall === "reminded").length

  return (
    <section aria-labelledby="reminder-calls-title" className="overflow-hidden rounded-2xl border bg-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-[18px] py-[15px]">
        <div>
          <h2 id="reminder-calls-title" className="text-[13.5px] font-medium">
            یادآوری نوبت‌های {day ? formatJalaliDayLong(day) : dayLabel}
          </h2>
          <p className="mt-0.5 text-[10.5px] text-muted-foreground">
            زنگ بزنید یا پیامک بفرستید؛ پنج‌شنبه‌ها نوبت‌های شنبه می‌آید
          </p>
          {!reminderSmsEnabled && rows.length > 0 && (
            <p className="mt-1 text-[11px] text-muted-foreground">یادآوری پیامکی در تنظیمات خاموش است.</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={batchPending}
            onClick={enqueueReminders}
          >
            {batchPending && <Loader2 className="size-3.5 animate-spin" />}
            صف یادآوری {dayLabel}
          </Button>
          <span className="text-[11px] text-muted-foreground">
            {toPersianDigits(String(reminded))} از {toPersianDigits(String(rows.length))} یادآوری شد
          </span>
        </div>
      </div>
      {error ? (
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-t px-[18px] py-3 text-xs text-destructive"
          role="alert"
        >
          <span>خواندن نوبت‌ها ناموفق بود: {error}</span>
          <Button type="button" size="sm" variant="outline" onClick={load}>
            تلاش دوباره
          </Button>
        </div>
      ) : rows.length === 0 ? (
        <p className="border-t px-4 py-6 text-center text-[11.5px] text-muted-foreground">
          نوبتی برای یادآوری نیست
        </p>
      ) : (
        <ListCard>
          {rows.map((row) => {
            const smsSent = row.smsStatus === "sent"
            // Persist queued/sending from API after reload (#89) — local notes are optional reason text.
            const smsQueued = row.smsStatus === "queued" || row.smsStatus === "sending"
            const smsLoading = smsBusy.has(row.id)
            const smsNote = smsNotes.get(row.id)
            return (
              <ListRow
                key={row.id}
                initial={row.patientName.slice(0, 1)}
                stack
                title={
                  <Link href={`/patients/${row.patientId}`} className="hover:underline">
                    {row.patientName}
                    <span className="mx-1 text-[11px] text-muted-foreground">·</span>
                    <span dir="ltr" className="text-[11px] text-muted-foreground">
                      {row.patientCode}
                    </span>
                  </Link>
                }
                subtitle={
                  <>
                    <span dir="ltr">{row.patientPhone ?? "—"}</span>
                    {` · ساعت ${toPersianDigits(formatTehranTime(row.startsAt))} · ${row.serviceName}`}
                    {row.providerName ? ` · ${row.providerName}` : ""}
                    {row.reminderCallByName ? ` · تماس: ${row.reminderCallByName}` : ""}
                    {smsNote ? (
                      <span className="mt-1 block text-amber-800 dark:text-amber-100">{smsNote}</span>
                    ) : null}
                  </>
                }
              >
                <StatusPill tone={row.reminderCall === "reminded" ? "green" : "amber"}>
                  {row.reminderCall === "reminded"
                    ? "یادآوری شد"
                    : row.reminderCall === "no_answer"
                      ? "جواب نداد"
                      : "زنگ نزده"}
                </StatusPill>
                <div className="flex flex-wrap gap-1">
                  {row.reminderCall !== "reminded" && (
                    <>
                      <Button size="sm" disabled={busy.has(row.id)} onClick={() => mark(row, "reminded")}>
                        زنگ زدیم و یادآوری شد
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy.has(row.id)}
                        onClick={() => mark(row, "no_answer")}
                      >
                        جواب نداد
                      </Button>
                    </>
                  )}
                  {reminderSmsEnabled && !row.remindSms && !smsSent && !smsQueued && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={smsLoading}
                      onClick={() => allowSms(row)}
                    >
                      {smsLoading && <Loader2 className="size-3.5 animate-spin" />}
                      اجازهٔ پیامک
                    </Button>
                  )}
                  <Button
                    variant={smsSent || smsQueued ? "secondary" : "default"}
                    size="sm"
                    disabled={
                      !reminderSmsEnabled ||
                      !row.remindSms ||
                      smsSent ||
                      smsQueued ||
                      smsLoading ||
                      !row.patientPhone
                    }
                    onClick={() => sendSms(row)}
                  >
                    {smsLoading && row.remindSms && <Loader2 className="size-3.5 animate-spin" />}
                    {smsSent
                      ? "ارسال شد"
                      : smsQueued
                        ? "در صف ماند"
                        : smsLoading && row.remindSms
                          ? "در حال ارسال…"
                          : "پیامک یادآوری"}
                  </Button>
                </div>
              </ListRow>
            )
          })}
        </ListCard>
      )}
    </section>
  )
}
