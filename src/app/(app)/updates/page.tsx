// به‌روزرسانی‌ها — فهرست ایستا برای همهٔ نقش‌ها؛ بدون پایگاه‌داده.
import { PageHeader } from "@/components/design-bits"
import { UPDATES } from "@/lib/updates"

export default function UpdatesPage() {
  return (
    <div className="flex flex-col">
      <PageHeader title="به‌روزرسانی‌ها" />
      <div className="flex flex-col gap-4 px-[26px] py-5">
        {UPDATES.map((entry) => (
          <section key={`${entry.dateJalali}-${entry.title}`} className="rounded-xl bg-card p-4 ring-1 ring-foreground/10">
            <header className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-heading text-[15px] font-medium">{entry.title}</h2>
              <span className="text-[12.5px] text-muted-foreground">{entry.dateJalali}</span>
            </header>
            <ul className="mt-3 list-disc space-y-1.5 ps-5 text-[13.5px] leading-relaxed">
              {entry.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  )
}
