import type { MetadataRoute } from "next";

/**
 * `manifest` نصب روی صفحهٔ اصلی موبایل را ممکن می‌کند. عمداً **بدون
 * `service worker`** است: این سامانه دادهٔ مالی و پروندهٔ بیمار نشان می‌دهد و
 * `cache` آفلاین یعنی احتمال نمایش عدد کهنه. برای «نصب» چیزی جز همین فایل و
 * آیکون‌ها لازم نیست.
 *
 * رنگ‌ها هم‌رنگ `viewport.themeColor` حالت روشن در `layout.tsx` است
 * (تم پیش‌فرض برنامه `light` است و `enableSystem` خاموش).
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "ویشنو — سیستم مدیریت کلینیک",
    short_name: "ویشنو",
    description: "سیستم مدیریت کلینیک ویشنو",
    // `/` پس از ورود به `/login` هدایت می‌شود، پس نقطهٔ شروع درست همین است
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    dir: "rtl",
    lang: "fa",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      // بدون این، اندروید آیکون را داخل دایرهٔ سفید می‌گذارد
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
