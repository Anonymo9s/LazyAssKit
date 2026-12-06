"use client"

// خط‌های پیامک و قیمتشان (v1.50) + روشن/خاموش پیامک‌های عملیاتی.
//
// عمداً ذخیرهٔ **جدا** از بقیهٔ تنظیمات دارد: مسیرش `PUT /sms/lines` است نه
// `PATCH /tenant-settings`، چون پیش از نوشتن، شماره‌ها را با فهرست زندهٔ
// سرویس‌دهنده می‌سنجد. چپاندنش در همان فرم یعنی یک ذخیرهٔ کند و یک خطای
// شبکه‌ای که کلِ تنظیمات کلینیک را زمین می‌زند.
//
// فهرست خط از خودِ سرویس‌دهنده می‌آید؛ در دسترس نبود، ورودی متنی می‌ماند و
// ذخیره **بسته نمی‌شود** — قطعیِ یک سرویس بیرونی نباید تنظیمات را قفل کند.
import * as React from "react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { toLatinDigits, toPersianDigits } from "@/lib/digits"
import { AUTO_SMS_KINDS, AUTO_SMS_LABELS, type AutoSmsKind } from "@/lib/sms-auto"
import { instantSmsSettingKinds } from "@/lib/sms-kinds"

type Lines = {
  lines: string[] | null
  credit: number | null
  serviceLine: string
  marketingLine: string
  partPrice: Record<string, number>
  autoEnabled: Record<AutoSmsKind, boolean>
  instantEnabled: Record<AutoSmsKind, boolean>
}

function emptyKindFlags(): Record<AutoSmsKind, boolean> {
  return Object.fromEntries(AUTO_SMS_KINDS.map((k) => [k, false])) as Record<AutoSmsKind, boolean>
}

export function SmsSettings() {
  const [data, setData] = React.useState<Lines | null>(null)
  const [serviceLine, setServiceLine] = React.useState("")
  const [marketingLine, setMarketingLine] = React.useState("")
  const [prices, setPrices] = React.useState<Record<string, string>>({})
  const [autoEnabled, setAutoEnabled] = React.useState<Record<AutoSmsKind, boolean>>(emptyKindFlags)
  const [instantEnabled, setInstantEnabled] = React.useState<Record<AutoSmsKind, boolean>>(emptyKindFlags)
  const [saving, setSaving] = React.useState(false)
  const [phase, setPhase] = React.useState<"loading" | "error" | "ready">("loading")
  const [error, setError] = React.useState<string | null>(null)
  const [attempt, setAttempt] = React.useState(0)

  React.useEffect(() => {
    let alive = true
    apiFetch<Lines>("/api/v1/sms/lines")
      .then((l) => {
        if (!alive) return
        setData(l)
        setServiceLine(l.serviceLine)
        setMarketingLine(l.marketingLine)
        setPrices(Object.fromEntries(Object.entries(l.partPrice).map(([k, v]) => [k, String(v)])))
        setAutoEnabled({ ...emptyKindFlags(), ...l.autoEnabled })
        setInstantEnabled({ ...emptyKindFlags(), ...l.instantEnabled })
        setError(null)
        setPhase("ready")
      })
      .catch((e: Error) => {
        if (!alive) return
        setError(e.message)
        setPhase("error")
        toast.error(e.message)
      })
    return () => {
      alive = false
    }
  }, [attempt])

  // هر خطی که می‌شناسیم قیمت‌پذیر است، نه فقط دو تای نقش‌دار
  const knownLines = [...new Set([...(data?.lines ?? []), serviceLine, marketingLine].filter(Boolean))]

  async function save() {
    setSaving(true)
    try {
      const partPrice: Record<string, number> = {}
      for (const [line, raw] of Object.entries(prices)) {
        const value = toLatinDigits(raw).trim()
        // خالی یعنی «نمی‌دانم»، نه صفر — پس اصلاً فرستاده نمی‌شود
        if (value === "") continue
        const n = Number(value)
        if (!Number.isFinite(n) || n < 0) throw new Error(`قیمت خط ${line} نامعتبر است`)
        partPrice[line] = Math.round(n)
      }
      const result = await apiFetch<{ verified: boolean }>("/api/v1/sms/lines", {
        method: "PUT",
        body: { serviceLine, marketingLine, partPrice, autoEnabled, instantEnabled },
      })
      toast.success(
        result.verified
          ? "تنظیمات پیامک ذخیره شد"
          : "ذخیره شد — ولی فهرست خط‌ها از سرویس‌دهنده خوانده نشد و تأیید نشدند",
      )
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  if (phase === "error" && !data) {
    return (
      <div role="alert" className="space-y-2">
        <p className="text-xs text-destructive">{error ?? "تنظیمات پیامک خوانده نشد"}</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setPhase("loading")
            setAttempt((n) => n + 1)
          }}
        >
          تلاش دوباره
        </Button>
      </div>
    )
  }

  if (!data) {
    return (
      <p role="status" className="text-xs text-muted-foreground">
        در حال خواندن…
      </p>
    )
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <LinePicker
          id="service-line"
          label="خط خدماتی"
          hint="یادآوری نوبت و پیگیری از این خط می‌رود."
          value={serviceLine}
          onChange={setServiceLine}
          options={data.lines}
        />
        <LinePicker
          id="marketing-line"
          label="خط تبلیغاتی"
          hint="کمپین‌ها از این خط می‌روند."
          value={marketingLine}
          onChange={setMarketingLine}
          options={data.lines}
        />
      </div>

      <div className="space-y-2">
        <div>
          <Label>قیمت هر قطعه (ریال)</Label>
          <p className="mt-1 text-[12.5px] text-muted-foreground">
            بدون این، گزارش هزینه و تخمینِ پیش از ارسال محاسبه نمی‌شوند. خالی یعنی
            «نامعلوم»، نه رایگان.
          </p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {knownLines.map((line) => (
            <div key={line} className="flex items-center gap-2">
              <span className="w-32 shrink-0 text-xs">
                {toPersianDigits(line)}
                {line === marketingLine && " (تبلیغاتی)"}
                {line === serviceLine && " (خدماتی)"}
              </span>
              <Input
                dir="ltr"
                inputMode="numeric"
                placeholder="مثلاً 2190"
                value={prices[line] ?? ""}
                onChange={(e) => setPrices((p) => ({ ...p, [line]: e.target.value }))}
              />
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <div>
          <Label>پیامک‌های خودکار / عملیاتی</Label>
          <p className="mt-1 text-[12.5px] text-muted-foreground">
            پیش‌فرض همه خاموش‌اند. کمپین تبلیغاتی جداست و از این کلیدها اثر
            نمی‌گیرد. تا روشن نکنی، صف یا ارسال این نوع‌ها انجام نمی‌شود.
          </p>
        </div>
        <ul className="space-y-2 rounded-xl border bg-muted/30 p-3">
          {AUTO_SMS_KINDS.map((kind) => (
            <li key={kind} className="flex items-start gap-2">
              <input
                id={`auto-sms-${kind}`}
                type="checkbox"
                className="mt-1 size-4 accent-foreground"
                checked={autoEnabled[kind]}
                onChange={(e) => setAutoEnabled((prev) => ({ ...prev, [kind]: e.target.checked }))}
              />
              <Label htmlFor={`auto-sms-${kind}`} className="cursor-pointer font-normal leading-snug">
                {AUTO_SMS_LABELS[kind]}
              </Label>
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-2">
        <div>
          <Label>ارسال فوری (انتخاب نوع — پیش‌فرض خاموش)</Label>
          <p className="mt-1 text-[12.5px] text-muted-foreground">
            این کلیدها را برای نوع‌هایی که می‌خواهید بدون ماندن در صف تأیید
            بروند روشن کنید (هنوز مالک انتخاب نکرده ⇒ خاموش بمانند). دکمهٔ
            یادآوری تک‌نوبت از قبل فوری است. مسیر SSMSS برای همهٔ ارسال‌ها
            فوری شد (`onlysend=no`).
          </p>
        </div>
        <ul className="space-y-2 rounded-xl border bg-muted/30 p-3">
          {instantSmsSettingKinds().map((kind) => (
            <li key={`instant-${kind}`} className="flex items-start gap-2">
              <input
                id={`instant-sms-${kind}`}
                type="checkbox"
                className="mt-1 size-4 accent-foreground"
                checked={instantEnabled[kind]}
                onChange={(e) => setInstantEnabled((prev) => ({ ...prev, [kind]: e.target.checked }))}
              />
              <Label htmlFor={`instant-sms-${kind}`} className="cursor-pointer font-normal leading-snug">
                {AUTO_SMS_LABELS[kind]}
              </Label>
            </li>
          ))}
        </ul>
      </div>

      <div className="flex items-center gap-3">
        <Button onClick={save} disabled={saving || !serviceLine || !marketingLine}>
          {saving ? "در حال ذخیره…" : "ذخیرهٔ پیامک"}
        </Button>
        <span className="text-xs text-muted-foreground">
          اعتبار حساب:{" "}
          {data.credit === null ? "خوانده نشد" : toPersianDigits(String(data.credit))}
        </span>
      </div>

      {data.lines === null && (
        <p className="rounded-xl bg-muted/50 p-2.5 text-[12.5px] text-muted-foreground">
          فهرست خط‌ها از سرویس‌دهنده خوانده نشد. می‌توانی شماره را دستی بنویسی؛ ذخیره
          انجام می‌شود ولی تأیید نمی‌شود.
        </p>
      )}
    </div>
  )
}

function LinePicker({
  id,
  label,
  hint,
  value,
  onChange,
  options,
}: {
  id: string
  label: string
  hint: string
  value: string
  onChange: (v: string) => void
  options: string[] | null
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {options ? (
        <select
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-10 w-full rounded-xl border bg-background px-3 text-sm"
        >
          {!options.includes(value) && value && <option value={value}>{toPersianDigits(value)}</option>}
          {options.map((l) => (
            <option key={l} value={l}>
              {toPersianDigits(l)}
            </option>
          ))}
        </select>
      ) : (
        <Input id={id} dir="ltr" value={value} onChange={(e) => onChange(e.target.value)} />
      )}
      <p className="text-[12.5px] text-muted-foreground">{hint}</p>
    </div>
  )
}
