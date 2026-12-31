import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, ChevronLeft, ChevronRight, Plus, RefreshCw } from 'lucide-react'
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
    setLoadError('')
    try {
      const res = await api.getCalendar(viewScope, month, controller.signal)
      if (!controller.signal.aborted) {
        setDays(res.days)
      }
    } catch (err) {
      if (isAbortError(err)) return
      setLoadError(err instanceof Error ? err.message : '加载日历数据失败')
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
        return acc
      },
      { expense: 0, income: 0 },
    )
  }, [days])

  const calendarCells = useMemo(() => {
    const first = new Date(yearNum, monthNum - 1, 1)
    const lastDay = new Date(yearNum, monthNum, 0).getDate()
    // Monday-first offset (0 = Mon .. 6 = Sun)
    const startOffset = (first.getDay() + 6) % 7
    const cells: (string | null)[] = []
    for (let i = 0; i < startOffset; i++) cells.push(null)
    for (let d = 1; d <= lastDay; d++) {
      cells.push(`${yearNum}-${String(monthNum).padStart(2, '0')}-${String(d).padStart(2, '0')}`)
    }
    return cells
  }, [yearNum, monthNum])

  const shiftMonth = (delta: number) => {
    const dt = new Date(yearNum, monthNum - 1 + delta, 1)
    const nextYm = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`
    setMonth(nextYm)
    setSelectedDate(nextYm === currentMonthISO() ? todayISO() : `${nextYm}-01`)
  }

  const today = todayISO()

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
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            onClick={() => {
              void loadMonth()
              void loadSelectedDay()
            }}
          >
            <RefreshCw size={13} /> 重试
          </button>
        </div>
      )}

      <section className="card">
        <div className="section-header" style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button className="btn btn-secondary btn-sm" onClick={() => shiftMonth(-1)} aria-label="上个月">
              <ChevronLeft size={16} />
            </button>
            <h1 className="section-title num" style={{ fontSize: 17 }}>
              {yearNum}年{monthNum}月
            </h1>
            <button className="btn btn-secondary btn-sm" onClick={() => shiftMonth(1)} aria-label="下个月">
              <ChevronRight size={16} />
            </button>
          </div>
          <div className="num" style={{ fontSize: 13, color: 'var(--text-secondary)', display: 'flex', gap: 12 }}>
            <span>支 {formatMoney(monthTotals.expense)}</span>
            <span style={{ color: 'var(--income)' }}>收 {formatMoney(monthTotals.income)}</span>
          </div>
        </div>

        <div className="calendar-weekdays">
          {WEEKDAYS.map((w) => (
            <div key={w}>{w}</div>
          ))}
        </div>

        <div className="calendar-grid">
          {calendarCells.map((dateStr, idx) => {
            if (!dateStr) return <div key={`empty-${idx}`} />
            const info = dayMap.get(dateStr)
            const isSelected = dateStr === selectedDate
            const isToday = dateStr === today
            return (
              <button
                key={dateStr}
                className={`calendar-cell ${isSelected ? 'selected' : ''} ${isToday ? 'today' : ''}`}
                onClick={() => setSelectedDate(dateStr)}
              >
                <span className="calendar-day-num num">{Number(dateStr.slice(8))}</span>
                {info && info.expenseCents > 0 && (
                  <span className="calendar-exp num">-{formatShortMoney(info.expenseCents)}</span>
                )}
                {info && info.incomeCents > 0 && (
                  <span className="calendar-inc num">+{formatShortMoney(info.incomeCents)}</span>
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
              <Plus size={14} /> 补记这一天
            </button>
          )}
        </div>

        {loadingDay ? (
          <div className="card empty-state" style={{ padding: 24 }}>加载中...</div>
        ) : dayTxs.length === 0 ? (
          <div className="card empty-state" style={{ padding: 28 }}>
            <div>这一天没有记账记录</div>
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
