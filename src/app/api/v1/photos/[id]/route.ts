// بایت‌های یک عکس پرونده — تنها راه رسیدن به فایل.
//
// ⚠️ این مسیر عمداً موجود است تا عکس بیمار **هرگز** فایل ایستا نشود: هر بایت
// از اینجا رد می‌شود و چک نشست و نقش و `lineScope` را می‌خورد.
import { readFile, unlink } from "node:fs/promises"
import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"

import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { photoAbsolutePath } from "@/lib/photos"
import { ownerScope, ownerWriteScope } from "@/lib/scope"

const photos = schema.patientPhotos
const patients = schema.patients

export const GET = withAuth<{ params: Promise<{ id: string }> }>(
  async (_request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    const [row] = await withTenant(session.tid, (tx) =>
      tx
        .select({ storageKey: photos.storageKey, mimeType: photos.mimeType })
        .from(photos)
        .innerJoin(patients, eq(patients.id, photos.patientId))
        .where(and(eq(photos.id, id), ownerScope(session, patients.originLineId)))
        .limit(1),
    )
    if (!row) return jsonError(404, "عکس پیدا نشد")

    const absolute = photoAbsolutePath(row.storageKey)
    if (!absolute) return jsonError(500, "مسیر ذخیره نامعتبر است")

    const bytes = await readFile(absolute).catch(() => null)
    // ردیف هست ولی فایل نیست: پشتیبان ناقص یا پاک‌شدن دستی. `404` صادقانه‌تر از
    // `500` است، ولی ردیف عمداً حذف نمی‌شود تا سابقه بماند
    if (!bytes) return jsonError(404, "فایل این عکس روی سرور نیست")

    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": row.mimeType,
        "Content-Length": String(bytes.byteLength),
        // هرگز در کش مشترک ننشیند؛ `private` یعنی فقط مرورگر همین کاربر
        "Cache-Control": "private, max-age=300, no-store",
        "Content-Disposition": "inline",
        // مرورگر نباید نوع را حدس بزند — فایل دستکاری‌شده `HTML` نشود
        "X-Content-Type-Options": "nosniff",
        Vary: "Cookie",
      },
    })
  },
  // بایت عکس بالینی برای `sales` بسته است، حتی داخل همان مستأجر.
  // گالری هنوز ابرداده را می‌دهد؛ این مسیر تنها راه رسیدن به فایل است.
  ["management", "secretary", "line"],
)

export const DELETE = withAuth<{ params: Promise<{ id: string }> }>(
  async (_request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    try {
      await withTenant(session.tid, async (tx) => {
        const [row] = await tx
          .select({ storageKey: photos.storageKey, patientId: photos.patientId })
          .from(photos)
          .innerJoin(patients, eq(patients.id, photos.patientId))
          .where(and(eq(photos.id, id), ownerWriteScope(session, patients.originLineId)))
          .limit(1)
        if (!row) throw new HttpError(404, "عکس پیدا نشد")

        await tx.delete(photos).where(eq(photos.id, id))
        await logAudit(tx, session, {
          action: "delete",
          entity: "patient_photo",
          entityId: id,
          diff: { patientId: row.patientId },
        })

        // فایل **آخر** پاک می‌شود: اگر تراکنش برگردد، ردیف هست و فایلش هم هست
        const absolute = photoAbsolutePath(row.storageKey)
        if (absolute) await unlink(absolute).catch(() => undefined)
      })
      return new NextResponse(null, { status: 204 })
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      throw error
    }
  },
  ["management", "secretary"],
)
