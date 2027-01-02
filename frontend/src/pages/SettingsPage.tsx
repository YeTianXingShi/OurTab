import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowsClockwise,
  Bell,
  CalendarBlank,
  CalendarCheck,
  CaretDown,
  CaretUp,
  Check,
  Copy,
  Eye,
  EyeSlash,
  LockSimple,
  Moon,
  PauseCircle,
  PencilSimple,
  PlayCircle,
  Plus,
  SignOut,
  Sun,
  SunHorizon,
  Trash,
  User,
  Users,
  X,
  type IconProps,
} from '@phosphor-icons/react'
import { api } from '../lib/api'
import type { RecurringFrequency, RecurringRule, RecurringTxType, TxScope } from '../types'
import { useAuth } from '../context/AuthContext'
import { useApp, type ThemeMode } from '../context/AppContext'
import { formatMoney, todayISO } from '../lib/format'
import {
  ADVANCE_DAY_PRESETS,
  FREQUENCY_UNITS,
  RECURRING_PRESETS,
  addDaysISO,
  addMonthsISO,
  formatRecurringFrequencyLabel,
  getWeekdayLabel,
  previewRecurringOccurrences,
} from '../lib/recurring'
import { AVATAR_OPTIONS, CategoryIcon } from '../lib/icons'
import { CategoryPicker, DatePickerSheet, useEscapeKey } from '../components/CustomPickers'
import { NumericFieldTrigger, NumericKeypadSheet } from '../components/NumericKeypad'
import { SystemUpdateCard } from '../components/SystemUpdateCard'

export function SettingsPage() {
  const { user, partner, inviteCode, setInviteCode, refreshMe, logout } = useAuth()
  const {
    categories,
    budgetedCategoryIds,
    theme,
    resolvedTheme,
    sunInfo,
    setTheme,
    bumpDataVersion,
    toast,
    confirmDialog,
  } = useApp()

  // Profile form
  const [displayName, setDisplayName] = useState(user?.displayName || '')
  const [avatar, setAvatar] = useState(user?.avatar || '🍑')
  const [oldPassword, setOldPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [showPasswords, setShowPasswords] = useState(false)
  const [savingProfile, setSavingProfile] = useState(false)
  const [categoriesExpanded, setCategoriesExpanded] = useState(false)

  // Recurring rules
  const [rules, setRules] = useState<RecurringRule[]>([])
  const [recFormOpen, setRecFormOpen] = useState(false)
  const [editingRule, setEditingRule] = useState<RecurringRule | null>(null)
  const [recTitle, setRecTitle] = useState('')
  const [recType, setRecType] = useState<RecurringTxType>('expense')
  const [recYuan, setRecYuan] = useState('')
  const [recCatId, setRecCatId] = useState('')
  const [recScope, setRecScope] = useState<TxScope>('personal')
  const [recFreq, setRecFreq] = useState<RecurringFrequency>('month')
  const [recInterval, setRecInterval] = useState('1')
  const [recCustomCycle, setRecCustomCycle] = useState(false)
  const [recStartDate, setRecStartDate] = useState(() => todayISO())
  const [recHasEnd, setRecHasEnd] = useState(false)
  const [recEndDate, setRecEndDate] = useState('')
  const [recAdvanceDays, setRecAdvanceDays] = useState('0')
  const [recAmortizeMonths, setRecAmortizeMonths] = useState('1')
  const [recNote, setRecNote] = useState('')
  const [startDatePickerOpen, setStartDatePickerOpen] = useState(false)
  const [endDatePickerOpen, setEndDatePickerOpen] = useState(false)
  const [recKeypad, setRecKeypad] = useState<'amount' | 'interval' | 'advance' | 'amortize' | null>(null)

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.type === 'expense' && !c.isArchived),
    [categories],
  )
  const incomeCategories = useMemo(
    () => categories.filter((c) => c.type === 'income'),
    [categories],
  )
  const sideCostCategories = useMemo(
    () => categories.filter((c) => c.type === 'side_cost' && !c.isArchived),
    [categories],
  )
  const recAvailableCats = useMemo(
    () => categories.filter((c) => c.type === recType && !c.isArchived),
    [categories, recType],
  )

  const parsedRecInterval = useMemo(() => {
    const n = parseInt(recInterval, 10)
    return Number.isFinite(n) && n >= 1 ? n : 1
  }, [recInterval])

  const parsedRecAdvance = useMemo(() => {
    const n = parseInt(recAdvanceDays, 10)
    if (!Number.isFinite(n) || n < 0) return 0
    return Math.min(30, n)
  }, [recAdvanceDays])

  const canAmortizeRecCategory = useCallback(
    (catId: string) => {
      if (!catId) return false
      if (budgetedCategoryIds.has(catId)) return true
      return Boolean(
        editingRule &&
          editingRule.type === 'expense' &&
          (editingRule.amortizeMonths || 1) > 1 &&
          editingRule.categoryId === catId,
      )
    },
    [budgetedCategoryIds, editingRule],
  )

  const showRecAmortize = recType === 'expense' && canAmortizeRecCategory(recCatId)

  const parsedRecAmortize = useMemo(() => {
    if (!showRecAmortize) return 1
    const n = parseInt(recAmortizeMonths, 10)
    if (!Number.isFinite(n) || n < 1) return 1
    return Math.min(36, n)
  }, [showRecAmortize, recAmortizeMonths])

  const activePresetId = useMemo(() => {
    if (recCustomCycle) return 'custom'
    const matched = RECURRING_PRESETS.find(
      (p) => p.frequency === recFreq && p.interval === parsedRecInterval,
    )
    return matched ? matched.id : 'custom'
  }, [recCustomCycle, recFreq, parsedRecInterval])

  const currentUnitMeta = useMemo(
    () => FREQUENCY_UNITS.find((u) => u.value === recFreq) || FREQUENCY_UNITS[2],
    [recFreq],
  )

  const recEndDateInvalid = recHasEnd && Boolean(recEndDate) && recEndDate < recStartDate

  const recPreviewDates = useMemo(
    () =>
      previewRecurringOccurrences({
        frequency: recFreq,
        interval: parsedRecInterval,
        startDate: recStartDate,
        endDate: recHasEnd ? recEndDate : '',
        advanceDays: parsedRecAdvance,
        count: 3,
      }),
    [recFreq, parsedRecInterval, recStartDate, recHasEnd, recEndDate, parsedRecAdvance],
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

  useEscapeKey(recFormOpen, () => setRecFormOpen(false))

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

  const openNewRule = () => {
    setEditingRule(null)
    setRecTitle('')
    setRecType('expense')
    setRecYuan('')
    setRecScope('personal')
    setRecFreq('month')
    setRecInterval('1')
    setRecCustomCycle(false)
    setRecStartDate(todayISO())
    setRecHasEnd(false)
    setRecEndDate('')
    setRecAdvanceDays('0')
    setRecAmortizeMonths('1')
    setRecNote('')
    setRecFormOpen(true)
  }

  const openEditRule = (r: RecurringRule) => {
    const freq: RecurringFrequency = r.frequency || 'month'
    const interval = r.interval >= 1 ? r.interval : 1
    const matchesPreset = RECURRING_PRESETS.some((p) => p.frequency === freq && p.interval === interval)
    setEditingRule(r)
    setRecTitle(r.title)
    setRecType(r.type)
    setRecYuan(String(r.amountCents / 100))
    setRecCatId(r.categoryId)
    setRecScope(r.scope)
    setRecFreq(freq)
    setRecInterval(String(interval))
    setRecCustomCycle(!matchesPreset)
    setRecStartDate(r.startDate || todayISO())
    setRecHasEnd(Boolean(r.endDate))
    setRecEndDate(r.endDate || '')
    setRecAdvanceDays(String(r.advanceDays || 0))
    setRecAmortizeMonths(String(r.type === 'expense' ? Math.max(1, r.amortizeMonths || 1) : 1))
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
    const intervalNum = parseInt(recInterval, 10)
    if (!Number.isFinite(intervalNum) || intervalNum < 1 || intervalNum > currentUnitMeta.maxInterval) {
      toast(`重复间隔需在 1-${currentUnitMeta.maxInterval} 之间`, 'error')
      return
    }
    const advNum = parseInt(recAdvanceDays, 10)
    if (!Number.isFinite(advNum) || advNum < 0 || advNum > 30) {
      toast('提前提醒天数需在 0-30 天之间', 'error')
      return
    }
    let amortizeNum = 1
    if (showRecAmortize) {
      const parsed = parseInt(recAmortizeMonths, 10)
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 36) {
        toast('默认分摊期数需在 1-36 个月之间', 'error')
        return
      }
      amortizeNum = parsed
    }
    if (!recStartDate) {
      toast('请选择首次到期日', 'error')
      return
    }
    if (recHasEnd && (!recEndDate || recEndDate < recStartDate)) {
      toast('截止日期不能早于首次到期日', 'error')
      return
    }

    try {
      const payload = {
        title: recTitle.trim(),
        type: recType,
        amountCents: Math.round(yuan * 100),
        categoryId: recCatId,
        scope: recScope,
        frequency: recFreq,
        interval: intervalNum,
        startDate: recStartDate,
        endDate: recHasEnd ? recEndDate : '',
        advanceDays: advNum,
        amortizeMonths: amortizeNum,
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
        frequency: r.frequency || 'month',
        interval: r.interval >= 1 ? r.interval : 1,
        startDate: r.startDate || todayISO(),
        endDate: r.endDate || '',
        advanceDays: r.advanceDays || 0,
        amortizeMonths: r.type === 'expense' ? Math.max(1, r.amortizeMonths || 1) : 1,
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
    const ok = await confirmDialog({
      title: `删除固定周期账单「${r.title}」？`,
      message: '删除后不再提醒，已确认入账的历史账单会保留。',
      confirmText: '确认删除',
      danger: true,
    })
    if (!ok) return
    try {
      await api.deleteRecurring(r.id)
      toast('已删除周期账单')
      await loadRules()
      bumpDataVersion()
    } catch {
      toast('删除失败', 'error')
    }
  }

  const handleLogout = async () => {
    const ok = await confirmDialog({
      title: '退出登录？',
      message: '退出后需重新输入账号密码登录。',
      confirmText: '退出登录',
      danger: true,
    })
    if (!ok) return
    await logout()
  }

  return (
    <>
      {/* 1. Profile & Partner */}
      <section className="card">
        <h1 className="section-title" style={{ fontSize: 17, marginBottom: 14 }}>
          个人资料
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
              <span style={{ fontSize: 22 }} aria-hidden="true">{partner.avatar}</span>
              <div style={{ fontWeight: 600, fontSize: 14 }}>已与 {partner.displayName} 配对</div>
            </div>
          ) : (
            <>
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>等待伴侣加入</div>
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  一次性配对码：<strong className="num">{inviteCode || '暂无'}</strong>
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
                    <Copy size={13} weight="bold" aria-hidden="true" /> 复制
                  </button>
                )}
                <button className="btn btn-sm btn-secondary" onClick={handleRegenerateInvite}>
                  <ArrowsClockwise size={13} weight="bold" aria-hidden="true" /> 刷新
                </button>
              </div>
            </>
          )}
        </div>

        <form onSubmit={handleSaveProfile} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="field">
            <label className="field-label" htmlFor="profile-name">昵称</label>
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
                  aria-label={`选择头像 ${em}`}
                  aria-pressed={avatar === em}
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
              <label className="field-label" htmlFor="profile-old-pw">原密码（改密时填写）</label>
              <div className="password-input-wrap">
                <input
                  id="profile-old-pw"
                  className="input"
                  type={showPasswords ? 'text' : 'password'}
                  placeholder="不改留空"
                  value={oldPassword}
                  onChange={(e) => setOldPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="password-toggle-btn"
                  aria-label={showPasswords ? '隐藏密码' : '显示密码'}
                  onClick={() => setShowPasswords((v) => !v)}
                >
                  {showPasswords ? <EyeSlash size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                </button>
              </div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="profile-new-pw">新密码</label>
              <div className="password-input-wrap">
                <input
                  id="profile-new-pw"
                  className="input"
                  type={showPasswords ? 'text' : 'password'}
                  placeholder="至少 6 位"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="password-toggle-btn"
                  aria-label={showPasswords ? '隐藏密码' : '显示密码'}
                  onClick={() => setShowPasswords((v) => !v)}
                >
                  {showPasswords ? <EyeSlash size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                </button>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
            <button type="submit" className="btn btn-primary btn-sm" disabled={savingProfile}>
              <Check size={15} weight="bold" aria-hidden="true" /> {savingProfile ? '保存中...' : '保存资料'}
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
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }} className="num">
              成都 {sunInfo.sunriseLabel} 日出 · {sunInfo.sunsetLabel} 日落
              {theme === 'auto' ? `（${resolvedTheme === 'dark' ? '夜间' : '日间'}）` : ''}
            </div>
          </div>

          <div className="segmented" aria-label="外观主题">
            {(
              [
                { id: 'auto', label: '自动', icon: SunHorizon },
                { id: 'light', label: '浅色', icon: Sun },
                { id: 'dark', label: '深色', icon: Moon },
              ] as { id: ThemeMode; label: string; icon: React.ComponentType<IconProps> }[]
            ).map((t) => {
              const Icon = t.icon
              const active = theme === t.id
              return (
                <button
                  key={t.id}
                  id={`theme-opt-${t.id}`}
                  type="button"
                  className={`segmented-btn ${active ? 'active' : ''}`}
                  onClick={() => setTheme(t.id)}
                >
                  <Icon size={14} weight={active ? 'fill' : 'regular'} aria-hidden="true" /> {t.label}
                </button>
              )
            })}
          </div>
        </div>
      </section>

      {/* 2. Recurring Bills Manager */}
      <section className="card">
        <div className="rec-card-header">
          <div className="rec-card-header-top">
            <h2 className="section-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <CalendarCheck size={18} weight="duotone" style={{ color: 'var(--primary)' }} aria-hidden="true" />
              固定周期账单
              {rules.length > 0 && <span className="rec-count-badge num">{rules.length}</span>}
            </h2>
            <button id="add-recurring-btn" type="button" className="rec-add-btn" onClick={openNewRule}>
              <Plus size={14} weight="bold" aria-hidden="true" /> 新增
            </button>
          </div>
          <div className="section-subtitle">到期在首页待确认，不自动扣预算</div>
        </div>

        {rules.length === 0 ? (
          <div className="rec-empty-state">
            <div className="rec-empty-icon">
              <CalendarCheck size={20} weight="duotone" aria-hidden="true" />
            </div>
            <div className="rec-empty-title">暂无固定周期账单</div>
            <div className="rec-empty-desc">
              适合房租、会员续费或发薪提醒
            </div>
          </div>
        ) : (
          <div className="rec-rule-list">
            {rules.map((r) => {
              const isMuted = !r.active || r.ended
              const catColor = r.categoryColor || 'var(--primary)'
              const badgeBg = r.categoryColor ? `${r.categoryColor}1F` : 'var(--primary-soft)'
              const subNote = r.note && r.note !== r.title ? ` · ${r.note}` : ''
              return (
                <div key={r.id} className={`rec-rule-card ${isMuted ? 'is-muted' : ''}`}>
                  <div className="rec-rule-top">
                    <div className="rec-rule-identity">
                      <div className="cat-badge" style={{ backgroundColor: badgeBg }}>
                        <CategoryIcon name={r.categoryIcon} size={18} color={catColor} />
                      </div>
                      <div className="rec-rule-heading">
                        <div className="rec-rule-title-row">
                          <span className="rec-rule-title">{r.title}</span>
                          <span className={`pill ${r.scope === 'shared' ? 'pill-shared' : 'pill-personal'}`}>
                            {r.scope === 'shared' ? '公共' : '个人'}
                          </span>
                          {r.type === 'expense' && (r.amortizeMonths || 1) > 1 && (
                            <span className="pill pill-amortize num">{r.amortizeMonths}期</span>
                          )}
                          {r.ended ? (
                            <span
                              className="pill"
                              style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
                            >
                              已结束
                            </span>
                          ) : !r.active ? (
                            <span
                              className="pill"
                              style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}
                            >
                              已暂停
                            </span>
                          ) : null}
                        </div>
                        <div className="rec-rule-sub">
                          {r.categoryName || '未分类'}
                          {subNote}
                        </div>
                      </div>
                    </div>

                    <div className="rec-rule-figure">
                      <div className={`rec-rule-amount num ${r.type}`}>
                        {r.type === 'income' ? '+' : '-'}
                        {formatMoney(r.amountCents)}
                      </div>
                      <div className="rec-rule-freq">{formatRecurringFrequencyLabel(r)}</div>
                    </div>
                  </div>

                  <div className="rec-rule-meta">
                    <span className="rec-meta-due num">
                      <CalendarBlank size={13} weight="bold" style={{ color: 'var(--primary)', flexShrink: 0 }} aria-hidden="true" />
                      {r.ended ? (
                        r.endDate ? (
                          <span>
                            已于 <strong>{r.endDate}</strong> 结束
                          </span>
                        ) : (
                          <span>已结束</span>
                        )
                      ) : r.nextDueDate ? (
                        <span>
                          下次 <strong>{r.nextDueDate}</strong>
                          {r.endDate ? ` · 至 ${r.endDate}` : ''}
                        </span>
                      ) : (
                        <span>
                          起始 <strong>{r.startDate}</strong>
                        </span>
                      )}
                    </span>

                    {!r.ended &&
                      (r.advanceDays > 0 ? (
                        <span className="rec-meta-remind">
                          <Bell size={12} weight="bold" aria-hidden="true" /> 提前 {r.advanceDays} 天
                        </span>
                      ) : (
                        <span className="rec-meta-remind subtle">当天提醒</span>
                      ))}
                  </div>

                  <div className="rec-rule-actions">
                    <div>
                      {!r.ended && (
                        <button
                          type="button"
                          className={`rec-action-btn ${!r.active ? 'primary-tint' : ''}`}
                          onClick={() => toggleRuleActive(r)}
                        >
                          {r.active ? (
                            <>
                              <PauseCircle size={14} weight="bold" aria-hidden="true" /> 暂停
                            </>
                          ) : (
                            <>
                              <PlayCircle size={14} weight="bold" aria-hidden="true" /> 恢复
                            </>
                          )}
                        </button>
                      )}
                    </div>
                    <div className="rec-rule-actions-right">
                      <button
                        type="button"
                        className="rec-action-btn subtle-filled"
                        onClick={() => openEditRule(r)}
                      >
                        <PencilSimple size={13} weight="bold" aria-hidden="true" /> 编辑
                      </button>
                      <button
                        type="button"
                        className="rec-action-btn danger"
                        onClick={() => deleteRule(r)}
                        aria-label="删除"
                      >
                        <Trash size={13} weight="bold" aria-hidden="true" /> 删除
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {recFormOpen && (
          <div className="modal-backdrop" onClick={() => setRecFormOpen(false)} role="presentation">
            <div
              className="sheet-panel rec-sheet-panel"
              role="dialog"
              aria-modal="true"
              aria-label={editingRule ? '编辑周期账单' : '新增固定周期账单'}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="picker-handle" aria-hidden="true" />
              <div className="rec-sheet-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <CalendarCheck size={18} weight="duotone" style={{ color: 'var(--primary)' }} aria-hidden="true" />
                  <strong style={{ fontSize: 15.5 }}>
                    {editingRule ? '编辑周期账单' : '新增周期账单'}
                  </strong>
                </div>
                <button
                  type="button"
                  className="icon-btn-touch"
                  onClick={() => setRecFormOpen(false)}
                  aria-label="关闭"
                >
                  <X size={18} weight="bold" aria-hidden="true" />
                </button>
              </div>

              <form
                onSubmit={handleSaveRule}
                style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}
              >
                <div className="rec-sheet-body">
                  {/* Type & Scope */}
                  <div className="rec-form-grid">
                    <div className="field">
                      <span className="field-label">类型</span>
                      <div className="segmented" style={{ width: '100%' }} role="radiogroup" aria-label="收支类型">
                        <button
                          type="button"
                          className={`segmented-btn ${recType === 'expense' ? 'active' : ''}`}
                          style={{ flex: 1, justifyContent: 'center' }}
                          onClick={() => setRecType('expense')}
                        >
                          支出
                        </button>
                        <button
                          type="button"
                          className={`segmented-btn ${recType === 'income' ? 'active' : ''}`}
                          style={{ flex: 1, justifyContent: 'center' }}
                          onClick={() => setRecType('income')}
                        >
                          收入
                        </button>
                      </div>
                    </div>

                    <div className="field">
                      <span className="field-label">归属</span>
                      <div
                        className="segmented"
                        style={{ width: '100%' }}
                        role="radiogroup"
                        aria-label="周期账单归属"
                      >
                        <button
                          type="button"
                          className={`segmented-btn ${recScope === 'personal' ? 'active' : ''}`}
                          style={{ flex: 1, justifyContent: 'center' }}
                          onClick={() => setRecScope('personal')}
                        >
                          <User size={13} weight={recScope === 'personal' ? 'fill' : 'regular'} aria-hidden="true" /> 个人
                        </button>
                        <button
                          type="button"
                          className={`segmented-btn ${recScope === 'shared' ? 'active' : ''}`}
                          style={{ flex: 1, justifyContent: 'center' }}
                          onClick={() => setRecScope('shared')}
                        >
                          <Users size={13} weight={recScope === 'shared' ? 'fill' : 'regular'} aria-hidden="true" /> 公共
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Title & Amount */}
                  <div className="rec-form-grid">
                    <div className="field">
                      <label className="field-label" htmlFor="rec-title-input">
                        名称
                      </label>
                      <input
                        id="rec-title-input"
                        className="input"
                        placeholder="如 房租 / 会员"
                        value={recTitle}
                        onChange={(e) => setRecTitle(e.target.value)}
                        required
                      />
                    </div>
                    <div className="field">
                      <span className="field-label">默认金额（元）</span>
                      <NumericFieldTrigger
                        id="rec-amount-input"
                        prefix="¥"
                        placeholder="0.00"
                        ariaLabel="默认金额（元）"
                        value={recYuan}
                        active={recKeypad === 'amount'}
                        onClick={() => setRecKeypad('amount')}
                      />
                    </div>
                  </div>

                  {/* Category */}
                  <div className="field">
                    <span className="field-label">{recType === 'expense' ? '分类' : '收入来源'}</span>
                    <CategoryPicker
                      value={recCatId}
                      categories={recAvailableCats}
                      title={recType === 'expense' ? '选择支出分类' : '选择收入来源'}
                      onChange={(nextId) => {
                        setRecCatId(nextId)
                        if (!canAmortizeRecCategory(nextId)) {
                          setRecAmortizeMonths('1')
                        }
                      }}
                    />
                  </div>

                  {/* Recurrence frequency & anchor date */}
                  <div className="rec-section-block">
                    <div className="rec-block-label">
                      <span>重复周期</span>
                      <span style={{ color: 'var(--primary)' }}>
                        {formatRecurringFrequencyLabel({
                          frequency: recFreq,
                          interval: parsedRecInterval,
                          startDate: recStartDate,
                          dayOfMonth: Number(recStartDate.slice(8, 10)) || 1,
                        })}
                      </span>
                    </div>

                    <div className="rec-chip-row">
                      {RECURRING_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          className={`rec-chip ${activePresetId === preset.id ? 'active' : ''}`}
                          onClick={() => {
                            setRecFreq(preset.frequency)
                            setRecInterval(String(preset.interval))
                            setRecCustomCycle(false)
                          }}
                        >
                          {preset.label}
                        </button>
                      ))}
                      <button
                        type="button"
                        className={`rec-chip ${activePresetId === 'custom' ? 'active' : ''}`}
                        onClick={() => setRecCustomCycle(true)}
                      >
                        自定义
                      </button>
                    </div>

                    {activePresetId === 'custom' && (
                      <div className="rec-inline-stepper">
                        <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>每</span>
                        <NumericFieldTrigger
                          className="rec-interval-input"
                          style={{ background: 'var(--surface)', minHeight: 36 }}
                          align="center"
                          value={recInterval}
                          ariaLabel="重复间隔数字"
                          active={recKeypad === 'interval'}
                          onClick={() => setRecKeypad('interval')}
                        />
                        <div className="segmented" role="radiogroup" aria-label="重复周期单位">
                          {FREQUENCY_UNITS.map((u) => (
                            <button
                              key={u.value}
                              type="button"
                              className={`segmented-btn ${recFreq === u.value ? 'active' : ''}`}
                              onClick={() => {
                                setRecFreq(u.value)
                                const cur = parseInt(recInterval, 10)
                                if (Number.isFinite(cur) && cur > u.maxInterval) {
                                  setRecInterval(String(u.maxInterval))
                                }
                              }}
                            >
                              {u.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="rec-form-grid">
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                        <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 500 }}>
                          首次 / 下次到期日
                        </span>
                        <button
                          type="button"
                          className="picker-trigger"
                          onClick={() => setStartDatePickerOpen(true)}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                            <CalendarBlank size={15} weight="duotone" style={{ color: 'var(--primary)', flexShrink: 0 }} aria-hidden="true" />
                            <span className="picker-trigger-text num">
                              {recStartDate}
                              {recFreq === 'week' && recStartDate ? ` (${getWeekdayLabel(recStartDate)})` : ''}
                            </span>
                          </span>
                        </button>
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                        <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 500 }}>
                          结束条件
                        </span>
                        <div className="segmented" style={{ width: '100%', minHeight: 42 }}>
                          <button
                            type="button"
                            className={`segmented-btn ${!recHasEnd ? 'active' : ''}`}
                            style={{ flex: 1, justifyContent: 'center' }}
                            onClick={() => {
                              setRecHasEnd(false)
                              setRecEndDate('')
                            }}
                          >
                            永不结束
                          </button>
                          <button
                            type="button"
                            className={`segmented-btn ${recHasEnd ? 'active' : ''}`}
                            style={{ flex: 1, justifyContent: 'center' }}
                            onClick={() => {
                              setRecHasEnd(true)
                              if (!recEndDate) {
                                setRecEndDate(addMonthsISO(recStartDate || todayISO(), 12))
                              }
                            }}
                          >
                            指定截止
                          </button>
                        </div>
                      </div>
                    </div>

                    {recHasEnd && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                        <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 500 }}>
                          截止日期（含当日）
                        </span>
                        <button
                          type="button"
                          className="picker-trigger"
                          onClick={() => setEndDatePickerOpen(true)}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                            <CalendarBlank size={15} weight="duotone" style={{ color: 'var(--primary)', flexShrink: 0 }} aria-hidden="true" />
                            <span className="picker-trigger-text num">{recEndDate || '选择截止日期'}</span>
                          </span>
                        </button>
                        {recEndDateInvalid && (
                          <span style={{ fontSize: 12, color: 'var(--danger)' }}>
                            截止日期不能早于首次到期日
                          </span>
                        )}
                      </div>
                    )}

                    {/* Advance reminder */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <span
                        style={{
                          fontSize: 12,
                          color: 'var(--text-muted)',
                          fontWeight: 500,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                        }}
                      >
                        <Bell size={13} weight="bold" aria-hidden="true" /> 提前提醒
                      </span>
                      <div className="rec-inline-stepper">
                        <div className="rec-chip-row">
                          {ADVANCE_DAY_PRESETS.map((d) => (
                            <button
                              key={d}
                              type="button"
                              className={`rec-chip ${parsedRecAdvance === d && recAdvanceDays === String(d) ? 'active' : ''}`}
                              onClick={() => setRecAdvanceDays(String(d))}
                            >
                              {d === 0 ? '当天' : `提前${d}天`}
                            </button>
                          ))}
                        </div>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <NumericFieldTrigger
                            style={{
                              width: 60,
                              minHeight: 36,
                              padding: '5px 6px',
                              fontSize: 13,
                              background: 'var(--surface)',
                            }}
                            align="center"
                            value={recAdvanceDays}
                            ariaLabel="提前提醒天数"
                            active={recKeypad === 'advance'}
                            onClick={() => setRecKeypad('advance')}
                          />
                          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>天</span>
                        </div>
                      </div>
                    </div>

                    {showRecAmortize && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                        <div className="rec-block-label" style={{ marginBottom: 0 }}>
                          <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 500 }}>
                            默认预算分摊
                          </span>
                          <span className="num" style={{ fontSize: 12, color: 'var(--primary)' }}>
                            {parsedRecAmortize > 1 ? `${parsedRecAmortize} 期` : '不分摊'}
                          </span>
                        </div>
                        <div className="rec-inline-stepper">
                          <div className="rec-chip-row">
                            {[
                              { value: 1, label: '不分摊' },
                              { value: 3, label: '3期' },
                              { value: 6, label: '6期' },
                              { value: 12, label: '12期' },
                            ].map((opt) => (
                              <button
                                key={opt.value}
                                type="button"
                                className={`rec-chip ${parsedRecAmortize === opt.value && recAmortizeMonths === String(opt.value) ? 'active' : ''}`}
                                onClick={() => setRecAmortizeMonths(String(opt.value))}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <NumericFieldTrigger
                              id="rec-amortize-input"
                              style={{
                                width: 60,
                                minHeight: 36,
                                padding: '5px 6px',
                                fontSize: 13,
                                background: 'var(--surface)',
                              }}
                              align="center"
                              value={recAmortizeMonths}
                              ariaLabel="默认分摊期数"
                              active={recKeypad === 'amortize'}
                              onClick={() => setRecKeypad('amortize')}
                            />
                            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>期</span>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Live next occurrences preview */}
                  {recPreviewDates.length > 0 && (
                    <div className="rec-preview-box">
                      <div style={{ fontWeight: 600, fontSize: 12, color: 'var(--primary)' }}>
                        近 {recPreviewDates.length} 次到期预览
                      </div>
                      <div className="rec-preview-dates">
                        {recPreviewDates.map((item) => (
                          <span key={item.dueDate} className="rec-preview-pill num">
                            {item.dueDate}
                            {parsedRecAdvance > 0 ? ` · ${item.remindDate.slice(5)}提醒` : ''}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="field">
                    <label className="field-label" htmlFor="rec-note-input">
                      备注（可选）
                    </label>
                    <input
                      id="rec-note-input"
                      className="input"
                      placeholder="默认使用名称"
                      value={recNote}
                      onChange={(e) => setRecNote(e.target.value)}
                    />
                  </div>
                </div>

                <div className="rec-sheet-footer">
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => setRecFormOpen(false)}
                  >
                    取消
                  </button>
                  <button type="submit" className="btn btn-sm btn-primary" disabled={recEndDateInvalid}>
                    <Check size={14} weight="bold" aria-hidden="true" /> 保存
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        <DatePickerSheet
          open={startDatePickerOpen}
          value={recStartDate}
          title="选择首次 / 下次到期日"
          subtitle="周期将以此日期顺延（遇小月顺延至月末）"
          quickPills={[
            { label: '今天', iso: todayISO() },
            { label: '明天', iso: addDaysISO(todayISO(), 1) },
            { label: '下月今天', iso: addMonthsISO(todayISO(), 1) },
          ]}
          onChange={setRecStartDate}
          onClose={() => setStartDatePickerOpen(false)}
        />

        <DatePickerSheet
          open={endDatePickerOpen}
          value={recEndDate || addMonthsISO(recStartDate || todayISO(), 12)}
          title="选择截止日期（含当日）"
          quickPills={[
            { label: '半年后', iso: addMonthsISO(recStartDate || todayISO(), 6) },
            { label: '1 年后', iso: addMonthsISO(recStartDate || todayISO(), 12) },
            { label: '2 年后', iso: addMonthsISO(recStartDate || todayISO(), 24) },
          ]}
          clearLabel="改为永不结束"
          onClear={() => {
            setRecHasEnd(false)
            setRecEndDate('')
          }}
          onChange={(iso) => {
            setRecHasEnd(true)
            setRecEndDate(iso)
          }}
          onClose={() => setEndDatePickerOpen(false)}
        />

        <NumericKeypadSheet
          open={recKeypad !== null && recFormOpen}
          title={
            recKeypad === 'amount'
              ? '默认金额'
              : recKeypad === 'interval'
                ? '重复间隔'
                : recKeypad === 'advance'
                  ? '提前提醒天数'
                  : '默认分摊期数'
          }
          subtitle={
            recKeypad === 'interval'
              ? `支持 1–${currentUnitMeta.maxInterval} ${currentUnitMeta.label}`
              : recKeypad === 'advance'
                ? '0 表示到期当天提醒，最多提前 30 天'
                : recKeypad === 'amortize'
                  ? '1 表示不分摊，支持 1–36 期'
                  : undefined
          }
          mode={recKeypad === 'amount' ? 'decimal' : 'integer'}
          prefix={recKeypad === 'amount' ? '¥' : undefined}
          suffix={
            recKeypad === 'interval'
              ? currentUnitMeta.label
              : recKeypad === 'advance'
                ? '天'
                : recKeypad === 'amortize'
                  ? '期'
                  : undefined
          }
          value={
            recKeypad === 'amount'
              ? recYuan
              : recKeypad === 'interval'
                ? recInterval
                : recKeypad === 'advance'
                  ? recAdvanceDays
                  : recAmortizeMonths
          }
          min={recKeypad === 'amount' ? 0.01 : recKeypad === 'advance' ? 0 : 1}
          max={
            recKeypad === 'amount'
              ? 100000000
              : recKeypad === 'interval'
                ? currentUnitMeta.maxInterval
                : recKeypad === 'advance'
                  ? 30
                  : 36
          }
          maxIntegerDigits={recKeypad === 'amount' ? 8 : recKeypad === 'interval' ? 3 : 2}
          onConfirm={(next) => {
            if (recKeypad === 'amount') setRecYuan(next)
            else if (recKeypad === 'interval') setRecInterval(next)
            else if (recKeypad === 'advance') setRecAdvanceDays(next)
            else if (recKeypad === 'amortize') setRecAmortizeMonths(next)
          }}
          onClose={() => setRecKeypad(null)}
        />
      </section>

      {/* 3. System Preset Categories Showcase (Collapsible, closed by default) */}
      <section className="card card-compact">
        <button
          type="button"
          className="collapse-card-trigger"
          aria-expanded={categoriesExpanded}
          onClick={() => setCategoriesExpanded((v) => !v)}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <LockSimple size={17} weight="duotone" style={{ color: 'var(--primary)' }} aria-hidden="true" />
            <span className="section-title" style={{ fontSize: 15 }}>系统预制分类</span>
            <span className="section-subtitle num">
              支出 {expenseCategories.length} · 收入 {incomeCategories.length} · 兼职成本 {sideCostCategories.length}
            </span>
          </span>
          <span className="amortized-collapse-chevron">
            {categoriesExpanded ? '收起' : '查看'}
            {categoriesExpanded ? <CaretUp size={14} weight="bold" aria-hidden="true" /> : <CaretDown size={14} weight="bold" aria-hidden="true" />}
          </span>
        </button>

        {categoriesExpanded && (
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
            <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 8 }}>
              支出分类
            </div>
            <div className="preset-cat-grid" style={{ marginBottom: 14 }}>
              {expenseCategories.map((c) => (
                <div key={c.id} className="preset-cat-chip">
                  <div className="cat-badge" style={{ width: 32, height: 32, borderRadius: 10, backgroundColor: `${c.color}20` }}>
                    <CategoryIcon name={c.icon} size={17} color={c.color} />
                  </div>
                  <span className="preset-cat-name">{c.name}</span>
                </div>
              ))}
            </div>

            <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 8 }}>
              收入分类
            </div>
            <div className="preset-cat-grid" style={{ marginBottom: sideCostCategories.length > 0 ? 14 : 0 }}>
              {incomeCategories.map((c) => (
                <div key={c.id} className="preset-cat-chip">
                  <div className="cat-badge" style={{ width: 32, height: 32, borderRadius: 10, backgroundColor: `${c.color}20` }}>
                    <CategoryIcon name={c.icon} size={17} color={c.color} />
                  </div>
                  <span className="preset-cat-name">{c.name}</span>
                </div>
              ))}
            </div>

            {sideCostCategories.length > 0 && (
              <>
                <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 8 }}>
                  兼职成本
                </div>
                <div className="preset-cat-grid">
                  {sideCostCategories.map((c) => (
                    <div key={c.id} className="preset-cat-chip">
                      <div className="cat-badge" style={{ width: 32, height: 32, borderRadius: 10, backgroundColor: `${c.color}20` }}>
                        <CategoryIcon name={c.icon} size={17} color={c.color} />
                      </div>
                      <span className="preset-cat-name">{c.name}</span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </section>

      {/* 4. Version & Hot Update */}
      <SystemUpdateCard />

      {/* 5. Logout */}
      <section style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <button id="logout-btn" className="btn btn-danger" onClick={() => void handleLogout()}>
          <SignOut size={16} weight="bold" aria-hidden="true" /> 退出登录
        </button>
      </section>
    </>
  )
}
