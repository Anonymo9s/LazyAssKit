// گالری قبل/بعد یک بیمار (طرح `1e`). فهرست و آپلود.
//
// خودِ فایل هرگز از این مسیر برنمی‌گردد — فقط ابرداده. بایت‌ها از
// `GET /photos/:id` با همان چک نقش می‌آیند.
import { randomUUID } from "node:crypto"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { and, desc, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"

import { schema, withTenant, type Tx } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import {
  isAllowedPhotoType,
  MAX_PHOTO_BYTES,
  photoAbsolutePath,
  photoStorageKey,
} from "@/lib/photos"
import { assertPatientIdAllowsClinical } from "@/lib/patient-file-guard"
import { ownerScope, ownerWriteScope } from "@/lib/scope"
import type { SessionPayload } from "@/lib/session"

const photos = schema.patientPhotos
const patients = schema.patients
const users = schema.users

const listColumns = {
  id: photos.id,
  kind: photos.kind,
  appointmentId: photos.appointmentId,
  zone: photos.zone,
  takenAt: photos.takenAt,
  note: photos.note,
  mimeType: photos.mimeType,
  byteSize: photos.byteSize,
  uploadedBy: photos.uploadedBy,
  uploaderName: users.name,
  createdAt: photos.createdAt,
}

/**
 * بیمار باید در دید همین نقش باشد، وگرنه گالری راهِ دورزدنِ `lineScope` می‌شد.
 *
 * استخر مشترک برای نقش «لاین» در هر دو حالت بسته است. `sales` ابرداده را
 * می‌بیند؛ بایت‌ها از `GET /photos/:id` برایش بسته است.
 */
async function assertVisible(
  tx: Tx,
  session: SessionPayload,
  patientId: string,
  mode: "read" | "write" = "read",
) {
  const scope =
    mode === "write"
      ? ownerWriteScope(session, patients.originLineId)
      : ownerScope(session, patients.originLineId)
  const [row] = await tx
    .select({ id: patients.id })
    .from(patients)
    .where(and(eq(patients.id, patientId), scope))
    .limit(1)
  if (!row) throw new HttpError(404, "بیمار پیدا نشد")
}

export const GET = withAuth<{ params: Promise<{ id: string }> }>(
  async (_request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    try {
      const rows = await withTenant(session.tid, async (tx) => {
        await assertVisible(tx, session, id)
        return tx
          .select(listColumns)
          .from(photos)
          .leftJoin(users, eq(users.id, photos.uploadedBy))
          .where(eq(photos.patientId, id))
          .orderBy(desc(photos.takenAt), photos.id)
      })
      // نقش از سرور می‌آید: صفحهٔ پرونده کلاینتی است و نقش را نمی‌داند، و
      // ساختنِ یک `wrapper` سروری فقط برای یک دکمه نمی‌ارزید. گاردِ واقعی
      // همان `403` مسیرهای `POST`/`DELETE` است؛ این فقط دکمه را پنهان می‌کند.
      return NextResponse.json({
        rows,
        canDelete: session.role !== "line" && session.role !== "sales",
        // `sales` گالری را می‌بیند (پرونده را برای فروش دوره باز می‌کند) ولی
        // عکس بالینی آپلود نمی‌کند — فهرست نقشِ `POST` همین پایین
        canUpload: session.role !== "sales",
      })
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      throw error
    }
  },
  ["management", "secretary", "line", "sales"],
)

/**
 * آپلود `multipart/form-data`: `file`, `kind` (`before`/`after`), و اختیاری
 * `zone` و `note` و `takenAt`.
 * ترتیب عمداً «اول ردیف، بعد فایل» است: اگر نوشتن فایل شکست بخورد تراکنش
 * `rollback` می‌شود و ردیفِ یتیم نمی‌ماند. عکسِ یتیم روی دیسک بی‌ضرر است،
 * ردیفِ بدون فایل در گالری خطا می‌دهد.
 */
export const POST = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    const form = await request.formData().catch(() => null)
    if (!form) return jsonError(400, "بدنهٔ درخواست نامعتبر است")

    const file = form.get("file")
    if (!(file instanceof File)) return jsonError(400, "فایلی ارسال نشده است")
    if (!isAllowedPhotoType(file.type)) {
      return jsonError(400, "فقط تصویر JPEG یا PNG یا WebP پذیرفته می‌شود")
    }
    if (file.size <= 0) return jsonError(400, "فایل خالی است")
    if (file.size > MAX_PHOTO_BYTES) return jsonError(413, "حجم عکس بیش از ۸ مگابایت است")

    const kind = String(form.get("kind") ?? "")
    if (kind !== "before" && kind !== "after") return jsonError(400, "نوع عکس نامعتبر است")

    const zoneRaw = form.get("zone")
    const zone = typeof zoneRaw === "string" && zoneRaw.trim() ? zoneRaw.trim().slice(0, 120) : null
    const noteRaw = form.get("note")
    const note = typeof noteRaw === "string" && noteRaw.trim() ? noteRaw.trim().slice(0, 500) : null
    const takenRaw = form.get("takenAt")
    const takenAt = typeof takenRaw === "string" && takenRaw ? new Date(takenRaw) : new Date()
    if (Number.isNaN(takenAt.getTime())) return jsonError(400, "تاریخ عکس نامعتبر است")

    const appointmentRaw = form.get("appointmentId")
    const appointmentId =
      typeof appointmentRaw === "string" && z.uuid().safeParse(appointmentRaw).success
        ? appointmentRaw
        : null

    const photoId = randomUUID()
    const storageKey = photoStorageKey({
      tenantId: session.tid,
      patientId: id,
      photoId,
      mimeType: file.type,
    })
    const absolute = photoAbsolutePath(storageKey)
    if (!absolute) return jsonError(500, "مسیر ذخیره نامعتبر است")

    const bytes = Buffer.from(await file.arrayBuffer())
    // حجم واقعی پس از خواندن دوباره سنجیده می‌شود؛ `file.size` را کلاینت می‌گوید
    if (bytes.byteLength > MAX_PHOTO_BYTES) return jsonError(413, "حجم عکس بیش از ۸ مگابایت است")

    try {
      const row = await withTenant(session.tid, async (tx) => {
        await assertVisible(tx, session, id, "write")
        // آپلود بالینی روی پروندهٔ نیمه‌باز قفل است (LAZ-36)
        await assertPatientIdAllowsClinical(tx, id)
        if (appointmentId) {
          const [appt] = await tx
            .select({ id: schema.appointments.id, patientId: schema.appointments.patientId })
            .from(schema.appointments)
            .where(eq(schema.appointments.id, appointmentId))
            .limit(1)
          if (!appt || appt.patientId !== id) throw new HttpError(400, "نوبت مربوط به این بیمار نیست")
        }
        const [inserted] = await tx
          .insert(photos)
          .values({
            id: photoId,
            tenantId: session.tid,
            patientId: id,
            appointmentId,
            zone,
            kind,
            storageKey,
            mimeType: file.type,
            byteSize: bytes.byteLength,
            takenAt,
            uploadedBy: session.uid,
            note,
          })
          .returning({ id: photos.id, kind: photos.kind, takenAt: photos.takenAt })

        await mkdir(path.dirname(absolute), { recursive: true })
        await writeFile(absolute, bytes)

        // نه خودِ عکس در حسابرسی می‌آید نه مسیرش — فقط اینکه چه کسی چه افزود
        await logAudit(tx, session, {
          action: "create",
          entity: "patient_photo",
          entityId: photoId,
          diff: { patientId: id, appointmentId, kind, zone, byteSize: bytes.byteLength },
        })
        return inserted
      })
      return NextResponse.json(row, { status: 201 })
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message, error.code)
      throw error
    }
  },
  ["management", "secretary", "line"],
)
