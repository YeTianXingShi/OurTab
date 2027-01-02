import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowsClockwise,
  Copy,
  Handshake,
  MagnifyingGlass,
  Receipt,
  WarningCircle,
  X,
} from '@phosphor-icons/react'
import { api, isAbortError } from '../lib/api'
import type { BudgetSummary, PendingRecurringItem, Transaction, TxScope, TxType } from '../types'
import { useAuth } from '../context/AuthContext'
import { useApp } from '../context/AppContext'
import { formatDateHeading, formatMoney } from '../lib/format'
import { BudgetCard } from '../components/BudgetCard'
import { PendingRecurringBanner } from '../components/PendingRecurringBanner'
import { TransactionItem } from '../components/TransactionItem'

const PAGE_SIZE = 50

export function HomePage() {
  const { user, partner, inviteCode } = useAuth()
  const {
    viewScope,
    setTab,
    categories,
    pendingOffline,
    dataVersion,
    syncBudgetedCategories,
    toast,
    openCreateSheet,
  } = useApp()

  const [budget, setBudget] = useState<BudgetSummary | null>(null)
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [nextOffset, setNextOffset] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
  const [pendingRecurring, setPendingRecurring] = useState<PendingRecurringItem[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  const [filterScope, setFilterScope] = useState<TxScope | ''>('')
  const [filterType, setFilterType] = useState<TxType | ''>('')
  const [searchText, setSearchText] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const abortRef = useRef<AbortController | null>(null)

  const hasActiveFilter = Boolean(filterScope || filterType || debouncedSearch)

  const clearFilters = () => {
    setFilterScope('')
    setFilterType('')
    setSearchText('')
    setDebouncedSearch('')
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchText.trim())
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchText])

  const loadData = useCallback(async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setLoadError('')

    try {
      const [budgetRes, txRes, recRes] = await Promise.all([
        api.getBudgetSummary(viewScope, undefined, controller.signal),
        api.listTransactions(
          {
            view: viewScope,
            scope: filterScope,
            type: filterType,
            q: debouncedSearch || undefined,
            limit: PAGE_SIZE,
            offset: 0,
          },
          controller.signal,
        ),
        viewScope !== 'partner'
          ? api.listPendingRecurring(controller.signal)
          : Promise.resolve({ pending: [] }),
      ])
      if (controller.signal.aborted) return
      setBudget(budgetRes)
      if (viewScope === 'mine') {
        syncBudgetedCategories(budgetRes.categoryBudgets)
      }
      setTransactions(txRes.transactions)
      setHasMore(Boolean(txRes.hasMore))
      setNextOffset(txRes.nextOffset ?? txRes.transactions.length)
      setPendingRecurring(recRes.pending)
    } catch (err) {
      if (isAbortError(err)) return
      setLoadError(err instanceof Error ? err.message : '加载失败，请重试')
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false)
      }
    }
  }, [viewScope, filterScope, filterType, debouncedSearch, syncBudgetedCategories])

  useEffect(() => {
    void loadData()
    return () => {
      abortRef.current?.abort()
    }
  }, [loadData, dataVersion])

  const loadMore = async () => {
    if (loadingMore || !hasMore) return
    setLoadingMore(true)
    try {
      const res = await api.listTransactions({
        view: viewScope,
        scope: filterScope,
        type: filterType,
        q: debouncedSearch || undefined,
        limit: PAGE_SIZE,
        offset: nextOffset,
      })
      setTransactions((prev) => {
        const seen = new Set(prev.map((t) => t.id))
        const appended = res.transactions.filter((t) => !seen.has(t.id))
        return [...prev, ...appended]
      })
      setHasMore(Boolean(res.hasMore))
      setNextOffset(res.nextOffset ?? nextOffset + res.transactions.length)
    } catch (err) {
      toast(err instanceof Error ? err.message : '加载更多失败', 'error')
    } finally {
      setLoadingMore(false)
    }
  }

  const [offlinePhotoUrls, setOfflinePhotoUrls] = useState<Map<string, string>>(() => new Map())
  useEffect(() => {
    const nextMap = new Map<string, string>()
    for (const item of pendingOffline) {
      if (item.imageBlob) {
        nextMap.set(item.clientId, URL.createObjectURL(item.imageBlob))
      }
    }
    setOfflinePhotoUrls(nextMap)
    return () => {
      for (const url of nextMap.values()) {
        URL.revokeObjectURL(url)
      }
    }
  }, [pendingOffline])

  const mergedTransactions = useMemo(() => {
    if (viewScope === 'partner' || pendingOffline.length === 0 || !user) return transactions
    const catMap = new Map(categories.map((c) => [c.id, c]))
    const needle = debouncedSearch.toLowerCase()
    const offlineTxs: Transaction[] = pendingOffline
      .filter((item) => item.userId === user.id)
      .filter((item) => !filterScope || item.scope === filterScope)
      .filter((item) => !filterType || item.type === filterType)
      .filter((item) => {
        if (!needle) return true
        const catName = (catMap.get(item.categoryId)?.name || '').toLowerCase()
        return item.note.toLowerCase().includes(needle) || catName.includes(needle)
      })
      .map((item) => {
        const cat = catMap.get(item.categoryId)
        return {
          id: `offline_${item.clientId}`,
          clientId: item.clientId,
          userId: item.userId,
          userName: user.displayName,
          userAvatar: user.avatar,
          type: item.type,
          amountCents: item.amountCents,
          categoryId: item.categoryId,
          categoryName: cat?.name || '未分类',
          categoryIcon: cat?.icon || 'tag',
          categoryColor: cat?.color || '',
          scope: item.scope,
          occurredOn: item.occurredOn,
          note: item.note,
          imagePath: item.uploadedImagePath || '',
          amortizeMonths: item.type === 'expense' ? item.amortizeMonths || 1 : 1,
          localImageUrl: offlinePhotoUrls.get(item.clientId),
          createdAt: item.createdAt,
          updatedAt: item.createdAt,
          pendingSync: true,
        }
      })

    const existingClientIds = new Set(transactions.map((t) => t.clientId).filter(Boolean))
    const uniqueOffline = offlineTxs.filter((o) => !existingClientIds.has(o.clientId))
    return [...uniqueOffline, ...transactions].sort((a, b) => {
      if (a.occurredOn !== b.occurredOn) return b.occurredOn.localeCompare(a.occurredOn)
      return b.createdAt.localeCompare(a.createdAt)
    })
  }, [transactions, pendingOffline, offlinePhotoUrls, viewScope, user, categories, filterScope, filterType, debouncedSearch])

  const { offlineExpenseDelta, offlineAmortizedDelta } = useMemo(() => {
    if (!budget || viewScope === 'partner' || !user) {
      return { offlineExpenseDelta: 0, offlineAmortizedDelta: 0 }
    }
    let expenseDelta = 0
    let amortizedDelta = 0
    for (const item of pendingOffline) {
      if (
        item.userId === user.id &&
        item.type === 'expense' &&
        item.occurredOn >= budget.cycleStart &&
        item.occurredOn <= budget.cycleEnd
      ) {
        const n = Math.max(1, item.amortizeMonths || 1)
        const period1 = n > 1 ? Math.floor(item.amountCents / n) + (item.amountCents % n) : item.amountCents
        expenseDelta += period1
        if (n > 1) {
          amortizedDelta += period1
        }
      }
    }
    return { offlineExpenseDelta: expenseDelta, offlineAmortizedDelta: amortizedDelta }
  }, [budget, pendingOffline, viewScope, user])

  const grouped = useMemo(() => {
    const map = new Map<string, { date: string; expense: number; income: number; sideCost: number; items: Transaction[] }>()
    for (const tx of mergedTransactions) {
      let g = map.get(tx.occurredOn)
      if (!g) {
        g = { date: tx.occurredOn, expense: 0, income: 0, sideCost: 0, items: [] }
        map.set(tx.occurredOn, g)
      }
      g.items.push(tx)
      if (tx.type === 'expense') g.expense += tx.amountCents
      else if (tx.type === 'side_cost') g.sideCost += tx.amountCents
      else g.income += tx.amountCents
    }
    return Array.from(map.values())
  }, [mergedTransactions])

  const copyInvite = async () => {
    if (!inviteCode) return
    try {
      await navigator.clipboard.writeText(inviteCode)
      toast('已复制配对码')
    } catch {
      toast(`配对码：${inviteCode}`)
    }
  }

  return (
    <>
      {!partner && inviteCode && (
        <section
          className="card card-compact"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
            background: 'var(--primary-soft)',
            borderColor: 'transparent',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Handshake size={20} weight="duotone" style={{ color: 'var(--primary)', flexShrink: 0 }} aria-hidden="true" />
            <div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>邀请伴侣加入</div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                配对码 <strong className="num" style={{ letterSpacing: '0.06em' }}>{inviteCode}</strong>（使用后失效）
              </div>
            </div>
          </div>
          <button id="copy-invite-btn" className="btn btn-sm btn-primary" onClick={copyInvite}>
            <Copy size={14} weight="bold" aria-hidden="true" /> 复制配对码
          </button>
        </section>
      )}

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
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => void loadData()}>
            <ArrowsClockwise size={13} weight="bold" aria-hidden="true" /> 重试
          </button>
        </div>
      )}

      <BudgetCard
        summary={budget}
        offlineExpenseDeltaCents={offlineExpenseDelta}
        offlineAmortizedDeltaCents={offlineAmortizedDelta}
        canEdit={viewScope === 'mine'}
        onManageBudget={() => setTab('budget')}
      />

      {viewScope === 'mine' && <PendingRecurringBanner items={pendingRecurring} />}

      {/* Search & Distinct Dimension Filters */}
      <div className="filter-bar">
        <div className="search-box">
          <MagnifyingGlass size={16} style={{ color: 'var(--text-muted)', flexShrink: 0 }} aria-hidden="true" />
          <input
            id="home-search-input"
            type="text"
            placeholder="搜索备注或分类..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
          {searchText && (
            <button
              type="button"
              className="btn-ghost"
              aria-label="清空搜索"
              style={{ padding: 4, display: 'inline-flex', alignItems: 'center' }}
              onClick={() => {
                setSearchText('')
                setDebouncedSearch('')
              }}
            >
              <X size={14} weight="bold" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="filter-controls-row">
          <div className="filter-group" role="group" aria-label="归属筛选">
            {(
              [
                { value: '', label: '全部' },
                { value: 'personal', label: '个人' },
                { value: 'shared', label: '公共' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.label}
                type="button"
                className={`filter-chip ${filterScope === opt.value ? 'active' : ''}`}
                aria-pressed={filterScope === opt.value}
                onClick={() => setFilterScope(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="filter-group" role="group" aria-label="收支类型筛选">
            {(
              [
                { value: '', label: '全部' },
                { value: 'expense', label: '支出' },
                { value: 'income', label: '收入' },
                { value: 'side_cost', label: '兼职成本' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.label}
                type="button"
                className={`filter-chip ${filterType === opt.value ? 'active' : ''}`}
                aria-pressed={filterType === opt.value}
                onClick={() => setFilterType(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {hasActiveFilter && (
            <button type="button" className="filter-reset-btn" onClick={clearFilters}>
              <X size={13} weight="bold" aria-hidden="true" /> 重置
            </button>
          )}
        </div>
      </div>

      {/* Grouped Transactions */}
      {loading && grouped.length === 0 ? (
        <div className="card empty-state">加载中...</div>
      ) : grouped.length === 0 ? (
        <div className="card empty-state">
          <Receipt size={32} weight="duotone" aria-hidden="true" />
          <div style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>
            {hasActiveFilter
              ? '没有匹配的账单'
              : viewScope === 'partner'
                ? `${partner?.displayName || '伴侣'}暂无账单记录`
                : '还没有账单记录'}
          </div>
          {hasActiveFilter ? (
            <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: 6 }} onClick={clearFilters}>
              清除筛选
            </button>
          ) : viewScope !== 'partner' ? (
            <button type="button" className="btn btn-primary btn-sm" style={{ marginTop: 6 }} onClick={() => openCreateSheet()}>
              记一笔
            </button>
          ) : null}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {grouped.map((g) => (
            <div key={g.date} className="tx-date-group">
              <div className="tx-date-header">
                <span>{formatDateHeading(g.date)}</span>
                <span className="num" style={{ display: 'flex', gap: 10 }}>
                  {g.expense > 0 && <span>支 {formatMoney(g.expense)}</span>}
                  {g.income > 0 && <span style={{ color: 'var(--income)' }}>收 {formatMoney(g.income)}</span>}
                  {g.sideCost > 0 && <span style={{ color: 'var(--warning)' }}>本 {formatMoney(g.sideCost)}</span>}
                </span>
              </div>
              <div className="tx-group-card">
                {g.items.map((tx) => (
                  <TransactionItem key={tx.id} tx={tx} showOwner={viewScope === 'both'} />
                ))}
              </div>
            </div>
          ))}

          {hasMore && (
            <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 4 }}>
              <button
                id="home-load-more-btn"
                type="button"
                className="btn btn-secondary"
                disabled={loadingMore}
                onClick={() => void loadMore()}
              >
                {loadingMore ? '加载中...' : '加载更多'}
              </button>
            </div>
          )}
        </div>
      )}
    </>
  )
}
