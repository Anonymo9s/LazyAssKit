"use client"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

const ALL_VALUE = "__all__"

export type RecallFiltersValue = {
  q: string
  kind: string
  state: string
  ownerLineId: string
  serviceId: string
  assigneeId: string
}

export type RecallFilterOption = {
  id: string
  name: string
}

type RecallFiltersProps = {
  filters: RecallFiltersValue
  ownerLines: RecallFilterOption[]
  services: RecallFilterOption[]
  assignees: RecallFilterOption[]
  onChange: (filters: RecallFiltersValue) => void
  onReset: () => void
  disabled?: boolean
  pending?: boolean
}

const KIND_OPTIONS = [
  { value: "touch_up", label: "ترمیم" },
  { value: "repeat", label: "تزریق دوم" },
  { value: "rebook", label: "نوبت مجدد" },
]

/** Sentinel: weekly list includes booked/dismissed (API `includeClosed=1`). */
export const RECALL_FILTER_INCLUDE_CLOSED = "all"

const STATE_OPTIONS = [
  { value: RECALL_FILTER_INCLUDE_CLOSED, label: "همه (شامل بسته‌شده)" },
  { value: "open", label: "باز" },
  { value: "snoozed", label: "موکول" },
  { value: "booked", label: "نوبت گرفت" },
  { value: "dismissed", label: "منصرف شد" },
]

/**
 * فیلترهای کنترل‌شدهٔ فهرست پیگیری. اجرای جست‌وجو و debounce عمداً در والد است.
 */
export function RecallFilters({
  filters,
  ownerLines,
  services,
  assignees,
  onChange,
  onReset,
  disabled = false,
  pending = false,
}: RecallFiltersProps) {
  const controlsDisabled = disabled
  const update = (field: keyof RecallFiltersValue, value: string) => {
    onChange({ ...filters, [field]: value })
  }
  const selectValue = (value: string) => value || ALL_VALUE
  const fromSelectValue = (value: string) => (value === ALL_VALUE ? "" : value)

  return (
    <section
      aria-label="فیلترهای پیگیری"
      aria-busy={pending || undefined}
      className="rounded-2xl border bg-card p-3 sm:p-4"
      dir="rtl"
    >
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-[minmax(16rem,1.5fr)_repeat(5,minmax(9rem,1fr))]">
        <div className="grid min-w-0 gap-1.5 sm:col-span-2 xl:col-span-1 2xl:col-span-1">
          <Label htmlFor="recall-filter-query">جست‌وجو</Label>
          <Input
            id="recall-filter-query"
            value={filters.q}
            onChange={(event) => update("q", event.target.value)}
            placeholder="نام، شماره یا کد پرونده"
            maxLength={64}
            autoComplete="off"
            disabled={controlsDisabled}
          />
        </div>

        <FilterSelect
          id="recall-filter-kind"
          label="نوع پیگیری"
          value={selectValue(filters.kind)}
          placeholder="همهٔ نوع‌ها"
          options={KIND_OPTIONS}
          disabled={controlsDisabled}
          onValueChange={(value) => update("kind", fromSelectValue(value))}
        />
        <FilterSelect
          id="recall-filter-state"
          label="وضعیت"
          value={selectValue(filters.state)}
          placeholder="باز و موکول"
          options={STATE_OPTIONS}
          disabled={controlsDisabled}
          onValueChange={(value) => update("state", fromSelectValue(value))}
        />
        <FilterSelect
          id="recall-filter-owner-line"
          label="لاین مالک پرونده"
          value={selectValue(filters.ownerLineId)}
          placeholder="همهٔ لاین‌ها"
          options={ownerLines.map(({ id, name }) => ({ value: id, label: name }))}
          disabled={controlsDisabled}
          onValueChange={(value) => update("ownerLineId", fromSelectValue(value))}
        />
        <FilterSelect
          id="recall-filter-service"
          label="خدمت"
          value={selectValue(filters.serviceId)}
          placeholder="همهٔ خدمت‌ها"
          options={services.map(({ id, name }) => ({ value: id, label: name }))}
          disabled={controlsDisabled}
          onValueChange={(value) => update("serviceId", fromSelectValue(value))}
        />
        <FilterSelect
          id="recall-filter-assignee"
          label="مسئول پیگیری"
          value={selectValue(filters.assigneeId)}
          placeholder="همهٔ مسئولان"
          options={[
            { value: "unassigned", label: "بدون مسئول" },
            ...assignees.map(({ id, name }) => ({ value: id, label: name })),
          ]}
          disabled={controlsDisabled}
          onValueChange={(value) => update("assigneeId", fromSelectValue(value))}
        />
      </div>

      <div className="mt-3 flex justify-end">
        <Button type="button" variant="outline" size="sm" onClick={onReset} disabled={controlsDisabled}>
          پاک‌کردن فیلترها
        </Button>
      </div>
    </section>
  )
}

function FilterSelect({
  id,
  label,
  value,
  placeholder,
  options,
  disabled,
  onValueChange,
}: {
  id: string
  label: string
  value: string
  placeholder: string
  options: ReadonlyArray<{ value: string; label: string }>
  disabled: boolean
  onValueChange: (value: string) => void
}) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={id} className="min-w-0 truncate" title={label}>
        {label}
      </Label>
      <Select value={value} onValueChange={onValueChange} disabled={disabled}>
        <SelectTrigger id={id} className="w-full min-w-0">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL_VALUE}>{placeholder}</SelectItem>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
