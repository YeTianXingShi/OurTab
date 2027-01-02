import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowsClockwise, CaretLeft, CaretRight, Plus, WarningCircle } from '@phosphor-icons/react'
import { api, isAbortError } from '../lib/api'
import type { CalendarDaySummary, Transaction } from '../types'
import { useApp } from '../context/AppContext'
import { currentMonthISO, formatDateHeading, formatMoney, formatShortMoney, todayISO } from '../lib/format'
import { TransactionItem } from '../components/TransactionItem'

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']

export function CalendarPage() {
  const { viewScope, dataVersion, openCreateSheet } = useApp()
  const [month, setMonth] = useState(currentMonthISO())
  const [days, setDays] = useState<CalendarDaySummary[]>([])
  const [loadingMonth, setLoadingMonth] = useState(false)
  const [selectedDate, setSelectedDate] = useState(todayISO())
  const [dayTxs, setDayTxs] = useState<Transaction[]>([])
  const [loadingDay, setLoadingDay] = useState(false)
  const [loadError, setLoadError] = useState('')
  const monthAbortRef = useRef<AbortController | null>(null)
  const dayAbortRef = useRef<AbortController | null>(null)

  const loadMonth = useCallback(async () => {
    monthAbortRef.current?.abort()
    const controller = new AbortController()
    monthAbortRef.current = controller
    setLoadingMonth(true)
    setLoadError('')
    try {
      const res = await api.getCalendar(viewScope, month, controller.signal)
      if (!controller.signal.aborted) {
        setDays(res.days)
      }
    } catch (err) {
      if (isAbortError(err)) return
      setLoadError(err instanceof Error ? err.message : '加载日历失败')
    } finally {
      if (!controller.signal.aborted) {
        setLoadingMonth(false)
      }
    }
  }, [viewScope, month])

  const loadSelectedDay = useCallback(async () => {
    dayAbortRef.current?.abort()
    const controller = new AbortController()
    dayAbortRef.current = controller
    setLoadingDay(true)
    try {
      const res = await api.listTransactions(
        {
          view: viewScope,
          startDate: selectedDate,
          endDate: selectedDate,
          limit: 200,
        },
        controller.signal,
      )
      if (!controller.signal.aborted) {
        setDayTxs(res.transactions)
      }
    } catch (err) {
      if (isAbortError(err)) return
      setLoadError(err instanceof Error ? err.message : '加载当日明细失败')
    } finally {
      if (!controller.signal.aborted) {
        setLoadingDay(false)
      }
    }
  }, [viewScope, selectedDate])

  useEffect(() => {
    void loadMonth()
    return () => monthAbortRef.current?.abort()
  }, [loadMonth, dataVersion])

  useEffect(() => {
    void loadSelectedDay()
    return () => dayAbortRef.current?.abort()
  }, [loadSelectedDay, dataVersion])

  const dayMap = useMemo(() => new Map(days.map((d) => [d.date, d])), [days])

  const [yearNum, monthNum] = month.split('-').map(Number)
  const monthTotals = useMemo(() => {
    return days.reduce(
      (acc, d) => {
        acc.expense += d.expenseCents
        acc.income += d.incomeCents
        acc.sideCost += d.sideCostCents || 0
        return acc
      },
      { expense: 0, income: 0, sideCost: 0 },
    )
  }, [days])

  const calendarCells = useMemo(() => {
    const first = new Date(yearNum, monthNum - 1, 1)
    const lastDay = new Date(yearNum, monthNum, 0).getDate()
    const startOffset = (first.getDay() + 6) % 7
    const cells: (string | null)[] = []
    for (let i = 0; i < startOffset; i++) cells.push(null)
    for (let d = 1; d <= lastDay; d++) {
      cells.push(`${yearNum}-${String(monthNum).padStart(2, '0')}-${String(d).padStart(2, '0')}`)
    }
    return cells
  }, [yearNum, monthNum])

  const today = todayISO()
  const curMonth = currentMonthISO()
  const isNotToday = month !== curMonth || selectedDate !== today

  const shiftMonth = (delta: number) => {
    const dt = new Date(yearNum, monthNum - 1 + delta, 1)
    const nextYm = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`
    setMonth(nextYm)
    setSelectedDate(nextYm === curMonth ? today : `${nextYm}-01`)
  }

  const jumpToToday = () => {
    setMonth(curMonth)
    setSelectedDate(today)
  }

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
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            onClick={() => {
              void loadMonth()
              void loadSelectedDay()
            }}
          >
            <ArrowsClockwise size={13} weight="bold" aria-hidden="true" /> 重试
          </button>
        </div>
      )}

      <section className="card">
        <div className="section-header" style={{ marginBottom: 14, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button className="btn btn-secondary btn-sm" onClick={() => shiftMonth(-1)} aria-label="上个月">
              <CaretLeft size={16} weight="bold" aria-hidden="true" />
            </button>
            <h1 className="section-title num" style={{ fontSize: 17 }}>
              {yearNum}年{monthNum}月
            </h1>
            <button className="btn btn-secondary btn-sm" onClick={() => shiftMonth(1)} aria-label="下个月">
              <CaretRight size={16} weight="bold" aria-hidden="true" />
            </button>
            {isNotToday && (
              <button type="button" className="btn btn-ghost btn-sm" style={{ color: 'var(--primary)' }} onClick={jumpToToday}>
                今天
              </button>
            )}
          </div>
          <div className="num" style={{ fontSize: 13, color: 'var(--text-secondary)', display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <span>支 {formatMoney(monthTotals.expense)}</span>
            <span style={{ color: 'var(--income)' }}>收 {formatMoney(monthTotals.income)}</span>
            {monthTotals.sideCost > 0 && (
              <span style={{ color: 'var(--warning)' }}>本 {formatMoney(monthTotals.sideCost)}</span>
            )}
          </div>
        </div>

        <div className="calendar-weekdays">
          {WEEKDAYS.map((w) => (
            <div key={w}>{w}</div>
          ))}
        </div>

        <div className={`calendar-grid ${loadingMonth ? 'stats-loading-dim' : ''}`}>
          {calendarCells.map((dateStr, idx) => {
            if (!dateStr) return <div key={`empty-${idx}`} />
            const info = dayMap.get(dateStr)
            const isSelected = dateStr === selectedDate
            const isToday = dateStr === today
            const ariaParts = [dateStr]
            if (info?.expenseCents) ariaParts.push(`支出 ${formatMoney(info.expenseCents)}`)
            if (info?.incomeCents) ariaParts.push(`收入 ${formatMoney(info.incomeCents)}`)
            if (info?.sideCostCents) ariaParts.push(`兼职成本 ${formatMoney(info.sideCostCents)}`)
            return (
              <button
                key={dateStr}
                type="button"
                className={`calendar-cell ${isSelected ? 'selected' : ''} ${isToday ? 'today' : ''}`}
                aria-label={ariaParts.join('，')}
                aria-pressed={isSelected}
                aria-current={isToday ? 'date' : undefined}
                onClick={() => setSelectedDate(dateStr)}
              >
                <span className="calendar-day-num num">{Number(dateStr.slice(8))}</span>
                {info && info.expenseCents > 0 && (
                  <span className="calendar-exp num">-{formatShortMoney(info.expenseCents)}</span>
                )}
                {info && info.incomeCents > 0 && (
                  <span className="calendar-inc num">+{formatShortMoney(info.incomeCents)}</span>
                )}
                {info && (info.sideCostCents || 0) > 0 && (
                  <span className="calendar-side-cost num">本{formatShortMoney(info.sideCostCents)}</span>
                )}
              </button>
            )
          })}
        </div>
      </section>

      {/* Selected Day Ledger */}
      <section>
        <div className="section-header" style={{ padding: '0 4px' }}>
          <h2 className="section-title">{formatDateHeading(selectedDate)}</h2>
          {viewScope !== 'partner' && (
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => openCreateSheet(selectedDate)}
            >
              <Plus size={14} weight="bold" aria-hidden="true" /> 补记
            </button>
          )}
        </div>

        {loadingDay ? (
          <div className="card empty-state" style={{ padding: 24 }}>加载中...</div>
        ) : dayTxs.length === 0 ? (
          <div className="card empty-state" style={{ padding: 26 }}>
            <div>当日暂无记录</div>
          </div>
        ) : (
          <div className="tx-group-card">
            {dayTxs.map((tx) => (
              <TransactionItem key={tx.id} tx={tx} showOwner={viewScope === 'both'} />
            ))}
          </div>
        )}
      </section>
    </>
  )
}
