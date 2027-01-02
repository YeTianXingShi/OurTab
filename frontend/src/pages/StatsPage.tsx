import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowsClockwise, CaretLeft, CaretRight, WarningCircle } from '@phosphor-icons/react'
import { api, isAbortError } from '../lib/api'
import type { CategoryBreakdown, StatsResponse, Transaction } from '../types'
import { useApp } from '../context/AppContext'
import { currentMonthISO, formatDateHeading, formatMoney } from '../lib/format'
import { CategoryIcon } from '../lib/icons'
import { DonutChart, TrendChart } from '../components/Charts'
import { BottomPickerSheet } from '../components/CustomPickers'
import { TransactionItem } from '../components/TransactionItem'

function getPeriodBounds(period: 'month' | 'year', dateRef: string): { startDate: string; endDate: string } {
  if (period === 'year') {
    return { startDate: `${dateRef}-01-01`, endDate: `${dateRef}-12-31` }
  }
  const [y, m] = dateRef.split('-').map(Number)
  const lastDay = new Date(y, m, 0).getDate()
  return {
    startDate: `${dateRef}-01`,
    endDate: `${dateRef}-${String(lastDay).padStart(2, '0')}`,
  }
}

export function StatsPage() {
  const { viewScope, dataVersion } = useApp()
  const [period, setPeriod] = useState<'month' | 'year'>('month')
  const [monthRef, setMonthRef] = useState(currentMonthISO())
  const [yearRef, setYearRef] = useState(String(new Date().getFullYear()))
  const [stats, setStats] = useState<StatsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [selectedDonutId, setSelectedDonutId] = useState<string | null>(null)

  // Category / Side-business drilldown bottom sheet state
  const [drillTarget, setDrillTarget] = useState<{
    title: string
    subtitle: string
    type: 'expense' | 'income' | 'side_business'
    categoryId?: string
  } | null>(null)
  const [drillTxs, setDrillTxs] = useState<Transaction[]>([])
  const [drillLoading, setDrillLoading] = useState(false)

  const abortRef = useRef<AbortController | null>(null)
  const drillAbortRef = useRef<AbortController | null>(null)

  const dateRef = period === 'month' ? monthRef : yearRef
  const curMonth = currentMonthISO()
  const curYear = String(new Date().getFullYear())
  const isCurrentPeriod = period === 'month' ? monthRef === curMonth : yearRef === curYear

  const loadStats = useCallback(async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setLoading(true)
    setLoadError('')
    try {
      const res = await api.getStats({ view: viewScope, period, date: dateRef }, controller.signal)
      if (!controller.signal.aborted) {
        setStats(res)
        setSelectedDonutId(null)
      }
    } catch (err) {
      if (isAbortError(err)) return
      setLoadError(err instanceof Error ? err.message : '加载统计失败')
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false)
      }
    }
  }, [viewScope, period, dateRef])

  useEffect(() => {
    void loadStats()
    return () => abortRef.current?.abort()
  }, [loadStats, dataVersion])

  // Load transactions whenever drilldown sheet is open or dataVersion refreshes
  useEffect(() => {
    if (!drillTarget) return
    drillAbortRef.current?.abort()
    const controller = new AbortController()
    drillAbortRef.current = controller
    setDrillLoading(true)
    const { startDate, endDate } = getPeriodBounds(period, dateRef)
    api
      .listTransactions(
        {
          view: viewScope,
          type: drillTarget.type,
          categoryId: drillTarget.categoryId,
          startDate,
          endDate,
          limit: 200,
        },
        controller.signal,
      )
      .then((res) => {
        if (!controller.signal.aborted) {
          setDrillTxs(res.transactions)
        }
      })
      .catch((err) => {
        if (!isAbortError(err) && !controller.signal.aborted) {
          setDrillTxs([])
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setDrillLoading(false)
        }
      })
    return () => controller.abort()
  }, [drillTarget, viewScope, period, dateRef, dataVersion])

  const shiftPeriod = (delta: number) => {
    if (period === 'year') {
      setYearRef(String(Number(yearRef) + delta))
    } else {
      const [y, m] = monthRef.split('-').map(Number)
      const dt = new Date(y, m - 1 + delta, 1)
      setMonthRef(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`)
    }
  }

  const jumpToCurrent = () => {
    if (period === 'year') setYearRef(curYear)
    else setMonthRef(curMonth)
  }

  const periodTitle =
    period === 'year'
      ? `${yearRef}年`
      : `${monthRef.split('-')[0]}年${Number(monthRef.split('-')[1])}月`

  const openDrilldown = (item: CategoryBreakdown, type: 'expense' | 'income') => {
    setDrillTxs([])
    if (type === 'income' && item.categoryId === 'inc_side') {
      const sb = stats?.sideBusiness?.period
      const sub = sb
        ? `${periodTitle} · 收款 ${formatMoney(sb.grossIncomeCents)} · 成本 ${formatMoney(sb.totalCostCents)} · 净利 ${formatMoney(sb.netProfitCents, true)}`
        : `${periodTitle} · 共 ${item.count} 笔 · ${formatMoney(item.amountCents, true)}`
      setDrillTarget({
        title: '兼职收支明细',
        subtitle: sub,
        type: 'side_business',
      })
      return
    }
    setDrillTarget({
      title: `${item.categoryName}明细`,
      subtitle: `${periodTitle} · 共 ${item.count} 笔 · ${formatMoney(item.amountCents)}`,
      type,
      categoryId: item.categoryId,
    })
  }

  const openSideBusinessDrilldown = () => {
    const sb = stats?.sideBusiness?.period
    setDrillTxs([])
    setDrillTarget({
      title: '兼职收支明细',
      subtitle: sb
        ? `${periodTitle} · 收款 ${formatMoney(sb.grossIncomeCents)} · 成本 ${formatMoney(sb.totalCostCents)} · 净利 ${formatMoney(sb.netProfitCents, true)}`
        : periodTitle,
      type: 'side_business',
    })
  }

  const hasTrendSideCost = Boolean(stats?.trends.some((p) => (p.sideCostCents || 0) > 0))

  return (
    <>
      {loadError && (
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
            <WarningCircle size={16} weight="bold" aria-hidden="true" /> {loadError}
          </span>
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => void loadStats()}>
            <ArrowsClockwise size={13} weight="bold" aria-hidden="true" /> 重试
          </button>
        </div>
      )}

      {/* Period Switcher */}
      <section className="card card-compact" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div className="segmented">
          <button
            id="stats-period-month"
            className={`segmented-btn ${period === 'month' ? 'active' : ''}`}
            onClick={() => setPeriod('month')}
          >
            月度
          </button>
          <button
            id="stats-period-year"
            className={`segmented-btn ${period === 'year' ? 'active' : ''}`}
            onClick={() => setPeriod('year')}
          >
            年度
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button className="btn btn-secondary btn-sm" onClick={() => shiftPeriod(-1)} aria-label="上一周期">
            <CaretLeft size={16} weight="bold" aria-hidden="true" />
          </button>
          <h1 className="section-title num" style={{ fontSize: 16, minWidth: 82, textAlign: 'center' }}>
            {periodTitle}
          </h1>
          <button className="btn btn-secondary btn-sm" onClick={() => shiftPeriod(1)} aria-label="下一周期">
            <CaretRight size={16} weight="bold" aria-hidden="true" />
          </button>
          {!isCurrentPeriod && (
            <button type="button" className="btn btn-ghost btn-sm" style={{ color: 'var(--primary)' }} onClick={jumpToCurrent}>
              {period === 'year' ? '今年' : '本月'}
            </button>
          )}
        </div>
      </section>

      {loading && !stats ? (
        <div className="card empty-state">加载统计中...</div>
      ) : stats ? (
        <div className={loading ? 'stats-loading-dim' : ''} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* KPI Summary */}
          <section className="stats-summary-grid" aria-label="收支核心指标">
            <div className="kpi-card">
              <div className="kpi-label">总支出</div>
              <div className="kpi-value num">{formatMoney(stats.totalExpense)}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">总收入</div>
              <div
                className="kpi-value num"
                style={{ color: stats.totalIncome < 0 ? 'var(--danger)' : 'var(--income)' }}
              >
                {formatMoney(stats.totalIncome)}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">净结余</div>
              <div
                className="kpi-value num"
                style={{ color: stats.netSavings >= 0 ? 'var(--income)' : 'var(--danger)' }}
              >
                {formatMoney(stats.netSavings, true)}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">储蓄率</div>
              <div className="kpi-value num">
                {stats.totalIncome > 0 ? `${stats.savingsRate}%` : '--'}
              </div>
            </div>
          </section>

          {/* Trend Chart */}
          <section className="card">
            <div className="section-header" style={{ marginBottom: 10 }}>
              <h2 className="section-title">{period === 'year' ? '月度收支趋势' : '每日收支趋势'}</h2>
              <div style={{ display: 'flex', gap: 14, fontSize: 12, color: 'var(--text-muted)' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <span style={{ width: 9, height: 9, borderRadius: 3, background: 'var(--primary)', display: 'inline-block' }} />
                  支出
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <span style={{ width: 9, height: 9, borderRadius: 3, background: 'var(--income)', display: 'inline-block' }} />
                  收入
                </span>
                {hasTrendSideCost && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <span style={{ width: 9, height: 9, borderRadius: 3, background: 'var(--warning)', display: 'inline-block' }} />
                    成本
                  </span>
                )}
              </div>
            </div>
            <TrendChart points={stats.trends} period={period} />
          </section>

          {/* Expense Category Breakdown */}
          <section className="card">
            <div className="section-header">
              <h2 className="section-title">支出分类</h2>
              <span className="section-subtitle num">{stats.expenseBreakdown.length} 项</span>
            </div>

            {stats.expenseBreakdown.length === 0 ? (
              <div className="empty-state" style={{ padding: 24 }}>本周期暂无支出</div>
            ) : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 22, alignItems: 'center' }}>
                <div style={{ margin: '0 auto' }}>
                  <DonutChart
                    items={stats.expenseBreakdown}
                    totalCents={stats.totalExpense}
                    centerLabel="总支出"
                    selectedCategoryId={selectedDonutId}
                    onSelectCategory={setSelectedDonutId}
                  />
                </div>
                <div style={{ flex: 1, minWidth: 220, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {stats.expenseBreakdown.map((item) => (
                    <button
                      key={item.categoryId}
                      type="button"
                      className="stats-cat-row"
                      onClick={() => openDrilldown(item, 'expense')}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13.5, width: '100%' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                          <CategoryIcon name={item.categoryIcon} size={16} color={item.categoryColor} />
                          {item.categoryName}
                          <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 400 }} className="num">
                            {item.count}笔
                          </span>
                        </span>
                        <span className="num" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 700 }}>
                          {formatMoney(item.amountCents)}
                          <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 500 }}>
                            {item.percent}%
                          </span>
                          <CaretRight size={13} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
                        </span>
                      </div>
                      <div className="progress-track" style={{ height: 6, margin: 0, width: '100%' }}>
                        <div
                          className="progress-fill"
                          style={{
                            width: `${Math.min(100, item.percent)}%`,
                            backgroundColor: item.categoryColor || 'var(--primary)',
                          }}
                        />
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Income Breakdown */}
          <section className="card">
            <div className="section-header">
              <h2 className="section-title">收入来源</h2>
              <span className="section-subtitle num">{stats.incomeBreakdown.length} 项</span>
            </div>

            {stats.incomeBreakdown.length === 0 ? (
              <div className="empty-state" style={{ padding: 24 }}>本周期暂无收入</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {stats.incomeBreakdown.map((item) => {
                  const isLoss = item.amountCents < 0
                  const isSideNet = item.categoryId === 'inc_side'
                  return (
                    <button
                      key={item.categoryId}
                      type="button"
                      className="stats-cat-row"
                      onClick={() => openDrilldown(item, 'income')}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 14, width: '100%', gap: 8 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 600, minWidth: 0 }}>
                          <CategoryIcon name={item.categoryIcon} size={17} color={item.categoryColor} />
                          <span>{item.categoryName}</span>
                          {isSideNet && (
                            <span className={`pill ${isLoss ? 'pill-loss' : 'pill-personal'}`}>
                              {isLoss ? '净亏损' : '净利'}
                            </span>
                          )}
                          <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 400 }} className="num">
                            {item.count}笔
                          </span>
                        </span>
                        <span
                          className="num"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            fontWeight: 700,
                            color: isLoss ? 'var(--danger)' : 'var(--income)',
                            flexShrink: 0,
                          }}
                        >
                          {isLoss ? formatMoney(item.amountCents) : `+${formatMoney(item.amountCents)}`}
                          {!isLoss && item.amountCents > 0 && (
                            <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 500 }}>
                              {item.percent}%
                            </span>
                          )}
                          <CaretRight size={13} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
                        </span>
                      </div>
                      {!isLoss && (
                        <div className="progress-track" style={{ height: 7, margin: 0, width: '100%' }}>
                          <div
                            className="progress-fill"
                            style={{
                              width: `${Math.min(100, item.percent)}%`,
                              backgroundColor: item.categoryColor || 'var(--income)',
                            }}
                          />
                        </div>
                      )}
                    </button>
                  )
                })}
              </div>
            )}
          </section>

          {/* Compact Side Business P&L Summary Card (Period + All-Time Cumulative) */}
          {stats.sideBusiness?.hasAnyData && (
            <section className="card" aria-label="兼职经营盈亏">
              <div className="section-header" style={{ marginBottom: 12 }}>
                <h2 className="section-title">兼职经营</h2>
                <button
                  type="button"
                  id="stats-side-biz-detail-btn"
                  className="btn btn-ghost btn-sm"
                  style={{ color: 'var(--primary)', padding: '4px 8px' }}
                  onClick={openSideBusinessDrilldown}
                >
                  {period === 'year' ? '当年明细' : '当月明细'}
                  <CaretRight size={13} weight="bold" aria-hidden="true" />
                </button>
              </div>

              <div className="side-biz-grid">
                <div className="side-biz-box">
                  <div className="side-biz-box-title">{period === 'year' ? `${yearRef}年` : '本周期'}</div>
                  <div
                    className="side-biz-net num"
                    style={{
                      color: stats.sideBusiness.period.netProfitCents >= 0 ? 'var(--income)' : 'var(--danger)',
                    }}
                  >
                    {formatMoney(stats.sideBusiness.period.netProfitCents, true)}
                  </div>
                  <div className="side-biz-meta num">
                    <span>收款 {formatMoney(stats.sideBusiness.period.grossIncomeCents)}</span>
                    <span>成本 {formatMoney(stats.sideBusiness.period.totalCostCents)}</span>
                  </div>
                </div>

                <div className="side-biz-box">
                  <div className="side-biz-box-title">历史累计</div>
                  <div
                    className="side-biz-net num"
                    style={{
                      color: stats.sideBusiness.cumulative.netProfitCents >= 0 ? 'var(--income)' : 'var(--danger)',
                    }}
                  >
                    {formatMoney(stats.sideBusiness.cumulative.netProfitCents, true)}
                  </div>
                  <div className="side-biz-meta num">
                    <span>收款 {formatMoney(stats.sideBusiness.cumulative.grossIncomeCents)}</span>
                    <span>成本 {formatMoney(stats.sideBusiness.cumulative.totalCostCents)}</span>
                  </div>
                </div>
              </div>

              {stats.sideBusiness.period.costBreakdown.length > 0 && (
                <div className="side-biz-cost-pills" aria-label="本周期兼职成本构成">
                  {stats.sideBusiness.period.costBreakdown.map((c) => (
                    <span key={c.categoryId} className="side-biz-cost-pill num">
                      <CategoryIcon name={c.categoryIcon} size={14} color={c.categoryColor} />
                      <span>{c.categoryName}</span>
                      <strong>{formatMoney(c.amountCents)}</strong>
                    </span>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      ) : null}

      {/* Category / Side-Business Drilldown Bottom Sheet */}
      <BottomPickerSheet
        open={Boolean(drillTarget)}
        title={drillTarget?.title || ''}
        subtitle={drillTarget?.subtitle}
        onClose={() => setDrillTarget(null)}
      >
        {drillLoading ? (
          <div className="empty-state" style={{ padding: 24 }}>加载中...</div>
        ) : drillTxs.length === 0 ? (
          <div className="empty-state" style={{ padding: 24 }}>暂无记录</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {drillTxs.map((tx) => (
              <div key={tx.id}>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)', padding: '0 4px 4px' }}>
                  {formatDateHeading(tx.occurredOn)}
                </div>
                <div className="tx-group-card">
                  <TransactionItem tx={tx} showOwner={viewScope === 'both'} />
                </div>
              </div>
            ))}
          </div>
        )}
      </BottomPickerSheet>
    </>
  )
}
