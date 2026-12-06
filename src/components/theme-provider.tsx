"use client"

import { ThemeProvider as NextThemes } from "next-themes"

/**
 * تم‌ها با کلاس روی `<html>` — همان چیزی که `globals.css` انتظار دارد.
 * `baryon` تم سوم است، نه یک کلید جدا: با همان مکانیزم ذخیره و بدون پرش اولیه
 * اعمال می‌شود و لازم نیست دستی در `localStorage` نگه داشته شود.
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemes
      attribute="class"
      defaultTheme="light"
      // `enableSystem` عمداً خاموش است: با ویندوزِ تیره، حالتِ «روشن» هم تیره
      // درمی‌آمد و کاربر دو تم تیره می‌دید. تم فقط با کلید خود برنامه عوض می‌شود.
      enableSystem={false}
      disableTransitionOnChange
      themes={["light", "dark", "baryon"]}
      // کلید ذخیره‌سازی عمداً تازه است: مرورگرهایی که از نسخهٔ قبل مقدار `system`
      // یا `dark` را نگه داشته بودند با آن روی تم تیره گیر می‌کردند
      storageKey="vishnu-theme"
    >
      {children}
    </NextThemes>
  )
}
