// `register()` یک‌بار هنگام بالا آمدن سرور اجرا می‌شود و **پیش از آماده‌شدن
// برای درخواست‌ها تمام می‌شود** — قرارداد فایلیِ `Next`.
//
// چرا مهاجرت این‌جاست: تا امروز مهاجرتِ `production` یک قدمِ دستی بود که باید
// از داخل کانتینر با `platform shell` زده می‌شد (`scripts/deploy-db.mjs`). یعنی
// هر استقرار یک پنجرهٔ شکستگی داشت — کدِ تازه به ستونی تکیه می‌کرد که هنوز
// نبود — و بستنِ آن پنجره به یادِ آدم بند بود. این‌جا مستقل از اینکه پلتفرم میزبانی
// برنامه را چطور بالا می‌آورد اجرا می‌شود، و پیش از اولین درخواست.
//
// ⚠️ **شکست، بوت را نمی‌شکند.** وسوسه‌اش هست (`fail closed`)، ولی این سامانه
// نوبت و پروندهٔ بیمار را نشان می‌دهد: قطعیِ کاملِ کلینیک بدتر از یک تبِ
// خرابِ کمپین است. خطا بلند لاگ می‌شود و برنامه با `schema` کهنه بالا می‌آید —
// همان وضعی که پیش از این کار هم داشتیم، نه بدتر.
export async function register() {
  // `edge` نه `pg` دارد نه فایل‌سیستم
  if (process.env.NEXT_RUNTIME !== "nodejs") return

  // ⚠️ عمداً `DATABASE_URL` (نقش `root`) نه `APP_DATABASE_URL`: نقش
  // `lazyass_app` حق `ALTER TYPE` و `CREATE TABLE` ندارد و باید هم نداشته
  // باشد. نبودش یعنی محیطی که اصلاً قرار نیست مهاجرت بزند.
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) {
    console.warn("[migrate] DATABASE_URL نیست — مهاجرت رد شد")
    return
  }

  try {
    const { runPendingMigrations } = await import("./lib/migrate")
    const { applied, alreadyApplied } = await runPendingMigrations(connectionString)
    console.log(
      applied.length === 0
        ? `[migrate] چیزی معلق نبود (${alreadyApplied} مهاجرت از قبل اعمال شده)`
        : `[migrate] اعمال شد: ${applied.join(", ")}`,
    )
  } catch (error) {
    console.error(
      "[migrate] ⚠️ مهاجرت شکست خورد — برنامه با schema کهنه بالا می‌آید:",
      error instanceof Error ? error.message : error,
    )
  }

  startReplyPull()
  if (process.env.TELEGRAM_RELAY_ENABLED === "1") {
    const { startTelegramRelay } = await import("./lib/telegram-relay-dispatcher")
    startTelegramRelay()
  }
}

/**
 * کشیدنِ زمان‌بندیِ پاسخ‌های پیامکی (فاز ۶). **فقط کشیدن، هرگز ارسال.**
 *
 * the platform config این پروژه `cron` ندارد و شکلش را نشد با مستندات سنجید — کلیدِ
 * نادرست آن‌جا استقرار را می‌شکست. پس زمان‌بند داخلِ خودِ برنامه است و
 * همان مسیرِ `POST /sms/pull-replies` را با توکنِ `sms_cron` صدا می‌زند: همان
 * احراز، همان ممیزی، همان مستأجرِ توکن.
 *
 * **پیش‌فرض خاموش است.** فقط وقتی `SMS_CRON_TOKEN` در محیط باشد روشن می‌شود؛
 * بازه با `SMS_PULL_INTERVAL_MIN` (پیش‌فرض ۳۰، کمینه ۵ دقیقه).
 * ponytail: هر نمونهٔ برنامه جدا می‌کشد؛ کشیدنِ تکراری بی‌ضرر است
 * (`sms_inbound_tenant_dedup`). اگر چند نمونه شد، قفلِ مشاوره‌ای لازم است.
 */
function startReplyPull() {
  const token = process.env.SMS_CRON_TOKEN
  if (!token) return
  const minutes = Math.max(5, Number(process.env.SMS_PULL_INTERVAL_MIN) || 30)
  const url = `http://127.0.0.1:${process.env.PORT ?? 3000}/api/v1/sms/pull-replies`
  const pull = () =>
    fetch(url, { method: "POST", headers: { Authorization: `Bearer ${token}` } })
      .then((r) => {
        if (!r.ok) console.warn(`[sms-pull] پاسخ ${r.status}`)
      })
      .catch((e) => console.warn("[sms-pull] شکست:", e instanceof Error ? e.message : e))
  setInterval(pull, minutes * 60_000).unref()
  console.log(`[sms-pull] هر ${minutes} دقیقه پاسخ‌های پیامکی کشیده می‌شوند`)
}
