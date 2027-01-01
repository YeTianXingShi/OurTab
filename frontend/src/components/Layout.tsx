import React from 'react'
import {
  ArrowsClockwise,
  CalendarDots,
  ChartPieSlice,
  GearSix,
  Plus,
  Receipt,
  Trash,
  Wallet,
  Warning,
  WifiSlash,
  type IconProps,
} from '@phosphor-icons/react'
import { useAuth } from '../context/AuthContext'
import { useApp } from '../context/AppContext'
import { formatMoney } from '../lib/format'
import type { NavTab, ViewScope } from '../types'

const NAV_ITEMS: { id: NavTab; label: string; icon: React.ComponentType<IconProps> }[] = [
  { id: 'home', label: '账单', icon: Receipt },
  { id: 'calendar', label: '日历', icon: CalendarDots },
  { id: 'stats', label: '统计', icon: ChartPieSlice },
  { id: 'budget', label: '预算', icon: Wallet },
  { id: 'settings', label: '设置', icon: GearSix },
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

  const scopes: { id: ViewScope; emoji?: string; label: string; disabled?: boolean }[] = [
    { id: 'mine', emoji: user?.avatar || '🍑', label: '我的' },
    {
      id: 'partner',
      emoji: partner?.avatar,
      label: partner ? partner.displayName : '待加入',
      disabled: !partner,
    },
    { id: 'both', label: '双方' },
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
            <div className="sidebar-brand-sub">情侣记账</div>
          </div>
        </div>

        <button
          id="desktop-add-tx-btn"
          className="sidebar-add-btn"
          onClick={() => openCreateSheet()}
        >
          <Plus size={18} weight="bold" aria-hidden="true" />
          记一笔
        </button>

        <nav className="sidebar-nav">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon
            const active = tab === item.id
            return (
              <button
                key={item.id}
                id={`sidebar-nav-${item.id}`}
                className={`sidebar-nav-item ${active ? 'active' : ''}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => setTab(item.id)}
              >
                <Icon size={19} weight={active ? 'fill' : 'regular'} aria-hidden="true" />
                <span style={{ flex: 1, textAlign: 'left' }}>{item.label}</span>
                {item.id === 'settings' && hasUpdate && (
                  <span className="nav-dot" title="发现新版本" aria-label="发现新版本" />
                )}
              </button>
            )
          })}
        </nav>

        <div className="sidebar-footer">
          <span style={{ fontSize: 22 }} aria-hidden="true">{user?.avatar || '🍑'}</span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontWeight: 600, fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {user?.displayName}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {partner ? `与 ${partner.displayName} 记账中` : '等待伴侣加入'}
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="app-main">
        <header className="top-header">
          <div className="top-header-inner">
            {showScopeBar ? (
              <div className="segmented segmented-scope" role="tablist" aria-label="账本视角切换">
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
                    {s.emoji && <span aria-hidden="true">{s.emoji}</span>}
                    <span className="segmented-label-ellipsis">{s.label}</span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="top-header-title">设置</div>
            )}

            <button
              id="header-settings-btn"
              className="avatar-trigger"
              aria-label={hasUpdate ? '设置（有新版本可用）' : '设置与个人资料'}
              title={hasUpdate ? '设置（有新版本可用）' : '设置'}
              onClick={() => setTab('settings')}
              style={{
                position: 'relative',
                ...(tab === 'settings' ? { borderColor: 'var(--primary)' } : {}),
              }}
            >
              <span aria-hidden="true">{user?.avatar || '🍑'}</span>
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
                    <WifiSlash size={16} weight="bold" aria-hidden="true" />
                  ) : failedOffline.length > 0 ? (
                    <Warning size={16} weight="bold" aria-hidden="true" />
                  ) : (
                    <ArrowsClockwise size={16} weight="bold" aria-hidden="true" />
                  )}
                  <span>
                    {!isOnline
                      ? `离线模式 · 待同步 ${userOffline.length} 笔`
                      : failedOffline.length > 0
                        ? `${failedOffline.length} 笔同步失败（待同步 ${userOffline.length} 笔）`
                        : `待同步 ${userOffline.length} 笔`}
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
                        <div style={{ fontWeight: 600 }} className="num">
                          {catNameById.get(item.categoryId) || '账单'} · {formatMoney(item.amountCents)} ({item.occurredOn})
                        </div>
                        <div style={{ color: 'var(--danger)', fontSize: 12 }}>
                          {item.lastError || '服务端拒绝保存'}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          disabled={syncingOffline || !isOnline}
                          onClick={() => void retryOfflineItem(item.clientId)}
                        >
                          <ArrowsClockwise size={13} aria-hidden="true" /> 重试
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          disabled={syncingOffline}
                          onClick={() => void discardOfflineItem(item.clientId)}
                        >
                          <Trash size={13} style={{ color: 'var(--danger)' }} aria-hidden="true" /> 放弃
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
                padding: '8px 12px',
                borderRadius: 12,
                background: 'var(--bg-elevated)',
                fontSize: 13,
                color: 'var(--text-secondary)',
              }}
            >
              <span>
                正在查看 <strong>{partner.avatar} {partner.displayName}</strong>（只读）
              </span>
              <button
                className="btn-ghost btn-sm"
                style={{ fontWeight: 600, color: 'var(--primary)' }}
                onClick={() => setViewScope('mine')}
              >
                切回我的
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
          aria-current={tab === 'home' ? 'page' : undefined}
          onClick={() => setTab('home')}
        >
          <Receipt size={21} weight={tab === 'home' ? 'fill' : 'regular'} aria-hidden="true" />
          <span>账单</span>
        </button>

        <button
          id="mobile-nav-calendar"
          className={`bottom-nav-item ${tab === 'calendar' ? 'active' : ''}`}
          aria-current={tab === 'calendar' ? 'page' : undefined}
          onClick={() => setTab('calendar')}
        >
          <CalendarDots size={21} weight={tab === 'calendar' ? 'fill' : 'regular'} aria-hidden="true" />
          <span>日历</span>
        </button>

        <div className="fab-slot">
          <button
            id="mobile-add-tx-btn"
            className="fab-btn"
            aria-label="记一笔"
            onClick={() => openCreateSheet()}
          >
            <Plus size={19} weight="bold" aria-hidden="true" />
            <span>记一笔</span>
          </button>
        </div>

        <button
          id="mobile-nav-stats"
          className={`bottom-nav-item ${tab === 'stats' ? 'active' : ''}`}
          aria-current={tab === 'stats' ? 'page' : undefined}
          onClick={() => setTab('stats')}
        >
          <ChartPieSlice size={21} weight={tab === 'stats' ? 'fill' : 'regular'} aria-hidden="true" />
          <span>统计</span>
        </button>

        <button
          id="mobile-nav-budget"
          className={`bottom-nav-item ${tab === 'budget' ? 'active' : ''}`}
          aria-current={tab === 'budget' ? 'page' : undefined}
          onClick={() => setTab('budget')}
        >
          <Wallet size={21} weight={tab === 'budget' ? 'fill' : 'regular'} aria-hidden="true" />
          <span>预算</span>
        </button>
      </nav>
    </div>
  )
}
