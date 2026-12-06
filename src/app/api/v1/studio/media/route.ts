import { withStudioMutation } from "@/lib/studio/server"
// آپلود عکس پس‌زمینه یا کلیپ `b-roll` به انبار استودیو.
//
// ⚠️ نوع فایل **از بایت‌های خودش** تشخیص داده می‌شود، نه از پسوند و نه از
// `Content-Type` — هر دو را فرستنده تعیین می‌کند.
//
// ترتیب عمداً «اول فایل، بعد فهرست» است: فایلِ یتیم روی دیسک بی‌ضرر است، ولی
// ردیفِ فهرست بدون فایل در انبار خطا می‌دهد.
import { randomUUID } from "node:crypto"
import { NextResponse } from "next/server"

import { jsonError } from "@/lib/api-utils"
import { audit, STUDIO_ROLES } from "@/lib/studio/server"
import {
  canonicalPhotoName,
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  readPhotoIndex,
  readVideoIndex,
  videoDisplayName,
  sniffImageType,
  sniffVideoType,
  studioKeys,
  writeBytes,
  writeJsonAtomic,
} from "@/lib/studio/storage"
import { COMPOSITIONS, type Composition, type PhotoEntry, type VideoEntry } from "@/lib/studio/types"

export const POST = withStudioMutation(async (request, { session }) => {
  const form = await request.formData().catch(() => null)
  if (!form) return jsonError(400, "بدنهٔ درخواست نامعتبر است")

  const file = form.get("file")
  if (!(file instanceof File)) return jsonError(400, "فایلی ارسال نشده است")
  if (file.size <= 0) return jsonError(400, "فایل خالی است")
  // سقف پیش از خواندن، تا یک فایل غول‌پیکر حافظهٔ سرور را نبلعد
  if (file.size > MAX_VIDEO_BYTES) return jsonError(413, "حجم فایل بیش از ۲۴ مگابایت است")

  const bytes = new Uint8Array(await file.arrayBuffer())
  const kind = String(form.get("kind") ?? "")

  if (kind === "video") {
    if (bytes.byteLength > MAX_VIDEO_BYTES) return jsonError(413, "حجم کلیپ بیش از ۲۴ مگابایت است")
    if (!sniffVideoType(bytes)) return jsonError(400, "فقط کلیپ `mp4` پذیرفته می‌شود")

    const line = String(form.get("line") ?? "").trim().slice(0, 60)
    const index = await readVideoIndex(session.tid)
    const name = videoDisplayName(file.name, line)
    // آپلود دوبارهٔ همان کلیپ **جایگزین** می‌شود، نه نسخهٔ دوم: شناسه و فایل
    // قبلی دوباره استفاده می‌شوند تا آدرس‌های ذخیره‌شده نشکنند و انبار با هر
    // اجرای اسکریپت بارگذاری دوتایی نشود.
    const existing = index.items.find((v) => v.name === name)
    const id = existing?.id ?? randomUUID()
    await writeBytes(studioKeys.videoFile(session.tid, id), bytes)
    const entry: VideoEntry = {
      id,
      name,
      line,
      mimeType: "video/mp4",
      byteSize: bytes.byteLength,
      createdAt: new Date().toISOString(),
    }
    index.items = index.items.filter((v) => v.name !== name)
    index.items.push(entry)
    await writeJsonAtomic(studioKeys.videoIndex(session.tid), index)
    await audit(session, {
      action: existing ? "update" : "create",
      entity: "studio_video",
      entityId: id,
      diff: { name, byteSize: bytes.byteLength },
    })
    return NextResponse.json(entry, { status: 201 })
  }

  if (bytes.byteLength > MAX_IMAGE_BYTES) return jsonError(413, "حجم عکس بیش از ۸ مگابایت است")
  const mimeType = sniffImageType(bytes)
  if (!mimeType) return jsonError(400, "فقط تصویر JPEG یا PNG یا WebP پذیرفته می‌شود")

  const composition = String(form.get("composition") ?? "")
  if (!(COMPOSITIONS as readonly string[]).includes(composition)) {
    return jsonError(400, "ترکیب‌بندی نامعتبر است")
  }
  const line = String(form.get("line") ?? "").trim().toLowerCase()
  const face = String(form.get("face") ?? "") === "true"

  const index = await readPhotoIndex(session.tid)
  let name: string
  try {
    // ⚠️ نام معنادار را **سرور** می‌سازد، نه نام فایل کاربر. `pickPhoto` در
    // `compose.ts` عیناً روی همین رشته تطبیق می‌زند؛ نام `uuid` چیدن خودکار
    // عکس را کور می‌کند.
    name = canonicalPhotoName({
      line,
      composition: composition as Composition,
      face,
      mimeType,
      existing: index.items.map((p) => p.name),
    })
  } catch (error) {
    return jsonError(400, error instanceof Error ? error.message : "نام عکس ساخته نشد")
  }

  const id = randomUUID()
  await writeBytes(studioKeys.photoFile(session.tid, id, mimeType), bytes)
  const entry: PhotoEntry = {
    id,
    name,
    line,
    composition: composition as Composition,
    face,
    mimeType,
    byteSize: bytes.byteLength,
    createdAt: new Date().toISOString(),
  }
  index.items.push(entry)
  await writeJsonAtomic(studioKeys.photoIndex(session.tid), index)
  await audit(session, {
    action: "create",
    entity: "studio_photo",
    entityId: id,
    diff: { name, byteSize: bytes.byteLength },
  })
  return NextResponse.json(entry, { status: 201 })
}, STUDIO_ROLES)
