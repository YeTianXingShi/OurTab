import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Check, CheckCircle2, Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import { api, isAbortError } from '../lib/api'
import type { BudgetSummary } from '../types'
import { useAuth } from '../context/AuthContext'
import { useApp } from '../context/AppContext'
import { formatMoney } from '../lib/format'
import { CategoryIcon } from '../lib/icons'
import { CategoryPicker, DayOfMonthPicker } from '../components/CustomPickers'

interface DraftCatBudget {
  categoryId: string
  yuan: string
}

function parseYuanToCents(raw: string): number {
  const v = parseFloat(raw)
  if (Number.isNaN(v) || v <= 0) return 0
  return Math.round(v * 100)
}

function centsToInput(cents: number): string {
  const yuan = cents / 100
  return Number.isInteger(yuan) ? String(yuan) : yuan.toFixed(2)
}

export function BudgetPage() {
  const { refreshMe } = useAuth()
  const { viewScope, categories, dataVersion, bumpDataVersion, toast } = useApp()
  const [summary, setSummary] = useState<BudgetSummary | null>(null)
  const [totalYuan, setTotalYuan] = useState('')
  const [cycleStartDay, setCycleStartDay] = useState(1)
  const [catDrafts, setCatDrafts] = useState<DraftCatBudget[]>([])
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState('')
  const dirtyRef = useRef(false)
  const abortRef = useRef<AbortController | null>(null)

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.type === 'expense' && !c.isArchived),
    [categories],
  )

  useEffect(() => {
    dirtyRef.current = false
  }, [viewScope])

  const loadSummary = useCallback(async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setLoadError('')
    try {
      const res = await api.getBudgetSummary(viewScope, undefined, controller.signal)
      if (controller.signal.aborted) return
      setSummary(res)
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
  }, [viewScope])

  useEffect(() => {
    void loadSummary()
    return () => abortRef.current?.abort()
  }, [loadSummary, dataVersion])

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
    // Pre-fill remaining unallocated budget for effortless balancing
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
    // If "其他" already exists, add remaining to it; else add to last item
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
        toast('请填写所有已添加分类子预算的金额（或删除空项）', 'error')
        return
      }
      if (seen.has(d.categoryId)) {
        toast('存在重复的分类子预算，请调整后再保存', 'error')
        return
      }
      seen.add(d.categoryId)
      parsedCats.push({ categoryId: d.categoryId, budgetCents: cents })
    }

    if (parsedCats.length > 0) {
      if (targetTotalCents <= 0) {
        toast('请先设置大于 0 的月度总预算', 'error')
        return
      }
      const sum = parsedCats.reduce((acc, item) => acc + item.budgetCents, 0)
      if (sum !== targetTotalCents) {
        toast(`分类子预算累计（${formatMoney(sum)}）必须等于月度总预算（${formatMoney(targetTotalCents)}）`, 'error')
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
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => void loadSummary()}>
            <RefreshCw size={13} /> 重试
          </button>
        </div>
      )}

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
                inputMode="decimal"
                min="0"
                step="0.01"
                placeholder="例如 5000"
                value={totalYuan}
                onChange={(e) => {
                  dirtyRef.current = true
                  setTotalYuan(e.target.value)
                }}
              />
            </div>

            <div className="field">
              <span className="field-label">每月预算起始日</span>
              <DayOfMonthPicker
                id="budget-cycle-day"
                value={cycleStartDay}
                maxDay={28}
                title="选择每月预算起始日"
                subtitle="例如设置为发薪日 15 号，周期按每月 15 号至次月 14 号计算"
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
                <div className="section-subtitle">设置后，各项分类子预算累计必须等于月度总预算</div>
              </div>
              <button type="button" id="add-cat-budget-btn" className="btn btn-secondary btn-sm" onClick={addCatDraft}>
                <Plus size={14} /> 添加分类预算
              </button>
            </div>

            {catDrafts.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--text-muted)', padding: '8px 0' }}>
                暂未设置分类子预算，点击右上角按需分配月度总预算
              </div>
            ) : (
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
                    {subBudgetBalanced ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
                    <span className="num">
                      {subBudgetBalanced
                        ? `已全部分配：${formatMoney(allocatedCents)} = 月度总预算 ${formatMoney(totalBudgetCents)}`
                        : totalBudgetCents <= 0
                          ? '请先填写大于 0 的月度总预算'
                          : diffCents > 0
                            ? `已分配 ${formatMoney(allocatedCents)}，还差 ${formatMoney(diffCents)} 才能等于月度总预算`
                            : diffCents < 0
                              ? `已分配 ${formatMoney(allocatedCents)}，超出月度总预算 ${formatMoney(Math.abs(diffCents))}`
                              : '存在金额为空或 0 的分类项，请填写或移除'}
                    </span>
                  </div>
                  {diffCents > 0 && totalBudgetCents > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      onClick={fillRemainingToOther}
                    >
                      <Sparkles size={13} /> 剩余填入「其他」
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
                      <input
                        className="input num"
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="0.01"
                        placeholder="金额（元）"
                        value={draft.yuan}
                        onChange={(e) => {
                          dirtyRef.current = true
                          setCatDrafts((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, yuan: e.target.value } : item)),
                          )
                        }}
                      />
                      <button
                        type="button"
                        className="btn-ghost"
                        aria-label="删除该项"
                        onClick={() => {
                          dirtyRef.current = true
                          setCatDrafts((prev) => prev.filter((_, i) => i !== idx))
                        }}
                      >
                        <Trash2 size={16} style={{ color: 'var(--danger)' }} />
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
            <Check size={16} /> {saving ? '保存中...' : '保存预算配置'}
          </button>
        </form>
      )}
    </>
  )
}
