"use client"

import * as React from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { apiFetch } from "@/components/fetcher"
import { CustomFieldsForm } from "@/components/custom-fields-form"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { CustomFieldDef } from "@/lib/custom-fields"
import { completePatientFieldIssues, PARTIAL_FILE_LABEL } from "@/lib/patient-file"
import { SOURCE_LABEL } from "@/app/(app)/marketing/lead-labels"

type PatientLite = {
  id: string
  name: string
  phone: string | null
  originLineId?: string | null
  custom?: Record<string, unknown>
}

/**
 * تکمیل پروندهٔ نیمه‌باز روی همان `patients.id` — همان فیلدهای اجباریِ فرم
 * ساخت کامل (نام، طریقه آشنایی برای مشتری کلینیک، فیلدهای سفارشی اجباری).
 */
export function CompletePatientFileDialog({
  open,
  onOpenChange,
  patient,
  onCompleted,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  patient: PatientLite | null
  onCompleted: (updated: { id: string; name: string; phone: string | null; fileStatus: "complete" }) => void
}) {
  const [name, setName] = React.useState("")
  const [phone, setPhone] = React.useState("")
  const [source, setSource] = React.useState("")
  const [sourceError, setSourceError] = React.useState<string | null>(null)
  const [custom, setCustom] = React.useState<Record<string, unknown>>({})
  const [defs, setDefs] = React.useState<CustomFieldDef[]>([])
  const [pending, setPending] = React.useState(false)
  const submittingRef = React.useRef(false)
  const clinicOwned = !patient?.originLineId

  const seedKey =
    open && patient
      ? `${patient.id}\0${patient.name}\0${patient.phone ?? ""}\0${patient.originLineId ?? ""}`
      : null
  const [appliedSeed, setAppliedSeed] = React.useState<string | null>(null)
  if (seedKey !== appliedSeed) {
    setAppliedSeed(seedKey)
    if (seedKey !== null && patient) {
      setName(patient.name)
      setPhone(patient.phone ?? "")
      setSource("")
      setSourceError(null)
      setCustom((patient.custom ?? {}) as Record<string, unknown>)
    }
  }

  React.useEffect(() => {
    if (!open) return
    let dropped = false
    apiFetch<CustomFieldDef[]>("/api/v1/custom-fields?entity=patient")
      .then((rows) => {
        if (!dropped) setDefs(rows)
      })
      .catch((e: Error) => {
        if (!dropped) toast.error(e.message)
      })
    return () => {
      dropped = true
    }
  }, [open])

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!patient || submittingRef.current || pending) return
    const issues = completePatientFieldIssues({
      name,
      phone: phone.trim() || null,
      originLineId: patient.originLineId ?? null,
      source: clinicOwned ? source || null : null,
    })
    if (issues[0]) {
      if (issues[0].path === "source") setSourceError(issues[0].message)
      else toast.error(issues[0].message)
      return
    }
    setSourceError(null)
    submittingRef.current = true
    setPending(true)
    try {
      const updated = await apiFetch<{
        id: string
        name: string
        phone: string | null
        fileStatus: "complete"
      }>(`/api/v1/patients/${patient.id}`, {
        method: "PATCH",
        body: {
          name,
          phone: phone.trim() || null,
          fileStatus: "complete",
          ...(clinicOwned && source ? { source } : {}),
          custom,
        },
      })
      toast.success("پرونده کامل شد")
      onOpenChange(false)
      onCompleted(updated)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      submittingRef.current = false
      setPending(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return
        onOpenChange(next)
      }}
    >
      <DialogContent className="sm:max-w-md" aria-busy={pending || undefined}>
        <DialogHeader>
          <DialogTitle>تکمیل پروندهٔ {PARTIAL_FILE_LABEL}</DialogTitle>
          <DialogDescription>
            تا پرونده کامل نشود خدمت، ویزیت، دوره و صندوق ثبت نمی‌شود. فیلدها همان ساخت
            پروندهٔ کامل‌اند — همان ردیف و نوبت‌ها می‌مانند.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <fieldset disabled={pending} className="contents">
          <div className="space-y-1.5">
            <Label htmlFor="cpf-name">نام</Label>
            <Input id="cpf-name" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cpf-phone">تلفن</Label>
            <Input
              id="cpf-phone"
              dir="ltr"
              className="text-right"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>
          {clinicOwned && (
            <div className="space-y-1.5">
              <Label htmlFor="cpf-source">طریقه آشنایی</Label>
              <Select
                value={source}
                onValueChange={(v) => {
                  setSource(v)
                  setSourceError(null)
                }}
              >
                <SelectTrigger
                  id="cpf-source"
                  className="w-full"
                  aria-invalid={sourceError ? true : undefined}
                  aria-describedby={sourceError ? "cpf-source-error" : undefined}
                >
                  <SelectValue placeholder="انتخاب کنید" />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(SOURCE_LABEL).map(([key, label]) => (
                    <SelectItem key={key} value={key}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {sourceError && (
                <p id="cpf-source-error" role="alert" className="text-xs text-destructive">
                  {sourceError}
                </p>
              )}
            </div>
          )}
          <CustomFieldsForm defs={defs} values={custom} onChange={setCustom} />
          </fieldset>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              بعداً
            </Button>
            <Button type="submit" disabled={pending || !patient} aria-busy={pending || undefined}>
              {pending ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  در حال ذخیره…
                </>
              ) : (
                "کامل کردن پرونده"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
