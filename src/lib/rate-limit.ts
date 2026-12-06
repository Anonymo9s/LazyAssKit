// محدودسازی نرخ مشترک — ورود و توکن‌های API.
// ponytail: در حافظه و تک-نمونه. با بیش از یک instance سقف واقعی چند برابر می‌شود؛
// قبل از مقیاس‌دهی افقی باید به Redis یا جدول پستگرس برود (چک‌لیست انتشار، نه بک‌لاگ).

type Bucket = { n: number; until: number }

const MAX_KEYS = 10_000
// بعد از تخلیه تا این اندازه پایین می‌آییم تا پیمایش O(n) هر هزار درج یک‌بار بیفتد، نه هر درج
const EVICT_TO = Math.floor(MAX_KEYS * 0.9)

/**
 * هر شمارنده `Map` خودش را دارد. دلیل امنیتی: کلیدهای مهاجم‌ساز (IP و شماره) نباید
 * شمارندهٔ مصرف‌کنندهٔ معتبر را از حافظه بیرون بیندازند.
 */
function createLimiter() {
  const buckets = new Map<string, Bucket>()

  function evict(now: number) {
    // اول منقضی‌ها؛ اگر کافی نبود، قدیمی‌ترین‌ها (Map ترتیب درج را نگه می‌دارد)
    for (const [k, r] of buckets) if (r.until <= now) buckets.delete(k)
    while (buckets.size > EVICT_TO) {
      const oldest = buckets.keys().next().value
      if (oldest === undefined) break
      buckets.delete(oldest)
    }
  }

  return {
    /** یک تلاش ثبت می‌کند؛ `true` یعنی از سقف پنجره گذشته است */
    hit(key: string, max: number, windowMs: number): boolean {
      const now = Date.now()
      const rec = buckets.get(key)
      if (rec && rec.until > now) return ++rec.n > max
      if (!rec && buckets.size >= MAX_KEYS) evict(now)
      buckets.set(key, { n: 1, until: now + windowMs })
      return false
    },

    /** فقط نگاه می‌کند، تلاش ثبت نمی‌کند و کلید تازه نمی‌سازد */
    over(key: string, max: number): boolean {
      const rec = buckets.get(key)
      return !!rec && rec.until > Date.now() && rec.n > max
    },

    /** فقط برای تست */
    size(): number {
      return buckets.size
    },
  }
}

/** تلاش‌های ناموفق احراز هویت (ورود و توکن) — کلیدهایش مهاجم‌سازند */
export const authAttempts = createLimiter()

/** مصرف توکن معتبر — کلیدش شناسهٔ ردیف توکن است، پس تعدادش کران‌دار است */
export const tokenUsage = createLimiter()

/**
 * درخواست‌های نشستِ **واردشده** روی مسیرهای داده. کلیدش شناسهٔ کاربر است، پس
 * مثل `tokenUsage` کران‌دار است و مهاجم نمی‌تواند کلید تازه بسازد.
 *
 * چرا لازم شد: تا پیش از صفحهٔ `/leads` رابط فقط بیست ردیف در روز می‌خواست؛
 * حالا فهرستِ صفحه‌بندی‌شونده هست و یک نشستِ معتبرِ فروش می‌تواند کلِ بانکِ
 * سرنخ و بیمار را با چند صد درخواست بیرون بکشد. توکن `baryon` سقفِ خودش را از
 * `tokenUsage` دارد.
 */
export const sessionRequests = createLimiter()

/** برای تست: ثابت‌های تخلیه */
export const LIMITER_MAX_KEYS = MAX_KEYS

// پروکسی‌ها به `x-forwarded-for` **الحاق** می‌کنند، پس مقدار سمت چپ همیشه کلاینت‌ساخته است.
// از راست به تعداد پروکسی‌های مطمئن عقب می‌رویم. پیش‌فرض یک (یک لایه PaaS جلوی اپ).
const TRUSTED_HOPS = Math.max(1, Math.trunc(Number(process.env.TRUSTED_PROXY_HOPS)) || 1)

/** نشانی کلاینت؛ زنجیره کوتاه‌تر از تعداد hop یعنی «نامعلوم» (نه حدسِ جعل‌پذیر) */
export function clientIp(request: Request): string {
  const chain =
    request.headers
      .get("x-forwarded-for")
      ?.split(",")
      .map((s) => s.trim())
      .filter(Boolean) ?? []
  return chain[chain.length - TRUSTED_HOPS] ?? "unknown"
}
