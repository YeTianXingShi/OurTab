import { useState } from 'react'
import { CalendarClock, Check, X } from 'lucide-react'
import type { PendingRecurringItem } from '../types'
import { api } from '../lib/api'
import { currentMonthISO, formatMoney } from '../lib/format'
import { CategoryIcon } from '../lib/icons'
import { useApp } from '../context/AppContext'

interface Props {
  items: PendingRecurringItem[]
  onActioned?: () => void
}

function itemKey(item: PendingRecurringItem): string {
  return `${item.rule.id}:${item.periodYm}`
}

export function PendingRecurringBanner({ items }: Props) {
  const { toast, bumpDataVersion } = useApp()
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [amountInput, setAmountInput] = useState('')
  const [noteInput, setNoteInput] = useState('')
  const [busyKey, setBusyKey] = useState<string | null>(null)

  if (items.length === 0) return null

  const curYM = currentMonthISO()

  const startConfirm = (item: PendingRecurringItem) => {
    setEditingKey(itemKey(item))
    setAmountInput((item.rule.amountCents / 100).toString())
    setNoteInput(item.rule.note || item.rule.title)
  }

  const handleConfirm = async (item: PendingRecurringItem, useEdited = false) => {
    const parsedYuan = useEdited ? parseFloat(amountInput) : item.rule.amountCents / 100
    if (Number.isNaN(parsedYuan) || parsedYuan <= 0) {
      toast('请输入有效金额', 'error')
      return
    }
    const key = itemKey(item)
    setBusyKey(key)
    try {
      await api.confirmRecurring(item.rule.id, {
        periodYm: item.periodYm,
        amountCents: Math.round(parsedYuan * 100),
        occurredOn: item.effectiveDate,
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
    setBusyKey(key)
    try {
      await api.skipRecurring(item.rule.id, item.periodYm)
      toast(`已跳过 ${item.periodYm} 期：${item.rule.title}`)
      setEditingKey(null)
      bumpDataVersion()
    } catch (err) {
      toast(err instanceof Error ? err.message : '跳过失败', 'error')
    } finally {
      setBusyKey(null)
    }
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
          const isEditing = editingKey === key
          const isBusy = busyKey === key
          const isPrevMonth = item.periodYm < curYM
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
                      {isPrevMonth && (
                        <span
                          className="pill"
                          style={{
                            background: 'var(--warning-soft)',
                            color: 'var(--warning)',
                          }}
                        >
                          上月待处理 ({item.periodYm})
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {item.rule.categoryName} · {item.effectiveDate} 到期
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
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.3fr', gap: 8 }}>
                    <input
                      className="input"
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      placeholder="金额（元）"
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                    />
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
                    改金额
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
    </section>
  )
}
