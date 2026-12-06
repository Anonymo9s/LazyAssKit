"use client"

// ریل همیشه‌بازِ «دریافت وجه» (طرح `8b`) — ستون سفید تمام‌قد ۳۶۰ پیکسل سمت چپ،
// نه کارت شناور: پد ۲۴، فاصلهٔ ۱۸، و بدون شعاع چون به لبهٔ قاب می‌چسبد.
import * as React from "react"

import { formatRial } from "@/components/money"
import { toLatinDigits } from "@/lib/digits"
import { formatJalali, formatJalaliDay, fromIsoDateOnly, tehranIsoDate, toIsoDateOnly } from "@/lib/date"
import { JalaliDatePicker } from "@/components/jalali-date-picker"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  PAYMENT_ENTRY_METHODS,
  PAYMENT_METHOD_LABEL,
  isDeferredMethod,
  type PaymentMethodKey,
  type VisitPayment,
  type VisitRow,
} from "@/lib/visit-types"
import { PaymentEditDialog, type PaymentPatch } from "./payment-edit-dialog"

type Method = PaymentMethodKey
/** New entry: no نقدی. Historical cash still renders via PAYMENT_METHOD_LABEL. */
const METHODS = PAYMENT_ENTRY_METHODS

export function CashRail({
  row,
  listEmpty,
  busy,
  canDiscount,
  canBackfill,
  /** ص5: منشی هم تاریخ واقعی پرداخت را می‌زند (toggle cashLateEntry) */
  canPickPaymentDate = false,
  /** LAZ-197: منشی فقط ویرایش مبلغ امروزِ باز (پرچم) */
  canSecretaryEditAmount = false,
  cashDay,
  moduleConnect = false,
  onSubmit,
  onEditPayment,
  onDeletePayment,
  onMoveVisit,
}: {
  row: VisitRow | null
  /** فهرست خالی است — «یکی را انتخاب کن» کاری است که انجام‌شدنی نیست */
  listEmpty: boolean
  busy: boolean
  /** تخفیف و استرداد فقط از دسترسی مدیریت (سرور هم همین را `403` می‌کند) */
  canDiscount: boolean
  /** مدیر روزِ واریز را عوض می‌کند — «واریزی جامانده» (۲۰۲۶-۱۰-۰۵) */
  canBackfill: boolean
  canPickPaymentDate?: boolean
  canSecretaryEditAmount?: boolean
  /** روزِ صندوقی که پرداخت در آن می‌نشیند، `YYYY-MM-DD` */
  cashDay: string
  /** ص6: method-required UI when module connect ON */
  moduleConnect?: boolean
  onSubmit: (input: {
    kind: "payment" | "discount" | "refund"
    method: Method | null
    amount: number
    dueDate?: string | null
    reference?: string | null
    cashDay?: string
  }) => Promise<boolean>
  /** مدیر ردیفِ صندوق را ویرایش (مبلغ، روش، روز) یا حذف می‌کند (۲۰۲۶-۱۰-۱۱) */
  onEditPayment: (paymentId: string, patch: PaymentPatch) => Promise<boolean>
  onDeletePayment: (paymentId: string) => Promise<boolean>
  /** مدیر نوبت را به روزِ دیگری می‌برد؛ ساعت همان می‌ماند */
  onMoveVisit: (day: string, movePayments: boolean) => Promise<boolean>
}) {
  const [amount, setAmount] = React.useState("")
  const [paidOn, setPaidOn] = React.useState(cashDay)
  // ص6: OFF = today's default method (pos); ON = no method until user picks (required)
  const [method, setMethod] = React.useState<Method | null>(moduleConnect ? null : "pos")
  /**
   * چک و نسیه پول را همان لحظه نمی‌آورند، پس سررسید می‌خواهند (تصمیم مالک
   * ۲۰۲۶-۰۸-۱۷). هم `zod` و هم قیدِ `DB` همین را می‌گویند، این‌جا فقط زودتر
   * جلوی ثبتِ ناقص گرفته می‌شود.
   */
  const [dueDate, setDueDate] = React.useState<Date | null>(null)
  const [reference, setReference] = React.useState("")
  const deferred = isDeferredMethod(method)
  const [editingPayment, setEditingPayment] = React.useState<VisitPayment | null>(null)
  // moduleConnect flips remount the rail via parent `key` — no effect sync needed

  const remaining = row?.totals.remaining ?? 0
  const value = Number(toLatinDigits(amount))
  const methodOk = !moduleConnect || method !== null
  const valid =
    Number.isInteger(value) &&
    value > 0 &&
    methodOk &&
    (!deferred || dueDate !== null)

  /** بعد از هر ثبت، فیلدهای مخصوصِ چک هم باید خالی شوند نه فقط مبلغ */
  const resetEntry = () => {
    setAmount("")
    setDueDate(null)
    setReference("")
    if (moduleConnect) setMethod(null)
  }

  /**
   * تخفیف روش ندارد پس سررسید هم نمی‌گیرد. استرداد می‌گیرد: چکِ برگشتی به
   * مراجع واقعاً پیش می‌آید و قیدِ `DB` بدون سررسید ردش می‌کند.
   */
  const deferredFields = (kind: "payment" | "discount" | "refund") =>
    kind !== "discount" && deferred
      ? { dueDate: dueDate ? toIsoDateOnly(dueDate) : null, reference: reference.trim() || null }
      : {}

  if (!row) {
    return (
      <aside className="w-full flex-none border-s bg-card p-6 md:w-[360px]">
        <p className="text-[12px] text-muted-foreground">
          {listEmpty
            ? "چیزی برای دریافت وجه در این فهرست نیست"
            : "یک نوبت از فهرست انتخاب کنید تا دریافت وجه باز شود"}
        </p>
      </aside>
    )
  }

  return (
    <aside
      data-payment-form="cash-rail"
      data-method-required={moduleConnect ? "true" : "false"}
      data-method-selected={method ?? "none"}
      data-submit-ready={valid ? "true" : "false"}
      className="flex w-full flex-none flex-col gap-[18px] overflow-y-auto border-s bg-card p-6 md:w-[360px]"
    >
      <div>
        <h2 className="font-heading text-[17px] font-medium">دریافت وجه</h2>
        <p className="mt-0.5 truncate text-[12px] text-muted-foreground">
          {row.patient?.name ?? "رزرو"} · {row.service.name}
        </p>
      </div>

      {/* بلوک کهربایی: باقی‌مانده بزرگ، و زیرش مبلغ کل — طرح هر دو عدد را
          همیشه روی صفحه می‌خواهد تا «چقدر مانده از چقدر» یک نگاه باشد */}
      <div className="rounded-2xl bg-status-booked-bg px-[17px] py-4 text-status-booked-fg">
        <div className="text-[11px]">باقی‌مانده</div>
        <div className="font-heading text-[30px] font-semibold tabular-nums">
          {formatRial(remaining)}
        </div>
        <div className="text-[11px]">از مبلغ کل {formatRial(row.totals.total)}</div>
      </div>

      <div>
        <label htmlFor="cash-amount" className="text-[12px] text-secondary-foreground">
          مبلغ دریافتی
        </label>
        {/* کادر و پسوند «ریال» بیرون `input` است تا عدد ۱۸ پیکسلی طرح بماند */}
        <div className="mt-1.5 flex h-[56px] items-center gap-2.5 rounded-xl border border-primary px-[15px]">
          <input
            id="cash-amount"
            dir="ltr"
            inputMode="numeric"
            placeholder="۰"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="min-w-0 flex-1 bg-transparent text-[18px] font-medium tabular-nums outline-none placeholder:text-muted-foreground"
          />
          <span className="flex-none text-[12px] text-muted-foreground">ریال</span>
        </div>
        <div className="mt-2 flex gap-2">
          {(
            [
              ["نصف", Math.floor(remaining / 2)],
              ["کل باقی‌مانده", remaining],
            ] as const
          ).map(([label, next]) => (
            <button
              key={label}
              type="button"
              onClick={() => setAmount(String(next))}
              className="h-[34px] flex-1 rounded-[9px] bg-muted text-[11.5px] text-secondary-foreground transition-colors hover:bg-surface-hover"
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <span className="text-[12px] text-secondary-foreground">
          روش پرداخت
          {moduleConnect ? (
            <span data-method-required-label="true" className="mr-1 text-status-canceled-fg">
              {" "}
              (الزامی)
            </span>
          ) : (
            <span data-method-required-label="false" className="mr-1 text-muted-foreground">
              {" "}
              (پیش‌فرض کارت‌خوان)
            </span>
          )}
        </span>
        <div className="mt-1.5 grid grid-cols-2 gap-2" role="group" aria-label="روش پرداخت">
          {METHODS.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMethod(m)}
              aria-pressed={method === m}
              data-method-option={m}
              className={`h-[44px] rounded-[11px] border text-[12.5px] transition-colors ${
                method === m
                  ? "border-primary bg-primary/7 font-medium text-accent-foreground"
                  : "text-secondary-foreground hover:bg-surface-hover"
              }`}
            >
              {PAYMENT_METHOD_LABEL[m]}
            </button>
          ))}
        </div>
        {moduleConnect && method === null ? (
          <p
            data-method-missing="true"
            role="alert"
            className="mt-1.5 text-[11.5px] text-status-canceled-fg"
          >
            برای ثبت پرداخت ابتدا روش را انتخاب کنید
          </p>
        ) : null}
      </div>

      {/* کادرِ چک و نسیه — فقط وقتی روشِ مؤجل انتخاب شود باز می‌شود */}
      {deferred && (
        <div className="flex flex-col gap-2.5 rounded-[12px] border border-dashed p-3">
          <div className="space-y-1.5">
            <Label htmlFor="cr-due">
              سررسید {method === "cheque" ? "چک" : "نسیه"}
            </Label>
            <JalaliDatePicker id="cr-due" value={dueDate} onChange={setDueDate} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cr-ref">
              {method === "cheque" ? "شماره چک" : "توضیح"}{" "}
              <span className="text-[11px] text-muted-foreground">(اختیاری)</span>
            </Label>
            <Input
              id="cr-ref"
              dir="ltr"
              className="text-right"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          </div>
          <p className="text-[11px] text-muted-foreground">
            این مبلغ همین حالا به عنوان دریافتی ثبت می‌شود ولی پولش سررسید دارد. بقیهٔ مبلغ
            را می‌توانید با روش دیگری جدا ثبت کنید.
          </p>
        </div>
      )}

      {/* مدیر: واریزی جامانده. ص5 (toggle): منشی هم تاریخ واقعی پرداخت را می‌زند. */}
      {canBackfill || canPickPaymentDate ? (
        <div className="space-y-1.5 rounded-[12px] border border-dashed p-3">
          <Label htmlFor="cr-paid-on">
            {canBackfill ? "تاریخ واریز (برای واریزی جامانده عقب ببرید)" : "تاریخ واقعی پرداخت"}
          </Label>
          <JalaliDatePicker
            id="cr-paid-on"
            value={fromIsoDateOnly(paidOn)}
            onChange={(d) => d && setPaidOn(toIsoDateOnly(d))}
          />
        </div>
      ) : (
        <p className="text-[11px] text-muted-foreground">ثبت در صندوق روز {formatJalaliDay(cashDay)}</p>
      )}

      <div className="flex flex-col gap-2.5">
        <button
          type="button"
          data-submit-payment="true"
          disabled={busy || !valid}
          onClick={async () => {
            if (!method) return
            // مبلغ فقط بعد از ثبتِ موفق پاک می‌شود (فاز ۴)؛ با خطا، عددِ تایپ‌شده می‌ماند
            const ok = await onSubmit({
              kind: "payment",
              method,
              amount: value,
              ...deferredFields("payment"),
              cashDay: canBackfill || canPickPaymentDate ? paidOn : cashDay,
            })
            if (ok) resetEntry()
          }}
          className="h-[47px] rounded-xl bg-primary text-[13.5px] font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          ثبت پرداخت
        </button>
        {canDiscount && (
          <div className="flex gap-2.5">
            <button
              type="button"
              disabled={busy || !valid}
              onClick={async () => {
                // مبلغ فقط بعد از ثبتِ موفق پاک می‌شود (فاز ۴)؛ با خطا، عددِ تایپ‌شده می‌ماند
                const ok = await onSubmit({ kind: "discount", method: null, amount: value })
                if (ok) resetEntry()
              }}
              className="h-[48px] flex-1 rounded-xl border text-[12.5px] text-secondary-foreground transition-colors hover:bg-surface-hover disabled:opacity-50"
            >
              ثبت تخفیف مدیر
            </button>
            {/* استرداد (v1.30): پولِ برگشتی/اصلاحِ پرداختِ اشتباه — با روشِ انتخابی */}
            <button
              type="button"
              data-submit-refund="true"
              disabled={busy || !valid}
              onClick={async () => {
                if (!method) return
                // مبلغ فقط بعد از ثبتِ موفق پاک می‌شود (فاز ۴)؛ با خطا، عددِ تایپ‌شده می‌ماند
                const ok = await onSubmit({
                  kind: "refund",
                  method,
                  amount: value,
                  ...deferredFields("refund"),
                })
                if (ok) resetEntry()
              }}
              className="h-[48px] flex-1 rounded-xl border border-status-canceled/40 text-[12.5px] text-status-canceled-fg transition-colors hover:bg-status-canceled/10 disabled:opacity-50"
            >
              استرداد
            </button>
          </div>
        )}
      </div>

      {row.payments.length > 0 && (
        <ul className="space-y-1 border-t pt-3 text-[11.5px] text-muted-foreground">
          {row.payments.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <span>
                {p.kind === "discount"
                  ? "تخفیف مدیر"
                  : p.kind === "refund"
                    ? `استرداد · ${PAYMENT_METHOD_LABEL[p.method ?? "cash"]}`
                    : PAYMENT_METHOD_LABEL[p.method ?? "cash"]}
                {/* بدون سررسید، ردیفِ چک از یک نقدی قابل تشخیص نیست */}
                {p.dueDate && (
                  <span className="ms-1.5">
                    سررسید {formatJalali(p.dueDate)}
                    {p.reference ? ` · ${p.reference}` : ""}
                  </span>
                )}
              </span>
              <span dir="ltr" className="tabular-nums">
                {p.kind === "refund" ? `${formatRial(p.amount)} −` : formatRial(p.amount)}
              </span>
              {canBackfill && <span className="w-full">روز صندوق: {formatJalali(p.createdAt)}</span>}
              {canBackfill && (
                <button
                  type="button"
                  onClick={() => setEditingPayment(p)}
                  aria-label={`ویرایش یا حذف ردیف ${formatRial(p.amount)}`}
                  className="h-8 rounded-[8px] border px-3 text-[12px] text-accent-foreground transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  ویرایش / حذف
                </button>
              )}
              {!canBackfill && canSecretaryEditAmount && p.kind === "payment" && (
                <button
                  type="button"
                  onClick={() => setEditingPayment(p)}
                  aria-label={`ویرایش مبلغ ردیف ${formatRial(p.amount)}`}
                  className="h-8 rounded-[8px] border px-3 text-[12px] text-accent-foreground transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  ویرایش مبلغ
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* جابه‌جاییِ تاریخِ نوبت (۲۰۲۶-۱۰-۱۰) — خدمت‌های ثبت‌شده هم با آن می‌روند */}
      {canBackfill && !row.walkInRecordId && (
        <div className="rounded-[12px] border border-dashed p-3 text-[11.5px] text-muted-foreground">
          <MoveDay
            label={`تاریخ نوبت: ${formatJalali(row.startsAt)}`}
            current={tehranIsoDate(new Date(row.startsAt))}
            busy={busy}
            onMove={onMoveVisit}
          />
        </div>
      )}

      {editingPayment && (
        <PaymentEditDialog
          key={editingPayment.id}
          payment={editingPayment}
          busy={busy}
          allowDelete={canBackfill}
          allowCashDay={canBackfill}
          onClose={() => setEditingPayment(null)}
          onSave={(patch) => onEditPayment(editingPayment.id, patch)}
          onDelete={() => onDeletePayment(editingPayment.id)}
        />
      )}

      <p className="text-[11px] text-muted-foreground">
        پیش‌پرداخت این نوبت {formatRial(row.prepaidAmount)} است و در باقی‌مانده حساب شده.
      </p>
    </aside>
  )
}

/** برچسبِ تاریخ با دکمهٔ «تغییر» که تقویم و تأیید را همان‌جا باز می‌کند */
function MoveDay({
  label,
  current,
  busy,
  onMove,
}: {
  label: string
  current: string
  busy: boolean
  onMove: (day: string, movePayments: boolean) => Promise<boolean>
}) {
  const [editing, setEditing] = React.useState(false)
  const [day, setDay] = React.useState(current)
  const [movePayments, setMovePayments] = React.useState(true)
  if (!editing)
    return (
      <span className="flex w-full items-center justify-between gap-2">
        <span>{label}</span>
        <button type="button" onClick={() => setEditing(true)} className="text-accent-foreground hover:underline">
          تغییر
        </button>
      </span>
    )
  return (
    <span className="flex w-full flex-col gap-2">
      <span className="flex w-full items-center gap-2">
        <span className="min-w-0 flex-1">
          <JalaliDatePicker value={fromIsoDateOnly(day)} onChange={(d) => d && setDay(toIsoDateOnly(d))} />
        </span>
        <button
          type="button"
          disabled={busy || day === current}
          onClick={async () => {
            if (await onMove(day, movePayments)) setEditing(false)
          }}
          className="h-9 rounded-[9px] bg-primary px-3 text-[12px] text-primary-foreground disabled:opacity-50"
        >
          ثبت
        </button>
        <button
          type="button"
          onClick={() => {
            setDay(current)
            setEditing(false)
          }}
          className="h-9 px-1 text-[12px] hover:underline"
        >
          انصراف
        </button>
      </span>
      {day !== current && (
        <label className="flex items-center gap-2 text-[12px]">
          <input type="checkbox" checked={movePayments} onChange={(e) => setMovePayments(e.target.checked)} />
          پرداخت‌های این نوبت هم به صندوق روز جدید برود
        </label>
      )}
    </span>
  )
}
