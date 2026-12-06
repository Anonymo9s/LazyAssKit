"use client"

import * as React from "react"
import Link from "next/link"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { storablePhone, toPersianDigits } from "@/lib/digits"
import { usePatientSearch } from "@/lib/use-patient-search"

type Lead = {
  id: string
  name: string
  phone: string | null
}

type PatientHit = {
  id: string
  name: string
  code: string
  phone: string | null
}

type ReceptionConvertDialogProps = {
  lead: Lead
  onClose: () => void
  onConverted: (patientId: string) => void
}

const CREATE_NEW = "create-new"

/**
 * تبدیلِ کنترل‌شدهٔ مراجعه‌کننده به پرونده؛ رزرو نوبت تنها بعد از callback والد
 * آغاز می‌شود تا لغو رزرو، پروندهٔ ساخته‌شده را حذف نکند.
 */
export function ReceptionConvertDialog({ lead, onClose, onConverted }: ReceptionConvertDialogProps) {
  const [query, setQuery] = React.useState(() => lead.phone ?? lead.name)
  const {
    rows: hits,
    total: hitsTotal,
    searching,
    error: searchError,
    hasMore: hitsHasMore,
    loadMore: loadMoreHits,
  } = usePatientSearch<PatientHit>(query)
  const [selection, setSelection] = React.useState<string | typeof CREATE_NEW | null>(null)
  const [pending, setPending] = React.useState(false)
  const [convertError, setConvertError] = React.useState<string | null>(null)
  const submitting = React.useRef(false)
  const searchedQuery = searching ? "" : query.trim()

  const normalizedLeadPhone = lead.phone ? storablePhone(lead.phone) : ""
  const exactPhoneMatch = normalizedLeadPhone
    ? hits.find((patient) => patient.phone && storablePhone(patient.phone) === normalizedLeadPhone) ?? null
    : null
  // تا پاسخِ جست‌وجوی فعلی نیامده، ساخت پرونده باز نیست: ممکن است همان شماره
  // دقیقاً پرونده داشته باشد و نباید به‌خاطر پاسخِ دیررس، پروندهٔ تکراری ساخته شود.
  const canCreateNew =
    query.trim().length > 0 &&
    searchedQuery === query.trim() &&
    !searching &&
    !searchError &&
    (!normalizedLeadPhone || !exactPhoneMatch)

  const convert = async () => {
    if (!selection || pending || submitting.current) return
    if (selection === CREATE_NEW ? !canCreateNew :
      searching || searchedQuery !== query.trim() || !hits.some((patient) => patient.id === selection)) return

    submitting.current = true
    setPending(true)
    setConvertError(null)
    try {
      const result = await apiFetch<{ patientId: string; alreadyConverted?: boolean }>(
        `/api/v1/leads/${lead.id}/convert`,
        {
          method: "POST",
          body: selection === CREATE_NEW ? {} : { patientId: selection },
        },
      )
      toast.success(result.alreadyConverted ? "پروندهٔ قبلی باز شد" : "پرونده ذخیره شد")
      onConverted(result.patientId)
    } catch (error) {
      const message = (error as Error).message
      setConvertError(message)
      toast.error(message)
    } finally {
      submitting.current = false
      setPending(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent dir="rtl" className="sm:max-w-lg" showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>پرونده و نوبت</DialogTitle>
          <DialogDescription>
            ابتدا پرونده ذخیره می‌شود؛ سپس می‌توانید نوبت ثبت کنید. لغو نوبت، پرونده را حذف نمی‌کند.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="rounded-xl border bg-muted/40 px-3 py-2.5 text-[12px]">
            <span className="font-medium">{lead.name}</span>
            {lead.phone ? (
              <span dir="ltr" className="ms-2 text-muted-foreground tabular-nums">
                {lead.phone}
              </span>
            ) : null}
          </div>

          <div className="grid gap-2">
            <Label htmlFor="reception-convert-patient">جست‌وجوی پروندهٔ موجود</Label>
            <Input
              id="reception-convert-patient"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setSelection(null)
              }}
              placeholder="نام، شماره یا کد پرونده"
              autoComplete="off"
              disabled={pending}
            />
          </div>

          {searching ? <p className="text-xs text-muted-foreground">در حال جست‌وجو…</p> : null}
          {searchError ? <p className="text-xs text-destructive">{searchError}</p> : null}

          {exactPhoneMatch ? (
            <p className="rounded-xl border border-status-booked-bg bg-status-booked-bg px-3 py-2.5 text-xs leading-5 text-status-booked-fg">
              این شماره از قبل پرونده دارد؛ برای ادامه همان پرونده را انتخاب و به آن وصل کنید.
            </p>
          ) : null}

          {hits.length > 0 ? (
            <div className="grid gap-1.5">
              <p className="text-xs text-muted-foreground">
                {toPersianDigits(String(hitsTotal))} نتیجه
              </p>
              <div className="grid gap-1.5" role="group" aria-label="پرونده‌های پیدا شده">
                {hits.map((patient) => (
                  <button
                    key={patient.id}
                    type="button"
                    aria-pressed={selection === patient.id}
                    disabled={pending || searching || searchedQuery !== query.trim()}
                    onClick={() => setSelection(patient.id)}
                    className={`grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 rounded-xl border px-3 py-2.5 text-start transition-colors hover:bg-muted disabled:opacity-50 ${
                      selection === patient.id ? "border-primary bg-primary/7" : "border-border"
                    }`}
                  >
                    <span className="min-w-0 truncate text-[12.5px] font-medium">{patient.name}</span>
                    <span dir="ltr" className="text-[11px] text-muted-foreground tabular-nums">
                      {patient.code}
                    </span>
                    {patient.phone ? (
                      <span dir="ltr" className="col-span-2 text-[11px] text-muted-foreground tabular-nums">
                        {patient.phone}
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
              {hitsHasMore ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="w-full"
                  onClick={loadMoreHits}
                  disabled={searching}
                >
                  نمایش بیشتر
                </Button>
              ) : null}
            </div>
          ) : null}

          {canCreateNew ? (
            <button
              type="button"
              aria-pressed={selection === CREATE_NEW}
              disabled={pending}
              onClick={() => setSelection(CREATE_NEW)}
              className={`w-full rounded-xl border border-dashed px-3 py-2.5 text-start text-[12.5px] transition-colors hover:bg-muted disabled:opacity-50 ${
                selection === CREATE_NEW ? "border-primary bg-primary/7 text-accent-foreground" : "border-input"
              }`}
            >
              پروندهٔ جدید بساز
            </button>
          ) : null}

          {convertError ? (
            <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-xs leading-5 text-destructive">
              {convertError} اگر اطلاعات بیشتری لازم است، پرونده را از <Link href="/patients">بیماران</Link> کامل کنید.
            </p>
          ) : null}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            انصراف
          </Button>
          <Button type="button" onClick={convert} disabled={!selection || pending}>
            {pending ? "در حال ذخیره…" : selection === CREATE_NEW ? "ساخت پرونده" : "وصل‌کردن پرونده"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

type ReceptionContactDialogProps = {
  lead: { id: string; name: string; phone: string | null }
  onClose: () => void
  onSaved: () => void
}

const CONTACT_OUTCOMES = ["پاسخ داد", "پاسخ نداد", "خاموش", "شماره اشتباه", "تماس مجدد"] as const

/** ثبت دستیِ نتیجهٔ تماس منشی؛ این کنترل هیچ تماس یا پیامکی برقرار نمی‌کند. */
export function ReceptionContactDialog({ lead, onClose, onSaved }: ReceptionContactDialogProps) {
  const [outcome, setOutcome] = React.useState<(typeof CONTACT_OUTCOMES)[number]>("پاسخ داد")
  const [note, setNote] = React.useState("")
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const saving = React.useRef(false)
  const maxNoteLength = 2_000 - `نتیجه: ${outcome} — `.length

  const chooseOutcome = (value: (typeof CONTACT_OUTCOMES)[number]) => {
    setOutcome(value)
    setNote((current) => current.slice(0, 2_000 - `نتیجه: ${value} — `.length))
  }

  const save = async () => {
    if (pending || saving.current) return
    saving.current = true
    setPending(true)
    setError(null)
    try {
      const trimmedNote = note.trim()
      await apiFetch(`/api/v1/leads/${lead.id}/events`, {
        method: "POST",
        body: { kind: "call", note: `نتیجه: ${outcome}${trimmedNote ? ` — ${trimmedNote}` : ""}` },
      })
      toast.success("نتیجهٔ تماس ثبت شد")
      onSaved()
      onClose()
    } catch (cause) {
      const message = (cause as Error).message
      setError(message)
      toast.error(message)
    } finally {
      saving.current = false
      setPending(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent dir="rtl" className="sm:max-w-md" showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>ثبت نتیجه تماس</DialogTitle>
          <DialogDescription>
            نتیجهٔ تماسی که انجام داده‌اید را ثبت کنید؛ این کار تماس یا پیامکی برقرار نمی‌کند.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <p className="rounded-xl border bg-muted/40 px-3 py-2 text-xs">
            {lead.name} <span dir="ltr" className="text-muted-foreground tabular-nums">{lead.phone}</span>
          </p>
          <div className="grid gap-2">
            <Label htmlFor="reception-contact-outcome">نتیجه</Label>
            <Select value={outcome} onValueChange={(value) => chooseOutcome(value as typeof outcome)} disabled={pending}>
              <SelectTrigger id="reception-contact-outcome" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CONTACT_OUTCOMES.map((value) => (
                  <SelectItem key={value} value={value}>{value}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="reception-contact-note">یادداشت (اختیاری)</Label>
            <Textarea
              id="reception-contact-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={maxNoteLength}
              placeholder="خلاصهٔ مکالمه یا زمان مناسب تماس بعدی"
              disabled={pending}
            />
          </div>
          {error ? <p className="rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p> : null}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>انصراف</Button>
          <Button type="button" onClick={save} disabled={pending}>
            {pending ? "در حال ثبت…" : "ثبت نتیجه تماس"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
