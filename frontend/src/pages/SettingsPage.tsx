import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Bell,
  Calendar,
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
  User as UserIcon,
  Users,
} from 'lucide-react'
import { api } from '../lib/api'
import type { RecurringFrequency, RecurringRule, TxScope, TxType } from '../types'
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
import { CategoryPicker, DatePickerSheet } from '../components/CustomPickers'
import { SystemUpdateCard } from '../components/SystemUpdateCard'

export function SettingsPage() {
  const { user, partner, inviteCode, setInviteCode, refreshMe, logout } = useAuth()
  const { categories, theme, resolvedTheme, sunInfo, setTheme, bumpDataVersion, toast, confirmDialog } = useApp()

  // Profile form
  const [displayName, setDisplayName] = useState(user?.displayName || '')
  const [avatar, setAvatar] = useState(user?.avatar || '🍑')
  const [oldPassword, setOldPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [savingProfile, setSavingProfile] = useState(false)

  // Recurring rules
  const [rules, setRules] = useState<RecurringRule[]>([])
  const [recFormOpen, setRecFormOpen] = useState(false)
  const [editingRule, setEditingRule] = useState<RecurringRule | null>(null)
  const [recTitle, setRecTitle] = useState('')
  const [recType, setRecType] = useState<TxType>('expense')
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
  const [recNote, setRecNote] = useState('')
  const [startDatePickerOpen, setStartDatePickerOpen] = useState(false)
  const [endDatePickerOpen, setEndDatePickerOpen] = useState(false)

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

  const parsedRecInterval = useMemo(() => {
    const n = parseInt(recInterval, 10)
    return Number.isFinite(n) && n >= 1 ? n : 1
  }, [recInterval])

  const parsedRecAdvance = useMemo(() => {
    const n = parseInt(recAdvanceDays, 10)
    if (!Number.isFinite(n) || n < 0) return 0
    return Math.min(30, n)
  }, [recAdvanceDays])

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
            <div className="section-subtitle">支持按天/周/月/年与提前提醒，到期在首页待确认，绝不自动扣预算</div>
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

            {/* Basic info */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
              <input
                className="input"
                placeholder="名称，如 房租 / 年费会员"
                value={recTitle}
                onChange={(e) => setRecTitle(e.target.value)}
                required
              />
              <input
                className="input num"
                type="number"
                inputMode="decimal"
                step="0.01"
                placeholder="默认金额（元）"
                value={recYuan}
                onChange={(e) => setRecYuan(e.target.value)}
                required
              />
              <CategoryPicker
                value={recCatId}
                categories={recAvailableCats}
                title={recType === 'expense' ? '选择支出分类' : '选择收入来源'}
                onChange={setRecCatId}
              />
              <div
                className="segmented"
                style={{ width: '100%', justifyContent: 'space-between' }}
                role="radiogroup"
                aria-label="周期账单归属"
              >
                <button
                  type="button"
                  className={`segmented-btn ${recScope === 'personal' ? 'active' : ''}`}
                  style={{ flex: 1, justifyContent: 'center' }}
                  onClick={() => setRecScope('personal')}
                >
                  <UserIcon size={13} /> 个人
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${recScope === 'shared' ? 'active' : ''}`}
                  style={{ flex: 1, justifyContent: 'center' }}
                  onClick={() => setRecScope('shared')}
                >
                  <Users size={13} /> 公共
                </button>
              </div>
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
                <div className="rec-inline-stepper" style={{ marginTop: 2 }}>
                  <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>每</span>
                  <input
                    className="input num rec-interval-input"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={currentUnitMeta.maxInterval}
                    value={recInterval}
                    onChange={(e) => setRecInterval(e.target.value)}
                    aria-label="重复间隔数字"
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

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10, marginTop: 4 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>首次 / 下次到期日</span>
                  <button
                    type="button"
                    className="picker-trigger"
                    onClick={() => setStartDatePickerOpen(true)}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                      <Calendar size={15} style={{ color: 'var(--primary)', flexShrink: 0 }} />
                      <span className="picker-trigger-text num">
                        {recStartDate}
                        {recFreq === 'week' && recStartDate ? ` (${getWeekdayLabel(recStartDate)})` : ''}
                      </span>
                    </span>
                  </button>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>结束条件</span>
                  <div className="segmented" style={{ width: '100%' }}>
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
                      指定截止日
                    </button>
                  </div>
                </div>
              </div>

              {recHasEnd && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>截止日期（含当日）</span>
                  <button
                    type="button"
                    className="picker-trigger"
                    onClick={() => setEndDatePickerOpen(true)}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                      <Calendar size={15} style={{ color: 'var(--primary)', flexShrink: 0 }} />
                      <span className="picker-trigger-text num">{recEndDate || '请选择截止日期'}</span>
                    </span>
                  </button>
                  {recEndDateInvalid && (
                    <span style={{ fontSize: 12, color: 'var(--danger)' }}>截止日期不能早于首次到期日</span>
                  )}
                </div>
              )}

              {/* Advance reminder */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Bell size={12} /> 提前提醒（首页提前出现待确认）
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
                        {d === 0 ? '到期当天' : `提前 ${d} 天`}
                      </button>
                    ))}
                  </div>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>自定义</span>
                    <input
                      className="input num"
                      style={{ width: 62, textAlign: 'center', padding: '5px 6px', fontSize: 13 }}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={30}
                      value={recAdvanceDays}
                      onChange={(e) => setRecAdvanceDays(e.target.value)}
                      aria-label="提前提醒天数"
                    />
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>天</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Live next occurrences preview */}
            {recPreviewDates.length > 0 && (
              <div className="rec-preview-box">
                <div style={{ fontWeight: 600, fontSize: 12, color: 'var(--primary)' }}>
                  接下来 {recPreviewDates.length} 次到期预览
                  {parsedRecAdvance > 0 ? `（均提前 ${parsedRecAdvance} 天在首页提醒）` : ''}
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

            <input
              className="input"
              placeholder="备注（可选，默认使用账单名称）"
              value={recNote}
              onChange={(e) => setRecNote(e.target.value)}
            />

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRecFormOpen(false)}>
                取消
              </button>
              <button type="submit" className="btn btn-sm btn-primary" disabled={recEndDateInvalid}>
                保存规则
              </button>
            </div>
          </form>
        )}

        {rules.length === 0 ? (
          <div style={{ fontSize: 13.5, color: 'var(--text-muted)', padding: '8px 0' }}>
            暂无固定周期账单，可添加季付房租、年费会员或每月发薪提醒
          </div>
        ) : (
          <div className="tx-group-card">
            {rules.map((r) => (
              <div key={r.id} className="tx-row" style={{ opacity: r.active && !r.ended ? 1 : 0.58 }}>
                <div className="cat-badge" style={{ backgroundColor: `${r.categoryColor || '#D97757'}1E` }}>
                  <CategoryIcon name={r.categoryIcon} size={18} color={r.categoryColor} />
                </div>
                <div className="tx-main">
                  <div className="tx-title-line">
                    <span className="tx-cat-name">{r.title}</span>
                    <span className="pill pill-personal">{formatRecurringFrequencyLabel(r)}</span>
                    <span className={`pill ${r.scope === 'shared' ? 'pill-shared' : 'pill-personal'}`}>
                      {r.scope === 'shared' ? '公共' : '个人'}
                    </span>
                    {r.advanceDays > 0 && (
                      <span
                        className="pill"
                        style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                      >
                        提前 {r.advanceDays} 天
                      </span>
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
                  <div className="tx-note num">
                    {r.categoryName} · {r.type === 'income' ? '+' : '-'}
                    {formatMoney(r.amountCents)}
                    {r.ended
                      ? r.endDate
                        ? ` · 已于 ${r.endDate} 结束`
                        : ' · 已结束'
                      : r.nextDueDate
                        ? ` · 下次 ${r.nextDueDate}${r.endDate ? `（至 ${r.endDate}）` : ''}`
                        : ''}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                  {!r.ended && (
                    <button className="btn btn-sm btn-ghost" onClick={() => toggleRuleActive(r)}>
                      {r.active ? '暂停' : '启用'}
                    </button>
                  )}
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

        <DatePickerSheet
          open={startDatePickerOpen}
          value={recStartDate}
          title="选择首次 / 下次到期日"
          subtitle="周期将以此日期为基准顺延（遇小月自动顺延至月末）"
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
          subtitle="超过截止日期后不再产生新的提醒期次"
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
      </section>

      {/* 3. System Preset Categories Showcase (Read-only) */}
      <section className="card">
        <div className="section-header" style={{ marginBottom: 14 }}>
          <div>
            <h2 className="section-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <Lock size={16} style={{ color: 'var(--primary)' }} />
              系统分类一览
            </h2>
            <div className="section-subtitle">收支分类由系统统一预制（支出 {expenseCategories.length} 项 · 收入 {incomeCategories.length} 项），图标与色彩协调一致</div>
          </div>
        </div>

        <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 8 }}>
          支出分类（系统预制 {expenseCategories.length} 项）
        </div>
        <div className="preset-cat-grid" style={{ marginBottom: 16 }}>
          {expenseCategories.map((c) => (
            <div key={c.id} className="preset-cat-chip">
              <div className="cat-badge" style={{ width: 32, height: 32, borderRadius: 10, backgroundColor: `${c.color}20` }}>
                <CategoryIcon name={c.icon} size={16} color={c.color} />
              </div>
              <span className="preset-cat-name">{c.name}</span>
            </div>
          ))}
        </div>

        <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 8 }}>
          收入分类（系统预制 {incomeCategories.length} 项）
        </div>
        <div className="preset-cat-grid">
          {incomeCategories.map((c) => (
            <div key={c.id} className="preset-cat-chip">
              <div className="cat-badge" style={{ width: 32, height: 32, borderRadius: 10, backgroundColor: `${c.color}20` }}>
                <CategoryIcon name={c.icon} size={16} color={c.color} />
              </div>
              <span className="preset-cat-name">{c.name}</span>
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
