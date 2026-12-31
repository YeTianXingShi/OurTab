import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, Plus, Trash2 } from 'lucide-react'
import { api } from '../lib/api'
import type { BudgetSummary } from '../types'
import { useAuth } from '../context/AuthContext'
import { useApp } from '../context/AppContext'
import { formatMoney } from '../lib/format'
import { CategoryIcon } from '../lib/icons'

interface DraftCatBudget {
  categoryId: string
  yuan: string
}

export function BudgetPage() {
  const { refreshMe } = useAuth()
  const { viewScope, categories, dataVersion, bumpDataVersion, toast } = useApp()
  const [summary, setSummary] = useState<BudgetSummary | null>(null)
  const [totalYuan, setTotalYuan] = useState('')
  const [cycleStartDay, setCycleStartDay] = useState(1)
  const [catDrafts, setCatDrafts] = useState<DraftCatBudget[]>([])
  const [saving, setSaving] = useState(false)

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.type === 'expense' && !c.isArchived),
    [categories],
  )

  const loadSummary = useCallback(async () => {
    try {
      const res = await api.getBudgetSummary(viewScope)
      setSummary(res)
      if (viewScope === 'mine') {
        setTotalYuan(res.totalBudgetCents > 0 ? String(res.totalBudgetCents / 100) : '')
        setCycleStartDay(res.cycleStartDay || 1)
        setCatDrafts(
          res.categoryBudgets.map((cb) => ({
            categoryId: cb.categoryId,
            yuan: String(cb.budgetCents / 100),
          })),
        )
      }
    } catch {
      // ignore
    }
  }, [viewScope])

  useEffect(() => {
    loadSummary()
  }, [loadSummary, dataVersion])

  const addCatDraft = () => {
    const used = new Set(catDrafts.map((d) => d.categoryId))
    const next = expenseCategories.find((c) => !used.has(c.id))
    if (!next) {
      toast('所有支出分类都已设置子预算')
      return
    }
    setCatDrafts((prev) => [...prev, { categoryId: next.id, yuan: '' }])
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    const totalNum = totalYuan.trim() === '' ? 0 : parseFloat(totalYuan)
    if (Number.isNaN(totalNum) || totalNum < 0) {
      toast('请输入有效的月度总预算', 'error')
      return
    }

    const parsedCats: { categoryId: string; budgetCents: number }[] = []
    for (const d of catDrafts) {
      const v = parseFloat(d.yuan)
      if (!Number.isNaN(v) && v > 0 && d.categoryId) {
        parsedCats.push({ categoryId: d.categoryId, budgetCents: Math.round(v * 100) })
      }
    }

    setSaving(true)
    try {
      const updated = await api.saveBudgets({
        totalBudgetCents: Math.round(totalNum * 100),
        cycleStartDay,
        categoryBudgets: parsedCats,
      })
      setSummary(updated)
      await refreshMe()
      bumpDataVersion()
      toast('预算设置已保存')
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存预算失败', 'error')
    } finally {
      setSaving(false)
    }
  }

  const isReadOnly = viewScope !== 'mine'

  return (
    <>
      {summary && (
        <section className="card budget-hero">
          <div className="section-header" style={{ marginBottom: 8 }}>
            <div>
              <h1 className="section-title" style={{ fontSize: 18 }}>
                {viewScope === 'mine' ? '我的月度预算' : viewScope === 'partner' ? 'TA 的月度预算' : '双方合并预算'}
              </h1>
              <div className="section-subtitle">
                本周期 {summary.cycleStart} ~ {summary.cycleEnd}（剩余 {summary.daysLeft} 天，不结转上月余额）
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
        </section>
      )}

      {isReadOnly ? (
        <section className="card">
          <div className="section-header">
            <h2 className="section-title">分类子预算进度</h2>
            <span className="pill pill-readonly">只读查看</span>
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
                        已花 {formatMoney(cb.spentCents)} / {formatMoney(cb.budgetCents)}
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
            <h2 className="section-title">配置我的个人预算</h2>
            <span className="section-subtitle">每记一笔支出实时扣减可用额度</span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14 }}>
            <div className="field">
              <label className="field-label" htmlFor="budget-total-input">
                每月总预算（元）
              </label>
              <input
                id="budget-total-input"
                className="input num"
                type="number"
                min="0"
                step="1"
                placeholder="例如 5000"
                value={totalYuan}
                onChange={(e) => setTotalYuan(e.target.value)}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="budget-cycle-day">
                每月预算起始日
              </label>
              <select
                id="budget-cycle-day"
                className="select"
                value={cycleStartDay}
                onChange={(e) => setCycleStartDay(Number(e.target.value))}
              >
                {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                  <option key={d} value={d}>
                    每月 {d} 号{d === 1 ? '（自然月）' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 16 }}>
            <div className="section-header">
              <div>
                <h3 className="section-title" style={{ fontSize: 15 }}>分类子预算（可选）</h3>
                <div className="section-subtitle">为餐饮、购物等重点分类单独设上限</div>
              </div>
              <button type="button" id="add-cat-budget-btn" className="btn btn-secondary btn-sm" onClick={addCatDraft}>
                <Plus size={14} /> 添加分类预算
              </button>
            </div>

            {catDrafts.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--text-muted)', padding: '8px 0' }}>
                暂未设置分类子预算，点击右上角按需添加
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {catDrafts.map((draft, idx) => (
                  <div
                    key={`${draft.categoryId}-${idx}`}
                    style={{ display: 'grid', gridTemplateColumns: '1fr 130px 38px', gap: 8, alignItems: 'center' }}
                  >
                    <select
                      className="select"
                      value={draft.categoryId}
                      onChange={(e) =>
                        setCatDrafts((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, categoryId: e.target.value } : item)),
                        )
                      }
                    >
                      {expenseCategories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <input
                      className="input num"
                      type="number"
                      min="0"
                      step="1"
                      placeholder="金额（元）"
                      value={draft.yuan}
                      onChange={(e) =>
                        setCatDrafts((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, yuan: e.target.value } : item)),
                        )
                      }
                    />
                    <button
                      type="button"
                      className="btn-ghost"
                      aria-label="删除该项"
                      onClick={() => setCatDrafts((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 size={16} style={{ color: 'var(--danger)' }} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <button id="save-budget-btn" type="submit" className="btn btn-primary" disabled={saving} style={{ alignSelf: 'flex-start' }}>
            <Check size={16} /> {saving ? '保存中...' : '保存预算配置'}
          </button>
        </form>
      )}
    </>
  )
}
