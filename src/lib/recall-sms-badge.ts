import { formatJalali, formatTehranTime } from "@/lib/date"

export type RecallSmsStatus = "queued" | "sending" | "sent" | "failed"

/** Persian badge for a recall row; null when there is no outbox. */
export function recallSmsBadgeLabel(
  status: RecallSmsStatus | null | undefined,
  sentAt: Date | string | null | undefined,
): string | null {
  if (!status) return null
  if (status === "sent") {
    if (!sentAt) return "پیامک رفت"
    return `پیامک رفت · ${formatJalali(sentAt)} ${formatTehranTime(sentAt)}`
  }
  if (status === "queued" || status === "sending") return "پیامک در صف"
  if (status === "failed") return "پیامک ناموفق"
  return null
}
