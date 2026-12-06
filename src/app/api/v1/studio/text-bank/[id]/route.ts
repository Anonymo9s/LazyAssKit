import { withStudioMutation } from "@/lib/studio/server"
// ویرایش و حذف یک سری متن.
//
// ⚠️ ویرایش هم `reviewed: false` می‌گیرد، حتی اگر سری قبلاً تأییدشده بوده باشد:
// متنِ ویرایش‌شده دیگر همانی نیست که ناظر پزشکی دیده بود. `saveTextSet` این را
// تحمیل می‌کند و هیچ مسیری اجازه ندارد از بدنه بخواندش.
import { NextResponse } from "next/server"

import { jsonError } from "@/lib/api-utils"
import { audit, parseTextSetInput, saveTextSet, STUDIO_ROLES } from "@/lib/studio/server"
import { readTextBank, studioKeys, writeJsonAtomic } from "@/lib/studio/storage"

/** شناسهٔ سری‌های بارگذاری‌شده `uuid` نیست (`2026-08-22-filler-asalat`) */
const SET_ID = /^[a-z0-9][a-z0-9._-]{0,79}$/i

export const PUT = withStudioMutation<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const { id } = await params
    if (!SET_ID.test(id)) return jsonError(400, "شناسه نامعتبر است")

    const bank = await readTextBank(session.tid)
    const before = bank.sets.find((s) => s.id === id)
    if (!before) return jsonError(404, "سری متن پیدا نشد")

    const body = await request.json().catch(() => null)
    const input = parseTextSetInput(body)
    if ("error" in input) return jsonError(400, input.error)

    const saved = await saveTextSet(session.tid, id, input)
    if ("error" in saved) return jsonError(saved.status, saved.error)

    await audit(session, {
      action: "update",
      entity: "studio_text_set",
      entityId: id,
      diff: {
        title: [before.title, saved.title],
        slides: [before.slides, saved.slides],
        reviewed: [before.reviewed, false],
      },
    })
    return NextResponse.json(saved)
  },
  STUDIO_ROLES,
)

export const DELETE = withStudioMutation<{ params: Promise<{ id: string }> }>(
  async (_request, { params, session }) => {
    const { id } = await params
    if (!SET_ID.test(id)) return jsonError(400, "شناسه نامعتبر است")

    const bank = await readTextBank(session.tid)
    const before = bank.sets.find((s) => s.id === id)
    if (!before) return jsonError(404, "سری متن پیدا نشد")

    bank.sets = bank.sets.filter((s) => s.id !== id)
    await writeJsonAtomic(studioKeys.textBank(session.tid), bank)

    await audit(session, {
      action: "delete",
      entity: "studio_text_set",
      entityId: id,
      diff: { title: before.title },
    })
    return new NextResponse(null, { status: 204 })
  },
  STUDIO_ROLES,
)
