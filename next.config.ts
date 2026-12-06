import type { NextConfig } from "next";

// CSP عمداً script-src/style-src ندارد — اسکریپت‌های inline خود Next می‌شکنند؛
// این هدرها لایه دوم دفاع‌اند (clickjacking، sniff، نشت referrer)
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
  },
  ...(process.env.NODE_ENV === "production"
    ? [
        {
          key: "Strict-Transport-Security",
          value: "max-age=63072000; includeSubDomains",
        },
      ]
    : []),
];

const nextConfig: NextConfig = {
  // پلتفرم میزبانی runtime روی `.next/standalone` سوار می‌شود.
  output: "standalone",
  // `next build` و `next dev` هر دو در `.next` می‌نویسند. اجرای build وقتی dev
  // بالاست، chunkهای dev را زیر پایش پاک می‌کند: صفحه رندر می‌شود ولی هیدراسیون
  // نمی‌شود و فرم ورود به `GET` بومی برمی‌گردد — رمز داخل نوار نشانی.
  // `npm run build:check` با این متغیر در پوشهٔ جدا build می‌کند.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // `next dev` دارایی‌های حالت توسعه را فقط به همان میزبانی می‌دهد که با آن بالا
  // آمده (`localhost`) و بقیه را `403` می‌کند. باز کردن برنامه با `127.0.0.1`
  // یعنی چند chunk کلاینت `403` می‌گیرند، هیدراسیون انجام نمی‌شود و فرم ورود
  // هیچ کاری نمی‌کند. این فقط حالت توسعه است و روی انتشار اثری ندارد.
  // هم `localhost` هم `127.0.0.1` — وگرنه یکی از دو تا chunk می‌گیرد و «1 Issue» می‌آید
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
