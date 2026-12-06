"use client"

// تاریخچهٔ یک قلم انبار (v1.33) — دفتر `stock_movements`: کِی، چقدر، از کجا،
// به چه قیمتی، توسط کی. مصرفِ خدمت این‌جا نیست؛ دفترش `consumable_usages` است.
import * as React from "react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { formatRial } from "@/components/money"
import { formatJalali } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import type { Item } from "./item-dialog"

type Movement = {
  id: string
  /** `usage` = مصرفِ خدمت، از `consumable_usages` (فاز ۵) */
  kind: "intake" | "adjust" | "correction" | "usage"
  qty: number
  unitPurchasePrice: number | null
  supplier: string | null
  note: string | null
  lotCode: string | null
  expiresAt: string | null
  createdByName: string | null
  createdAt: string
}

const KIND_LABELS: Record<Movement["kind"], string> = {
  intake: "ورود کالا",
  adjust: "تعدیل",
  correction: "اصلاح موجودی",
  usage: "مصرف خدمت",
}

export function MovementsDialog({
  item,
  onOpenChange,
}: {
  item: Item | null
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={!!item} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>تاریخچهٔ انبار — {item?.name}</DialogTitle>
        </DialogHeader>
        {/* کلیدِ قلم یعنی با هر قلمِ تازه بدنه از نو ساخته می‌شود: صفرکردنِ
            دستیِ `rows` داخل `effect` لازم نیست (و `lint` هم اجازه نمی‌داد) */}
        {item && <MovementsBody key={item.id} item={item} />}
      </DialogContent>
    </Dialog>
  )
}

function MovementsBody({ item }: { item: Item }) {
  // `null` یعنی هنوز در راه است — با «تاریخچه خالی است» فرق دارد
  const [rows, setRows] = React.useState<Movement[] | null>(null)
  const [loadError, setLoadError] = React.useState<string | null>(null)

  const load = React.useCallback(() => {
    apiFetch<Movement[]>(`/api/v1/consumables/${item.id}/movements`)
      .then((r) => {
        setRows(r)
        setLoadError(null)
      })
      .catch((e: Error) => {
        toast.error(e.message)
        setLoadError(e.message)
        setRows([])
      })
  }, [item.id])

  React.useEffect(() => {
    let dropped = false
    apiFetch<Movement[]>(`/api/v1/consumables/${item.id}/movements`)
      .then((r) => {
        if (!dropped) {
          setRows(r)
          setLoadError(null)
        }
      })
      .catch((e: Error) => {
        if (dropped) return
        toast.error(e.message)
        setLoadError(e.message)
        setRows([])
      })
    return () => {
      dropped = true
    }
  }, [item.id])

  return (
    <>
      {rows === null && !loadError ? (
          <p className="py-8 text-center text-[12px] text-muted-foreground">در حال دریافت…</p>
        ) : loadError ? (
          <div role="alert" className="flex flex-col items-center gap-3 py-8 text-center">
            <p className="text-[13px] font-medium">تاریخچه بارگذاری نشد</p>
            <p className="max-w-sm text-[12px] text-muted-foreground">{loadError}</p>
            <button
              type="button"
              onClick={() => {
                setLoadError(null)
                setRows(null)
                load()
              }}
              className="h-[36px] rounded-[10px] border border-primary px-3 text-[12px] font-medium text-accent-foreground hover:bg-accent"
            >
              تلاش دوباره
            </button>
          </div>
        ) : rows !== null && rows.length === 0 ? (
          <p className="py-8 text-center text-[12px] text-muted-foreground">
            برای این قلم هنوز حرکتی ثبت نشده است
          </p>
        ) : (
          <div className="max-h-[55vh] overflow-y-auto rounded-xl border">
            <div className="flex gap-[10px] border-b bg-muted/50 px-[14px] py-[10px] text-[10.5px] text-muted-foreground">
              <div className="w-[74px] flex-none">تاریخ</div>
              <div className="w-[86px] flex-none">نوع</div>
              <div className="w-[70px] flex-none">مقدار</div>
              <div className="min-w-0 flex-1">تأمین‌کننده / توضیح</div>
              <div className="w-[92px] flex-none">قیمت خرید</div>
            </div>
            {(rows ?? []).map((m) => (
              <div
                key={m.id}
                className="flex gap-[10px] border-b px-[14px] py-[11px] text-[11.5px] last:border-b-0"
              >
                <div className="w-[74px] flex-none text-muted-foreground">
                  {formatJalali(m.createdAt)}
                </div>
                <div className="w-[86px] flex-none">{KIND_LABELS[m.kind] ?? m.kind}</div>
                <div className="w-[70px] flex-none font-medium">
                  {/* علامت جدا از عدد تا در سطر راست‌به‌چپ جابه‌جا نشود */}
                  <span dir="ltr">
                    {m.qty > 0 ? "+" : "−"}
                    {toPersianDigits(String(Math.abs(m.qty)))}
                  </span>{" "}
                  {item?.unit}
                </div>
                <div className="min-w-0 flex-1 truncate">
                  {m.kind === "intake" && (m.lotCode || m.expiresAt) && (
                    <div className="text-[10px] text-muted-foreground">
                      {[m.lotCode, m.expiresAt ? formatJalali(m.expiresAt) : null].filter(Boolean).join(" · ")}
                    </div>
                  )}
                  {m.note ? toPersianDigits(m.note) : (m.supplier ?? "—")}
                  {m.createdByName && (
                    <div className="mt-[2px] truncate text-[10px] text-muted-foreground">
                      {m.createdByName}
                    </div>
                  )}
                </div>
                <div className="w-[92px] flex-none text-muted-foreground">
                  {m.unitPurchasePrice !== null ? formatRial(m.unitPurchasePrice) : "—"}
                </div>
              </div>
            ))}
          </div>
        )}
    </>
  )
}
