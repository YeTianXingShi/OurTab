import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  CalendarClock,
  Check,
  Copy,
  Lock,
  LogOut,
  Moon,
  Plus,
  RefreshCw,
  Sun,
  Sunrise,
  Trash2,
} from 'lucide-react'
import { api } from '../lib/api'
import type { Category, RecurringRule, TxScope, TxType } from '../types'
import { useAuth } from '../context/AuthContext'
import { useApp, type ThemeMode } from '../context/AppContext'
import { formatMoney } from '../lib/format'
import {
  AVATAR_OPTIONS,
  CATEGORY_COLOR_OPTIONS,
  CATEGORY_ICON_OPTIONS,
  CategoryIcon,
} from '../lib/icons'
import { SystemUpdateCard } from '../components/SystemUpdateCard'

export function SettingsPage() {
  const { user, partner, inviteCode, setInviteCode, refreshMe, logout } = useAuth()
  const { categories, refreshCategories, theme, resolvedTheme, sunInfo, setTheme, bumpDataVersion, toast } = useApp()

  // Profile form
  const [displayName, setDisplayName] = useState(user?.displayName || '')
  const [avatar, setAvatar] = useState(user?.avatar || '🍑')
  const [oldPassword, setOldPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [savingProfile, setSavingProfile] = useState(false)

  // Category form
  const [editingCat, setEditingCat] = useState<Category | null>(null)
  const [catName, setCatName] = useState('')
  const [catIcon, setCatIcon] = useState('tag')
  const [catColor, setCatColor] = useState('#D97757')
  const [catFormOpen, setCatFormOpen] = useState(false)

  // Recurring rules
  const [rules, setRules] = useState<RecurringRule[]>([])
  const [recFormOpen, setRecFormOpen] = useState(false)
  const [editingRule, setEditingRule] = useState<RecurringRule | null>(null)
  const [recTitle, setRecTitle] = useState('')
  const [recType, setRecType] = useState<TxType>('expense')
  const [recYuan, setRecYuan] = useState('')
  const [recCatId, setRecCatId] = useState('')
  const [recScope, setRecScope] = useState<TxScope>('personal')
  const [recDay, setRecDay] = useState(1)
  const [recNote, setRecNote] = useState('')

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.type === 'expense' && !c.isArchived),
    [categories],
  )
  const incomeCategories = useMemo(
    () => categories.filter((c) => c.type === 'income'),
    [categories],
  )
  const recAvailableCats = useMemo(
    () => categories.filter((c) => c.type === recType && !c.isArchived),
    [categories, recType],
  )

  useEffect(() => {
    if (user) {
      setDisplayName(user.displayName)
      setAvatar(user.avatar)
    }
  }, [user])

  const loadRules = useCallback(async () => {
    try {
      const res = await api.listRecurring()
      setRules(res.rules)
    } catch {
      // ignore
    }
  }, [])

  useEffect(() => {
    loadRules()
  }, [loadRules])

  useEffect(() => {
    if (recAvailableCats.length > 0 && !recAvailableCats.some((c) => c.id === recCatId)) {
      setRecCatId(recAvailableCats[0].id)
    }
  }, [recAvailableCats, recCatId])

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault()
    setSavingProfile(true)
    try {
      await api.updateProfile({
        displayName: displayName.trim(),
        avatar,
        oldPassword: newPassword ? oldPassword : '',
        newPassword,
      })
      setOldPassword('')
      setNewPassword('')
      await refreshMe()
      bumpDataVersion()
      toast('个人资料已更新')
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败', 'error')
    } finally {
      setSavingProfile(false)
    }
  }

  const handleRegenerateInvite = async () => {
    try {
      const res = await api.regenerateInvite()
      setInviteCode(res.inviteCode)
      toast('已生成新的配对邀请码')
    } catch (err) {
      toast(err instanceof Error ? err.message : '重新生成失败', 'error')
    }
  }

  const openNewCat = () => {
    setEditingCat(null)
    setCatName('')
    setCatIcon('tag')
    setCatColor('#D97757')
    setCatFormOpen(true)
  }

  const openEditCat = (c: Category) => {
    setEditingCat(c)
    setCatName(c.name)
    setCatIcon(c.icon)
    setCatColor(c.color)
    setCatFormOpen(true)
  }

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!catName.trim()) return
    try {
      if (editingCat) {
        await api.updateCategory(editingCat.id, { name: catName.trim(), icon: catIcon, color: catColor })
        toast('已更新支出分类')
      } else {
        await api.createCategory({ name: catName.trim(), icon: catIcon, color: catColor })
        toast('已新增支出分类')
      }
      setCatFormOpen(false)
      await refreshCategories()
      bumpDataVersion()
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存分类失败', 'error')
    }
  }

  const handleDeleteCategory = async (c: Category) => {
    if (!window.confirm(`确定删除支出分类「${c.name}」吗？（已有账单的历史记录会保留）`)) return
    try {
      await api.deleteCategory(c.id)
      toast(`已移除分类「${c.name}」`)
      await refreshCategories()
      bumpDataVersion()
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除分类失败', 'error')
    }
  }

  const moveCategory = async (index: number, dir: -1 | 1) => {
    const target = index + dir
    if (target < 0 || target >= expenseCategories.length) return
    const next = [...expenseCategories]
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved)
    try {
      await api.reorderCategories(next.map((c) => c.id))
      await refreshCategories()
    } catch {
      toast('排序更新失败', 'error')
    }
  }

  const openNewRule = () => {
    setEditingRule(null)
    setRecTitle('')
    setRecType('expense')
    setRecYuan('')
    setRecScope('personal')
    setRecDay(1)
    setRecNote('')
    setRecFormOpen(true)
  }

  const openEditRule = (r: RecurringRule) => {
    setEditingRule(r)
    setRecTitle(r.title)
    setRecType(r.type)
    setRecYuan(String(r.amountCents / 100))
    setRecCatId(r.categoryId)
    setRecScope(r.scope)
    setRecDay(r.dayOfMonth)
    setRecNote(r.note)
    setRecFormOpen(true)
  }

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault()
    const yuan = parseFloat(recYuan)
    if (!recTitle.trim() || Number.isNaN(yuan) || yuan <= 0) {
      toast('请填写完整名称和金额', 'error')
      return
    }
    try {
      const payload = {
        title: recTitle.trim(),
        type: recType,
        amountCents: Math.round(yuan * 100),
        categoryId: recCatId,
        scope: recScope,
        dayOfMonth: recDay,
        note: recNote.trim(),
        active: editingRule ? editingRule.active : true,
      }
      if (editingRule) {
        await api.updateRecurring(editingRule.id, payload)
        toast('已更新周期账单')
      } else {
        await api.createRecurring(payload)
        toast('已创建固定周期账单')
      }
      setRecFormOpen(false)
      await loadRules()
      bumpDataVersion()
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败', 'error')
    }
  }

  const toggleRuleActive = async (r: RecurringRule) => {
    try {
      await api.updateRecurring(r.id, {
        title: r.title,
        type: r.type,
        amountCents: r.amountCents,
        categoryId: r.categoryId,
        scope: r.scope,
        dayOfMonth: r.dayOfMonth,
        note: r.note,
        active: !r.active,
      })
      await loadRules()
      bumpDataVersion()
    } catch {
      toast('切换状态失败', 'error')
    }
  }

  const deleteRule = async (r: RecurringRule) => {
    if (!window.confirm(`确定删除固定周期账单「${r.title}」吗？`)) return
    try {
      await api.deleteRecurring(r.id)
      toast('已删除周期账单')
      await loadRules()
      bumpDataVersion()
    } catch {
      toast('删除失败', 'error')
    }
  }

  return (
    <>
      {/* 1. Profile & Partner */}
      <section className="card">
        <h1 className="section-title" style={{ fontSize: 17, marginBottom: 14 }}>
          个人资料与伴侣状态
        </h1>

        <div
          style={{
            padding: '12px 14px',
            borderRadius: 14,
            background: 'var(--bg)',
            border: '1px solid var(--border)',
            marginBottom: 16,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          {partner ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 22 }}>{partner.avatar}</span>
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>已与 {partner.displayName} 配对</div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>双人成员已就位，注册入口已自动关闭</div>
              </div>
            </div>
          ) : (
            <>
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>等待另一半加入</div>
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  一次性配对邀请码：<strong className="num">{inviteCode || '暂无'}</strong>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                {inviteCode && (
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={async () => {
                      await navigator.clipboard.writeText(inviteCode).catch(() => {})
                      toast('已复制配对码')
                    }}
                  >
                    <Copy size={13} /> 复制
                  </button>
                )}
                <button className="btn btn-sm btn-secondary" onClick={handleRegenerateInvite}>
                  <RefreshCw size={13} /> 刷新
                </button>
              </div>
            </>
          )}
        </div>

        <form onSubmit={handleSaveProfile} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="field">
            <label className="field-label" htmlFor="profile-name">展示昵称</label>
            <input
              id="profile-name"
              className="input"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              required
            />
          </div>

          <div className="field">
            <span className="field-label">头像</span>
            <div className="emoji-picker">
              {AVATAR_OPTIONS.map((em) => (
                <button
                  key={em}
                  type="button"
                  className={`emoji-opt ${avatar === em ? 'selected' : ''}`}
                  onClick={() => setAvatar(em)}
                >
                  {em}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
            <div className="field">
              <label className="field-label" htmlFor="profile-old-pw">修改密码（可选：原密码）</label>
              <input
                id="profile-old-pw"
                className="input"
                type="password"
                placeholder="不改密码留空即可"
                value={oldPassword}
                onChange={(e) => setOldPassword(e.target.value)}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="profile-new-pw">新密码</label>
              <input
                id="profile-new-pw"
                className="input"
                type="password"
                placeholder="至少 6 位"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
            <button type="submit" className="btn btn-primary btn-sm" disabled={savingProfile}>
              <Check size={15} /> {savingProfile ? '保存中...' : '保存资料'}
            </button>
          </div>
        </form>

        <div
          style={{
            marginTop: 18,
            paddingTop: 16,
            borderTop: '1px solid var(--border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div>
            <div style={{ fontWeight: 600, fontSize: 14 }}>外观主题</div>
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 2 }}>
              成都今日 {sunInfo.sunriseLabel} 日出 · {sunInfo.sunsetLabel} 日落
              {theme === 'auto' ? `（当前自动：${resolvedTheme === 'dark' ? '夜间模式' : '日间模式'}）` : ''}
            </div>
          </div>

          <div className="segmented" aria-label="外观主题">
            {(
              [
                { id: 'auto', label: '自动（成都）', icon: Sunrise },
                { id: 'light', label: '浅色', icon: Sun },
                { id: 'dark', label: '深色', icon: Moon },
              ] as { id: ThemeMode; label: string; icon: React.ComponentType<{ size?: number }> }[]
            ).map((t) => {
              const Icon = t.icon
              return (
                <button
                  key={t.id}
                  id={`theme-opt-${t.id}`}
                  type="button"
                  className={`segmented-btn ${theme === t.id ? 'active' : ''}`}
                  onClick={() => setTheme(t.id)}
                >
                  <Icon size={13} /> {t.label}
                </button>
              )
            })}
          </div>
        </div>
      </section>

      {/* 2. Recurring Bills Manager */}
      <section className="card">
        <div className="section-header">
          <div>
            <h2 className="section-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <CalendarClock size={17} style={{ color: 'var(--primary)' }} />
              我的固定周期账单
            </h2>
            <div className="section-subtitle">到日后显示在首页待确认，绝不自动扣预算</div>
          </div>
          <button id="add-recurring-btn" className="btn btn-secondary btn-sm" onClick={openNewRule}>
            <Plus size={14} /> 新增规则
          </button>
        </div>

        {recFormOpen && (
          <form
            onSubmit={handleSaveRule}
            style={{
              padding: 14,
              borderRadius: 14,
              background: 'var(--bg)',
              border: '1px solid var(--border-strong)',
              marginBottom: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: 14 }}>{editingRule ? '编辑周期账单' : '新增固定周期账单'}</strong>
              <div className="segmented">
                <button
                  type="button"
                  className={`segmented-btn ${recType === 'expense' ? 'active' : ''}`}
                  onClick={() => setRecType('expense')}
                >
                  支出
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${recType === 'income' ? 'active' : ''}`}
                  onClick={() => setRecType('income')}
                >
                  收入
                </button>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
              <input
                className="input"
                placeholder="名称，如 房租"
                value={recTitle}
                onChange={(e) => setRecTitle(e.target.value)}
                required
              />
              <input
                className="input num"
                type="number"
                step="0.01"
                placeholder="默认金额（元）"
                value={recYuan}
                onChange={(e) => setRecYuan(e.target.value)}
                required
              />
              <select className="select" value={recCatId} onChange={(e) => setRecCatId(e.target.value)}>
                {recAvailableCats.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select className="select" value={recDay} onChange={(e) => setRecDay(Number(e.target.value))}>
                {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                  <option key={d} value={d}>
                    每月 {d} 号提醒
                  </option>
                ))}
              </select>
              <select className="select" value={recScope} onChange={(e) => setRecScope(e.target.value as TxScope)}>
                <option value="personal">归属：个人</option>
                <option value="shared">归属：公共</option>
              </select>
              <input
                className="input"
                placeholder="备注（可选）"
                value={recNote}
                onChange={(e) => setRecNote(e.target.value)}
              />
            </div>

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRecFormOpen(false)}>
                取消
              </button>
              <button type="submit" className="btn btn-sm btn-primary">
                保存规则
              </button>
            </div>
          </form>
        )}

        {rules.length === 0 ? (
          <div style={{ fontSize: 13.5, color: 'var(--text-muted)', padding: '8px 0' }}>
            暂无固定周期账单，可添加房租、会员订阅或每月发薪提醒
          </div>
        ) : (
          <div className="tx-group-card">
            {rules.map((r) => (
              <div key={r.id} className="tx-row" style={{ opacity: r.active ? 1 : 0.55 }}>
                <div className="cat-badge" style={{ backgroundColor: `${r.categoryColor || '#D97757'}1E` }}>
                  <CategoryIcon name={r.categoryIcon} size={18} color={r.categoryColor} />
                </div>
                <div className="tx-main">
                  <div className="tx-title-line">
                    <span className="tx-cat-name">{r.title}</span>
                    <span className="pill pill-personal">每月 {r.dayOfMonth} 号</span>
                    <span className={`pill ${r.scope === 'shared' ? 'pill-shared' : 'pill-personal'}`}>
                      {r.scope === 'shared' ? '公共' : '个人'}
                    </span>
                  </div>
                  <div className="tx-note">
                    {r.categoryName} · {r.type === 'income' ? '+' : '-'}
                    {formatMoney(r.amountCents)}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="btn btn-sm btn-ghost" onClick={() => toggleRuleActive(r)}>
                    {r.active ? '暂停' : '启用'}
                  </button>
                  <button className="btn btn-sm btn-secondary" onClick={() => openEditRule(r)}>
                    编辑
                  </button>
                  <button className="btn btn-sm btn-ghost" onClick={() => deleteRule(r)} aria-label="删除">
                    <Trash2 size={15} style={{ color: 'var(--danger)' }} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 3. Categories Manager */}
      <section className="card">
        <div className="section-header">
          <div>
            <h2 className="section-title">分类管理（两人共用）</h2>
            <div className="section-subtitle">支出分类可自定义与排序；收入固定为三项</div>
          </div>
          <button id="add-category-btn" className="btn btn-secondary btn-sm" onClick={openNewCat}>
            <Plus size={14} /> 新增支出分类
          </button>
        </div>

        {catFormOpen && (
          <form
            onSubmit={handleSaveCategory}
            style={{
              padding: 14,
              borderRadius: 14,
              background: 'var(--bg)',
              border: '1px solid var(--border-strong)',
              marginBottom: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <strong style={{ fontSize: 14 }}>{editingCat ? '编辑支出分类' : '新增支出分类'}</strong>
            <input
              className="input"
              placeholder="分类名称（如 宠物、咖啡）"
              maxLength={16}
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              required
            />
            <div>
              <div className="field-label" style={{ marginBottom: 6 }}>选择图标</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {CATEGORY_ICON_OPTIONS.map((ic) => (
                  <button
                    key={ic}
                    type="button"
                    className={`emoji-opt ${catIcon === ic ? 'selected' : ''}`}
                    style={{ width: 36, height: 36 }}
                    onClick={() => setCatIcon(ic)}
                  >
                    <CategoryIcon name={ic} size={17} color={catColor} />
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="field-label" style={{ marginBottom: 6 }}>选择颜色</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {CATEGORY_COLOR_OPTIONS.map((col) => (
                  <button
                    key={col}
                    type="button"
                    onClick={() => setCatColor(col)}
                    style={{
                      width: 26,
                      height: 26,
                      borderRadius: '50%',
                      background: col,
                      border: catColor === col ? '3px solid var(--text)' : '2px solid transparent',
                    }}
                  />
                ))}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setCatFormOpen(false)}>
                取消
              </button>
              <button type="submit" className="btn btn-sm btn-primary">
                保存分类
              </button>
            </div>
          </form>
        )}

        <div className="tx-group-card" style={{ marginBottom: 14 }}>
          {expenseCategories.map((c, idx) => (
            <div key={c.id} className="tx-row">
              <div className="cat-badge" style={{ width: 34, height: 34, backgroundColor: `${c.color}20` }}>
                <CategoryIcon name={c.icon} size={17} color={c.color} />
              </div>
              <div className="tx-main">
                <span className="tx-cat-name">{c.name}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <button
                  className="btn-ghost"
                  disabled={idx === 0}
                  onClick={() => moveCategory(idx, -1)}
                  aria-label="上移"
                >
                  <ArrowUp size={15} />
                </button>
                <button
                  className="btn-ghost"
                  disabled={idx === expenseCategories.length - 1}
                  onClick={() => moveCategory(idx, 1)}
                  aria-label="下移"
                >
                  <ArrowDown size={15} />
                </button>
                <button className="btn btn-sm btn-secondary" onClick={() => openEditCat(c)}>
                  编辑
                </button>
                <button className="btn-ghost" onClick={() => handleDeleteCategory(c)} aria-label="删除">
                  <Trash2 size={15} style={{ color: 'var(--danger)' }} />
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Fixed 3 Income Categories */}
        <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 5 }}>
          <Lock size={13} /> 收入分类（固定三项）
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {incomeCategories.map((c) => (
            <div
              key={c.id}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
                padding: '7px 12px',
                borderRadius: 12,
                background: 'var(--bg)',
                border: '1px solid var(--border)',
                fontSize: 13.5,
                fontWeight: 600,
              }}
            >
              <CategoryIcon name={c.icon} size={15} color={c.color} />
              {c.name}
            </div>
          ))}
        </div>
      </section>

      {/* 4. Version & Hot Update */}
      <SystemUpdateCard />

      {/* 5. Logout */}
      <section style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <button id="logout-btn" className="btn btn-danger" onClick={logout}>
          <LogOut size={16} /> 退出登录
        </button>
      </section>
    </>
  )
}
