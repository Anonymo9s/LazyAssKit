"use client"
import { useCallback, useEffect, useState, type FormEvent } from "react"
import { apiFetch } from "@/components/fetcher"
import { PageHeader } from "@/components/design-bits"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { toLatinDigits, toPersianDigits } from "@/lib/digits"

type Settings = { enabled: boolean; tokens: { id: string; name: string }[];
  pairings: { id: string; tokenId: string; senderId: string; chatId: string; confirmedAt: string | null; reportChatId: string | null }[] }
const problem = (e: unknown) => {
  const message = e instanceof Error ? e.message : ""
  if (message.includes("owner_password_invalid")) return "رمز عبور درست نیست."
  if (message.includes("relay_disabled") || message.includes("relay_not_configured")) return "اتصال تلگرام هنوز فعال و تنظیم نشده است."
  if (message.includes("invalid_pairing")) return "شناسه‌های عددی یا ورودی فرم معتبر نیستند."
  return "درخواست انجام نشد؛ اتصال و تنظیمات را بررسی کنید و دوباره تلاش کنید."
}
export function TelegramPairingView() {
  const [data, setData] = useState<Settings | null>(null), [error, setError] = useState("")
  const [tokenId, setTokenId] = useState(""), [senderId, setSenderId] = useState(""), [chatId, setChatId] = useState("")
  const [password, setPassword] = useState(""), [accepted, setAccepted] = useState(false), [busy, setBusy] = useState(false)
  const [challenge, setChallenge] = useState<{ challenge: string; expiresAt: string } | null>(null)
  const [revokeConfirm, setRevokeConfirm] = useState(false)
  const reload = useCallback(async () => {
    try { const state = await apiFetch<Settings>("/api/v1/telegram/pairing"); setData(state); setError("") }
    catch (e) { setError(problem(e)) }
  }, [])
  useEffect(() => {
    let mounted = true
    apiFetch<Settings>("/api/v1/telegram/pairing")
      .then((state) => { if (mounted) { setData(state); setError("") } })
      .catch((e: unknown) => { if (mounted) setError(problem(e)) })
    return () => { mounted = false }
  }, [])
  useEffect(() => {
    if (!challenge) return
    const timer = setTimeout(() => setChallenge(null), Math.max(0, Date.parse(challenge.expiresAt) - Date.now()))
    return () => clearTimeout(timer)
  }, [challenge])
  async function approve(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError(""); setChallenge(null)
    try {
      const created = await apiFetch<{ challenge: string; expiresAt: string }>("/api/v1/telegram/pairing", {
        method: "POST", body: { tokenId, senderId: toLatinDigits(senderId).trim(), chatId: toLatinDigits(chatId).trim(), password },
      })
      setChallenge(created); await reload()
    } catch (e) { setError(problem(e)) }
    finally { setBusy(false); setPassword("") }
  }
  async function revoke() {
    setBusy(true); setError("")
    try { await apiFetch("/api/v1/telegram/pairing", { method: "DELETE" }); setChallenge(null); setRevokeConfirm(false); await reload() }
    catch (e) { setError(problem(e)) }
    finally { setBusy(false) }
  }
  return <div className="flex flex-col" dir="rtl">
    <PageHeader title="اتصال خصوصی تلگرام" />
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-5 py-6">
      <p className="text-sm text-muted-foreground">گفت‌وگوی خصوصی فقط خودتان با @ExampleRelayBot. پاسخِ دارای اطلاعات بیمار و نام افراد فقط به «گروه گزارش» می‌رود: ربات را به گروه خودتان اضافه کنید و همان‌جا از حساب جفت‌شده بفرستید /link. هر تغییر در ویشنو از تلگرام، اول در همان گفت‌وگو تکرار و با تأیید شما انجام می‌شود.</p>
      {error && <p role="alert" className="rounded-xl border p-3 text-sm">{error} <Button type="button" variant="ghost" onClick={() => { void reload() }}>تلاش دوباره</Button></p>}
      {!data && !error && <p role="status">در حال خواندن تنظیمات…</p>}
      {data && !data.enabled && <p role="status">اتصال غیرفعال است. ابتدا تنظیمات امن سرور و انتشارِ تأییدشده باید انجام شود.</p>}
      {data?.enabled && <>
        <form onSubmit={approve} className="space-y-4 rounded-2xl border bg-card p-4">
          <h2 className="font-medium">تأیید حساب و گفت‌وگوی خودتان</h2>
          <div className="space-y-1.5"><Label htmlFor="telegram-token">اتصال فعلی ChatGPT</Label>
            <select id="telegram-token" required value={tokenId} onChange={(e) => setTokenId(e.target.value)} className="h-10 w-full rounded-xl border bg-background px-3 text-sm">
              <option value="">اتصال را انتخاب کنید</option>{data.tokens.map((t) => <option key={t.id} value={t.id}>{t.name} — {t.id.slice(-8)}</option>)}
            </select>{!data.tokens.length && <p className="text-sm text-muted-foreground">اتصال OAuth فعال موجود نیست؛ اتصال فعلی ChatGPT را بررسی کنید.</p>}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5"><Label htmlFor="telegram-sender">شناسهٔ عددی حساب تلگرام شما</Label><Input id="telegram-sender" required dir="ltr" inputMode="numeric" value={senderId} onChange={(e) => setSenderId(e.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor="telegram-chat">شناسهٔ عددی گفت‌وگوی خصوصی</Label><Input id="telegram-chat" required dir="ltr" inputMode="numeric" value={chatId} onChange={(e) => setChatId(e.target.value)} /></div>
          </div>
          <p className="text-xs text-muted-foreground">نام کاربری کافی نیست؛ شناسه‌ها را از حساب و گفت‌وگوی خودتان بررسی کنید. ساخت کد جدید، اتصال قبلی تلگرام و اشتراک‌های آن را لغو می‌کند.</p>
          <div className="space-y-1.5"><Label htmlFor="telegram-password">رمز حساب مالک برای تأیید</Label><Input id="telegram-password" required type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></div>
          <label className="flex items-start gap-2 text-sm"><input required type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="mt-1" />تأیید می‌کنم این حساب و گفت‌وگو متعلق به خودم است.</label>
          <Button type="submit" disabled={busy || !accepted || !data.tokens.length}>{busy ? "در حال تأیید…" : "تأیید و ساخت کد پنج‌دقیقه‌ای"}</Button>
        </form>
        {challenge && <div role="status" className="space-y-3 rounded-xl border p-4">
          <p className="text-sm">این کد یک‌بارمصرف را در همان گفت‌وگوی ChatGPT به dot بدهید و تأیید اتصال تلگرام را بخواهید. کد را در تلگرام یا جای دیگری نفرستید.</p>
          <code dir="ltr" className="block break-all select-all rounded-lg bg-muted p-3 text-sm">{challenge.challenge}</code>
          <p className="text-xs">بعد از پنج دقیقه کد منقضی می‌شود.</p>
        </div>}
        <div className="space-y-3 rounded-xl border p-4">
          <h2 className="font-medium">وضعیت اتصال</h2>
          {!data.pairings.length ? <p className="text-sm">حسابی متصل نیست.</p> : data.pairings.map((p) => <p key={p.id} className="break-all text-sm">حساب {toPersianDigits(p.senderId)}؛ گفت‌وگو {toPersianDigits(p.chatId)} — {p.confirmedAt ? "تأیید شده" : "منتظر تأیید کد در ChatGPT"} — گروه گزارش: {p.reportChatId ? <span dir="ltr">{toPersianDigits(p.reportChatId)}</span> : "هنوز ثبت نشده (در گروه بفرستید /link)"}</p>)}
          {!revokeConfirm ? <Button type="button" variant="outline" disabled={busy || !data.pairings.length} onClick={() => setRevokeConfirm(true)}>لغو اتصال تلگرام</Button>
            : <div className="space-y-2"><p className="text-sm">همهٔ اتصال‌های تلگرام، اشتراک‌ها و ارسال‌های منتظر این کلینیک لغو شوند؟ اتصال ویشنو در ChatGPT حفظ می‌شود.</p><div className="flex gap-2"><Button type="button" disabled={busy} onClick={() => { void revoke() }}>بله، اتصال تلگرام لغو شود</Button><Button type="button" variant="ghost" disabled={busy} onClick={() => setRevokeConfirm(false)}>انصراف</Button></div></div>}
        </div>
      </>}
    </div>
  </div>
}
