import { CaretRight } from '@phosphor-icons/react'
import type { BudgetSummary } from '../types'
import { formatMoney } from '../lib/format'
import { CategoryIcon } from '../lib/icons'

interface Props {
  summary: BudgetSummary | null
  offlineExpenseDeltaCents?: number
  offlineAmortizedDeltaCents?: number
  onManageBudget: () => void
  canEdit: boolean
}

export function BudgetCard({
  summary,
  offlineExpenseDeltaCents = 0,
  offlineAmortizedDeltaCents = 0,
  onManageBudget,
  canEdit,
}: Props) {
  if (!summary) {
    return (
      <section className="card budget-hero">
        <div style={{ color: 'var(--text-muted)', fontSize: 14 }}>加载预算中...</div>
      </section>
    )
  }

  const spent = summary.totalSpentCents + offlineExpenseDeltaCents
  const amortizedSpent = (summary.amortizedSpentCents || 0) + offlineAmortizedDeltaCents
  const total = summary.totalBudgetCents
  const remaining = total - spent
  const hasBudget = total > 0
  const pct = hasBudget ? Math.min(100, Math.max(0, (spent / total) * 100)) : 0
  const isOver = hasBudget && remaining < 0
  const isWarn = hasBudget && !isOver && pct >= 80
  const dailyAvail = remaining > 0 && summary.daysLeft > 0 ? Math.floor(remaining / summary.daysLeft) : 0

  return (
    <section className="card budget-hero" aria-label="预算概览">
      <div className="budget-hero-top">
        <div>
          <div style={{ fontSize: 13, color: 'var(--text-secondary)', fontWeight: 500 }}>
            {hasBudget ? (isOver ? '本月已超支' : '本月可用预算') : '本周期支出'}
          </div>
          <div className={`budget-amount-main num ${isOver ? 'over' : ''}`}>
            {hasBudget ? formatMoney(remaining) : formatMoney(spent)}
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }} className="num">
            {summary.cycleStart.slice(5)} ~ {summary.cycleEnd.slice(5)} · 剩 {summary.daysLeft} 天
          </div>
        </div>

        {canEdit && (
          <button
            id="home-budget-manage-btn"
            className="btn btn-secondary btn-sm"
            onClick={onManageBudget}
          >
            {hasBudget ? '管理预算' : '设置预算'}
            <CaretRight size={14} weight="bold" aria-hidden="true" />
          </button>
        )}
      </div>

      {hasBudget && (
        <>
          <div className="progress-track" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
            <div
              className={`progress-fill ${isOver ? 'over' : isWarn ? 'warn' : ''}`}
              style={{ width: `${pct}%` }}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-muted)', marginBottom: 12 }} className="num">
            <span>已用 {Math.round((spent / total) * 100)}%</span>
            {remaining > 0 ? (
              <span>日均可花 {formatMoney(dailyAvail)}</span>
            ) : (
              <span style={{ color: 'var(--danger)', fontWeight: 600 }}>超出 {formatMoney(Math.abs(remaining))}</span>
            )}
          </div>
        </>
      )}

      <div className="budget-stats-row">
        <div>
          <div className="budget-stat-label">月度预算</div>
          <div className="budget-stat-val num">{hasBudget ? formatMoney(total) : '未设置'}</div>
        </div>
        <div>
          <div className="budget-stat-label">本周期支出</div>
          <div className="budget-stat-val num">{formatMoney(spent)}</div>
          {amortizedSpent > 0 && (
            <div className="budget-stat-sub num">含分摊 {formatMoney(amortizedSpent)}</div>
          )}
        </div>
        <div>
          <div className="budget-stat-label">本周期收入</div>
          <div
            className="budget-stat-val num"
            style={{ color: summary.totalIncomeCents < 0 ? 'var(--danger)' : 'var(--income)' }}
          >
            {formatMoney(summary.totalIncomeCents)}
          </div>
        </div>
      </div>

      {summary.categoryBudgets.length > 0 && (
        <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 9 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }}>分类子预算</div>
          {summary.categoryBudgets.slice(0, 4).map((cb) => {
            const cPct = cb.budgetCents > 0 ? Math.min(100, (cb.spentCents / cb.budgetCents) * 100) : 0
            const cOver = cb.remainCents < 0
            return (
              <div key={cb.categoryId} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <CategoryIcon name={cb.categoryIcon} size={15} color={cb.categoryColor} />
                    {cb.categoryName}
                  </span>
                  <span className="num" style={{ color: cOver ? 'var(--danger)' : 'var(--text-secondary)' }}>
                    {cOver ? `超 ${formatMoney(Math.abs(cb.remainCents))}` : `余 ${formatMoney(cb.remainCents)}`} / {formatMoney(cb.budgetCents)}
                  </span>
                </div>
                <div className="progress-track" style={{ height: 6, margin: 0 }}>
                  <div
                    className={`progress-fill ${cOver ? 'over' : cPct >= 80 ? 'warn' : ''}`}
                    style={{ width: `${cPct}%`, backgroundColor: cOver ? undefined : cb.categoryColor }}
                  />
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
