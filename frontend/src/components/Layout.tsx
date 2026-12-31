import React from 'react'
import {
  AlertTriangle,
  CalendarDays,
  PieChart,
  Plus,
  ReceiptText,
  RefreshCw,
  Settings,
  Trash2,
  Wallet,
  WifiOff,
} from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useApp } from '../context/AppContext'
import { formatMoney } from '../lib/format'
import type { NavTab, ViewScope } from '../types'

const NAV_ITEMS: { id: NavTab; label: string; icon: React.ComponentType<{ size?: number }> }[] = [
  { id: 'home', label: '账单', icon: ReceiptText },
  { id: 'calendar', label: '日历', icon: CalendarDays },
  { id: 'stats', label: '统计', icon: PieChart },
  { id: 'budget', label: '预算', icon: Wallet },
  { id: 'settings', label: '设置', icon: Settings },
]

export function Layout({ children }: { children: React.ReactNode }) {
  const { user, partner } = useAuth()
  const {
    tab,
    setTab,
    viewScope,
    setViewScope,
    openCreateSheet,
    isOnline,
    pendingOffline,
    syncingOffline,
    syncOfflineQueue,
    retryOfflineItem,
    discardOfflineItem,
    categories,
    updateStatus,
  } = useApp()

  const userOffline = user ? pendingOffline.filter((item) => item.userId === user.id) : []
  const failedOffline = userOffline.filter((item) => item.failedPermanent)
  const catNameById = React.useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories])

  const hasUpdate = Boolean(updateStatus?.updateAvailable)

  const scopes: { id: ViewScope; label: string; disabled?: boolean }[] = [
    { id: 'mine', label: `${user?.avatar || '🍑'} 我的` },
    {
      id: 'partner',
      label: partner ? `${partner.avatar} ${partner.displayName}` : '等待伴侣',
      disabled: !partner,
    },
    { id: 'both', label: '双方汇总' },
  ]

  const showScopeBar = tab !== 'settings'

  return (
    <div className="app-shell">
      {/* Desktop Sidebar */}
      <aside className="sidebar" aria-label="主导航">
        <div className="sidebar-brand">
          <img src="/favicon.svg" alt="OurTab" />
          <div>
            <div className="sidebar-brand-title">OurTab</div>
            <div className="sidebar-brand-sub">情侣双人记账</div>
          </div>
        </div>

        <button
          id="desktop-add-tx-btn"
          className="sidebar-add-btn"
          onClick={() => openCreateSheet()}
        >
          <Plus size={18} strokeWidth={2.5} />
          记一笔
        </button>

        <nav className="sidebar-nav">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.id}
                id={`sidebar-nav-${item.id}`}
                className={`sidebar-nav-item ${tab === item.id ? 'active' : ''}`}
                onClick={() => setTab(item.id)}
              >
                <Icon size={18} />
                <span style={{ flex: 1, textAlign: 'left' }}>{item.label}</span>
                {item.id === 'settings' && hasUpdate && (
                  <span className="nav-dot" title="发现新版本" aria-label="发现新版本" />
                )}
              </button>
            )
          })}
        </nav>

        <div className="sidebar-footer">
          <span style={{ fontSize: 22 }}>{user?.avatar || '🍑'}</span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontWeight: 600, fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {user?.displayName}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {partner ? `与 ${partner.displayName} 记账中` : '等待另一半加入'}
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="app-main">
        <header className="top-header">
          <div className="top-header-inner">
            <div className="brand-mini" onClick={() => setTab('home')} style={{ cursor: 'pointer' }}>
              <img src="/favicon.svg" alt="OurTab" />
              <span>OurTab</span>
            </div>

            {showScopeBar ? (
              <div className="segmented" role="tablist" aria-label="账本视角切换">
                {scopes.map((s) => (
                  <button
                    key={s.id}
                    id={`scope-${s.id}`}
                    role="tab"
                    aria-selected={viewScope === s.id}
                    disabled={s.disabled}
                    className={`segmented-btn ${viewScope === s.id ? 'active' : ''}`}
                    style={s.disabled ? { opacity: 0.45, cursor: 'not-allowed' } : undefined}
                    onClick={() => !s.disabled && setViewScope(s.id)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            ) : (
              <div style={{ fontWeight: 700, fontSize: 16 }}>设置与偏好</div>
            )}

            <button
              id="header-settings-btn"
              className="avatar-trigger"
              title={hasUpdate ? '设置（有新版本可用）' : '设置与个人资料'}
              onClick={() => setTab('settings')}
              style={{
                position: 'relative',
                ...(tab === 'settings' ? { borderColor: 'var(--primary)' } : {}),
              }}
            >
              {user?.avatar || '🍑'}
              {hasUpdate && (
                <span
                  className="nav-dot"
                  style={{
                    position: 'absolute',
                    top: -1,
                    right: -1,
                    border: '2px solid var(--surface)',
                    width: 10,
                    height: 10,
                  }}
                />
              )}
            </button>
          </div>
        </header>

        <main className="page-content">
          {(!isOnline || userOffline.length > 0) && (
            <div className="offline-banner" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {!isOnline ? (
                    <WifiOff size={16} />
                  ) : failedOffline.length > 0 ? (
                    <AlertTriangle size={16} />
                  ) : (
                    <RefreshCw size={16} />
                  )}
                  <span>
                    {!isOnline
                      ? `当前离线，可继续记账（待同步 ${userOffline.length} 笔）`
                      : failedOffline.length > 0
                        ? `有 ${failedOffline.length} 笔离线账单同步失败（共 ${userOffline.length} 笔待同步）`
                        : `有 ${userOffline.length} 笔离线账单待同步`}
                  </span>
                </div>
                {isOnline && userOffline.length > 0 && (
                  <button
                    className="btn btn-sm btn-secondary"
                    disabled={syncingOffline}
                    onClick={() => void syncOfflineQueue(true)}
                  >
                    {syncingOffline ? '同步中...' : '立即同步'}
                  </button>
                )}
              </div>

              {failedOffline.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {failedOffline.map((item) => (
                    <div
                      key={item.clientId}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        flexWrap: 'wrap',
                        padding: '8px 10px',
                        borderRadius: 10,
                        background: 'var(--surface)',
                        color: 'var(--text)',
                        fontSize: 12.5,
                      }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontWeight: 600 }}>
                          {catNameById.get(item.categoryId) || '账单'} · {formatMoney(item.amountCents)} ({item.occurredOn})
                        </div>
                        <div style={{ color: 'var(--danger)', fontSize: 12 }}>
                          失败原因：{item.lastError || '服务端拒绝保存'}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          disabled={syncingOffline || !isOnline}
                          onClick={() => void retryOfflineItem(item.clientId)}
                        >
                          <RefreshCw size={12} /> 重试
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          disabled={syncingOffline}
                          onClick={() => void discardOfflineItem(item.clientId)}
                        >
                          <Trash2 size={12} style={{ color: 'var(--danger)' }} /> 放弃
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {viewScope === 'partner' && partner && tab !== 'settings' && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '9px 14px',
                borderRadius: 12,
                background: 'var(--bg-elevated)',
                fontSize: 13,
                color: 'var(--text-secondary)',
              }}
            >
              <span>
                正在查看 <strong>{partner.avatar} {partner.displayName}</strong> 的账本（只读）
              </span>
              <button
                className="btn-ghost btn-sm"
                style={{ fontWeight: 600, color: 'var(--primary)' }}
                onClick={() => setViewScope('mine')}
              >
                回到我的
              </button>
            </div>
          )}

          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation with centered Quick Add FAB */}
      <nav className="bottom-nav" aria-label="底部导航">
        <button
          id="mobile-nav-home"
          className={`bottom-nav-item ${tab === 'home' ? 'active' : ''}`}
          onClick={() => setTab('home')}
        >
          <ReceiptText size={20} />
          <span>账单</span>
        </button>

        <button
          id="mobile-nav-calendar"
          className={`bottom-nav-item ${tab === 'calendar' ? 'active' : ''}`}
          onClick={() => setTab('calendar')}
        >
          <CalendarDays size={20} />
          <span>日历</span>
        </button>

        <div className="fab-slot">
          <button
            id="mobile-add-tx-btn"
            className="fab-btn"
            aria-label="记一笔"
            onClick={() => openCreateSheet()}
          >
            <Plus size={20} strokeWidth={2.75} />
            <span>记一笔</span>
          </button>
        </div>

        <button
          id="mobile-nav-stats"
          className={`bottom-nav-item ${tab === 'stats' ? 'active' : ''}`}
          onClick={() => setTab('stats')}
        >
          <PieChart size={20} />
          <span>统计</span>
        </button>

        <button
          id="mobile-nav-budget"
          className={`bottom-nav-item ${tab === 'budget' ? 'active' : ''}`}
          onClick={() => setTab('budget')}
        >
          <Wallet size={20} />
          <span>预算</span>
        </button>
      </nav>
    </div>
  )
}
