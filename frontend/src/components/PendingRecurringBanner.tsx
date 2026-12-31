import { useState } from 'react'
import { Calendar, CalendarClock, Check, X } from 'lucide-react'
import type { PendingRecurringItem } from '../types'
import { api } from '../lib/api'
import { formatMoney, todayISO } from '../lib/format'
import { formatRecurringFrequencyLabel } from '../lib/recurring'
import { CategoryIcon } from '../lib/icons'
import { useApp } from '../context/AppContext'
import { DatePickerSheet, formatShortDateLabel } from './CustomPickers'

interface Props {
  items: PendingRecurringItem[]
  onActioned?: () => void
}

function itemDueDate(item: PendingRecurringItem): string {
  return item.dueDate || item.effectiveDate
}

function itemKey(item: PendingRecurringItem): string {
  return `${item.rule.id}:${itemDueDate(item)}`
}

export function PendingRecurringBanner({ items }: Props) {
  const { toast, bumpDataVersion } = useApp()
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [amountInput, setAmountInput] = useState('')
  const [dateInput, setDateInput] = useState('')
  const [noteInput, setNoteInput] = useState('')
  const [datePickerOpen, setDatePickerOpen] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)

  if (items.length === 0) return null

  const today = todayISO()
  const editingItem = items.find((it) => itemKey(it) === editingKey) || null

  const startConfirm = (item: PendingRecurringItem) => {
    setEditingKey(itemKey(item))
    setAmountInput((item.rule.amountCents / 100).toString())
    setDateInput(today)
    setNoteInput(item.rule.note || item.rule.title)
  }

  const handleConfirm = async (item: PendingRecurringItem, useEdited = false) => {
    const parsedYuan = useEdited ? parseFloat(amountInput) : item.rule.amountCents / 100
    if (Number.isNaN(parsedYuan) || parsedYuan <= 0) {
      toast('请输入有效金额', 'error')
      return
    }
    const key = itemKey(item)
    const dueDate = itemDueDate(item)
    const occurredOn = useEdited ? dateInput || today : today
    setBusyKey(key)
    try {
      await api.confirmRecurring(item.rule.id, {
        dueDate,
        periodYm: item.periodYm,
        amountCents: Math.round(parsedYuan * 100),
        occurredOn,
        note: useEdited ? noteInput : item.rule.note || item.rule.title,
        scope: item.rule.scope,
      })
      toast(`已确认入账：${item.rule.title}`)
      setEditingKey(null)
      bumpDataVersion()
    } catch (err) {
      toast(err instanceof Error ? err.message : '确认入账失败', 'error')
    } finally {
      setBusyKey(null)
    }
  }

  const handleSkip = async (item: PendingRecurringItem) => {
    const key = itemKey(item)
    const dueDate = itemDueDate(item)
    setBusyKey(key)
    try {
      await api.skipRecurring(item.rule.id, dueDate, item.periodYm)
      toast(`已跳过 ${dueDate} 期：${item.rule.title}`)
      setEditingKey(null)
      bumpDataVersion()
    } catch (err) {
      toast(err instanceof Error ? err.message : '跳过失败', 'error')
    } finally {
      setBusyKey(null)
    }
  }

  const renderStatusPill = (item: PendingRecurringItem) => {
    const dueDate = itemDueDate(item)
    if (item.status === 'upcoming') {
      return (
        <span
          className="pill"
          style={{
            background: 'var(--primary-soft)',
            color: 'var(--primary)',
          }}
        >
          {item.daysUntilDue} 天后到期
        </span>
      )
    }
    if (item.status === 'overdue') {
      return (
        <span
          className="pill"
          style={{
            background: 'var(--warning-soft)',
            color: 'var(--warning)',
          }}
        >
          已逾期 ({dueDate.slice(5)})
        </span>
      )
    }
    return (
      <span
        className="pill"
        style={{
          background: 'var(--income-soft)',
          color: 'var(--income)',
        }}
      >
        今日到期
      </span>
    )
  }

  return (
    <section className="card card-compact" aria-label="待确认固定账单">
      <div className="section-header" style={{ marginBottom: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <CalendarClock size={17} style={{ color: 'var(--primary)' }} />
          <h2 className="section-title" style={{ fontSize: 15 }}>
            待确认周期账单 ({items.length})
          </h2>
        </div>
        <span className="section-subtitle">需手动确认才会入账扣预算</span>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {items.map((item) => {
          const key = itemKey(item)
          const dueDate = itemDueDate(item)
          const isEditing = editingKey === key
          const isBusy = busyKey === key
          const freqLabel = formatRecurringFrequencyLabel(item.rule)
          return (
            <div
              key={key}
              style={{
                padding: '12px 14px',
                borderRadius: 14,
                background: 'var(--bg)',
                border: '1px solid var(--border)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <div
                    className="cat-badge"
                    style={{
                      width: 36,
                      height: 36,
                      backgroundColor: `${item.rule.categoryColor || '#7C5CDB'}1F`,
                    }}
                  >
                    <CategoryIcon name={item.rule.categoryIcon} size={17} color={item.rule.categoryColor} />
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 600, fontSize: 14 }}>{item.rule.title}</span>
                      <span className={`pill ${item.rule.scope === 'shared' ? 'pill-shared' : 'pill-personal'}`}>
                        {item.rule.scope === 'shared' ? '公共' : '个人'}
                      </span>
                      {renderStatusPill(item)}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {item.rule.categoryName} · {freqLabel} · 到期日 {dueDate}
                    </div>
                  </div>
                </div>
                <div
                  className="num"
                  style={{
                    fontWeight: 700,
                    fontSize: 15,
                    color: item.rule.type === 'income' ? 'var(--income)' : 'var(--text)',
                  }}
                >
                  {item.rule.type === 'income' ? '+' : '-'}
                  {formatMoney(item.rule.amountCents)}
                </div>
              </div>

              {isEditing ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
                    <input
                      className="input num"
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      placeholder="金额（元）"
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                    />
                    <button
                      type="button"
                      className="picker-trigger"
                      style={{ minHeight: 40 }}
                      onClick={() => setDatePickerOpen(true)}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                        <Calendar size={14} style={{ color: 'var(--primary)', flexShrink: 0 }} />
                        <span className="picker-trigger-text num">
                          入账日：{formatShortDateLabel(dateInput || today)} ({(dateInput || today).slice(5)})
                        </span>
                      </span>
                    </button>
                    <input
                      className="input"
                      type="text"
                      placeholder="备注"
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                    />
                  </div>
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                    <button className="btn btn-sm btn-ghost" disabled={isBusy} onClick={() => setEditingKey(null)}>
                      取消
                    </button>
                    <button
                      className="btn btn-sm btn-primary"
                      disabled={isBusy}
                      onClick={() => handleConfirm(item, true)}
                    >
                      <Check size={14} /> 确认入账
                    </button>
                  </div>
                </div>
              ) : (
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <button
                    className="btn btn-sm btn-ghost"
                    disabled={isBusy}
                    onClick={() => handleSkip(item)}
                  >
                    <X size={14} /> 跳过本期
                  </button>
                  <button
                    className="btn btn-sm btn-secondary"
                    disabled={isBusy}
                    onClick={() => startConfirm(item)}
                  >
                    修改入账
                  </button>
                  <button
                    className="btn btn-sm btn-primary"
                    disabled={isBusy}
                    onClick={() => handleConfirm(item, false)}
                  >
                    <Check size={14} /> 一键入账
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>

      <DatePickerSheet
        open={datePickerOpen && Boolean(editingItem)}
        value={dateInput || today}
        title="选择入账日期"
        subtitle={editingItem ? `计划到期日：${itemDueDate(editingItem)}` : undefined}
        quickPills={
          editingItem
            ? [
                { label: '今天', iso: today },
                ...(itemDueDate(editingItem) !== today
                  ? [{ label: '原定到期日', iso: itemDueDate(editingItem) }]
                  : []),
              ]
            : undefined
        }
        onChange={setDateInput}
        onClose={() => setDatePickerOpen(false)}
      />
    </section>
  )
}
