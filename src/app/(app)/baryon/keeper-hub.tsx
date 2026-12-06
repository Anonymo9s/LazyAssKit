"use client"

// هاب Vishnu Keeper — راهنمای توکن/MCP، صف تحلیل، و فعالیت اخیر. بدون چت مدل داخل کلینیک.
import * as React from "react"
import Link from "next/link"
import { ExternalLink, KeyRound, Loader2, RefreshCw } from "lucide-react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { useSession } from "@/components/session-context"
import { StatusPill } from "@/components/design-bits"
import { Button } from "@/components/ui/button"
import { formatJalali } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"

type AnalysisJob = {
  id: string
  campaignId: string
  status: "pending" | "claimed" | "completed" | "failed"
  prompt: string
  claimedAt: string | null
  createdAt: string
}

type AuditRow = {
  id: string
  at: string
  action: string
  entity: string
  entityId: string | null
  diff: Record<string, unknown> | null
}

const STATUS_LABEL: Record<AnalysisJob["status"], string> = {
  pending: "در صف",
  claimed: "گرفته‌شده",
  completed: "تمام",
  failed: "ناموفق",
}

export function KeeperHub() {
  const session = useSession()
  const [jobs, setJobs] = React.useState<AnalysisJob[] | null>(null)
  const [logs, setLogs] = React.useState<AuditRow[] | null>(null)
  const [busy, setBusy] = React.useState(false)

  async function load() {
    setBusy(true)
    try {
      const [queue, audit] = await Promise.all([
        apiFetch<{ jobs: AnalysisJob[] }>("/api/v1/sms-analysis-jobs"),
        apiFetch<{ rows: AuditRow[] }>("/api/v1/audit-logs?entity=sms_analysis_job&pageSize=20"),
      ])
      setJobs(queue.jobs)
      setLogs(audit.rows)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "خواندن هاب نشد")
      setJobs((prev) => prev ?? [])
      setLogs((prev) => prev ?? [])
    } finally {
      setBusy(false)
    }
  }

  React.useEffect(() => {
    let dropped = false
    Promise.all([
      apiFetch<{ jobs: AnalysisJob[] }>("/api/v1/sms-analysis-jobs"),
      apiFetch<{ rows: AuditRow[] }>("/api/v1/audit-logs?entity=sms_analysis_job&pageSize=20"),
    ])
      .then(([queue, audit]) => {
        if (dropped) return
        setJobs(queue.jobs)
        setLogs(audit.rows)
      })
      .catch((e: Error) => {
        if (dropped) return
        toast.error(e.message)
        setJobs([])
        setLogs([])
      })
    return () => {
      dropped = true
    }
  }, [])

  return (
    <div className="flex flex-col gap-6">
      <section className="rounded-2xl border bg-card p-4">
        <h2 className="font-heading text-base font-medium">اتصال Vishnu Keeper</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          دستیار روی <strong className="font-medium text-foreground">Grok Bot</strong> ابری xAI اجرا می‌شود و از راه
          Remote MCP به کلینیک وصل است. داخل کلینیک چت مدل نداریم.
        </p>
        <dl className="mt-3 grid gap-2 text-[12.5px] sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">نشانی MCP</dt>
            <dd className="font-mono text-[11px] break-all">https://clinic.example.com/api/mcp</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">سرآیند احراز</dt>
            <dd className="font-mono text-[11px]">Authorization: Bearer lak_…</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">نام توکن</dt>
            <dd>
              دقیقاً <span className="font-medium">Vishnu Keeper</span> با دامنه{" "}
              <span className="font-mono text-[11px]">baryon</span>
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">ساخت توکن</dt>
            <dd>
              {session.owner ? (
                <Link href="/api-tokens" className="inline-flex items-center gap-1 underline">
                  <KeyRound className="size-3.5" />
                  توکن‌های API
                </Link>
              ) : (
                <span className="text-muted-foreground">
                  فقط <span className="font-medium text-foreground">مالک سیستم</span> — اگر «کاربران» را در منو
                  نمی‌بینید، این حساب مالک نیست.
                </span>
              )}
            </dd>
          </div>
        </dl>
        {session.owner ? (
          <div className="mt-3">
            <Button asChild size="sm">
              <Link href="/api-tokens">
                <KeyRound className="size-3.5" />
                ساخت توکن Vishnu Keeper
              </Link>
            </Button>
          </div>
        ) : (
          <p role="status" className="mt-3 text-[12px] text-muted-foreground">
            ساخت توکن از این حساب ممکن نیست. با مالک سیستم وارد شوید (همان کسی که منوی «کاربران» را می‌بیند).
          </p>
        )}
        <ol className="mt-3 list-decimal space-y-1 pe-5 text-[12px] text-muted-foreground">
          <li>توکن را با دامنه baryon و نام دقیق Vishnu Keeper بسازید و فقط در فیلد امن کانکتور Grok Bot ذخیره کنید.</li>
          <li>در Grok Bot کانکتور Remote HTTPS با نشانی بالا و سرآیند Authorization بسازید.</li>
          <li>Ask first را برای ارسال پیامک، ثبت بیمار و پرداخت روشن بگذارید.</li>
          <li>جزئیات در مخزن: docs/LAZYASS-KEEPER.md و docs/GROKBOT.md</li>
        </ol>
      </section>

      <section className="rounded-2xl border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-heading text-base font-medium">صف تحلیل کمپین</h2>
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void load()}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
            تازه‌سازی
          </Button>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          از بازاریابی پیامکی دکمهٔ «تحلیل Keeper» کار را در صف می‌گذارد. Keeper با MCP می‌گیرد و متن را می‌نویسد —
          پیامک خودکار نیست.
        </p>
        {!jobs ? (
          <p className="py-6 text-center text-xs text-muted-foreground">در حال خواندن صف…</p>
        ) : jobs.length === 0 ? (
          <p className="mt-3 rounded-xl border border-dashed py-8 text-center text-xs text-muted-foreground">
            کار بازی در صف نیست.{" "}
            <Link href="/sms-marketing" className="underline">
              بازاریابی پیامکی
            </Link>
          </p>
        ) : (
          <ul className="mt-3 space-y-2">
            {jobs.map((job) => (
              <li key={job.id} className="rounded-xl border px-3 py-2 text-[12px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <StatusPill tone={job.status === "claimed" ? "amber" : "gray"}>
                    {STATUS_LABEL[job.status]}
                  </StatusPill>
                  <span className="text-muted-foreground tabular-nums">{formatJalali(job.createdAt)}</span>
                </div>
                <p className="mt-1 line-clamp-2 text-muted-foreground">{job.prompt}</p>
                <p className="mt-1 font-mono text-[10px] text-muted-foreground">
                  job {job.id.slice(0, 8)}… · campaign {job.campaignId.slice(0, 8)}…
                </p>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-[11px] text-muted-foreground">
          <Link href="/sms-marketing" className="inline-flex items-center gap-1 underline">
            رفتن به تحلیل کمپین
            <ExternalLink className="size-3" />
          </Link>
        </p>
      </section>

      <section className="rounded-2xl border bg-card p-4">
        <h2 className="font-heading text-base font-medium">فعالیت تحلیل (حسابرسی)</h2>
        <p className="mt-1 text-xs text-muted-foreground">آخرین رویدادهای enqueue / claim / complete.</p>
        {!logs ? (
          <p className="py-6 text-center text-xs text-muted-foreground">در حال خواندن…</p>
        ) : logs.length === 0 ? (
          <p className="mt-3 rounded-xl border border-dashed py-8 text-center text-xs text-muted-foreground">
            هنوز ردیفی نیست.
          </p>
        ) : (
          <ul className="mt-3 divide-y text-[12px]">
            {logs.map((row) => (
              <li key={row.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <span>
                  <span className="font-medium">{row.action}</span>
                  <span className="text-muted-foreground"> · {row.entity}</span>
                </span>
                <span className="text-muted-foreground tabular-nums">
                  {toPersianDigits(formatJalali(row.at))}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-[11px] text-muted-foreground">
          <Link href="/audit" className="underline">
            دفتر حسابرسی کامل
          </Link>
        </p>
      </section>
    </div>
  )
}
