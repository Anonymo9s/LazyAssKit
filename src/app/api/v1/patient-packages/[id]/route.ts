// نشاندنِ «کل دریافتی» روی دوره — از v1.30 فقط راهِ **اصلاحِ مدیر** است.
// مسیرِ عادی قسط `POST /patient-packages/:id/payments` است که ردیفِ دفتر
// می‌سازد؛ این PATCH دفتر نمی‌نویسد و عمداً کشِ `paid_amount` را جابه‌جا
// می‌کند (ردیفِ ممیزی دارد). جلسه‌ها از اینجا تغییر نمی‌کنند — مصرف جلسه فقط
// از مسیر ثبت خدمت انجام می‌شود تا شمارنده و رکورد هم‌زمان بروند.
import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { diffOf, logAudit } from "@/lib/audit"
import { patientPackagePatchSchema } from "@/lib/schemas"
import { isHumanManager } from "@/lib/session"

const patientPackages = schema.patientPackages

export const PATCH = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
    // توکن باریون/ایجنت نباید کشِ پول را بدون دفتر جابه‌جا کند (آدیت امنیت)
    if (!isHumanManager(session)) return jsonError(403, "اصلاح دریافتی دوره فقط برای مدیر انسانی است")
    const parsed = patientPackagePatchSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    const body = parsed.data

    try {
      const row = await withTenant(session.tid, async (tx) => {
        const [current] = await tx
          .select({
            id: patientPackages.id,
            paidAmount: patientPackages.paidAmount,
            // سقف با قیمتِ **لحظهٔ فروش** سنجیده می‌شود، نه کاتالوگِ امروز —
            // همان قاعدهٔ snapshot (یافتهٔ بازبینی v1.30: دو مسیر دو سقف داشتند)
            price: patientPackages.priceAtSale,
            canceledAt: patientPackages.canceledAt,
          })
          .from(patientPackages)
          .where(eq(patientPackages.id, id))
          .limit(1)
          .for("update", { of: patientPackages })
        if (!current) throw new HttpError(404, "دوره پیدا نشد")
        // دورهٔ لغوشده دفترش بسته است (فاز ۶) — اصلاحِ کش، آن را از دفتر جدا می‌کرد
        if (current.canceledAt) throw new HttpError(409, "این دوره لغو شده و دریافتی‌اش ویرایش نمی‌شود")
        if (body.paidAmount > current.price) {
          throw new HttpError(400, "مبلغ دریافتی نمی‌تواند از قیمت دوره بیشتر باشد")
        }

        const [updated] = await tx
          .update(patientPackages)
          .set({ paidAmount: body.paidAmount, updatedAt: new Date() })
          .where(eq(patientPackages.id, id))
          .returning()
        // ص6: cache-only — never create/void till ledger from this PATCH (Owner).
        // Till corrections go through package installment POST/PATCH/DELETE.
        await logAudit(tx, session, {
          action: "update",
          entity: "patient_package",
          entityId: id,
          diff: {
            ...diffOf({ paidAmount: current.paidAmount }, { paidAmount: body.paidAmount }),
            cacheOnly: true,
            tillLedger: false,
          },
        })
        return updated
      })
      return NextResponse.json(row)
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      throw error
    }
  },
  // از v1.30 فقط مدیریت: این مسیر کش را بدون ردیفِ دفتر جابه‌جا می‌کند و
  // اصلاحِ دفترِ پول کار مدیر است (قسطِ عادی مسیرِ /payments را دارد)
  ["management"],
)
