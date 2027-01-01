import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowsClockwise,
  CalendarBlank,
  CaretDown,
  CaretRight,
  CaretUp,
  Check,
  CheckCircle,
  ClockCounterClockwise,
  Info,
  Plus,
  Sparkle,
  Trash,
  WarningCircle,
} from '@phosphor-icons/react'
import { api, isAbortError } from '../lib/api'
import type { BudgetHistoryItem, BudgetHistoryResponse, BudgetSummary } from '../types'
import { useAuth } from '../context/AuthContext'
import { useApp } from '../context/AppContext'
import { formatMoney } from '../lib/format'
import { CategoryIcon } from '../lib/icons'
import { CategoryPicker, DayOfMonthPicker } from '../components/CustomPickers'
import { NumericFieldTrigger, NumericKeypadSheet } from '../components/NumericKeypad'

interface DraftCatBudget {
  categoryId: string
  yuan: string
}

type BudgetSubTab = 'current' | 'history'

function parseYuanToCents(raw: string): number {
  const v = parseFloat(raw)
  if (Number.isNaN(v) || v <= 0) return 0
  return Math.round(v * 100)
}

function centsToInput(cents: number): string {
  const yuan = cents / 100
  return Number.isInteger(yuan) ? String(yuan) : yuan.toFixed(2)
}

function formatCycleTitle(item: Pick<BudgetHistoryItem, 'cycleStart'>): string {
  const [y, m, d] = item.cycleStart.split('-')
  const monthNum = Number(m)
  if (!y || Number.isNaN(monthNum)) return item.cycleStart
  if (d === '01') {
    return `${y}年${monthNum}月`
  }
  return `${y}年${monthNum}月周期`
}

function formatCycleRangeShort(item: Pick<BudgetHistoryItem, 'cycleStart' | 'cycleEnd'>): string {
  if (item.cycleStart.slice(0, 4) === item.cycleEnd.slice(0, 4)) {
    return `${item.cycleStart.slice(5)} ~ ${item.cycleEnd.slice(5)}`
  }
  return `${item.cycleStart} ~ ${item.cycleEnd}`
}

function CycleCategoryBreakdown({ item }: { item: BudgetHistoryItem }) {
  if (!item.hasBudget) {
    return (
      <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
        未设预算，支出 <strong className="num" style={{ color: 'var(--text)' }}>{formatMoney(item.totalSpentCents)}</strong>
      </div>
    )
  }

  if (item.categoryBudgets.length === 0) {
    return (
      <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
        未配置分类子预算
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {item.categoryBudgets.map((cb) => {
        const pct = cb.budgetCents > 0 ? Math.min(100, (cb.spentCents / cb.budgetCents) * 100) : 0
        const over = cb.remainCents < 0
        return (
          <div key={cb.categoryId} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 13.5 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 600 }}>
                <CategoryIcon name={cb.categoryIcon} size={15} color={cb.categoryColor} />
                {cb.categoryName}
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                <span className="num" style={{ color: 'var(--text-muted)' }}>
                  {formatMoney(cb.spentCents)} / {formatMoney(cb.budgetCents)}
                </span>
                <span
                  className="num"
                  style={{
                    fontWeight: 700,
                    color: over ? 'var(--danger)' : 'var(--income)',
                  }}
                >
                  {over ? `超 ${formatMoney(Math.abs(cb.remainCents))}` : `余 ${formatMoney(cb.remainCents)}`}
                </span>
              </span>
            </div>
            <div className="progress-track" style={{ height: 6, margin: 0 }}>
              <div
                className={`progress-fill ${over ? 'over' : pct >= 80 ? 'warn' : ''}`}
                style={{ width: `${pct}%`, backgroundColor: over ? undefined : cb.categoryColor }}
              />
            </div>
          </div>
        )
      })}

      {item.unallocatedSpentCents > 0 && (
        <div className="budget-unallocated-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
            <Info size={14} style={{ color: 'var(--text-muted)', flexShrink: 0 }} aria-hidden="true" />
            <span style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>未设子预算分类</span>
          </div>
          <span className="num" style={{ fontWeight: 700, color: 'var(--text)' }}>
            {formatMoney(item.unallocatedSpentCents)}
          </span>
        </div>
      )}
    </div>
  )
}

export function BudgetPage() {
  const { user, refreshMe } = useAuth()
  const { viewScope, categories, dataVersion, bumpDataVersion, syncBudgetedCategories, toast, openEditSheet } = useApp()

  const [subTab, setSubTab] = useState<BudgetSubTab>('current')
  const [historyMonths, setHistoryMonths] = useState<6 | 12>(6)

  const [summary, setSummary] = useState<BudgetSummary | null>(null)
  const [history, setHistory] = useState<BudgetHistoryResponse | null>(null)
  const [historyLoading, setHistoryLoading] = useState(true)
  const [expandedCycles, setExpandedCycles] = useState<Record<string, boolean>>({})
  const [amortizedExpanded, setAmortizedExpanded] = useState(false)

  const [totalYuan, setTotalYuan] = useState('')
  const [cycleStartDay, setCycleStartDay] = useState(1)
  const [catDrafts, setCatDrafts] = useState<DraftCatBudget[]>([])
  const [keypadTarget, setKeypadTarget] = useState<{ kind: 'total' } | { kind: 'category'; index: number } | null>(null)
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [historyError, setHistoryError] = useState('')

  const dirtyRef = useRef(false)
  const summaryAbortRef = useRef<AbortController | null>(null)
  const historyAbortRef = useRef<AbortController | null>(null)

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.type === 'expense' && !c.isArchived),
    [categories],
  )

  useEffect(() => {
    dirtyRef.current = false
    setExpandedCycles({})
  }, [viewScope])

  const loadSummary = useCallback(async () => {
    summaryAbortRef.current?.abort()
    const controller = new AbortController()
    summaryAbortRef.current = controller
    setLoadError('')
    try {
      const res = await api.getBudgetSummary(viewScope, undefined, controller.signal)
      if (controller.signal.aborted) return
      setSummary(res)
      if (viewScope === 'mine') {
        syncBudgetedCategories(res.categoryBudgets)
      }
      if (viewScope === 'mine' && !dirtyRef.current) {
        setTotalYuan(res.totalBudgetCents > 0 ? centsToInput(res.totalBudgetCents) : '')
        setCycleStartDay(res.cycleStartDay || 1)
        setCatDrafts(
          res.categoryBudgets.map((cb) => ({
            categoryId: cb.categoryId,
            yuan: centsToInput(cb.budgetCents),
          })),
        )
      }
    } catch (err) {
      if (isAbortError(err)) return
      setLoadError(err instanceof Error ? err.message : '加载预算数据失败')
    }
  }, [viewScope, syncBudgetedCategories])

  const loadHistory = useCallback(async () => {
    historyAbortRef.current?.abort()
    const controller = new AbortController()
    historyAbortRef.current = controller
    setHistoryLoading(true)
    setHistoryError('')
    try {
      const res = await api.getBudgetHistory(viewScope, historyMonths, controller.signal)
      if (controller.signal.aborted) return
      setHistory(res)
    } catch (err) {
      if (isAbortError(err)) return
      setHistoryError(err instanceof Error ? err.message : '加载预算结余历史失败')
    } finally {
      if (!controller.signal.aborted) {
        setHistoryLoading(false)
      }
    }
  }, [viewScope, historyMonths])

  useEffect(() => {
    void loadSummary()
    return () => summaryAbortRef.current?.abort()
  }, [loadSummary, dataVersion])

  useEffect(() => {
    void loadHistory()
    return () => historyAbortRef.current?.abort()
  }, [loadHistory, dataVersion])

  const totalBudgetCents = parseYuanToCents(totalYuan)
  const allocatedCents = useMemo(
    () => catDrafts.reduce((sum, d) => sum + parseYuanToCents(d.yuan), 0),
    [catDrafts],
  )
  const diffCents = totalBudgetCents - allocatedCents
  const hasSubBudgets = catDrafts.length > 0
  const hasEmptySubBudget = catDrafts.some((d) => parseYuanToCents(d.yuan) <= 0)
  const subBudgetBalanced = !hasSubBudgets || (totalBudgetCents > 0 && !hasEmptySubBudget && diffCents === 0)

  const addCatDraft = () => {
    const used = new Set(catDrafts.map((d) => d.categoryId))
    const next = expenseCategories.find((c) => !used.has(c.id))
    if (!next) {
      toast('所有支出分类都已设置子预算')
      return
    }
    dirtyRef.current = true
    const prefill = diffCents > 0 ? centsToInput(diffCents) : ''
    setCatDrafts((prev) => [...prev, { categoryId: next.id, yuan: prefill }])
  }

  const fillRemainingToOther = () => {
    if (diffCents <= 0) return
    dirtyRef.current = true
    const otherCat = expenseCategories.find((c) => c.id === 'exp_other') || expenseCategories[expenseCategories.length - 1]
    const used = new Set(catDrafts.map((d) => d.categoryId))
    if (otherCat && !used.has(otherCat.id)) {
      setCatDrafts((prev) => [...prev, { categoryId: otherCat.id, yuan: centsToInput(diffCents) }])
      return
    }
    const targetIdx = otherCat
      ? catDrafts.findIndex((d) => d.categoryId === otherCat.id)
      : catDrafts.length - 1
    if (targetIdx >= 0) {
      setCatDrafts((prev) =>
        prev.map((item, i) =>
          i === targetIdx
            ? { ...item, yuan: centsToInput(parseYuanToCents(item.yuan) + diffCents) }
            : item,
        ),
      )
    }
  }

  const syncTotalToAllocated = () => {
    if (allocatedCents <= 0) return
    dirtyRef.current = true
    setTotalYuan(centsToInput(allocatedCents))
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    const totalNum = totalYuan.trim() === '' ? 0 : parseFloat(totalYuan)
    if (Number.isNaN(totalNum) || totalNum < 0) {
      toast('请输入有效的月度总预算', 'error')
      return
    }
    const targetTotalCents = Math.round(totalNum * 100)

    const parsedCats: { categoryId: string; budgetCents: number }[] = []
    const seen = new Set<string>()
    for (const d of catDrafts) {
      const cents = parseYuanToCents(d.yuan)
      if (cents <= 0) {
        toast('请填写所有子预算金额（或移除空项）', 'error')
        return
      }
      if (seen.has(d.categoryId)) {
        toast('存在重复分类子预算', 'error')
        return
      }
      seen.add(d.categoryId)
      parsedCats.push({ categoryId: d.categoryId, budgetCents: cents })
    }

    if (parsedCats.length > 0) {
      if (targetTotalCents <= 0) {
        toast('请先填写月度总预算', 'error')
        return
      }
      const sum = parsedCats.reduce((acc, item) => acc + item.budgetCents, 0)
      if (sum !== targetTotalCents) {
        toast(`子预算合计 ${formatMoney(sum)} 需等于总预算 ${formatMoney(targetTotalCents)}`, 'error')
        return
      }
    }

    setSaving(true)
    try {
      const updated = await api.saveBudgets({
        totalBudgetCents: targetTotalCents,
        cycleStartDay,
        categoryBudgets: parsedCats,
      })
      dirtyRef.current = false
      setSummary(updated)
      syncBudgetedCategories(updated.categoryBudgets)
      await refreshMe()
      bumpDataVersion()
      toast('预算已保存')
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败', 'error')
    } finally {
      setSaving(false)
    }
  }

  const toggleCycleRow = (cycleStart: string) => {
    setExpandedCycles((prev) => ({ ...prev, [cycleStart]: !prev[cycleStart] }))
  }

  const isReadOnly = viewScope !== 'mine'
  const lastCycle = history && history.cycles.length > 0 ? history.cycles[0] : null
  const earlierCycles = history && history.cycles.length > 1 ? history.cycles.slice(1) : []
  const activeError = subTab === 'current' ? loadError : historyError

  return (
    <>
      {/* Top Sub-tab & Range Switcher */}
      <section
        className="card card-compact"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 10,
        }}
      >
        <div className="segmented" role="tablist" aria-label="预算页面切换">
          <button
            id="budget-subtab-current"
            type="button"
            role="tab"
            aria-selected={subTab === 'current'}
            className={`segmented-btn ${subTab === 'current' ? 'active' : ''}`}
            onClick={() => setSubTab('current')}
          >
            本月预算
          </button>
          <button
            id="budget-subtab-history"
            type="button"
            role="tab"
            aria-selected={subTab === 'history'}
            className={`segmented-btn ${subTab === 'history' ? 'active' : ''}`}
            onClick={() => setSubTab('history')}
          >
            <ClockCounterClockwise size={14} weight="bold" aria-hidden="true" /> 结余复盘
          </button>
        </div>

        {subTab === 'history' && (
          <div className="segmented" role="tablist" aria-label="历史周期范围">
            <button
              id="budget-history-range-6"
              type="button"
              role="tab"
              aria-selected={historyMonths === 6}
              className={`segmented-btn ${historyMonths === 6 ? 'active' : ''}`}
              onClick={() => setHistoryMonths(6)}
            >
              近 6 期
            </button>
            <button
              id="budget-history-range-12"
              type="button"
              role="tab"
              aria-selected={historyMonths === 12}
              className={`segmented-btn ${historyMonths === 12 ? 'active' : ''}`}
              onClick={() => setHistoryMonths(12)}
            >
              近 12 期
            </button>
          </div>
        )}
      </section>

      {activeError && (
        <div
          className="card card-compact"
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            background: 'var(--danger-soft)',
            color: 'var(--danger)',
            borderColor: 'transparent',
            fontSize: 13,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            <WarningCircle size={16} weight="bold" aria-hidden="true" /> {activeError}
          </span>
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            onClick={() => void (subTab === 'current' ? loadSummary() : loadHistory())}
          >
            <ArrowsClockwise size={13} weight="bold" aria-hidden="true" /> 重试
          </button>
        </div>
      )}

      {subTab === 'current' ? (
        <>
          {summary && (
            <section className="card budget-hero">
              <div className="section-header" style={{ marginBottom: 8 }}>
                <div>
                  <h1 className="section-title" style={{ fontSize: 18 }}>
                    {viewScope === 'mine' ? '我的预算' : viewScope === 'partner' ? 'TA 的预算' : '双方汇总预算'}
                  </h1>
                  <div className="section-subtitle num">
                    {summary.cycleStart} ~ {summary.cycleEnd} · 剩 {summary.daysLeft} 天
                  </div>
                </div>
              </div>

              <div className="stats-summary-grid" style={{ marginTop: 12 }}>
                <div className="kpi-card">
                  <div className="kpi-label">总预算</div>
                  <div className="kpi-value num">
                    {summary.totalBudgetCents > 0 ? formatMoney(summary.totalBudgetCents) : '未设置'}
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">本周期已花</div>
                  <div className="kpi-value num">{formatMoney(summary.totalSpentCents)}</div>
                  {summary.amortizedSpentCents > 0 && (
                    <div className="kpi-sub num">含分摊 {formatMoney(summary.amortizedSpentCents)}</div>
                  )}
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">剩余可用</div>
                  <div
                    className="kpi-value num"
                    style={{ color: summary.remainingCents < 0 ? 'var(--danger)' : 'var(--income)' }}
                  >
                    {summary.totalBudgetCents > 0 ? formatMoney(summary.remainingCents) : '--'}
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">日均可花</div>
                  <div className="kpi-value num">
                    {summary.totalBudgetCents > 0 ? formatMoney(summary.dailyAvailableCents) : '--'}
                  </div>
                </div>
              </div>

              {lastCycle && (
                <button
                  id="budget-last-cycle-strip"
                  type="button"
                  className="budget-last-cycle-strip"
                  onClick={() => setSubTab('history')}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 13 }}>
                    <span
                      className={`pill ${
                        !lastCycle.hasBudget
                          ? 'pill-readonly'
                          : lastCycle.isOverBudget
                            ? 'pill-danger'
                            : 'pill-income'
                      }`}
                    >
                      上周期 · {formatCycleTitle(lastCycle)}
                    </span>
                    <span className="num" style={{ fontWeight: 600 }}>
                      {!lastCycle.hasBudget ? (
                        <span style={{ color: 'var(--text-secondary)' }}>
                          未设预算 · 支出 {formatMoney(lastCycle.totalSpentCents)}
                        </span>
                      ) : lastCycle.isOverBudget ? (
                        <span style={{ color: 'var(--danger)' }}>
                          超支 {formatMoney(Math.abs(lastCycle.remainingCents))}
                        </span>
                      ) : (
                        <span style={{ color: 'var(--income)' }}>
                          结余 {formatMoney(lastCycle.remainingCents)}
                        </span>
                      )}
                    </span>
                    {lastCycle.isEstimated && (
                      <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>（估算）</span>
                    )}
                  </div>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 3,
                      fontSize: 12.5,
                      fontWeight: 600,
                      color: 'var(--primary)',
                      flexShrink: 0,
                    }}
                  >
                    复盘 <CaretRight size={14} weight="bold" aria-hidden="true" />
                  </span>
                </button>
              )}
            </section>
          )}

          {summary && summary.amortizedItems && summary.amortizedItems.length > 0 && (
            <section className="card card-compact" aria-label="本月分摊中明细">
              <button
                id="budget-amortized-toggle"
                type="button"
                className="amortized-collapse-trigger"
                aria-expanded={amortizedExpanded}
                onClick={() => setAmortizedExpanded((v) => !v)}
              >
                <div className="amortized-collapse-left">
                  <span className="section-title" style={{ fontSize: 14.5 }}>本月分摊中</span>
                  <span className="rec-count-badge num">{summary.amortizedItems.length}</span>
                  <span className="section-subtitle num">
                    计入 {formatMoney(summary.amortizedSpentCents)}
                  </span>
                </div>
                <span className="amortized-collapse-chevron">
                  {amortizedExpanded ? '收起' : '展开'}
                  {amortizedExpanded ? <CaretUp size={14} weight="bold" aria-hidden="true" /> : <CaretDown size={14} weight="bold" aria-hidden="true" />}
                </span>
              </button>

              {amortizedExpanded && (
                <div className="amortized-item-list">
                  {summary.amortizedItems.map((item) => {
                    const tx = item.transaction
                    const isOwn = user?.id === tx.userId
                    const catColor = tx.categoryColor || 'var(--primary)'
                    const badgeBg = tx.categoryColor ? `${tx.categoryColor}1E` : 'var(--primary-soft)'
                    return (
                      <div
                        key={tx.id}
                        className={`amortized-item-row ${isOwn ? 'is-clickable' : ''}`}
                        role={isOwn ? 'button' : undefined}
                        tabIndex={isOwn ? 0 : undefined}
                        onClick={() => {
                          if (isOwn) openEditSheet(tx)
                        }}
                        onKeyDown={(e) => {
                          if (isOwn && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault()
                            openEditSheet(tx)
                          }
                        }}
                      >
                        <div className="cat-badge" style={{ width: 34, height: 34, backgroundColor: badgeBg }}>
                          <CategoryIcon name={tx.categoryIcon} size={17} color={catColor} />
                        </div>
                        <div className="amortized-item-main">
                          <div className="amortized-item-title">
                            <span style={{ fontWeight: 600, fontSize: 13.5 }}>
                              {tx.note || tx.categoryName || '分摊支出'}
                            </span>
                            <span className="pill pill-amortize num">
                              {item.periodIndex}/{item.amortizeMonths}期
                            </span>
                            {viewScope === 'both' && tx.userName && (
                              <span className="pill pill-personal">
                                {tx.userAvatar} {tx.userName}
                              </span>
                            )}
                          </div>
                          <div className="amortized-item-sub num">
                            {tx.categoryName} · {tx.occurredOn} 实付 {formatMoney(tx.amountCents)}
                          </div>
                        </div>
                        <div className="amortized-item-right">
                          <span className="num" style={{ fontWeight: 700, fontSize: 14 }}>
                            -{formatMoney(item.periodAmountCents)}
                          </span>
                          {isOwn && <CaretRight size={14} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>
          )}

          {isReadOnly ? (
            <section className="card">
              <div className="section-header">
                <h2 className="section-title">分类子预算</h2>
                <span className="pill pill-readonly">只读</span>
              </div>
              {!summary || summary.categoryBudgets.length === 0 ? (
                <div className="empty-state" style={{ padding: 20 }}>暂无分类子预算</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  {summary.categoryBudgets.map((cb) => {
                    const pct = cb.budgetCents > 0 ? Math.min(100, (cb.spentCents / cb.budgetCents) * 100) : 0
                    const over = cb.remainCents < 0
                    return (
                      <div key={cb.categoryId} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14 }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                            <CategoryIcon name={cb.categoryIcon} size={16} color={cb.categoryColor} />
                            {cb.categoryName}
                          </span>
                          <span className="num" style={{ color: over ? 'var(--danger)' : 'var(--text-secondary)' }}>
                            {formatMoney(cb.spentCents)} / {formatMoney(cb.budgetCents)}
                          </span>
                        </div>
                        <div className="progress-track" style={{ height: 7, margin: 0 }}>
                          <div
                            className={`progress-fill ${over ? 'over' : pct >= 80 ? 'warn' : ''}`}
                            style={{ width: `${pct}%`, backgroundColor: over ? undefined : cb.categoryColor }}
                          />
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>
          ) : (
            <form onSubmit={handleSave} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div className="section-header" style={{ marginBottom: 0 }}>
                <h2 className="section-title">预算配置</h2>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14 }}>
                <div className="field">
                  <span className="field-label">月度总预算（元）</span>
                  <NumericFieldTrigger
                    id="budget-total-input"
                    prefix="¥"
                    placeholder="例如 5000"
                    ariaLabel="月度总预算（元）"
                    value={totalYuan}
                    active={keypadTarget?.kind === 'total'}
                    onClick={() => setKeypadTarget({ kind: 'total' })}
                  />
                </div>

                <div className="field">
                  <span className="field-label">预算起始日</span>
                  <DayOfMonthPicker
                    id="budget-cycle-day"
                    value={cycleStartDay}
                    maxDay={28}
                    title="选择预算起始日"
                    subtitle="如设为发薪日 15 号，周期为每月 15 号至次月 14 号"
                    showNaturalMonthHint
                    onChange={(nextDay) => {
                      dirtyRef.current = true
                      setCycleStartDay(nextDay)
                    }}
                  />
                </div>
              </div>

              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 16 }}>
                <div className="section-header">
                  <div>
                    <h3 className="section-title" style={{ fontSize: 15 }}>分类子预算（可选）</h3>
                    <div className="section-subtitle">添加后，各项合计须等于月度总预算</div>
                  </div>
                  <button type="button" id="add-cat-budget-btn" className="btn btn-secondary btn-sm" onClick={addCatDraft}>
                    <Plus size={14} weight="bold" aria-hidden="true" /> 添加分类
                  </button>
                </div>

                {catDrafts.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {/* Live allocation balance banner */}
                    <div
                      style={{
                        padding: '10px 13px',
                        borderRadius: 12,
                        background: subBudgetBalanced
                          ? 'var(--income-soft)'
                          : diffCents < 0
                            ? 'var(--danger-soft)'
                            : 'var(--warning-soft)',
                        color: subBudgetBalanced
                          ? 'var(--income)'
                          : diffCents < 0
                            ? 'var(--danger)'
                            : 'var(--warning)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: 8,
                        fontSize: 13,
                        fontWeight: 600,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                        {subBudgetBalanced ? (
                          <CheckCircle size={16} weight="fill" aria-hidden="true" />
                        ) : (
                          <WarningCircle size={16} weight="fill" aria-hidden="true" />
                        )}
                        <span className="num">
                          {subBudgetBalanced
                            ? `已全部分配 ${formatMoney(allocatedCents)}`
                            : totalBudgetCents <= 0
                              ? '请先填写大于 0 的总预算'
                              : diffCents > 0
                                ? `已分配 ${formatMoney(allocatedCents)}，还差 ${formatMoney(diffCents)}`
                                : diffCents < 0
                                  ? `已分配 ${formatMoney(allocatedCents)}，超出 ${formatMoney(Math.abs(diffCents))}`
                                  : '请填写或移除金额为 0 的分类'}
                        </span>
                      </div>
                      {diffCents > 0 && totalBudgetCents > 0 && (
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          onClick={fillRemainingToOther}
                        >
                          <Sparkle size={13} weight="bold" aria-hidden="true" /> 剩余填入「其他」
                        </button>
                      )}
                      {diffCents < 0 && allocatedCents > 0 && (
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          onClick={syncTotalToAllocated}
                        >
                          <ArrowsClockwise size={13} weight="bold" aria-hidden="true" /> 同步为总预算
                        </button>
                      )}
                    </div>

                    {catDrafts.map((draft, idx) => {
                      const usedByOthers = new Set(
                        catDrafts.filter((_, i) => i !== idx).map((d) => d.categoryId),
                      )
                      return (
                        <div
                          key={`${draft.categoryId}-${idx}`}
                          style={{ display: 'grid', gridTemplateColumns: '1fr 122px 38px', gap: 8, alignItems: 'center' }}
                        >
                          <CategoryPicker
                            value={draft.categoryId}
                            categories={expenseCategories}
                            disabledIds={usedByOthers}
                            title="选择子预算分类"
                            onChange={(nextId) => {
                              dirtyRef.current = true
                              setCatDrafts((prev) =>
                                prev.map((item, i) => (i === idx ? { ...item, categoryId: nextId } : item)),
                              )
                            }}
                          />
                          <NumericFieldTrigger
                            prefix="¥"
                            placeholder="金额"
                            ariaLabel="分类子预算金额"
                            value={draft.yuan}
                            active={keypadTarget?.kind === 'category' && keypadTarget.index === idx}
                            onClick={() => setKeypadTarget({ kind: 'category', index: idx })}
                          />
                          <button
                            type="button"
                            className="icon-btn-touch"
                            aria-label="删除该项"
                            onClick={() => {
                              dirtyRef.current = true
                              setCatDrafts((prev) => prev.filter((_, i) => i !== idx))
                            }}
                          >
                            <Trash size={17} style={{ color: 'var(--danger)' }} aria-hidden="true" />
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              <button
                id="save-budget-btn"
                type="submit"
                className="btn btn-primary"
                disabled={saving || !subBudgetBalanced}
                style={{ alignSelf: 'flex-start' }}
              >
                <Check size={16} weight="bold" aria-hidden="true" /> {saving ? '保存中...' : '保存预算'}
              </button>
            </form>
          )}
        </>
      ) : (
        /* ---------- Budget Surplus History Review Tab ---------- */
        <>
          {historyLoading && !history ? (
            <div className="card empty-state">加载历史复盘中...</div>
          ) : !history || history.cycles.length === 0 ? (
            <div className="card empty-state" style={{ padding: '36px 20px' }}>
              <CalendarBlank size={34} weight="duotone" aria-hidden="true" />
              <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--text)' }}>暂无历史周期</div>
              <div style={{ fontSize: 13, color: 'var(--text-muted)', maxWidth: 320 }}>
                周期结束后将在此汇总结余与超支（仅复盘展示，不结转至下期）。
              </div>
            </div>
          ) : (
            <>
              {/* Cumulative KPI Summary */}
              <section className="stats-summary-grid" aria-label="历史预算累计指标">
                <div className="kpi-card">
                  <div className="kpi-label">
                    {history.budgetedCycles > 0 && history.cumulativeRemainingCents < 0 ? '累计超支' : '累计结余'}
                  </div>
                  <div
                    className="kpi-value num"
                    style={{
                      color:
                        history.budgetedCycles === 0
                          ? 'var(--text-muted)'
                          : history.cumulativeRemainingCents < 0
                            ? 'var(--danger)'
                            : 'var(--income)',
                    }}
                  >
                    {history.budgetedCycles > 0
                      ? formatMoney(history.cumulativeRemainingCents, true)
                      : '--'}
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">达标期数</div>
                  <div className="kpi-value num">
                    {history.budgetedCycles > 0
                      ? `${history.withinBudgetCycles} / ${history.budgetedCycles} 期`
                      : '--'}
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">累计预算</div>
                  <div className="kpi-value num">
                    {history.budgetedCycles > 0 ? formatMoney(history.cumulativeBudgetCents) : '--'}
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">累计支出</div>
                  <div className="kpi-value num">
                    {history.budgetedCycles > 0 ? formatMoney(history.cumulativeSpentCents) : '--'}
                  </div>
                </div>
              </section>

              {/* Highlighted Last Completed Cycle Card */}
              {lastCycle && (
                <section className="card budget-hero" aria-label="上周期预算结余">
                  <div className="budget-hero-top" style={{ flexWrap: 'wrap' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap', marginBottom: 4 }}>
                        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--primary)' }}>
                          上周期 · {formatCycleTitle(lastCycle)}
                        </span>
                        <span
                          className={`pill ${
                            !lastCycle.hasBudget
                              ? 'pill-readonly'
                              : lastCycle.isOverBudget
                                ? 'pill-danger'
                                : 'pill-income'
                          }`}
                        >
                          {!lastCycle.hasBudget ? '未设预算' : lastCycle.isOverBudget ? '超支' : '有结余'}
                        </span>
                        {lastCycle.isEstimated && (
                          <span className="pill pill-estimated" title="早于快照记录时间，按当前预算估算">
                            按当前预算估算
                          </span>
                        )}
                        {lastCycle.differentCycles && (
                          <span className="pill pill-readonly">各自周期合并</span>
                        )}
                      </div>

                      <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }} className="num">
                        {lastCycle.cycleStart} ~ {lastCycle.cycleEnd}
                      </div>
                    </div>
                  </div>

                  {lastCycle.hasBudget ? (
                    <>
                      <div style={{ marginTop: 12 }}>
                        <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', fontWeight: 500 }}>
                          {lastCycle.isOverBudget ? '上周期超支' : '上周期结余'}
                        </div>
                        <div
                          className={`budget-amount-main num ${lastCycle.isOverBudget ? 'over' : ''}`}
                          style={{ color: lastCycle.isOverBudget ? 'var(--danger)' : 'var(--income)' }}
                        >
                          {formatMoney(lastCycle.remainingCents, true)}
                        </div>
                      </div>

                      <div
                        className="progress-track"
                        role="progressbar"
                        aria-valuenow={Math.min(100, Math.round(lastCycle.usagePercent))}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        <div
                          className={`progress-fill ${
                            lastCycle.isOverBudget ? 'over' : lastCycle.usagePercent >= 80 ? 'warn' : ''
                          }`}
                          style={{ width: `${Math.min(100, Math.max(0, lastCycle.usagePercent))}%` }}
                        />
                      </div>

                      <div className="budget-stats-row">
                        <div>
                          <div className="budget-stat-label">当期预算</div>
                          <div className="budget-stat-val num">{formatMoney(lastCycle.totalBudgetCents)}</div>
                        </div>
                        <div>
                          <div className="budget-stat-label">实际支出</div>
                          <div className="budget-stat-val num">{formatMoney(lastCycle.totalSpentCents)}</div>
                        </div>
                        <div>
                          <div className="budget-stat-label">使用率</div>
                          <div
                            className="budget-stat-val num"
                            style={{ color: lastCycle.isOverBudget ? 'var(--danger)' : 'var(--text)' }}
                          >
                            {lastCycle.usagePercent}%
                          </div>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="budget-stats-row" style={{ marginTop: 14, gridTemplateColumns: 'repeat(2, 1fr)' }}>
                      <div>
                        <div className="budget-stat-label">当期预算</div>
                        <div className="budget-stat-val" style={{ color: 'var(--text-muted)' }}>未设置</div>
                      </div>
                      <div>
                        <div className="budget-stat-label">实际支出</div>
                        <div className="budget-stat-val num">{formatMoney(lastCycle.totalSpentCents)}</div>
                      </div>
                    </div>
                  )}

                  {lastCycle.hasBudget && (
                    <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
                      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 10 }}>
                        分类子预算明细
                      </div>
                      <CycleCategoryBreakdown item={lastCycle} />
                    </div>
                  )}
                </section>
              )}

              {/* Earlier Historical Cycles Accordion List */}
              {earlierCycles.length > 0 && (
                <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div className="section-header" style={{ marginBottom: 0 }}>
                    <div>
                      <h2 className="section-title">更早周期</h2>
                      <div className="section-subtitle">未设预算周期不计入累计统计</div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {earlierCycles.map((item) => {
                      const isExpanded = Boolean(expandedCycles[item.cycleStart])
                      const clampedPct = Math.min(100, Math.max(0, item.usagePercent))
                      return (
                        <div
                          key={item.cycleStart}
                          className={`budget-history-row ${isExpanded ? 'expanded' : ''}`}
                        >
                          <button
                            type="button"
                            className="budget-history-trigger"
                            aria-expanded={isExpanded}
                            onClick={() => toggleCycleRow(item.cycleStart)}
                          >
                            <div style={{ minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <span style={{ fontWeight: 700, fontSize: 14.5 }}>{formatCycleTitle(item)}</span>
                                {item.isEstimated && (
                                  <span className="pill pill-estimated" style={{ fontSize: 10.5, padding: '1px 6px' }}>
                                    估算
                                  </span>
                                )}
                                {item.differentCycles && (
                                  <span className="pill pill-readonly" style={{ fontSize: 10.5, padding: '1px 6px' }}>
                                    各自周期
                                  </span>
                                )}
                              </div>
                              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }} className="num">
                                {formatCycleRangeShort(item)}
                                {item.hasBudget ? ` · 已用 ${item.usagePercent}%` : ''}
                              </div>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                              <div style={{ textAlign: 'right' }}>
                                {item.hasBudget ? (
                                  <>
                                    <div
                                      className="num"
                                      style={{
                                        fontWeight: 700,
                                        fontSize: 14.5,
                                        color: item.isOverBudget ? 'var(--danger)' : 'var(--income)',
                                      }}
                                    >
                                      {item.isOverBudget
                                        ? `超 ${formatMoney(Math.abs(item.remainingCents))}`
                                        : `余 ${formatMoney(item.remainingCents)}`}
                                    </div>
                                    <div className="num" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                                      {formatMoney(item.totalSpentCents)} / {formatMoney(item.totalBudgetCents)}
                                    </div>
                                  </>
                                ) : (
                                  <>
                                    <div style={{ fontWeight: 600, fontSize: 13.5, color: 'var(--text-muted)' }}>
                                      未设预算
                                    </div>
                                    <div className="num" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                                      支 {formatMoney(item.totalSpentCents)}
                                    </div>
                                  </>
                                )}
                              </div>
                              <span style={{ color: 'var(--text-muted)', display: 'inline-flex' }} aria-hidden="true">
                                {isExpanded ? <CaretUp size={15} weight="bold" /> : <CaretDown size={15} weight="bold" />}
                              </span>
                            </div>
                          </button>

                          {isExpanded && (
                            <div className="budget-history-detail">
                              {item.hasBudget && (
                                <div className="progress-track" style={{ height: 7, margin: 0 }}>
                                  <div
                                    className={`progress-fill ${
                                      item.isOverBudget ? 'over' : item.usagePercent >= 80 ? 'warn' : ''
                                    }`}
                                    style={{ width: `${clampedPct}%` }}
                                  />
                                </div>
                              )}
                              {item.isEstimated && (
                                <div style={{ fontSize: 12, color: 'var(--warning)' }}>
                                  早于预算快照启用时间，按当前预算估算
                                </div>
                              )}
                              <CycleCategoryBreakdown item={item} />
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </section>
              )}
            </>
          )}
        </>
      )}
      <NumericKeypadSheet
        open={keypadTarget !== null}
        title={
          keypadTarget?.kind === 'category'
            ? (() => {
                const draft = catDrafts[keypadTarget.index]
                const cat = draft ? expenseCategories.find((c) => c.id === draft.categoryId) : undefined
                return cat ? `「${cat.name}」子预算` : '分类子预算'
              })()
            : '月度总预算'
        }
        subtitle={
          keypadTarget?.kind === 'category'
            ? totalBudgetCents > 0
              ? (() => {
                  const otherCents = catDrafts.reduce(
                    (sum, item, i) => (i === keypadTarget.index ? sum : sum + parseYuanToCents(item.yuan)),
                    0,
                  )
                  const avail = totalBudgetCents - otherCents
                  return avail >= 0
                    ? `剩余可分配 ${formatMoney(avail)}`
                    : `其他项已超出总预算 ${formatMoney(Math.abs(avail))}`
                })()
              : undefined
            : '留空或填 0 可暂不设预算'
        }
        mode="decimal"
        prefix="¥"
        placeholder={keypadTarget?.kind === 'total' ? '5000' : '0.00'}
        value={
          keypadTarget?.kind === 'category'
            ? catDrafts[keypadTarget.index]?.yuan || ''
            : totalYuan
        }
        min={0}
        max={100000000}
        allowEmpty
        onConfirm={(next) => {
          dirtyRef.current = true
          const cleaned = next === '0' ? '' : next
          if (keypadTarget?.kind === 'category') {
            const idx = keypadTarget.index
            setCatDrafts((prev) => prev.map((item, i) => (i === idx ? { ...item, yuan: cleaned } : item)))
          } else {
            setTotalYuan(cleaned)
          }
        }}
        onClose={() => setKeypadTarget(null)}
      />
    </>
  )
}
