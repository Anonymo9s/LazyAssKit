"use client"

// آتش‌گرفتن حالت `Baryon` — یک‌بار هنگام روشن‌شدن، و شعلهٔ ماندگار تا وقتی فعال است.
//
// انیمیشن‌ها در `globals.css` تعریف شده‌اند و فقط `opacity`/`transform`/`filter`
// را تکان می‌دهند. این کامپوننت فقط زمان‌بندی و مونتاژ را انجام می‌دهد.
import * as React from "react"

/** رویدادی که کلید `Baryon` می‌فرستد — بدون آن باید تم را در `effect` رصد می‌کردیم */
export const BARYON_IGNITE_EVENT = "baryon:ignite"

/** کندتر از یک «فلش» — مالک خواست دیده شود که کارت‌ها یکی‌یکی آتش می‌گیرند */
const IGNITE_MS = 3200

// مکان و تأخیر زغال‌ها ثابت است: `Math.random` هنگام رندر ناخالص است (قاعدهٔ purity)
const EMBERS = [3, 8, 14, 19, 25, 31, 37, 42, 48, 53, 59, 64, 70, 76, 81, 87, 92, 97]

export function BaryonFire() {
  const [igniting, setIgniting] = React.useState(false)

  React.useEffect(() => {
    const onIgnite = () => {
      // `setState` در شنوندهٔ رویداد مجاز است — برخلاف بدنهٔ `effect`
      setIgniting(true)
      window.setTimeout(() => setIgniting(false), IGNITE_MS)
    }
    window.addEventListener(BARYON_IGNITE_EVENT, onIgnite)
    return () => window.removeEventListener(BARYON_IGNITE_EVENT, onIgnite)
  }, [])

  // موج «آتش‌گرفتن» روی کارت‌ها با یک کلاس روی ریشه اجرا می‌شود، نه با دست‌کاری
  // تک‌تک المان‌ها — `CSS` خودش انتخابشان می‌کند
  React.useEffect(() => {
    const root = document.documentElement
    if (igniting) root.classList.add("baryon-igniting")
    else root.classList.remove("baryon-igniting")
    return () => root.classList.remove("baryon-igniting")
  }, [igniting])

  // شعلهٔ ماندگار عمداً همیشه در `DOM` است و `CSS` (کلاس `.baryon` روی ریشه)
  // نشانش می‌دهد. اگر به `theme` گره می‌خورد، اولین رندر کلاینت با سرور فرق
  // می‌کرد و هیدراسیون می‌شکست — `next-themes` تم را فقط سمت کلاینت می‌داند.
  return (
    <div className="pointer-events-none fixed inset-0 z-[60] overflow-hidden" aria-hidden>
      {igniting && (
        <>
          {/* نوار شعله فقط پای صفحه — «پردهٔ قرمز تمام‌صفحه» مصنوعی بود و حذف شد */}
          <div className="baryon-ignite-sweep absolute inset-x-0 bottom-0 h-56 bg-[linear-gradient(to_top,rgba(255,59,31,.6),rgba(255,107,44,.22)_45%,transparent)]" />
          {EMBERS.map((left, i) => (
            <span
              key={left}
              className="baryon-ember absolute bottom-0 size-1.5 rounded-full bg-[#ffb07a]"
              style={{ left: `${left}%`, animationDelay: `${(i % 9) * 220}ms` }}
            />
          ))}
        </>
      )}

      {/* شعلهٔ ماندگار: دو لایه با ریتم متفاوت تا حرکتش مکانیکی به نظر نرسد */}
      <div className="baryon-flame absolute inset-x-0 bottom-0 h-28 origin-bottom bg-[linear-gradient(to_top,rgba(255,59,31,.38),rgba(255,107,44,.13)_45%,transparent)]" />
      <div
        className="baryon-flame absolute inset-x-0 bottom-0 h-16 origin-bottom bg-[linear-gradient(to_top,rgba(255,176,122,.3),transparent)]"
        style={{ animationDelay: "900ms", animationDuration: "4.8s" }}
      />
    </div>
  )
}
