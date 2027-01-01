import { useState } from 'react'
import { CalendarBlank, CalendarCheck, Check, X } from '@phosphor-icons/react'
import type { PendingRecurringItem } from '../types'
import { api } from '../lib/api'
import { formatMoney, todayISO } from '../lib/format'
import { formatRecurringFrequencyLabel } from '../lib/recurring'
import { CategoryIcon } from '../lib/icons'
import { useApp } from '../context/AppContext'
import { DatePickerSheet, formatShortDateLabel } from './CustomPickers'
import { NumericFieldTrigger, NumericKeypadSheet } from './NumericKeypad'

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
  const { budgetedCategoryIds, toast, bumpDataVersion, confirmDialog } = useApp()
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [amountInput, setAmountInput] = useState('')
  const [dateInput, setDateInput] = useState('')
  const [noteInput, setNoteInput] = useState('')
  const [amortizeInput, setAmortizeInput] = useState('1')
  const [datePickerOpen, setDatePickerOpen] = useState(false)
  const [keypadTarget, setKeypadTarget] = useState<'amount' | 'amortize' | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)

  if (items.length === 0) return null

  const today = todayISO()
  const editingItem = items.find((it) => itemKey(it) === editingKey) || null

  const canAmortizePending = (item: PendingRecurringItem) =>
    item.rule.type === 'expense' &&
    (budgetedCategoryIds.has(item.rule.categoryId) || (item.rule.amortizeMonths || 1) > 1)

  const startConfirm = (item: PendingRecurringItem) => {
    setEditingKey(itemKey(item))
    setAmountInput((item.rule.amountCents / 100).toString())
    setDateInput(today)
    setNoteInput(item.rule.note || item.rule.title)
    setAmortizeInput(String(item.rule.type === 'expense' ? Math.max(1, item.rule.amortizeMonths || 1) : 1))
    setKeypadTarget(null)
  }

  const handleConfirm = async (item: PendingRecurringItem, useEdited = false) => {
    const parsedYuan = useEdited ? parseFloat(amountInput) : item.rule.amountCents / 100
    if (Number.isNaN(parsedYuan) || parsedYuan <= 0) {
      toast('请输入有效金额', 'error')
      return
    }
    let amortizeMonths = item.rule.type === 'expense' ? Math.max(1, item.rule.amortizeMonths || 1) : 1
    if (useEdited && canAmortizePending(item)) {
      const parsedMonths = parseInt(amortizeInput, 10)
      if (!Number.isFinite(parsedMonths) || parsedMonths < 1 || parsedMonths > 36) {
        toast('分摊期数需在 1–36 期之间', 'error')
        return
      }
      amortizeMonths = parsedMonths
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
        amortizeMonths,
      })
      toast(
        amortizeMonths > 1
          ? `已入账：${item.rule.title}（${amortizeMonths}期）`
          : `已入账：${item.rule.title}`,
      )
      setEditingKey(null)
      bumpDataVersion()
    } catch (err) {
      toast(err instanceof Error ? err.message : '入账失败', 'error')
    } finally {
      setBusyKey(null)
    }
  }

  const handleSkip = async (item: PendingRecurringItem) => {
    const dueDate = itemDueDate(item)
    const ok = await confirmDialog({
      title: `跳过「${item.rule.title}」本期？`,
      message: `跳过 ${dueDate} 期次后不计入账单与预算，下期将按计划提醒。`,
      confirmText: '跳过本期',
    })
    if (!ok) return

    const key = itemKey(item)
    setBusyKey(key)
    try {
      await api.skipRecurring(item.rule.id, dueDate, item.periodYm)
      toast(`已跳过本期：${item.rule.title}`)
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
        <span className="pill" style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}>
          {item.daysUntilDue}天后到期
        </span>
      )
    }
    if (item.status === 'overdue') {
      return (
        <span className="pill" style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}>
          已逾期 ({dueDate.slice(5)})
        </span>
      )
    }
    return (
      <span className="pill" style={{ background: 'var(--income-soft)', color: 'var(--income)' }}>
        今日到期
      </span>
    )
  }

  return (
    <section className="card card-compact" aria-label="待确认固定账单">
      <div className="rec-card-header" style={{ marginBottom: 10 }}>
        <div className="rec-card-header-top">
          <h2 className="section-title" style={{ fontSize: 15, display: 'flex', alignItems: 'center', gap: 7 }}>
            <CalendarCheck size={18} weight="duotone" style={{ color: 'var(--primary)' }} aria-hidden="true" />
            待确认周期账单
            <span className="rec-count-badge num">{items.length}</span>
          </h2>
        </div>
      </div>

      <div className="rec-rule-list">
        {items.map((item) => {
          const key = itemKey(item)
          const dueDate = itemDueDate(item)
          const isEditing = editingKey === key
          const isBusy = busyKey === key
          const freqLabel = formatRecurringFrequencyLabel(item.rule)
          const catColor = item.rule.categoryColor || 'var(--primary)'
          const badgeBg = item.rule.categoryColor ? `${item.rule.categoryColor}1F` : 'var(--primary-soft)'
          const ruleAmortize = item.rule.type === 'expense' ? Math.max(1, item.rule.amortizeMonths || 1) : 1
          return (
            <div key={key} className="pending-rec-card">
              <div className="rec-rule-top">
                <div className="rec-rule-identity">
                  <div className="cat-badge" style={{ width: 38, height: 38, backgroundColor: badgeBg }}>
                    <CategoryIcon name={item.rule.categoryIcon} size={18} color={catColor} />
                  </div>
                  <div className="rec-rule-heading">
                    <div className="rec-rule-title-row">
                      <span className="rec-rule-title" style={{ fontSize: 14.5 }}>
                        {item.rule.title}
                      </span>
                      <span className={`pill ${item.rule.scope === 'shared' ? 'pill-shared' : 'pill-personal'}`}>
                        {item.rule.scope === 'shared' ? '公共' : '个人'}
                      </span>
                      {ruleAmortize > 1 && (
                        <span className="pill pill-amortize num">{ruleAmortize}期</span>
                      )}
                      {renderStatusPill(item)}
                    </div>
                    <div className="rec-rule-sub num">
                      {item.rule.categoryName} · {dueDate}
                    </div>
                  </div>
                </div>
                <div className="rec-rule-figure">
                  <div className={`rec-rule-amount num ${item.rule.type}`}>
                    {item.rule.type === 'income' ? '+' : '-'}
                    {formatMoney(item.rule.amountCents)}
                  </div>
                  <div className="rec-rule-freq">{freqLabel}</div>
                </div>
              </div>

              {isEditing ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
                    <NumericFieldTrigger
                      style={{ background: 'var(--surface)' }}
                      prefix="¥"
                      placeholder="金额（元）"
                      ariaLabel="入账金额"
                      value={amountInput}
                      active={keypadTarget === 'amount'}
                      onClick={() => setKeypadTarget('amount')}
                    />
                    <button
                      type="button"
                      className="picker-trigger"
                      style={{ minHeight: 40 }}
                      onClick={() => setDatePickerOpen(true)}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                        <CalendarBlank size={15} weight="duotone" style={{ color: 'var(--primary)', flexShrink: 0 }} aria-hidden="true" />
                        <span className="picker-trigger-text num">
                          {formatShortDateLabel(dateInput || today)} ({(dateInput || today).slice(5)})
                        </span>
                      </span>
                    </button>
                    {canAmortizePending(item) && (
                      <div className="pending-amortize-field">
                        <span style={{ fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>分摊</span>
                        <NumericFieldTrigger
                          style={{ background: 'var(--surface)', padding: '6px 8px', minHeight: 34, flex: 1 }}
                          align="center"
                          value={amortizeInput}
                          ariaLabel="分摊期数（1为不分摊）"
                          active={keypadTarget === 'amortize'}
                          onClick={() => setKeypadTarget('amortize')}
                        />
                        <span style={{ fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>期</span>
                      </div>
                    )}
                    <input
                      className="input"
                      style={{ background: 'var(--surface)' }}
                      type="text"
                      placeholder="备注"
                      aria-label="备注"
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                    />
                  </div>
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                    <button
                      className="btn btn-sm btn-ghost"
                      disabled={isBusy}
                      onClick={() => {
                        setKeypadTarget(null)
                        setEditingKey(null)
                      }}
                    >
                      取消
                    </button>
                    <button
                      className="btn btn-sm btn-primary"
                      disabled={isBusy}
                      onClick={() => handleConfirm(item, true)}
                    >
                      <Check size={14} weight="bold" aria-hidden="true" /> 确认入账
                    </button>
                  </div>
                </div>
              ) : (
                <div className="pending-rec-actions">
                  <button
                    className="btn btn-sm btn-ghost"
                    disabled={isBusy}
                    onClick={() => void handleSkip(item)}
                  >
                    <X size={14} weight="bold" aria-hidden="true" /> 跳过本期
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
                    <Check size={14} weight="bold" aria-hidden="true" /> 一键入账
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

      <NumericKeypadSheet
        open={keypadTarget !== null && Boolean(editingItem)}
        title={keypadTarget === 'amortize' ? '分摊期数' : '入账金额'}
        subtitle={keypadTarget === 'amortize' ? '1 表示不分摊，支持 1–36 期' : editingItem?.rule.title}
        mode={keypadTarget === 'amortize' ? 'integer' : 'decimal'}
        value={keypadTarget === 'amortize' ? amortizeInput : amountInput}
        prefix={keypadTarget === 'amount' ? '¥' : undefined}
        suffix={keypadTarget === 'amortize' ? '期' : undefined}
        min={keypadTarget === 'amortize' ? 1 : 0.01}
        max={keypadTarget === 'amortize' ? 36 : 100000000}
        maxIntegerDigits={keypadTarget === 'amortize' ? 2 : 8}
        onConfirm={(next) => {
          if (keypadTarget === 'amortize') {
            setAmortizeInput(next)
          } else {
            setAmountInput(next)
          }
        }}
        onClose={() => setKeypadTarget(null)}
      />
    </section>
  )
}
