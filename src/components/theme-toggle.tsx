"use client"

import { Moon, Sun } from "lucide-react"
import { useTheme } from "next-themes"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"

/**
 * آیکون‌ها با `CSS` جابه‌جا می‌شوند نه با `state` — تم واقعی در اولین رندر سرور
 * معلوم نیست و نگه‌داشتنش در `state` هم عدم تطابق هیدراسیون می‌سازد هم قاعدهٔ
 * «`setState` داخل `effect` ممنوع» را می‌شکند.
 */
export function ThemeToggle() {
  const { theme, setTheme } = useTheme()

  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label="تغییر تم روشن و تیره"
      // در حالت `Baryon` تم قفل است: خاموش‌کردنش کار کلید خودش است، وگرنه
      // کاربر نصفه‌نیمه از حالت فرمان بیرون می‌آمد بی‌آنکه بداند
      onClick={() => {
        // کلید جداگانهٔ Baryon دیگر در منو نیست؛ گیرکردن روی آن تم را از همین‌جا باز می‌کنیم
        if (theme === "baryon") {
          setTheme("dark")
          toast.message("حالت Baryon خاموش شد")
          return
        }
        setTheme(theme === "light" ? "dark" : "light")
      }}
    >
      <Moon className="size-4 dark:hidden" />
      <Sun className="hidden size-4 dark:block" />
    </Button>
  )
}
