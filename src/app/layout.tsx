import type { Metadata, Viewport } from "next";
import { Vazirmatn } from "next/font/google";
import { DirectionProvider } from "@/components/ui/direction";
import { ThemeProvider } from "@/components/theme-provider";
import "./globals.css";

const vazirmatn = Vazirmatn({
  subsets: ["arabic"],
  variable: "--font-sans",
});

export const metadata: Metadata = {
  title: "ویشنو",
  description: "سیستم مدیریت کلینیک",
  /**
   * `iOS` از `manifest` چیزی نمی‌خواند. بدون این بلوک، حتی آیکونِ نصب‌شده روی
   * صفحهٔ اصلی هم `Safari` را با نوار آدرس باز می‌کند.
   *
   * `statusBarStyle` عمداً `default` است نه `black-translucent`: با
   * `black-translucent` محتوا زیر نوار وضعیت می‌رود و در این برنامه فقط
   * `safe-area-inset-bottom` جبران شده، نه بالا — سرصفحه روی ساعت می‌افتاد.
   */
  appleWebApp: {
    capable: true,
    title: "ویشنو",
    statusBarStyle: "default",
  },
};

/**
 * `Next.js` خودش `width=device-width, initial-scale=1` را تزریق می‌کند، پس
 * چیدمان موبایل بدون این هم می‌آمد. دلیل نوشتنش **`viewportFit`** است:
 * بدون `cover`، مقدار `env(safe-area-inset-bottom)` روی آیفون همیشه صفر
 * می‌ماند و تب‌بار و شیت‌ها زیر نوار خانه می‌روند — همان `padding`هایی که
 * برای ناحیهٔ امن گذاشته شده بی‌اثر می‌شد.
 *
 * `themeColor` رنگ نوار بالای مرورگر موبایل است، هم‌رنگ زمینهٔ هر تم.
 */
export const viewport: Viewport = {
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#1b1c22" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="fa"
      dir="rtl"
      className={`${vazirmatn.variable} h-full antialiased`}
      // next-themes پیش از هیدراسیون کلاس تم را می‌گذارد — بدون این، هشدار عدم تطابق می‌دهد
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col font-sans">
        <ThemeProvider>
          <DirectionProvider direction="rtl">{children}</DirectionProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
