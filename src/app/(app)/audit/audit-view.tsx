"use client"

// دفتر حسابرسی — چه کسی، کِی، چه کرد. فقط خواندن؛ فیلترِ کاربر و موجودیت با
// کلیک روی همان خانه در ردیف پر می‌شود (فهرست کاربران برای مدیرِ غیرمالک بسته
// است، پس منوی کشویی کاربر نداریم — از خود ردیف‌ها می‌آید).
import * as React from "react"
import { toast } from "sonner"
import { ScrollText, X } from "lucide-react"

import { apiFetch } from "@/components/fetcher"
import { EmptyState, PageHeader, Skeleton, StatusPill, type PillTone } from "@/components/design-bits"
import { JalaliDatePicker } from "@/components/jalali-date-picker"
import { formatJalali, formatTehranTime, toIsoDateOnly } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import { ACTION_LABEL, ENTITY_LABEL, describeAudit } from "@/lib/audit-text"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

type AuditRow = {
  id: string
  at: string
  action: string
  entity: string
  entityId: string | null
  diff: Record<string, unknown> | null
  userId: string | null
  userName: string | null
}

// `ENTITY_LABEL` و برچسب کنش‌ها به `@/lib/audit-text` رفتند تا جمله‌ساز و صفحه
// یک منبع داشته باشند. اینجا فقط **رنگ** چیپ می‌ماند، که کار رابط است نه متن.
const ACTION_META: Record<string, { label: string; tone: PillTone }> = {
  create: { label: "ایجاد", tone: "green" },
  update: { label: "ویرایش", tone: "blue" },
  delete: { label: "حذف", tone: "red" },
  deactivate: { label: "غیرفعال‌سازی", tone: "red" },
  login: { label: "ورود", tone: "gray" },
  bulk_read: { label: "برداشت انبوه", tone: "amber" },
  confirm: { label: "تأیید", tone: "green" },
  convert: { label: "تبدیل", tone: "blue" },
  replace: { label: "جایگزینی", tone: "blue" },
  api_token_denied: { label: "ردِ توکن", tone: "red" },
  reset_password: { label: "بازنشانی رمز", tone: "amber" },
}

// نقشهٔ نام فیلدها و خلاصه‌ساز قدیمی (`diffSummary`) برداشته شدند: خروجی‌اش
// «برچسب: مقدارِ خام» بود و برای کسی که دنبال «کی این پرداخت را زد» می‌گشت
// ناخوانا. جایش `describeAudit` در `@/lib/audit-text` است که جملهٔ کامل فارسی
// می‌سازد و آزمون پذیرشِ خودش را دارد (`audit-text.test.ts`).

const ALL_ENTITIES = "all"
const PAGE_SIZE = 25

export function AuditView() {
  const [entity, setEntity] = React.useState(ALL_ENTITIES)
  const [entityId, setEntityId] = React.useState<string | null>(null)
  const [user, setUser] = React.useState<{ id: string; name: string } | null>(null)
  const [from, setFrom] = React.useState<Date | null>(null)
  const [to, setTo] = React.useState<Date | null>(null)
  const [page, setPage] = React.useState(1)
  const [rows, setRows] = React.useState<AuditRow[]>([])
  const [total, setTotal] = React.useState(0)
  const [loading, setLoading] = React.useState(true)

  const filtered = entity !== ALL_ENTITIES || !!entityId || !!user || !!from || !!to

  const reload = React.useCallback(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) })
    if (entity !== ALL_ENTITIES) params.set("entity", entity)
    if (entityId) params.set("entityId", entityId)
    if (user) params.set("user", user.id)
    if (from) params.set("from", toIsoDateOnly(from))
    if (to) params.set("to", toIsoDateOnly(to))
    apiFetch<{ rows: AuditRow[]; total: number }>(`/api/v1/audit-logs?${params}`)
      .then(({ rows, total }) => {
        setRows(rows)
        setTotal(total)
      })
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setLoading(false))
  }, [entity, entityId, user, from, to, page])

  React.useEffect(() => {
    reload()
  }, [reload])

  const resetPage = () => setPage(1)
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const entityLabel = (e: string) => ENTITY_LABEL[e] ?? e

  return (
    <div className="flex flex-col">
      <PageHeader
        eyebrow={total ? `${toPersianDigits(String(total))} رخداد` : "فقط مدیریت"}
        title="حسابرسی"
      />
      <div className="flex flex-col gap-4 px-[26px] py-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <Select
            value={entity}
            onValueChange={(v) => {
              setEntity(v)
              // فیلترِ شناسه مالِ موجودیتِ قبلی است — با تعویض نوع بی‌معنا می‌شود
              setEntityId(null)
              resetPage()
            }}
          >
            <SelectTrigger className="sm:w-44">
              <SelectValue placeholder="همهٔ موجودیت‌ها" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_ENTITIES}>همهٔ موجودیت‌ها</SelectItem>
              {Object.entries(ENTITY_LABEL).map(([key, label]) => (
                <SelectItem key={key} value={key}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="w-[150px]">
            <JalaliDatePicker
              value={from}
              onChange={(d) => {
                setFrom(d)
                resetPage()
              }}
              placeholder="از تاریخ"
            />
          </div>
          <div className="w-[150px]">
            <JalaliDatePicker
              value={to}
              onChange={(d) => {
                setTo(d)
                resetPage()
              }}
              placeholder="تا تاریخ"
            />
          </div>
          {user && (
            <FilterChip onClear={() => { setUser(null); resetPage() }}>
              کاربر: {user.name}
            </FilterChip>
          )}
          {entityId && (
            <FilterChip onClear={() => { setEntityId(null); resetPage() }}>
              فقط همین {entityLabel(entity)}
            </FilterChip>
          )}
        </div>

        {loading ? (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="rounded-2xl border bg-card">
            <EmptyState icon={ScrollText}>
              {filtered ? "رخدادی با این فیلترها پیدا نشد" : "هنوز رخدادی در دفتر حسابرسی ثبت نشده"}
            </EmptyState>
          </div>
        ) : (
          <div className="divide-y overflow-hidden rounded-2xl border bg-card">
            {rows.map((r) => {
              const action = ACTION_META[r.action] ?? {
                label: ACTION_LABEL[r.action] ?? r.action,
                tone: "gray" as PillTone,
              }
              const story = describeAudit(r)
              return (
                <div key={r.id} className="flex flex-col gap-[6px] px-4 py-[14px]">
                  {/* سطر یک: چه کسی، کِی، و چیپ کنش */}
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {r.userId ? (
                      <button
                        type="button"
                        title="فیلتر روی این کاربر"
                        className="text-[13px] font-medium hover:underline max-md:min-h-[44px]"
                        onClick={() => {
                          setUser({ id: r.userId!, name: r.userName ?? "بی‌نام" })
                          resetPage()
                        }}
                      >
                        {r.userName ?? "بی‌نام"}
                      </button>
                    ) : (
                      // مسیر توکن `baryon` کاربر انسانی ندارد
                      <span className="text-[13px] text-muted-foreground">توکن API</span>
                    )}
                    <span className="text-[11.5px] text-muted-foreground tabular-nums">
                      {formatJalali(r.at)} — {formatTehranTime(r.at)}
                    </span>
                    <span className="ms-auto">
                      <StatusPill tone={action.tone}>{action.label}</StatusPill>
                    </span>
                  </div>

                  {/* سطر دو: جملهٔ فارسی. جای ستون قدیمیِ «برچسب: مقدار» */}
                  <p className="text-[12.5px] leading-6">
                    {story.sentence}{" "}
                    {r.entityId && (
                      <button
                        type="button"
                        title="فقط رخدادهای همین ردیف"
                        // درون‌خطی است، پس `min-h` تنها با `inline-flex` می‌گیرد
                        className="text-accent-foreground hover:underline max-md:inline-flex max-md:min-h-[44px] max-md:items-center"
                        onClick={() => {
                          setEntity(r.entity)
                          setEntityId(r.entityId)
                          resetPage()
                        }}
                      >
                        (فقط همین {entityLabel(r.entity)})
                      </button>
                    )}
                  </p>

                  {story.changes.length > 0 && (
                    <ul className="flex flex-col gap-[3px] text-[12px] text-secondary-foreground">
                      {story.changes.slice(0, 3).map((line, i) => (
                        <li key={i}>• {line}</li>
                      ))}
                      {story.changes.length > 3 && (
                        <li className="text-muted-foreground">
                          و {toPersianDigits(String(story.changes.length - 3))} چیز دیگر هم عوض شد.
                        </li>
                      )}
                    </ul>
                  )}

                  {story.consequence && (
                    <p className="text-[12px] text-muted-foreground">{story.consequence}</p>
                  )}

                  {/* دادهٔ فنی حذف نمی‌شود، تا می‌شود: حسابرسی واقعی گاهی به
                      شناسهٔ کامل نیاز دارد */}
                  {r.diff && (
                    <details className="text-[11px] text-muted-foreground">
                      <summary className="cursor-pointer select-none py-[6px] max-md:min-h-[44px] max-md:content-center">
                        جزئیات فنی
                      </summary>
                      <pre
                        dir="ltr"
                        className="mt-1 overflow-x-auto rounded-[9px] bg-muted p-2 text-left font-mono text-[10.5px] whitespace-pre-wrap"
                      >
                        {JSON.stringify(r.diff, null, 1)}
                      </pre>
                    </details>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {total > PAGE_SIZE && (
          <div className="flex items-center justify-center gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              قبلی
            </Button>
            <span className="text-sm text-muted-foreground">
              {toPersianDigits(String(page))} از {toPersianDigits(String(totalPages))}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              بعدی
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}

/** چیپِ فیلترِ فعال با دکمهٔ حذف — فیلترهایی که از کلیک روی ردیف می‌آیند */
function FilterChip({ onClear, children }: { onClear: () => void; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-accent px-2.5 py-1 text-[11.5px] font-medium text-accent-foreground">
      {children}
      <button type="button" aria-label="حذف فیلتر" onClick={onClear}>
        <X className="size-3" />
      </button>
    </span>
  )
}
