import { createHash } from "node:crypto"
import { sql } from "drizzle-orm"
import { z } from "zod"
import type { Tx } from "@/db"
import { HttpError } from "./api-utils"

export function paymentRequest(request: Request, body: unknown) {
  const key = request.headers.get("Idempotency-Key")
  if (key === null) return null // Existing external clients remain compatible.
  if (!z.uuid().safeParse(key).success) throw new HttpError(400, "شناسه درخواست پرداخت نامعتبر است")
  return { key: key.toLowerCase(), hash: createHash("sha256").update(JSON.stringify(body)).digest("hex") }
}

export async function lockPaymentRequest(tx: Tx, tid: string, scope: string, key: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${tid}:${scope}:${key}`}))`)
}

export function assertPaymentReplay(row: { requestHash: string | null; createdBy: string | null }, hash: string, uid: string | null) {
  if (row.requestHash !== hash || row.createdBy !== uid) throw new HttpError(409, "این شناسه درخواست قبلاً برای پرداخت دیگری استفاده شده است")
}
