import { withStudioMutation } from "@/lib/studio/server"
// افزودن سری متن تازه به انبار.
//
// ⚠️ **گیت پزشکی:** سری‌ای که از خود سایت اضافه شود همیشه `reviewed: false`
// می‌گیرد و این را **سرور** تحمیل می‌کند، نه رابط. مقدار `reviewed` هرگز از
// بدنهٔ درخواست خوانده نمی‌شود — `parseTextSetInput` اصلاً نگاهش نمی‌کند.
import { randomUUID } from "node:crypto"
import { NextResponse } from "next/server"

import { jsonError } from "@/lib/api-utils"
import { audit, parseTextSetInput, saveTextSet, STUDIO_ROLES } from "@/lib/studio/server"

export const POST = withStudioMutation(async (request, { session }) => {
  const body = await request.json().catch(() => null)
  const input = parseTextSetInput(body)
  if ("error" in input) return jsonError(400, input.error)

  const id = randomUUID()
  const saved = await saveTextSet(session.tid, id, input)
  if ("error" in saved) return jsonError(saved.status, saved.error)

  await audit(session, {
    action: "create",
    entity: "studio_text_set",
    entityId: id,
    diff: { title: saved.title, format: saved.format, slides: saved.slides, reviewed: false },
  })
  return NextResponse.json(saved, { status: 201 })
}, STUDIO_ROLES)
