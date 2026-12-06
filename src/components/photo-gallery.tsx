"use client"

// گالری قبل/بعد پرونده (طرح `1e`، دکمهٔ «گالری قبل/بعد»).
//
// هم در پروندهٔ بیمار می‌نشیند هم در پنل پزشک، پس جزء مشترک است نه بخشی از
// یک صفحه. بایت هر عکس از `GET /photos/:id` می‌آید — هیچ مسیر ایستایی نیست.
import * as React from "react"
import { toast } from "sonner"
import { ChevronLeft, ChevronRight, Columns2, ImagePlus, Trash2 } from "lucide-react"

import { apiFetch } from "@/components/fetcher"
import { JalaliDatePicker } from "@/components/jalali-date-picker"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { formatJalaliLong } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import { MAX_PHOTO_BYTES } from "@/lib/photos-shared"

export type PatientPhoto = {
  id: string
  kind: "before" | "after"
  appointmentId: string | null
  zone: string | null
  takenAt: string
  note: string | null
  uploaderName: string | null
}

const KIND_LABEL: Record<PatientPhoto["kind"], string> = { before: "قبل", after: "بعد" }

/** عنوانِ یک‌خطی که هم در برچسب کاشی می‌آید هم در `alt` و هم سرِ بزرگ‌نمایی */
function captionOf(photo: PatientPhoto): string {
  return `${KIND_LABEL[photo.kind]}${photo.zone ? ` — ${photo.zone}` : ""}`
}

/** ابردادهٔ زیر عکس در بزرگ‌نمایی و مقایسه — یک شکل در هر دو جا */
function PhotoMeta({ photo }: { photo: PatientPhoto }) {
  return (
    <div className="space-y-[4px]">
      <div className="text-[12.5px] font-medium">{captionOf(photo)}</div>
      <div className="text-[11px] text-muted-foreground">
        {formatJalaliLong(photo.takenAt)}
        {photo.uploaderName ? ` · ${photo.uploaderName}` : ""}
      </div>
      {photo.note && (
        <p className="whitespace-pre-wrap text-[12px] leading-6 text-foreground/90">{photo.note}</p>
      )}
    </div>
  )
}

export function PhotoGallery({
  patientId,
  appointmentId,
  visitFocus,
  zone,
  className,
}: {
  patientId: string
  /** نوبتِ جاری ویزیت — روی آپلود و فیلتر «این ویزیت» */
  appointmentId?: string | null
  /** فقط عکس‌های همین نوبت را نشان بده */
  visitFocus?: boolean
  /** ناحیهٔ نقشهٔ `1e` — عکسِ تازه با همین برچسب ثبت می‌شود */
  zone?: string | null
  className?: string
}) {
  const [rows, setRows] = React.useState<PatientPhoto[]>([])
  // نقش را سرور می‌گوید (پاسخ فهرست)، چون این جزء کلاینتی است
  const [canDelete, setCanDelete] = React.useState(false)
  const [canUpload, setCanUpload] = React.useState(false)
  const [loading, setLoading] = React.useState(true)
  const [pending, setPending] = React.useState(false)
  const [kind, setKind] = React.useState<PatientPhoto["kind"]>("before")
  const inputRef = React.useRef<HTMLInputElement>(null)

  // فایلِ انتخاب‌شده تا لحظهٔ تأیید نگه داشته می‌شود تا `note` و `takenAt` هم
  // با همان درخواست بروند؛ `API` هر دو را از `v1.28` می‌گیرد
  const [draft, setDraft] = React.useState<{ file: File; url: string } | null>(null)
  const [note, setNote] = React.useState("")
  const [takenAt, setTakenAt] = React.useState<Date | null>(new Date())

  const [activeId, setActiveId] = React.useState<string | null>(null)
  /** عکسی که کاربر خواسته پاک شود و هنوز تأیید نکرده */
  const [deleting, setDeleting] = React.useState<PatientPhoto | null>(null)
  // انتخابِ مقایسه: حداکثر دو تا، سومی قدیمی‌ترین را بیرون می‌کند
  const [picked, setPicked] = React.useState<string[]>([])
  const [comparing, setComparing] = React.useState(false)

  const reload = React.useCallback(() => {
    apiFetch<{ rows: PatientPhoto[]; canDelete: boolean; canUpload: boolean }>(
      `/api/v1/patients/${patientId}/photos`,
    )
      .then((r) => {
        setRows(r.rows)
        setCanDelete(r.canDelete)
        setCanUpload(r.canUpload)
      })
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setLoading(false))
  }, [patientId])

  React.useEffect(reload, [reload])

  // رفتن از صفحه با پیش‌نویسِ باز، بایتِ عکس (تا هشت مگابایت) را تا پایان عمرِ
  // تب زنده نگه می‌داشت — `closeDraft` فقط مسیرِ «انصراف» را می‌گرفت
  React.useEffect(() => {
    if (!draft) return
    return () => URL.revokeObjectURL(draft.url)
  }, [draft])

  function closeDraft() {
    // آزادکردنِ `URL` کارِ `effect` بالاست، نه این‌جا: اثرِ جانبی داخل
    // به‌روزرسانیِ حالت را `StrictMode` دوبار اجرا می‌کند
    setDraft(null)
    setNote("")
    setTakenAt(new Date())
    if (inputRef.current) inputRef.current.value = ""
  }

  function pickFile(file: File) {
    if (file.size > MAX_PHOTO_BYTES) {
      toast.error("حجم عکس بیش از ۸ مگابایت است")
      if (inputRef.current) inputRef.current.value = ""
      return
    }
    setNote("")
    setTakenAt(new Date())
    setDraft({ file, url: URL.createObjectURL(file) })
  }

  async function upload() {
    if (!draft) return
    const form = new FormData()
    form.append("file", draft.file)
    form.append("kind", kind)
    if (zone) form.append("zone", zone)
    if (appointmentId) form.append("appointmentId", appointmentId)
    if (note.trim()) form.append("note", note.trim())
    form.append("takenAt", (takenAt ?? new Date()).toISOString())

    setPending(true)
    try {
      // `apiFetch` بدنه را `JSON` می‌کند، پس آپلود مستقیم `fetch` می‌زند
      const response = await fetch(`/api/v1/patients/${patientId}/photos`, {
        method: "POST",
        body: form,
      })
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null
        throw new Error(body?.error ?? "بارگذاری عکس ناموفق بود")
      }
      toast.success("عکس ثبت شد")
      closeDraft()
      reload()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPending(false)
    }
  }

  async function remove(id: string) {
    setDeleting(null)
    try {
      await apiFetch(`/api/v1/photos/${id}`, { method: "DELETE" })
      toast.success("عکس حذف شد")
      setRows((list) => list.filter((r) => r.id !== id))
      setPicked((list) => list.filter((p) => p !== id))
      setActiveId((current) => (current === id ? null : current))
      // `Radix` وقتی `open` از بیرون `false` می‌شود `onOpenChange` را صدا
      // نمی‌زند، پس بی این خط `comparing` روشن می‌ماند و انتخابِ بعدی پنجرهٔ
      // مقایسه را بی‌کلیک باز می‌کرد (یافتهٔ بازبینی v1.40)
      setComparing(false)
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  function togglePick(id: string) {
    // بی این، حذفِ یکی از دو عکسِ در حالِ مقایسه پنجره را می‌بست ولی `comparing`
    // روشن می‌ماند و انتخابِ بعدی پنجره را ناخواسته دوباره باز می‌کرد
    setComparing(false)
    setPicked((list) =>
      list.includes(id) ? list.filter((p) => p !== id) : [...list, id].slice(-2),
    )
  }

  const shown = rows.filter((r) => {
    if (visitFocus && appointmentId && r.appointmentId !== appointmentId) return false
    if (zone && r.zone !== zone) return false
    return true
  })
  const activeIndex = activeId ? shown.findIndex((r) => r.id === activeId) : -1
  const active = activeIndex >= 0 ? shown[activeIndex] : null
  // «قبل» همیشه اول می‌آید تا در `RTL` سمت راست — یعنی اولین چیزی که خوانده
  // می‌شود — بنشیند؛ ترتیبِ کلیک کاربر نباید مقایسه را وارونه کند
  const pickedRows = picked
    .map((id) => shown.find((r) => r.id === id))
    .filter((r): r is PatientPhoto => Boolean(r))
    .sort((a, b) => Number(a.kind === "after") - Number(b.kind === "after"))

  /** جهت در `RTL` وارونه است: پیکانِ چپ جلو می‌رود، راست عقب */
  function step(delta: number) {
    if (activeIndex < 0 || shown.length < 2) return
    const next = (activeIndex + delta + shown.length) % shown.length
    setActiveId(shown[next].id)
  }

  return (
    <section className={`rounded-2xl border bg-card px-[18px] py-[16px] ${className ?? ""}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[13.5px] font-medium">گالری قبل/بعد</h2>
          <p className="mt-[4px] text-[11px] text-muted-foreground">
            {zone ? `ناحیهٔ ${zone} · ` : ""}
            {toPersianDigits(String(shown.length))} عکس
          </p>
        </div>
        {/* موبایل: دو ردیف. چهار کنترل در یک ردیف ۴۰۲ پیکسلی می‌پیچید و
            «مقایسه» که تا انتخاب دوتایی غیرفعال است گم می‌شد */}
        <div className="flex items-center gap-[8px] max-md:w-full max-md:flex-col max-md:items-stretch">
          <Button
            type="button"
            variant="outline"
            disabled={pickedRows.length !== 2}
            onClick={() => setComparing(true)}
            className="h-[38px] rounded-[10px] px-[13px] text-[12.5px] max-md:order-2 max-md:h-[44px]"
          >
            <Columns2 className="size-[15px]" strokeWidth={1.5} />
            مقایسه
            {pickedRows.length > 0 ? ` (${toPersianDigits(String(pickedRows.length))}/۲)` : ""}
          </Button>
          <div
            className={
              canUpload ? "flex items-center gap-[8px] max-md:order-1 max-md:w-full" : "hidden"
            }
          >
            {/* کلید قبل/بعد: زمینهٔ فرورفته، خانهٔ فعال ته‌رنگ رنگ اصلی */}
            <div className="flex gap-[4px] rounded-[10px] bg-muted p-[3px]">
              {(["before", "after"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={kind === k}
                  onClick={() => setKind(k)}
                  className={`rounded-[8px] px-[13px] py-[6px] text-[12px] transition-colors max-md:min-h-[44px] ${
                    kind === k
                      ? "bg-primary/20 font-medium text-accent-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {KIND_LABEL[k]}
                </button>
              ))}
            </div>
            <Label htmlFor={`photo-${patientId}`} className="sr-only">
              افزودن عکس
            </Label>
            <input
              ref={inputRef}
              id={`photo-${patientId}`}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) pickFile(file)
              }}
            />
            <Button
              type="button"
              variant="accent"
              disabled={pending}
              onClick={() => inputRef.current?.click()}
              className="h-[38px] rounded-[10px] px-[14px] text-[12.5px] max-md:h-[44px] max-md:flex-1"
            >
              <ImagePlus className="size-[15px]" strokeWidth={1.5} />
              {`افزودن عکس ${KIND_LABEL[kind]}`}
            </Button>
          </div>
        </div>
      </div>

      {loading ? (
        <p className="py-8 text-center text-[12px] text-muted-foreground">در حال بارگذاری…</p>
      ) : shown.length === 0 ? (
        <p className="mt-[14px] rounded-[13px] border border-dashed p-8 text-center text-[12px] text-muted-foreground">
          هنوز عکسی ثبت نشده
        </p>
      ) : (
        <div className="mt-[14px] grid grid-cols-2 gap-[12px] sm:grid-cols-3 lg:grid-cols-4">
          {shown.map((photo) => (
            <figure key={photo.id} className="relative overflow-hidden rounded-[13px] border bg-muted">
              <button
                type="button"
                onClick={() => setActiveId(photo.id)}
                aria-label={`بزرگ‌نمایی ${captionOf(photo)}`}
                className="block w-full cursor-zoom-in"
              >
                {/* `next/image` اینجا کمکی نمی‌کند: مسیر محافظت‌شده است و بهینه‌ساز
                    به آن دسترسی ندارد. `loading=lazy` همان کارِ لازم را می‌کند */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/v1/photos/${photo.id}`}
                  alt={captionOf(photo)}
                  loading="lazy"
                  className="aspect-square w-full object-cover"
                />
              </button>
              <button
                type="button"
                aria-pressed={picked.includes(photo.id)}
                aria-label={`انتخاب ${captionOf(photo)} برای مقایسه`}
                onClick={() => togglePick(photo.id)}
                // ۲۲ پیکسل نصف کف لمسی است؛ روی موبایل ۲۸ با ناحیهٔ ضربهٔ ۴۴
                className={`absolute top-[8px] end-[8px] size-[22px] rounded-full border text-[11px] leading-[20px] transition-colors max-md:size-[28px] max-md:leading-[26px] max-md:after:absolute max-md:after:left-1/2 max-md:after:top-1/2 max-md:after:size-[44px] max-md:after:-translate-x-1/2 max-md:after:-translate-y-1/2 max-md:after:content-[''] ${
                  picked.includes(photo.id)
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-white/70 bg-black/35 text-white hover:bg-black/55"
                }`}
              >
                {/* شماره از `pickedRows` می‌آید نه از ترتیبِ کلیک، وگرنه عکسِ
                    نشان‌دارِ «۲» در پنجرهٔ مقایسه اول می‌نشست */}
                {picked.includes(photo.id)
                  ? toPersianDigits(String(pickedRows.findIndex((r) => r.id === photo.id) + 1))
                  : "+"}
              </button>
              <figcaption className="flex items-center justify-between gap-2 px-[10px] py-[8px]">
                <div className="min-w-0">
                  <div className="truncate text-[11.5px] font-medium">
                    {KIND_LABEL[photo.kind]}
                    {photo.zone ? ` · ${photo.zone}` : ""}
                  </div>
                  <div className="mt-[2px] truncate text-[10.5px] text-muted-foreground">
                    {formatJalaliLong(photo.takenAt)}
                  </div>
                  {photo.note && (
                    <div className="mt-[2px] truncate text-[10.5px] text-muted-foreground">
                      {photo.note}
                    </div>
                  )}
                </div>
                {canDelete && (
                  <button
                    type="button"
                    aria-label="حذف عکس"
                    // عکس بیمار برگشت‌ناپذیر است و آیکن ۱۴ پیکسلی بدون تأیید،
                    // یک لمس تصادفی تا نابودی فاصله داشت
                    onClick={() => setDeleting(photo)}
                    className="relative flex-none text-muted-foreground transition-colors hover:text-destructive max-md:after:absolute max-md:after:left-1/2 max-md:after:top-1/2 max-md:after:size-[44px] max-md:after:-translate-x-1/2 max-md:after:-translate-y-1/2 max-md:after:content-['']"
                  >
                    <Trash2 className="size-[14px]" strokeWidth={1.5} />
                  </button>
                )}
              </figcaption>
            </figure>
          ))}
        </div>
      )}

      {/* افزودن عکس: پیش‌نمایش بعلاوهٔ یادداشت و تاریخ، چون هر دو را `API` می‌گیرد */}
      <Dialog open={Boolean(draft)} onOpenChange={(open) => !open && closeDraft()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{`افزودن عکس ${KIND_LABEL[kind]}`}</DialogTitle>
            <DialogDescription>
              {zone ? `ناحیهٔ ${zone}` : "یادداشت و تاریخ اختیاری‌اند"}
            </DialogDescription>
          </DialogHeader>
          {draft && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={draft.url}
              alt="پیش‌نمایش عکس"
              className="max-h-[38dvh] w-full rounded-[13px] border object-contain"
            />
          )}
          <div className="space-y-[6px]">
            <Label htmlFor={`photo-date-${patientId}`}>تاریخ عکس</Label>
            <JalaliDatePicker id={`photo-date-${patientId}`} value={takenAt} onChange={setTakenAt} />
          </div>
          <div className="space-y-[6px]">
            <Label htmlFor={`photo-note-${patientId}`}>یادداشت</Label>
            <Textarea
              id={`photo-note-${patientId}`}
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
              placeholder="مثلاً: جلسهٔ دوم، دو هفته پس از تزریق"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={closeDraft} disabled={pending}>
              انصراف
            </Button>
            <Button type="button" variant="accent" onClick={() => void upload()} disabled={pending}>
              {pending ? "در حال بارگذاری…" : "ثبت عکس"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* تأیید حذف — عکس بیمار برنمی‌گردد */}
      <Dialog open={Boolean(deleting)} onOpenChange={(open) => !open && setDeleting(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>این عکس برای همیشه پاک شود؟</DialogTitle>
            <DialogDescription>
              {deleting ? `${captionOf(deleting)} · ${formatJalaliLong(deleting.takenAt)}` : ""}
              {" — این کار برگشت ندارد."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleting(null)}>
              انصراف
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => deleting && void remove(deleting.id)}
            >
              پاک کن
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* بزرگ‌نمایی: پیکان چپ و راست بین عکس‌های همین فهرست می‌چرخد */}
      <Dialog open={Boolean(active)} onOpenChange={(open) => !open && setActiveId(null)}>
        <DialogContent
          className="sm:max-w-3xl"
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") step(1)
            else if (e.key === "ArrowRight") step(-1)
          }}
        >
          {active && (
            <>
              <DialogHeader>
                <DialogTitle>{captionOf(active)}</DialogTitle>
                <DialogDescription>
                  {`عکس ${toPersianDigits(String(activeIndex + 1))} از ${toPersianDigits(String(shown.length))}`}
                </DialogDescription>
              </DialogHeader>
              {/*
               * پیکان‌ها روی موبایل **روی** عکس شناور می‌شوند، نه کنارش: در
               * عرض ۴۰۲ همان دو دکمه عکس را به حدود ۳۲۰ پیکسل جمع می‌کردند و
               * یکی‌شان اصلاً در پرده نمی‌آمد.
               */}
              <div className="relative flex items-center gap-[8px] max-md:gap-0">
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  aria-label="عکس قبلی"
                  disabled={shown.length < 2}
                  onClick={() => step(-1)}
                  className="max-md:absolute max-md:end-[8px] max-md:top-1/2 max-md:z-10 max-md:size-[40px] max-md:-translate-y-1/2 max-md:bg-card/85"
                >
                  <ChevronRight className="size-[16px]" strokeWidth={1.5} />
                </Button>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/v1/photos/${active.id}`}
                  alt={captionOf(active)}
                  className="max-h-[62dvh] w-full rounded-[13px] object-contain"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  aria-label="عکس بعدی"
                  disabled={shown.length < 2}
                  onClick={() => step(1)}
                  className="max-md:absolute max-md:start-[8px] max-md:top-1/2 max-md:z-10 max-md:size-[40px] max-md:-translate-y-1/2 max-md:bg-card/85"
                >
                  <ChevronLeft className="size-[16px]" strokeWidth={1.5} />
                </Button>
              </div>
              <PhotoMeta photo={active} />
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* مقایسه: دو عکسِ انتخاب‌شده کنار هم، هر کدام با ابردادهٔ خودش */}
      <Dialog open={comparing && pickedRows.length === 2} onOpenChange={setComparing}>
        <DialogContent className="sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>مقایسهٔ دو عکس</DialogTitle>
            <DialogDescription>
              {pickedRows.map((p) => captionOf(p)).join(" و ")}
            </DialogDescription>
          </DialogHeader>
          {/*
           * موبایل: دو نیمهٔ افقی، هر کدام سقفِ `32dvh`. با `sm:grid-cols-2`ِ
           * تنها، زیر نقطهٔ شکست هر دو عکس تمام‌ارتفاع زیر هم می‌نشستند و در
           * `402×874` فقط **یکی** در پرده دیده می‌شد — یعنی دکمهٔ «مقایسه»
           * روی گوشی اصلاً مقایسه نمی‌کرد.
           */}
          <div className="grid gap-[14px] sm:grid-cols-2">
            {pickedRows.map((photo) => (
              <div key={photo.id} className="space-y-[8px]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/v1/photos/${photo.id}`}
                  alt={captionOf(photo)}
                  className="max-h-[52dvh] w-full rounded-[13px] border object-contain max-sm:max-h-[32dvh]"
                />
                <PhotoMeta photo={photo} />
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </section>
  )
}
