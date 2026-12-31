import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react'
import { api, isAbortError } from '../lib/api'
import type { StatsResponse } from '../types'
import { useApp } from '../context/AppContext'
import { currentMonthISO, formatMoney } from '../lib/format'
import { CategoryIcon } from '../lib/icons'
import { DonutChart, TrendChart } from '../components/Charts'

export function StatsPage() {
  const { viewScope, dataVersion } = useApp()
  const [period, setPeriod] = useState<'month' | 'year'>('month')
  const [monthRef, setMonthRef] = useState(currentMonthISO())
  const [yearRef, setYearRef] = useState(String(new Date().getFullYear()))
  const [stats, setStats] = useState<StatsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const abortRef = useRef<AbortController | null>(null)

  const dateRef = period === 'month' ? monthRef : yearRef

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
      }
    } catch (err) {
      if (isAbortError(err)) return
      setLoadError(err instanceof Error ? err.message : '加载统计数据失败')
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

  const shiftPeriod = (delta: number) => {
    if (period === 'year') {
      setYearRef(String(Number(yearRef) + delta))
    } else {
      const [y, m] = monthRef.split('-').map(Number)
      const dt = new Date(y, m - 1 + delta, 1)
      setMonthRef(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`)
    }
  }

  const periodTitle =
    period === 'year'
      ? `${yearRef}年`
      : `${monthRef.split('-')[0]}年${Number(monthRef.split('-')[1])}月`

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
            <AlertCircle size={15} /> {loadError}
          </span>
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => void loadStats()}>
            <RefreshCw size={13} /> 重试
          </button>
        </div>
      )}

      {/* Period Switcher */}
      <section className="card card-compact" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <div className="segmented">
          <button
            id="stats-period-month"
            className={`segmented-btn ${period === 'month' ? 'active' : ''}`}
            onClick={() => setPeriod('month')}
          >
            月度复盘
          </button>
          <button
            id="stats-period-year"
            className={`segmented-btn ${period === 'year' ? 'active' : ''}`}
            onClick={() => setPeriod('year')}
          >
            年度复盘
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button className="btn btn-secondary btn-sm" onClick={() => shiftPeriod(-1)} aria-label="上一周期">
            <ChevronLeft size={16} />
          </button>
          <h1 className="section-title num" style={{ fontSize: 16, minWidth: 88, textAlign: 'center' }}>
            {periodTitle}
          </h1>
          <button className="btn btn-secondary btn-sm" onClick={() => shiftPeriod(1)} aria-label="下一周期">
            <ChevronRight size={16} />
          </button>
        </div>
      </section>

      {loading && !stats ? (
        <div className="card empty-state">正在生成统计报表...</div>
      ) : stats ? (
        <>
          {/* KPI Summary */}
          <section className="stats-summary-grid" aria-label="收支核心指标">
            <div className="kpi-card">
              <div className="kpi-label">总支出</div>
              <div className="kpi-value num">{formatMoney(stats.totalExpense)}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">总收入</div>
              <div className="kpi-value num" style={{ color: 'var(--income)' }}>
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
            <div className="section-header">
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
              </div>
            </div>
            <TrendChart points={stats.trends} period={period} />
          </section>

          {/* Expense Category Breakdown */}
          <section className="card">
            <div className="section-header">
              <h2 className="section-title">支出分类占比</h2>
              <span className="section-subtitle">{stats.expenseBreakdown.length} 个活跃分类</span>
            </div>

            {stats.expenseBreakdown.length === 0 ? (
              <div className="empty-state" style={{ padding: 24 }}>本周期暂无支出记录</div>
            ) : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'center' }}>
                <div style={{ margin: '0 auto' }}>
                  <DonutChart
                    items={stats.expenseBreakdown}
                    totalCents={stats.totalExpense}
                    centerLabel="总支出"
                  />
                </div>
                <div style={{ flex: 1, minWidth: 220, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {stats.expenseBreakdown.map((item) => (
                    <div key={item.categoryId} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13.5 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                          <CategoryIcon name={item.categoryIcon} size={15} color={item.categoryColor} />
                          {item.categoryName}
                          <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 400 }}>
                            {item.count} 笔
                          </span>
                        </span>
                        <span className="num" style={{ fontWeight: 700 }}>
                          {formatMoney(item.amountCents)}{' '}
                          <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 500 }}>
                            ({item.percent}%)
                          </span>
                        </span>
                      </div>
                      <div className="progress-track" style={{ height: 6, margin: 0 }}>
                        <div
                          className="progress-fill"
                          style={{
                            width: `${Math.min(100, item.percent)}%`,
                            backgroundColor: item.categoryColor || 'var(--primary)',
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* 3-Income Breakdown */}
          <section className="card">
            <div className="section-header">
              <h2 className="section-title">收入来源构成</h2>
              <span className="section-subtitle">主职工资 · 基金收入 · 兼职收入</span>
            </div>

            {stats.incomeBreakdown.length === 0 ? (
              <div className="empty-state" style={{ padding: 24 }}>本周期暂无收入记录</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
                {stats.incomeBreakdown.map((item) => (
                  <div key={item.categoryId} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 14 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                        <CategoryIcon name={item.categoryIcon} size={16} color={item.categoryColor} />
                        {item.categoryName}
                        <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 400 }}>
                          {item.count} 笔
                        </span>
                      </span>
                      <span className="num" style={{ fontWeight: 700, color: 'var(--income)' }}>
                        +{formatMoney(item.amountCents)}{' '}
                        <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 500 }}>
                          ({item.percent}%)
                        </span>
                      </span>
                    </div>
                    <div className="progress-track" style={{ height: 7, margin: 0 }}>
                      <div
                        className="progress-fill"
                        style={{
                          width: `${Math.min(100, item.percent)}%`,
                          backgroundColor: item.categoryColor || 'var(--income)',
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      ) : null}
    </>
  )
}
