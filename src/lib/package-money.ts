// شرط‌های SQL پولِ دوره، جدا از اتصال دیتابیس تا بدون پستگرس تست شوند.
import { sql, type SQL } from "drizzle-orm"
import * as schema from "@/db/schema"
import { tehranIsoDate } from "./date"

/**
 * ردیف‌هایی که در این پنجره وارد تسویه می‌شوند.
 * نقد، کارت، کارت‌به‌کارت و استرداد با `created_at`. چک و نسیهٔ دریافتی فقط
 * اگر سررسیدشان داخل پنجره باشد. قسطِ بی‌سررسید بیرون می‌ماند.
 */
export function packageMoneyWindow(from: Date, to: Date): SQL {
  const pp = schema.packagePayments
  const start = tehranIsoDate(from)
  const end = tehranIsoDate(to)
  return sql`(
    ((${pp.kind} = 'refund' or ${pp.method} not in ('cheque', 'credit')) and ${pp.createdAt} >= ${from} and ${pp.createdAt} < ${to})
    or (${pp.kind} = 'payment' and ${pp.method} in ('cheque', 'credit') and ${pp.dueDate} is not null and ${pp.dueDate} >= ${start} and ${pp.dueDate} < ${end})
  )`
}

/**
 * دوره به این لاین می‌خورد: یا `packages.service_id` قدیمی، یا یکی از
 * `package_items`. `exists` است تا چند قلم، مبلغ را چندبار جمع نکند.
 */
export function packageTouchesLine(lineCode: string): SQL {
  const packages = schema.packages
  const items = schema.packageItems
  const catalog = schema.serviceCatalog
  const lines = schema.serviceLines
  return sql`exists (
    select 1
    from ${catalog}
    inner join ${lines} on ${lines.id} = ${catalog.lineId}
    where ${lines.code} = ${lineCode}
      and (
        ${catalog.id} = ${packages.serviceId}
        or exists (
          select 1 from ${items}
          where ${items.packageId} = ${packages.id}
            and ${items.serviceId} = ${catalog.id}
        )
      )
  )`
}

/** تعهد باز: جلسهٔ مانده نسبت به snapshot فروش، نه `packages.sessions_total` که دوره‌های جدید خالی‌اش می‌گذارند. */
export function packageStillOpen(): SQL {
  const pp = schema.patientPackages
  return sql`${pp.sessionsUsed} < ${pp.sessionsAtSale} and ${pp.canceledAt} is null`
}
