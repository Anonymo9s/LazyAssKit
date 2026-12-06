/**
 * Who may read/write patient wallet (T-21). Providers/line never see balance.
 * Manager-only kinds need a human manager (uid present) + non-empty reason.
 */
import { isHumanManager, type SessionPayload } from "@/lib/session"

export type WalletWriteKind =
  | "topup"
  | "apply"
  | "refund"
  | "forfeit"
  | "adjust"
  | "transfer_in"
  | "transfer_out"

const MANAGER_ONLY: ReadonlySet<WalletWriteKind> = new Set([
  "refund",
  "forfeit",
  "adjust",
  "transfer_in",
  "transfer_out",
])

export function canReadWalletBalance(session: Pick<SessionPayload, "role" | "uid">): boolean {
  if (session.uid === null) return false
  return session.role === "management" || session.role === "secretary"
}

export function canWriteWalletKind(
  session: Pick<SessionPayload, "role" | "uid">,
  kind: WalletWriteKind,
): boolean {
  if (session.uid === null) return false
  if (MANAGER_ONLY.has(kind)) return isHumanManager(session)
  return session.role === "management" || session.role === "secretary"
}

export function walletKindRequiresReason(kind: WalletWriteKind): boolean {
  return MANAGER_ONLY.has(kind)
}
