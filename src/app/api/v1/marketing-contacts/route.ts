// فهرست صفحه‌بندی‌شدهٔ بانک مخاطبان داخلی (مرور در اپ؛ بدون dump کامل).
import { and, count, desc, eq, ilike, or, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { maskPhone } from "@/lib/digits"

const contacts = schema.marketingContacts
const PAGE = 50

export const GET = withAuth(async (request, { session }) => {
  const url = new URL(request.url)
  const page = Math.max(1, Number(url.searchParams.get("page") ?? 1) || 1)
  const gender = url.searchParams.get("gender")
  const ageBand = url.searchParams.get("ageBand")
  const zone = url.searchParams.get("zone")
  const q = (url.searchParams.get("q") ?? "").trim()

  if (gender && gender !== "male" && gender !== "female") return jsonError(400, "جنسیت نامعتبر است")
  if (ageBand && ageBand.length > 32) return jsonError(400, "بازهٔ سن نامعتبر است")
  if (zone && zone.length > 64) return jsonError(400, "منطقه نامعتبر است")
  if (q.length > 64) return jsonError(400, "جستجو بیش از حد بلند است")

  const result = await withTenant(session.tid, async (tx) => {
    const filters = [
      gender ? eq(contacts.gender, gender) : undefined,
      ageBand ? eq(contacts.ageBand, ageBand) : undefined,
      zone ? eq(contacts.zone, zone) : undefined,
      q
        ? or(ilike(contacts.fullName, `%${q}%`), sql`${contacts.mobile} like ${"%" + q.replace(/\D/g, "") + "%"}`)
        : undefined,
    ].filter(Boolean)

    const where = filters.length ? and(...filters) : undefined

    const [totalRow] = await tx.select({ n: count() }).from(contacts).where(where)
    const rows = await tx
      .select({
        id: contacts.id,
        mobile: contacts.mobile,
        fullName: contacts.fullName,
        gender: contacts.gender,
        ageBand: contacts.ageBand,
        zone: contacts.zone,
        region: contacts.region,
        createdAt: contacts.createdAt,
      })
      .from(contacts)
      .where(where)
      .orderBy(desc(contacts.createdAt))
      .limit(PAGE)
      .offset((page - 1) * PAGE)

    return {
      page,
      pageSize: PAGE,
      total: totalRow?.n ?? 0,
      rows: rows.map((r) => ({
        ...r,
        mobileMasked: maskPhone(r.mobile),
        // شمارهٔ کامل فقط برای نقش‌هایی که ارسال می‌کنند — همین‌جا برمی‌گردد چون صفحهٔ بازاریابی به آن نیاز دارد
        mobile: r.mobile,
      })),
    }
  })

  return NextResponse.json(result, {
    headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
  })
}, ["management", "sales"])
