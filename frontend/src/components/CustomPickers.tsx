import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  CalendarBlank,
  CaretDoubleLeft,
  CaretDoubleRight,
  CaretDown,
  CaretLeft,
  CaretRight,
  Check,
  X,
} from '@phosphor-icons/react'
import type { Category } from '../types'
import { CategoryIcon } from '../lib/icons'
import { todayISO } from '../lib/format'

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']

/* ---------- Deterministic LIFO Escape Stack for Nested Modals ---------- */
type EscapeEntry = { id: number; handler: () => void }
const escapeStack: EscapeEntry[] = []
let nextEscapeId = 1
let escapeListenerBound = false

function handleGlobalEscape(e: KeyboardEvent) {
  if (e.key !== 'Escape' || escapeStack.length === 0) return
  const top = escapeStack[escapeStack.length - 1]
  if (top) {
    e.preventDefault()
    e.stopPropagation()
    top.handler()
  }
}

export function useEscapeKey(active: boolean, handler: () => void) {
  const handlerRef = useRef(handler)
  handlerRef.current = handler

  useEffect(() => {
    if (!active) return
    if (!escapeListenerBound) {
      window.addEventListener('keydown', handleGlobalEscape, true)
      escapeListenerBound = true
    }
    const id = nextEscapeId++
    escapeStack.push({ id, handler: () => handlerRef.current() })
    return () => {
      const idx = escapeStack.findIndex((entry) => entry.id === id)
      if (idx !== -1) escapeStack.splice(idx, 1)
    }
  }, [active])
}

function formatISO(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function shiftDaysISO(offset: number): string {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return formatISO(d)
}

export function formatShortDateLabel(iso: string): string {
  const today = todayISO()
  if (iso === today) return '今天'
  if (iso === shiftDaysISO(-1)) return '昨天'
  if (iso === shiftDaysISO(-2)) return '前天'
  const [y, m, d] = iso.split('-')
  const currentYear = String(new Date().getFullYear())
  if (y === currentYear) {
    return `${Number(m)}/${Number(d)}`
  }
  return `${y.slice(2)}/${Number(m)}/${Number(d)}`
}

/* ---------- Shared Bottom Sheet / Modal Wrapper ---------- */
export function BottomPickerSheet({
  open,
  title,
  subtitle,
  onClose,
  children,
}: {
  open: boolean
  title: string
  subtitle?: string
  onClose: () => void
  children: React.ReactNode
}) {
  useEscapeKey(open, onClose)

  if (!open) return null

  return (
    <div className="picker-backdrop" onClick={onClose} role="presentation">
      <div
        className="picker-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="picker-handle" aria-hidden="true" />
        <div className="picker-header">
          <div>
            <div className="picker-title">{title}</div>
            {subtitle && <div className="picker-subtitle">{subtitle}</div>}
          </div>
          <button type="button" className="icon-btn-touch" onClick={onClose} aria-label="关闭">
            <X size={18} weight="bold" aria-hidden="true" />
          </button>
        </div>
        <div className="picker-body">{children}</div>
      </div>
    </div>
  )
}

/* ---------- Custom Calendar Date Picker Sheet ---------- */
export function DatePickerSheet({
  open,
  value,
  onChange,
  onClose,
  title = '选择日期',
  subtitle,
  quickPills,
  clearLabel,
  onClear,
}: {
  open: boolean
  value: string
  onChange: (iso: string) => void
  onClose: () => void
  title?: string
  subtitle?: string
  quickPills?: { label: string; iso: string }[]
  clearLabel?: string
  onClear?: () => void
}) {
  const [viewYear, setViewYear] = useState(() => Number(value.slice(0, 4)) || new Date().getFullYear())
  const [viewMonth, setViewMonth] = useState(() => Number(value.slice(5, 7)) || new Date().getMonth() + 1)

  useEffect(() => {
    if (!open) return
    const y = Number(value.slice(0, 4))
    const m = Number(value.slice(5, 7))
    if (y && m) {
      setViewYear(y)
      setViewMonth(m)
    } else {
      const now = new Date()
      setViewYear(now.getFullYear())
      setViewMonth(now.getMonth() + 1)
    }
  }, [open, value])

  const today = todayISO()
  const yesterday = shiftDaysISO(-1)
  const dayBefore = shiftDaysISO(-2)
  const resolvedQuickPills = quickPills ?? [
    { label: '今天', iso: today },
    { label: '昨天', iso: yesterday },
    { label: '前天', iso: dayBefore },
  ]

  const cells = useMemo(() => {
    const first = new Date(viewYear, viewMonth - 1, 1)
    const daysInMonth = new Date(viewYear, viewMonth, 0).getDate()
    const offset = (first.getDay() + 6) % 7 // Monday-first
    const arr: (string | null)[] = []
    for (let i = 0; i < offset; i++) arr.push(null)
    for (let d = 1; d <= daysInMonth; d++) {
      arr.push(`${viewYear}-${String(viewMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`)
    }
    return arr
  }, [viewYear, viewMonth])

  const stepMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth - 1 + delta, 1)
    setViewYear(d.getFullYear())
    setViewMonth(d.getMonth() + 1)
  }

  const pick = (iso: string) => {
    onChange(iso)
    onClose()
  }

  return (
    <BottomPickerSheet open={open} title={title} subtitle={subtitle} onClose={onClose}>
      {resolvedQuickPills.length > 0 && (
        <div className="picker-quick-row">
          {resolvedQuickPills.map((item) => (
            <button
              key={item.label}
              type="button"
              className={`picker-quick-pill ${value === item.iso ? 'active' : ''}`}
              onClick={() => pick(item.iso)}
            >
              <span>{item.label}</span>
              <span className="num" style={{ opacity: 0.72, fontSize: 11.5 }}>
                {item.iso.slice(5)}
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="picker-month-bar">
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
          <button type="button" className="icon-btn-touch" onClick={() => stepMonth(-12)} aria-label="上一年">
            <CaretDoubleLeft size={16} weight="bold" aria-hidden="true" />
          </button>
          <button type="button" className="icon-btn-touch" onClick={() => stepMonth(-1)} aria-label="上个月">
            <CaretLeft size={18} weight="bold" aria-hidden="true" />
          </button>
        </div>
        <strong className="num" style={{ fontSize: 15 }}>
          {viewYear} 年 {viewMonth} 月
        </strong>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
          <button type="button" className="icon-btn-touch" onClick={() => stepMonth(1)} aria-label="下个月">
            <CaretRight size={18} weight="bold" aria-hidden="true" />
          </button>
          <button type="button" className="icon-btn-touch" onClick={() => stepMonth(12)} aria-label="下一年">
            <CaretDoubleRight size={16} weight="bold" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="picker-cal-weekdays">
        {WEEKDAYS.map((w) => (
          <div key={w}>{w}</div>
        ))}
      </div>

      <div className="picker-cal-grid">
        {cells.map((iso, idx) => {
          if (!iso) return <div key={`e-${idx}`} />
          const dayNum = Number(iso.slice(8, 10))
          const isSelected = iso === value
          const isToday = iso === today
          return (
            <button
              key={iso}
              type="button"
              className={`picker-cal-cell num ${isSelected ? 'selected' : ''} ${isToday ? 'today' : ''}`}
              aria-label={iso}
              aria-pressed={isSelected}
              onClick={() => pick(iso)}
            >
              {dayNum}
            </button>
          )
        })}
      </div>

      {onClear && (
        <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => {
              onClear()
              onClose()
            }}
          >
            {clearLabel || '清除日期'}
          </button>
        </div>
      )}
    </BottomPickerSheet>
  )
}

/* ---------- Custom Day-of-Month Picker (1..28 or 1..31) ---------- */
export function DayOfMonthPicker({
  id,
  value,
  maxDay,
  title,
  subtitle,
  showNaturalMonthHint = false,
  formatLabel,
  onChange,
}: {
  id?: string
  value: number
  maxDay: number
  title: string
  subtitle?: string
  showNaturalMonthHint?: boolean
  formatLabel?: (day: number) => string
  onChange: (day: number) => void
}) {
  const [open, setOpen] = useState(false)

  const displayText = formatLabel
    ? formatLabel(value)
    : `每月 ${value} 号${showNaturalMonthHint && value === 1 ? '（自然月）' : ''}`

  return (
    <>
      <button
        id={id}
        type="button"
        className="picker-trigger"
        onClick={() => setOpen(true)}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
          <CalendarBlank size={16} weight="duotone" style={{ color: 'var(--primary)', flexShrink: 0 }} aria-hidden="true" />
          <span className="picker-trigger-text">{displayText}</span>
        </span>
        <CaretDown size={15} weight="bold" style={{ color: 'var(--text-muted)', flexShrink: 0 }} aria-hidden="true" />
      </button>

      <BottomPickerSheet open={open} title={title} subtitle={subtitle} onClose={() => setOpen(false)}>
        <div className="picker-day-grid">
          {Array.from({ length: maxDay }, (_, i) => i + 1).map((day) => {
            const selected = day === value
            return (
              <button
                key={day}
                type="button"
                className={`picker-day-cell num ${selected ? 'selected' : ''}`}
                aria-pressed={selected}
                onClick={() => {
                  onChange(day)
                  setOpen(false)
                }}
              >
                <span>{day}</span>
                {showNaturalMonthHint && day === 1 && (
                  <span className="picker-day-sub">自然月</span>
                )}
              </button>
            )
          })}
        </div>
      </BottomPickerSheet>
    </>
  )
}

/* ---------- Custom Category Picker (with Icons & Colors) ---------- */
export function CategoryPicker({
  id,
  value,
  categories,
  disabledIds,
  title = '选择分类',
  placeholder = '请选择分类',
  onChange,
}: {
  id?: string
  value: string
  categories: Category[]
  disabledIds?: Set<string>
  title?: string
  placeholder?: string
  onChange: (categoryId: string) => void
}) {
  const [open, setOpen] = useState(false)
  const current = categories.find((c) => c.id === value)

  return (
    <>
      <button
        id={id}
        type="button"
        className="picker-trigger"
        onClick={() => setOpen(true)}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          {current ? (
            <>
              <span
                className="cat-badge"
                style={{ width: 24, height: 24, borderRadius: 8, backgroundColor: `${current.color}20` }}
              >
                <CategoryIcon name={current.icon} size={14} color={current.color} />
              </span>
              <span className="picker-trigger-text">{current.name}</span>
            </>
          ) : (
            <span className="picker-trigger-text" style={{ color: 'var(--text-muted)' }}>
              {placeholder}
            </span>
          )}
        </span>
        <CaretDown size={15} weight="bold" style={{ color: 'var(--text-muted)', flexShrink: 0 }} aria-hidden="true" />
      </button>

      <BottomPickerSheet open={open} title={title} onClose={() => setOpen(false)}>
        <div className="picker-cat-grid">
          {categories.map((cat) => {
            const isSelected = cat.id === value
            const isDisabled = !isSelected && Boolean(disabledIds?.has(cat.id))
            return (
              <button
                key={cat.id}
                type="button"
                disabled={isDisabled}
                className={`picker-cat-option ${isSelected ? 'selected' : ''} ${isDisabled ? 'disabled' : ''}`}
                onClick={() => {
                  onChange(cat.id)
                  setOpen(false)
                }}
              >
                <span
                  className="cat-badge"
                  style={{ width: 32, height: 32, borderRadius: 10, backgroundColor: `${cat.color}20` }}
                >
                  <CategoryIcon name={cat.icon} size={16} color={cat.color} />
                </span>
                <span className="picker-cat-option-name">{cat.name}</span>
                {isSelected && (
                  <Check size={16} weight="bold" style={{ color: 'var(--primary)', marginLeft: 'auto', flexShrink: 0 }} aria-hidden="true" />
                )}
                {isDisabled && <span className="picker-cat-used">已添加</span>}
              </button>
            )
          })}
        </div>
      </BottomPickerSheet>
    </>
  )
}

/* ---------- Custom Confirm Dialog ---------- */
export interface ConfirmOptions {
  title: string
  message?: string
  confirmText?: string
  cancelText?: string
  danger?: boolean
}

export function ConfirmModal({
  options,
  onResolve,
}: {
  options: ConfirmOptions | null
  onResolve: (accepted: boolean) => void
}) {
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null)
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null)

  useEscapeKey(Boolean(options), () => onResolve(false))

  useEffect(() => {
    if (!options) return
    const target = options.danger ? cancelBtnRef.current : confirmBtnRef.current
    target?.focus()
  }, [options])

  if (!options) return null

  return (
    <div className="picker-backdrop confirm-backdrop" onClick={() => onResolve(false)} role="presentation">
      <div
        className="confirm-card"
        role="alertdialog"
        aria-modal="true"
        aria-label={options.title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="confirm-title">{options.title}</div>
        {options.message && <div className="confirm-message">{options.message}</div>}
        <div className="confirm-actions">
          <button
            ref={cancelBtnRef}
            type="button"
            className="btn btn-secondary"
            style={{ flex: 1 }}
            onClick={() => onResolve(false)}
          >
            {options.cancelText || '取消'}
          </button>
          <button
            ref={confirmBtnRef}
            type="button"
            className={`btn ${options.danger ? 'btn-danger-solid' : 'btn-primary'}`}
            style={{ flex: 1 }}
            onClick={() => onResolve(true)}
          >
            {options.confirmText || '确定'}
          </button>
        </div>
      </div>
    </div>
  )
}
