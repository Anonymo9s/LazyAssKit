"use client"

import * as React from "react"
import { formatRial } from "@/components/money"
import { closeBucketVariance, needsCloseVarianceReason } from "@/lib/cash-daily-close"
import { formatJalaliDay } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"

type LateAfterCloseRow = {
  day: string
  total: number
  byMethod: { pos: number; cash: number; transfer: number; cheque: number; credit: number }
}

type Props = {
  open: boolean
  dayLabel: string
  posExpected: number
  transferExpected: number
  unassigned: number
  lateAfterClose?: LateAfterCloseRow[]
  busy: boolean
  onCancel: () => void
  onConfirm: (input: {
    posEntered: number
    transferEntered: number
    varianceReason: string | null
    lateAfterCloseNote: string | null
  }) => void
}

/** ص4: secretary enters POS slip + transfer before close. ص5: optional late-after-close summary. */
export function CashCloseDialog(props: Props) {
  if (!props.open) return null
  // Remount when opened with fresh expected values — avoids setState-in-effect
  return <CashCloseDialogForm key={`${props.posExpected}-${props.transferExpected}-${props.dayLabel}`} {...props} />
}

function CashCloseDialogForm({
  dayLabel,
  posExpected,
  transferExpected,
  unassigned,
  lateAfterClose = [],
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const [posEntered, setPosEntered] = React.useState(String(posExpected))
  const [transferEntered, setTransferEntered] = React.useState(String(transferExpected))
  const [reason, setReason] = React.useState("")
  const [lateNote, setLateNote] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)

  const posN = Number(posEntered)
  const transferN = Number(transferEntered)
  const posVar = Number.isFinite(posN) ? closeBucketVariance(posExpected, posN) : 0
  const transferVar = Number.isFinite(transferN) ? closeBucketVariance(transferExpected, transferN) : 0
  const needReason = needsCloseVarianceReason(posVar, transferVar)

  function submit() {
    if (!Number.isFinite(posN) || !Number.isFinite(transferN)) {
      setError("رقم‌ها نامعتبرند")
      return
    }
    if (needReason && !reason.trim()) {
      setError("دلیل اختلاف الزامی است")
      return
    }
    setError(null)
    onConfirm({
      posEntered: posN,
      transferEntered: transferN,
      varianceReason: reason.trim() || null,
      lateAfterCloseNote: lateNote.trim() || null,
    })
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cash-close-title"
    >
      <div className="w-full max-w-md rounded-[14px] bg-background p-4 shadow-lg">
        <h2 id="cash-close-title" className="text-[15px] font-semibold">
          بستن صندوق · {dayLabel}
        </h2>
        <p className="mt-1 text-[12px] text-muted-foreground">
          رقم برگهٔ کارت‌خوان و کارت‌به‌کارت را وارد کنید. اختلاف بدون سقف ذخیره می‌شود.
        </p>

        <div className="mt-4 space-y-3">
          <label className="block text-[12.5px]">
            <span className="text-muted-foreground">
              برگهٔ کارت‌خوان (سیستم: {formatRial(posExpected)})
            </span>
            <input
              type="number"
              inputMode="numeric"
              value={posEntered}
              onChange={(e) => setPosEntered(e.target.value)}
              className="mt-1 h-[40px] w-full rounded-[10px] border border-border bg-muted px-3 text-[13px]"
            />
            <span className="mt-0.5 block text-[11px] text-muted-foreground">
              اختلاف: {formatRial(posVar)}
            </span>
          </label>

          <label className="block text-[12.5px]">
            <span className="text-muted-foreground">
              کارت‌به‌کارت (سیستم: {formatRial(transferExpected)})
            </span>
            <input
              type="number"
              inputMode="numeric"
              value={transferEntered}
              onChange={(e) => setTransferEntered(e.target.value)}
              className="mt-1 h-[40px] w-full rounded-[10px] border border-border bg-muted px-3 text-[13px]"
            />
            <span className="mt-0.5 block text-[11px] text-muted-foreground">
              اختلاف: {formatRial(transferVar)}
            </span>
          </label>

          {unassigned > 0 && (
            <p className="rounded-[10px] bg-muted px-3 py-2 text-[12px] text-secondary-foreground">
              بدون روش (از مقایسه خارج): {formatRial(unassigned)}
            </p>
          )}

          {lateAfterClose.length > 0 && (
            <div className="rounded-[10px] border border-dashed px-3 py-2 text-[12px]">
              <p className="font-medium text-secondary-foreground">ثبت دیرهنگام پس از بستن روزهای قبل</p>
              <ul className="mt-1 space-y-0.5 text-muted-foreground">
                {lateAfterClose.map((row) => (
                  <li key={row.day}>
                    {formatJalaliDay(row.day)}: {formatRial(row.total)}
                  </li>
                ))}
              </ul>
              <label className="mt-2 block text-[12.5px]">
                <span className="text-muted-foreground">یادداشت (اختیاری)</span>
                <input
                  type="text"
                  value={lateNote}
                  onChange={(e) => setLateNote(e.target.value)}
                  maxLength={2000}
                  className="mt-1 h-[40px] w-full rounded-[10px] border border-border bg-muted px-3 text-[13px]"
                  placeholder="اختیاری"
                />
              </label>
            </div>
          )}

          {needReason && (
            <label className="block text-[12.5px]">
              <span className="text-muted-foreground">دلیل اختلاف</span>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={2000}
                className="mt-1 h-[40px] w-full rounded-[10px] border border-border bg-muted px-3 text-[13px]"
                placeholder="کوتاه بنویسید"
              />
            </label>
          )}

          {error && <p className="text-[12px] text-destructive">{error}</p>}
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="h-[40px] rounded-[10px] bg-muted px-4 text-[12.5px] disabled:opacity-40"
          >
            انصراف
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={busy}
            className="h-[40px] rounded-[10px] bg-primary px-4 text-[12.5px] font-medium text-primary-foreground disabled:opacity-40"
          >
            {busy ? toPersianDigits("…") : "بستن صندوق"}
          </button>
        </div>
      </div>
    </div>
  )
}
