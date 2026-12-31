import { useCallback, useEffect, useMemo, useState } from 'react'
import { Copy, HeartHandshake, ReceiptText, Search } from 'lucide-react'
import { api } from '../lib/api'
import type { BudgetSummary, PendingRecurringItem, Transaction, TxScope, TxType } from '../types'
import { useAuth } from '../context/AuthContext'
import { useApp } from '../context/AppContext'
import { formatDateHeading, formatMoney } from '../lib/format'
import { BudgetCard } from '../components/BudgetCard'
import { PendingRecurringBanner } from '../components/PendingRecurringBanner'
import { TransactionItem } from '../components/TransactionItem'

export function HomePage() {
  const { user, partner, inviteCode } = useAuth()
  const {
    viewScope,
    setTab,
    categories,
    pendingOffline,
    dataVersion,
    toast,
    openCreateSheet,
  } = useApp()

  const [budget, setBudget] = useState<BudgetSummary | null>(null)
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [pendingRecurring, setPendingRecurring] = useState<PendingRecurringItem[]>([])
  const [loading, setLoading] = useState(true)

  const [filterScope, setFilterScope] = useState<TxScope | ''>('')
  const [filterType, setFilterType] = useState<TxType | ''>('')
  const [searchText, setSearchText] = useState('')

  const loadData = useCallback(async () => {
    try {
      const [budgetRes, txRes, recRes] = await Promise.all([
        api.getBudgetSummary(viewScope),
        api.listTransactions({
          view: viewScope,
          scope: filterScope,
          type: filterType,
          q: searchText.trim() || undefined,
          limit: 150,
        }),
        viewScope === 'mine' ? api.listPendingRecurring() : Promise.resolve({ pending: [] }),
      ])
      setBudget(budgetRes)
      setTransactions(txRes.transactions)
      setPendingRecurring(recRes.pending)
    } catch {
      // Offline fallback: keep existing cached state
    } finally {
      setLoading(false)
    }
  }, [viewScope, filterScope, filterType, searchText])

  useEffect(() => {
    loadData()
  }, [loadData, dataVersion])

  // Merge pending offline transactions into current view optimistically
  const mergedTransactions = useMemo(() => {
    if (viewScope === 'partner' || pendingOffline.length === 0 || !user) return transactions
    const catMap = new Map(categories.map((c) => [c.id, c]))
    const offlineTxs: Transaction[] = pendingOffline
      .filter((item) => item.userId === user.id)
      .filter((item) => !filterScope || item.scope === filterScope)
      .filter((item) => !filterType || item.type === filterType)
      .filter((item) => {
        if (!searchText.trim()) return true
        const catName = catMap.get(item.categoryId)?.name || ''
        return item.note.includes(searchText.trim()) || catName.includes(searchText.trim())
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
          categoryColor: cat?.color || '#D97757',
          scope: item.scope,
          occurredOn: item.occurredOn,
          note: item.note,
          imagePath: '',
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
  }, [transactions, pendingOffline, viewScope, user, categories, filterScope, filterType, searchText])

  // Offline expense delta for current budget cycle
  const offlineExpenseDelta = useMemo(() => {
    if (!budget || viewScope === 'partner' || !user) return 0
    return pendingOffline
      .filter(
        (item) =>
          item.userId === user.id &&
          item.type === 'expense' &&
          item.occurredOn >= budget.cycleStart &&
          item.occurredOn <= budget.cycleEnd,
      )
      .reduce((sum, item) => sum + item.amountCents, 0)
  }, [budget, pendingOffline, viewScope, user])

  // Group by date
  const grouped = useMemo(() => {
    const map = new Map<string, { date: string; expense: number; income: number; items: Transaction[] }>()
    for (const tx of mergedTransactions) {
      let g = map.get(tx.occurredOn)
      if (!g) {
        g = { date: tx.occurredOn, expense: 0, income: 0, items: [] }
        map.set(tx.occurredOn, g)
      }
      g.items.push(tx)
      if (tx.type === 'expense') g.expense += tx.amountCents
      else g.income += tx.amountCents
    }
    return Array.from(map.values())
  }, [mergedTransactions])

  const copyInvite = async () => {
    if (!inviteCode) return
    try {
      await navigator.clipboard.writeText(inviteCode)
      toast('已复制配对邀请码，快发给另一半吧')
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
            <HeartHandshake size={20} style={{ color: 'var(--primary)', flexShrink: 0 }} />
            <div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>邀请另一半加入 OurTab</div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                配对邀请码：<strong className="num" style={{ letterSpacing: '0.06em' }}>{inviteCode}</strong>（另一半加入后自动失效）
              </div>
            </div>
          </div>
          <button id="copy-invite-btn" className="btn btn-sm btn-primary" onClick={copyInvite}>
            <Copy size={14} /> 复制邀请码
          </button>
        </section>
      )}

      <BudgetCard
        summary={budget}
        offlineExpenseDeltaCents={offlineExpenseDelta}
        canEdit={viewScope === 'mine'}
        onManageBudget={() => setTab('budget')}
      />

      {viewScope === 'mine' && (
        <PendingRecurringBanner items={pendingRecurring} onActioned={loadData} />
      )}

      {/* Filters & Search */}
      <div className="filter-bar">
        <div className="search-box">
          <Search size={15} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
          <input
            id="home-search-input"
            type="text"
            placeholder="搜索备注或分类..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
        </div>

        <button
          className={`filter-chip ${filterScope === '' ? 'active' : ''}`}
          onClick={() => setFilterScope('')}
        >
          全部归属
        </button>
        <button
          className={`filter-chip ${filterScope === 'personal' ? 'active' : ''}`}
          onClick={() => setFilterScope(filterScope === 'personal' ? '' : 'personal')}
        >
          个人
        </button>
        <button
          className={`filter-chip ${filterScope === 'shared' ? 'active' : ''}`}
          onClick={() => setFilterScope(filterScope === 'shared' ? '' : 'shared')}
        >
          公共
        </button>
        <button
          className={`filter-chip ${filterType === 'expense' ? 'active' : ''}`}
          onClick={() => setFilterType(filterType === 'expense' ? '' : 'expense')}
        >
          仅支出
        </button>
        <button
          className={`filter-chip ${filterType === 'income' ? 'active' : ''}`}
          onClick={() => setFilterType(filterType === 'income' ? '' : 'income')}
        >
          仅收入
        </button>
      </div>

      {/* Grouped Transactions */}
      {loading && grouped.length === 0 ? (
        <div className="card empty-state">正在加载账单...</div>
      ) : grouped.length === 0 ? (
        <div className="card empty-state">
          <ReceiptText size={32} strokeWidth={1.6} />
          <div style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>还没有符合条件的账单</div>
          <div style={{ fontSize: 13 }}>点击下方「+」快速记下今天的第一笔吧</div>
          {viewScope !== 'partner' && (
            <button className="btn btn-primary btn-sm" style={{ marginTop: 8 }} onClick={() => openCreateSheet()}>
              立即记一笔
            </button>
          )}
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
                </span>
              </div>
              <div className="tx-group-card">
                {g.items.map((tx) => (
                  <TransactionItem key={tx.id} tx={tx} showOwner={viewScope === 'both'} />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  )
}
