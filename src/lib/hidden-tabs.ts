/** مسیر جاری با یکی از تب‌های پنهان کاربر یکی است؟ صفحهٔ اول هرگز قفل نمی‌شود. */
export function isPathHidden(pathname: string, hidden: readonly string[]): boolean {
  return hidden.some((href) => {
    const base = href.split("?")[0] ?? href
    if (base === "/" || !base.startsWith("/")) return false
    return pathname === base || pathname.startsWith(`${base}/`)
  })
}
