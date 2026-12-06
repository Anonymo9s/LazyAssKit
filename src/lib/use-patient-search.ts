"use client"

import * as React from "react"
import { apiFetch } from "@/components/fetcher"

export type PatientHit = { id: string; code: string; name: string; phone: string | null }

const PAGE_SIZE = 8

/**
 * جست‌وجوی بیمار با صفحه‌بندی افزایشی — چهار پیکِر بیمار (پذیرش، نوبت،
 * ثبت خدمت، تبدیل سرنخ) همین منطق را داشتند، فقط این‌جا یک‌بار نوشته شده.
 * جست‌وجوی تازه صفحه را از ۱ شروع می‌کند؛ `loadMore` صفحهٔ بعد را روی نتایج
 * قبلی می‌چسباند.
 */
export function usePatientSearch<T extends { id: string } = PatientHit>(
  query: string,
  pageSize = PAGE_SIZE,
) {
  const [rows, setRows] = React.useState<T[]>([])
  const [total, setTotal] = React.useState(0)
  const [loadedQuery, setLoadedQuery] = React.useState("")
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  // صفحهٔ جاری فقط برای درخواستِ بعدی لازم است، نه رندر — یک ref کافی است و
  // دیگر لازم نیست بابتش setState همگام در بدنهٔ effect بزنیم (قاعدهٔ
  // set-state-in-effect)
  const pageRef = React.useRef(1)
  const requestIdRef = React.useRef(0)

  const fetchPage = React.useCallback(
    (q: string, page: number) => {
      const id = ++requestIdRef.current
      setLoading(true)
      setError(null)
      apiFetch<{ rows: T[]; total: number }>(
        `/api/v1/patients?q=${encodeURIComponent(q)}&page=${page}&pageSize=${pageSize}`,
      )
        .then((r) => {
          if (requestIdRef.current !== id) return
          setRows((prev) => (page === 1 ? r.rows : [...prev, ...r.rows]))
          setTotal(r.total)
          setLoadedQuery(q)
        })
        .catch((e: Error) => {
          if (requestIdRef.current !== id) return
          setError(e.message)
          // نتیجهٔ جست‌وجوی قبلی نباید جای نتیجهٔ این رشته دیده شود (فاز ۴)
          if (page === 1) {
            setRows([])
            setTotal(0)
          }
        })
        .finally(() => {
          if (requestIdRef.current === id) setLoading(false)
        })
    },
    [pageSize],
  )

  React.useEffect(() => {
    const q = query.trim()
    pageRef.current = 1
    if (!q) {
      // درخواست معلق را بی‌اثر کن؛ پاک‌کردن state هم داخل تایمر می‌ماند
      requestIdRef.current++
      const t = window.setTimeout(() => {
        setRows([])
        setTotal(0)
        setLoadedQuery("")
        setError(null)
        setLoading(false)
      }, 0)
      return () => window.clearTimeout(t)
    }
    // خطای رشتهٔ قبلی در دورهٔ انتظارِ رشتهٔ تازه نمی‌ماند
    const clear = window.setTimeout(() => setError(null), 0)
    const timeout = window.setTimeout(() => fetchPage(q, 1), 300)
    return () => {
      window.clearTimeout(clear)
      window.clearTimeout(timeout)
    }
  }, [query, fetchPage])

  const trimmed = query.trim()
  // «در حال جست‌وجو» تا وقتی نتیجهٔ همین رشتهٔ دقیق نرسیده — دورهٔ انتظارِ
  // debounce را هم می‌پوشاند، نه فقط زمانِ خودِ fetch
  // خطا هم انتظار را تمام می‌کند (فاز ۴) — وگرنه بعد از یک درخواستِ شکست‌خورده
  // `loadedQuery` هرگز به رشته نمی‌رسید و «در حال جست‌وجو» تا ابد می‌ماند
  const searching = trimmed !== "" && !error && (loading || loadedQuery !== trimmed)
  const hasMore = rows.length < total

  const loadMore = React.useCallback(() => {
    const q = query.trim()
    if (!q) return
    pageRef.current += 1
    fetchPage(q, pageRef.current)
  }, [query, fetchPage])

  // نتیجهٔ همان جست‌وجو را دوباره می‌خواند — مثلاً بعد از ساخت پروندهٔ تازه
  const refresh = React.useCallback(() => {
    const q = query.trim()
    if (!q) return
    pageRef.current = 1
    fetchPage(q, 1)
  }, [query, fetchPage])

  return { rows, total, searching, error, hasMore, loadMore, refresh }
}
