/** Shared SMS provider contract — app code talks only through this. */

export type SmsProviderId = "kavenegar" | "ssmss" | "disabled"

export type SmsSendResult =
  | { ok: true; providerMessageId: string | null; text?: string }
  | { ok: false; error: string; code?: "quiet_hours" }

export type BulkResult =
  | { ok: true; ids: (string | null)[]; text?: string }
  | { ok: false; error: string; code?: "quiet_hours" }

export type InboundMessage = {
  fromPhone: string
  body: string
  receivedAt: Date
  lineNumber: string | null
}

/** Delivery status codes from ssmss.ir (and soft null for unsupported providers). */
export type SmsDeliveryStatus = {
  smsId: string
  /** Provider status code when known; null if unparseable */
  status: number | null
  label: string
}

export type SmsProvider = {
  id: SmsProviderId
  configured(): boolean
  send(to: string, body: string, line?: string | null): Promise<SmsSendResult>
  sendBulk?(mobiles: string[], body: string, line?: string | null): Promise<BulkResult>
  fetchLines(): Promise<string[] | null>
  fetchCredit(): Promise<number | null>
  fetchInbound?(pageSize: number, pageNumber: number): Promise<InboundMessage[] | null>
  /** Optional delivery-report lookup; null = unsupported / soft fail */
  fetchDelivery?(smsIds: string[]): Promise<SmsDeliveryStatus[] | null>
}
