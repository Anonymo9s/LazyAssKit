"use client"

import * as React from "react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  SMS_TEMPLATE_KEYS,
  SMS_TEMPLATE_VAR_HINTS,
  type SmsTemplateKey,
} from "@/lib/sms-templates"

type Payload = {
  templates: Record<SmsTemplateKey, string>
  defaults: Record<SmsTemplateKey, string>
  labels: Record<SmsTemplateKey, string>
}

export function SmsTemplatesSettings() {
  const [data, setData] = React.useState<Payload | null>(null)
  const [form, setForm] = React.useState<Record<SmsTemplateKey, string> | null>(null)
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [attempt, setAttempt] = React.useState(0)

  React.useEffect(() => {
    let alive = true
    apiFetch<Payload>("/api/v1/sms/templates")
      .then((d) => {
        if (!alive) return
        setData(d)
        setForm(d.templates)
        setError(null)
      })
      .catch((e: Error) => {
        if (!alive) return
        setError(e.message)
        toast.error(e.message)
      })
    return () => {
      alive = false
    }
  }, [attempt])

  if (error && (!data || !form)) {
    return (
      <div role="alert" className="flex flex-col items-start gap-2">
        <p className="text-xs text-muted-foreground">قالب‌های پیامک بارگذاری نشد: {error}</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setError(null)
            setAttempt((n) => n + 1)
          }}
        >
          تلاش دوباره
        </Button>
      </div>
    )
  }

  if (!data || !form) {
    return <p className="text-xs text-muted-foreground">در حال خواندن قالب‌ها…</p>
  }

  async function save() {
    setSaving(true)
    try {
      const next = await apiFetch<Payload>("/api/v1/sms/templates", { method: "PUT", body: form })
      setData(next)
      setForm(next.templates)
      toast.success("قالب‌های پیامک ذخیره شد")
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-[12px] text-muted-foreground">
        خالی نگذارید؛ متن کوتاه بماند تا هزینهٔ قطعه بالا نرود. جای‌نگهدار هر
        قالب زیر همان ردیف آمده است.
      </p>
      {SMS_TEMPLATE_KEYS.map((key) => (
        <div key={key} className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={`tpl-${key}`}>{data.labels[key]}</Label>
            <button
              type="button"
              className="text-[11px] text-primary hover:underline"
              onClick={() => setForm({ ...form, [key]: data.defaults[key] })}
            >
              پیش‌فرض
            </button>
          </div>
          <p className="text-[11px] text-muted-foreground">
            جای‌نگهدارها:{" "}
            {SMS_TEMPLATE_VAR_HINTS[key].map((v) => `{${v}}`).join(" ")}
          </p>
          <Textarea
            id={`tpl-${key}`}
            rows={2}
            value={form[key]}
            onChange={(e) => setForm({ ...form, [key]: e.target.value })}
          />
        </div>
      ))}
      <Button type="button" onClick={save} disabled={saving}>
        {saving ? "در حال ذخیره…" : "ذخیرهٔ قالب‌ها"}
      </Button>
    </div>
  )
}
