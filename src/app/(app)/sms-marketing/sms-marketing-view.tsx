"use client"

/**
 * SMS Marketing — صفحهٔ مستقل.
 * بخش‌ها: ارسال، مخاطبین، گزارش (+تحلیل)، پاسخ‌ها/CTA
 */
import * as React from "react"

import { ContactsPanel } from "../campaigns/contacts-panel"
import { CostPanel } from "../campaigns/cost-panel"
import { RepliesPanel } from "../campaigns/replies-panel"
import { VisionPanel } from "../campaigns/vision-panel"
import { SmsMarketingWizard } from "../marketing/sms-marketing-wizard"

const SECTIONS = [
  {
    key: "send",
    label: "ارسال",
    hint: "دو مرحله: کمپین و مخاطب → متن و قیمت",
  },
  {
    key: "contacts",
    label: "مخاطبین",
    hint: "دسته‌بندی بانک شماره و واردات",
  },
  {
    key: "report",
    label: "گزارش و تحلیل",
    hint: "هزینه و تحلیل هر کمپین",
  },
  {
    key: "replies",
    label: "پاسخ‌ها",
    hint: "فیلتر کمپین و کد، خروجی اکسل",
  },
] as const

type Section = (typeof SECTIONS)[number]["key"]

export function SmsMarketingView() {
  const [section, setSection] = React.useState<Section>("send")

  return (
    <div className="flex flex-col">
      <header className="border-b bg-card px-[26px] py-[22px]">
        <h1 className="font-heading text-[25px] font-medium">پیامک تبلیغاتی</h1>
        <p className="mt-1 max-w-2xl text-[12.5px] text-muted-foreground">
          ارسال کنترل‌شده، بانک مخاطب، گزارش هزینه و پاسخ‌ها — جدا از داشبورد بازاریابی.
        </p>
      </header>

      <div className="flex flex-col gap-5 px-[26px] py-5">
        <nav className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="بخش‌های SMS Marketing">
          {SECTIONS.map((s) => {
            const active = section === s.key
            return (
              <button
                key={s.key}
                type="button"
                onClick={() => setSection(s.key)}
                className={[
                  "rounded-2xl border px-4 py-4 text-start transition max-md:min-h-[72px]",
                  active
                    ? "border-primary bg-primary text-primary-foreground shadow-sm"
                    : "bg-card hover:bg-muted/60",
                ].join(" ")}
              >
                <div className={`text-[15px] font-medium ${active ? "" : "text-foreground"}`}>{s.label}</div>
                <div
                  className={`mt-1 text-[12px] leading-relaxed ${active ? "text-primary-foreground/85" : "text-muted-foreground"}`}
                >
                  {s.hint}
                </div>
              </button>
            )
          })}
        </nav>

        {section === "send" && <SmsMarketingWizard />}
        {section === "contacts" && <ContactsPanel />}
        {section === "report" && (
          <div className="space-y-8">
            <div className="space-y-3">
              <h2 className="text-[14px] font-medium">هزینه و آمار پیامک</h2>
              <CostPanel />
            </div>
            <div className="space-y-3">
              <h2 className="text-[14px] font-medium">تحلیل کمپین · Vision و Keeper</h2>
              <VisionPanel />
            </div>
          </div>
        )}
        {section === "replies" && <RepliesPanel />}
      </div>
    </div>
  )
}
