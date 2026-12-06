/**
 * Who may grant تخفیف مشترک / تخفیف کلینیک (LAZ-67 / Owner).
 * Secretary and human manager: yes. Providers / line roles / baryon token: no.
 */
export function canGrantDiscount(session: {
  role: string
  uid: string | null
}): boolean {
  if (session.uid === null) return false
  return session.role === "management" || session.role === "secretary"
}
