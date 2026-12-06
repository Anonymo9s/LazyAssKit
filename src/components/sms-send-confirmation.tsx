"use client"

import * as React from "react"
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
import { toPersianDigits } from "@/lib/digits"
import { sendQueuedResultCopy, staffFacingSmsError } from "@/lib/sms-policy"

type SmsPreview = {
  count: number
  parts: number
  estimatedRials: number | null
  unknownPriceCount: number
  queuedTotal: number
  dispatchAll?: boolean
  expiresAt: string
  confirmationToken: string
}

type DispatchTick = {
  waitMs: number
  sent: number
  failed: number
  deferred?: number
  done: boolean
  paused?: boolean
  reason?: string
  resumeAt?: string
  run: {
    id: string
    status: string
    total: number
    sent: number
    failed: number
    remainingQueued: number
    dryRun: boolean
    chunkSize: number
    perMinute: number
    resumeAt?: string | null
  }
}

type SmsSendConfirmationProps = {
  scope: "operational" | "campaign"
  campaignId?: string
  mode?: "queued" | "retry"
  ids?: string[]
  disabled?: boolean
  onSent: () => void
  label?: string
  children?: React.ReactNode
  /** کمپین: پس از یک تأیید، کل صف را تدریجی بفرست (Phase 2) */
  dispatchAll?: boolean
}

const rial = (value: number) => toPersianDigits(value.toLocaleString("en-US").replace(/,/g, "٬"))
const fa = (n: number) => toPersianDigits(String(n))

/** پیش‌نمایشِ توکن‌دار؛ شماره/متن کامل نشان نمی‌دهد. */
export function SmsSendConfirmation({
  scope,
  campaignId,
  mode = "queued",
  ids,
  disabled = false,
  onSent,
  label = "ارسال پیامک",
  children,
  dispatchAll = scope === "campaign" && mode === "queued",
}: SmsSendConfirmationProps) {
  const [open, setOpen] = React.useState(false)
  const [preview, setPreview] = React.useState<SmsPreview | null>(null)
  const [previewing, setPreviewing] = React.useState(false)
  const [sending, setSending] = React.useState(false)
  const [progress, setProgress] = React.useState<DispatchTick["run"] | null>(null)
  const [pauseNotice, setPauseNotice] = React.useState<string | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [now, setNow] = React.useState(() => Date.now())
  const previewingRef = React.useRef(false)
  const sendingRef = React.useRef(false)
  const abortRef = React.useRef(false)

  React.useEffect(() => {
    if (!preview) return
    const interval = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(interval)
  }, [preview])

  const expired = !preview || Date.parse(preview.expiresAt) <= now
  const previewRequest = React.useCallback(async () => {
    if (disabled || previewingRef.current) return
    if (scope === "campaign" && !campaignId) {
      setError("شناسهٔ کمپین برای آماده‌سازی ارسال در دسترس نیست.")
      setOpen(true)
      return
    }
    if (mode === "retry" && !ids?.length) {
      setError("برای ارسال دوباره، حداقل یک مورد را انتخاب کنید.")
      setOpen(true)
      return
    }

    previewingRef.current = true
    setPreviewing(true)
    setError(null)
    setProgress(null)
    setPauseNotice(null)
    try {
      const next = await apiFetch<SmsPreview>("/api/v1/sms/preview", {
        method: "POST",
        body: {
          scope,
          ...(scope === "campaign" ? { campaignId } : {}),
          mode,
          ...(mode === "retry" ? { ids } : {}),
          ...(dispatchAll && scope === "campaign" && mode === "queued" ? { dispatchAll: true } : {}),
        },
      })
      setPreview(next)
      setNow(Date.now())
      setOpen(true)
    } catch (cause) {
      const message = staffFacingSmsError((cause as Error).message)
      setError(message)
      toast.error(message)
      setOpen(true)
    } finally {
      previewingRef.current = false
      setPreviewing(false)
    }
  }, [campaignId, disabled, dispatchAll, ids, mode, scope])

  const close = () => {
    if (sending) return
    abortRef.current = true
    setOpen(false)
    setPreview(null)
    setProgress(null)
    setPauseNotice(null)
    setError(null)
  }

  const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms))

  const runThrottledDispatch = async (runId: string) => {
    abortRef.current = false
    for (;;) {
      if (abortRef.current) break
      const tick = await apiFetch<DispatchTick>(`/api/v1/sms/campaign-dispatch/${runId}/tick`, {
        method: "POST",
      })
      setProgress(tick.run)
      if (tick.paused) {
        // Overnight leftovers are closed next day — do not promise a morning retry for campaigns.
        const fallbackResume = "08:00"
        const hhmm = tick.resumeAt ?? tick.run.resumeAt ?? fallbackResume
        const notice =
          scope === "campaign"
            ? "ارسال به‌خاطر ساعت سکوت متوقف شد. پیام‌های مانده فردا خودبه‌خود لغو می‌شوند و ارسال نمی‌شوند."
            : tick.reason?.trim() ||
              `ارسال تا ساعت ${toPersianDigits(hhmm)} متوقف شد. پیام‌ها در صف مانده‌اند؛ صبح دوباره ارسال را بزنید.`
        setPauseNotice(notice)
        toast.message(notice)
        onSent()
        return
      }
      if (tick.done) {
        toast.success(
          `${fa(tick.run.sent)} ارسال شد · ${fa(tick.run.failed)} ناموفق` +
            (tick.run.dryRun ? " · حالت آزمایشی (بدون SMS واقعی)" : ""),
        )
        setOpen(false)
        setPreview(null)
        setProgress(null)
        setPauseNotice(null)
        onSent()
        return
      }
      if (tick.waitMs > 0) await sleep(tick.waitMs)
      else await sleep(50)
    }
  }

  const send = async () => {
    if (!preview || expired || sendingRef.current) return
    sendingRef.current = true
    setSending(true)
    setError(null)
    setPauseNotice(null)
    try {
      const result = await apiFetch<{
        sent: number
        failed: number
        deferred?: number
        reason?: string
        remaining: number
        dispatchRunId?: string
        dryRun?: boolean
        total?: number
      }>("/api/v1/sms/send-queued", {
        method: "POST",
        body: { confirmationToken: preview.confirmationToken },
      })

      if (result.dispatchRunId) {
        setProgress({
          id: result.dispatchRunId,
          status: "pending",
          total: result.total ?? preview.count,
          sent: 0,
          failed: 0,
          remainingQueued: result.remaining,
          dryRun: Boolean(result.dryRun),
          chunkSize: 100,
          perMinute: 300,
        })
        await runThrottledDispatch(result.dispatchRunId)
        return
      }

      const copy = sendQueuedResultCopy(result)
      if (copy.kind === "held") toast.message(copy.text)
      else toast.success(copy.text)
      setOpen(false)
      setPreview(null)
      setError(null)
      onSent()
    } catch (cause) {
      const message = staffFacingSmsError((cause as Error).message)
      setError(message)
      toast.error(message)
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  const busy = sending && !pauseNotice

  return (
    <>
      <Button type="button" disabled={disabled || previewing} onClick={previewRequest}>
        {previewing ? "در حال آماده‌سازی…" : children ?? label}
      </Button>
      <Dialog open={open} onOpenChange={(next) => !next && close()}>
        <DialogContent dir="rtl" className="sm:max-w-md" showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>تأیید ارسال پیامک</DialogTitle>
            <DialogDescription>
              {dispatchAll && scope === "campaign"
                ? "یک تأیید؛ سپس ارسال تدریجی کل صف با آهنگ محدود."
                : "ارسال فقط پس از تأیید شما انجام می‌شود."}
            </DialogDescription>
          </DialogHeader>

          {pauseNotice ? (
            <div className="space-y-3 text-sm">
              <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-5 text-amber-950 dark:text-amber-100">
                {pauseNotice}
              </p>
              {progress ? (
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl border bg-muted/30 p-3">
                  <dt className="text-muted-foreground">مانده در صف</dt>
                  <dd className="text-end font-medium">{fa(progress.remainingQueued)}</dd>
                  <dt className="text-muted-foreground">ارسال‌شده</dt>
                  <dd className="text-end font-medium">{fa(progress.sent)}</dd>
                </dl>
              ) : null}
            </div>
          ) : progress ? (
            <div className="space-y-3 text-sm">
              <p className="font-medium">در حال ارسال تدریجی…</p>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl border bg-muted/30 p-3">
                <dt className="text-muted-foreground">ارسال‌شده</dt>
                <dd className="text-end font-medium">{fa(progress.sent)}</dd>
                <dt className="text-muted-foreground">ناموفق</dt>
                <dd className="text-end font-medium">{fa(progress.failed)}</dd>
                <dt className="text-muted-foreground">مانده در صف</dt>
                <dd className="text-end font-medium">{fa(progress.remainingQueued)}</dd>
                <dt className="text-muted-foreground">کل</dt>
                <dd className="text-end font-medium">{fa(progress.total)}</dd>
              </dl>
              <div className="h-2 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-primary transition-all"
                  style={{
                    width: `${progress.total ? Math.min(100, ((progress.sent + progress.failed) / progress.total) * 100) : 0}%`,
                  }}
                />
              </div>
              {progress.dryRun ? (
                <p className="text-xs text-amber-800 dark:text-amber-100">حالت آزمایشی — SMS واقعی ارسال نمی‌شود.</p>
              ) : null}
            </div>
          ) : preview ? (
            <div className="grid gap-3 text-sm">
              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl border bg-muted/30 p-3">
                <dt className="text-muted-foreground">گیرندگان این تأیید</dt>
                <dd className="text-end font-medium">{toPersianDigits(String(preview.count))}</dd>
                <dt className="text-muted-foreground">بخش‌های پیامک</dt>
                <dd className="text-end font-medium">{toPersianDigits(String(preview.parts))}</dd>
                <dt className="text-muted-foreground">هزینهٔ برآوردی</dt>
                <dd className="text-end font-medium">
                  {preview.estimatedRials === null ? "نامشخص" : `${rial(preview.estimatedRials)} ریال`}
                </dd>
              </dl>
              <p className="text-xs leading-5 text-muted-foreground">
                {preview.dispatchAll
                  ? `کل ${toPersianDigits(String(preview.queuedTotal))} پیامِ صف پس از تأیید، تدریجی ارسال می‌شود.`
                  : `این نوبت ${toPersianDigits(String(preview.count))} پیام از مجموع ${toPersianDigits(String(preview.queuedTotal))} پیامِ صف را می‌فرستد.`}
                {preview.unknownPriceCount > 0
                  ? ` قیمت ${toPersianDigits(String(preview.unknownPriceCount))} بخش نامشخص است و صفر محسوب نمی‌شود.`
                  : ""}
              </p>
              {mode === "retry" ? (
                <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-5 text-amber-950 dark:text-amber-100">
                  ارسال قبلی ممکن است به گیرنده رسیده باشد؛ فقط پس از بررسی، ارسال دوباره را تأیید کنید.
                </p>
              ) : null}
              {preview.count === 0 ? <p className="text-xs text-muted-foreground">پیامی برای ارسال نیست.</p> : null}
              {expired ? <p className="text-xs text-destructive">پیش‌نمایش منقضی شده است؛ آن را تازه کنید.</p> : null}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{error ?? "پیش‌نمایش آماده نیست."}</p>
          )}

          {error && preview ? <p className="text-sm text-destructive">{error}</p> : null}

          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              {pauseNotice ? "بستن" : "انصراف"}
            </Button>
            {!progress && !pauseNotice ? (
              <Button type="button" disabled={!preview || expired || sending || preview.count === 0} onClick={() => void send()}>
                {sending ? "در حال شروع…" : "تأیید و ارسال"}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
