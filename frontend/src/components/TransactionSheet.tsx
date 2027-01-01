import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Camera, Check, Keyboard, Trash2, User as UserIcon, Users, X } from 'lucide-react'
import type { TxScope, TxType } from '../types'
import { useAuth } from '../context/AuthContext'
import { useApp } from '../context/AppContext'
import { api, NetworkOfflineError } from '../lib/api'
import { evaluateAmountExpression, formatMoney, generateUUID, todayISO } from '../lib/format'
import { compressImage } from '../lib/imageCompress'
import { CategoryIcon } from '../lib/icons'
import { AmountKeypad, applyKeypadKey, centsToPlainYuan, hasPendingOperator } from './AmountKeypad'
import { DatePickerSheet } from './CustomPickers'

export function TransactionSheet() {
  const { user } = useAuth()
  const {
    sheetOpen,
    sheetDefaultDate,
    editingTx,
    closeSheet,
    categories,
    bumpDataVersion,
    toast,
    isOnline,
    queueOfflineTx,
    confirmDialog,
  } = useApp()

  const [txType, setTxType] = useState<TxType>('expense')
  const [amountExpr, setAmountExpr] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [scope, setScope] = useState<TxScope>('personal')
  const [occurredOn, setOccurredOn] = useState(todayISO())
  const [note, setNote] = useState('')
  const [amortizeMonths, setAmortizeMonths] = useState(1)
  const [customAmortize, setCustomAmortize] = useState(false)
  const [amortizeInput, setAmortizeInput] = useState('3')
  const [existingImagePath, setExistingImagePath] = useState('')
  const [selectedBlob, setSelectedBlob] = useState<Blob | null>(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [datePickerOpen, setDatePickerOpen] = useState(false)
  const [noteFocused, setNoteFocused] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const noteInputRef = useRef<HTMLInputElement | null>(null)

  const filteredCategories = useMemo(
    () => categories.filter((c) => c.type === txType && !c.isArchived),
    [categories, txType],
  )

  // Reset form when opening
  useEffect(() => {
    if (!sheetOpen) return
    setDatePickerOpen(false)
    setNoteFocused(false)
    if (editingTx) {
      const initAmortize = editingTx.type === 'expense' ? Math.max(1, editingTx.amortizeMonths || 1) : 1
      const isPreset = initAmortize === 1 || initAmortize === 3 || initAmortize === 6 || initAmortize === 12
      setTxType(editingTx.type)
      setAmountExpr(centsToPlainYuan(editingTx.amountCents))
      setCategoryId(editingTx.categoryId)
      setScope(editingTx.scope)
      setOccurredOn(editingTx.occurredOn)
      setNote(editingTx.note || '')
      setAmortizeMonths(initAmortize)
      setCustomAmortize(!isPreset)
      setAmortizeInput(String(initAmortize > 1 ? initAmortize : 3))
      setExistingImagePath(editingTx.imagePath || '')
      setSelectedBlob(null)
      setPreviewUrl(editingTx.imagePath ? `/api/uploads/${editingTx.imagePath}` : '')
    } else {
      setTxType('expense')
      setAmountExpr('')
      setScope('personal')
      setOccurredOn(sheetDefaultDate || todayISO())
      setNote('')
      setAmortizeMonths(1)
      setCustomAmortize(false)
      setAmortizeInput('3')
      setExistingImagePath('')
      setSelectedBlob(null)
      setPreviewUrl('')
    }
  }, [sheetOpen, editingTx, sheetDefaultDate])

  // Ensure a valid category is selected whenever type changes
  useEffect(() => {
    if (!sheetOpen) return
    if (filteredCategories.length === 0) return
    if (!filteredCategories.some((c) => c.id === categoryId)) {
      setCategoryId(filteredCategories[0].id)
    }
  }, [sheetOpen, filteredCategories, categoryId])

  useEffect(() => {
    if (txType !== 'expense') {
      setAmortizeMonths(1)
      setCustomAmortize(false)
    }
  }, [txType])

  useEffect(() => {
    return () => {
      if (previewUrl && previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(previewUrl)
      }
    }
  }, [previewUrl])

  const evaluatedCents = useMemo(() => {
    const cleaned = amountExpr.trim().replace(/[+\-*/×÷]+$/, '')
    return evaluateAmountExpression(cleaned)
  }, [amountExpr])
  const pendingOp = hasPendingOperator(amountExpr)

  const resolvedAmortizeMonths = useMemo(() => {
    if (txType !== 'expense') return 1
    if (!customAmortize) return amortizeMonths
    const parsed = parseInt(amortizeInput, 10)
    if (!Number.isFinite(parsed)) return 0
    return parsed
  }, [txType, customAmortize, amortizeMonths, amortizeInput])

  const submitTransaction = useCallback(async () => {
    if (submitting) return
    const cents = evaluateAmountExpression(amountExpr.trim().replace(/[+\-*/×÷]+$/, ''))
    if (!cents || cents <= 0) {
      toast('请输入有效金额', 'error')
      return
    }
    if (!categoryId) {
      toast('请选择分类', 'error')
      return
    }
    let finalAmortize = 1
    if (txType === 'expense') {
      if (customAmortize) {
        const parsed = parseInt(amortizeInput, 10)
        if (!Number.isFinite(parsed) || parsed < 2 || parsed > 36) {
          toast('自定义分摊期数需在 2 至 36 个月之间', 'error')
          return
        }
        finalAmortize = parsed
      } else {
        finalAmortize = amortizeMonths
      }
    }
    setSubmitting(true)
    try {
      let imagePath = existingImagePath
      const clientId = generateUUID()

      if (editingTx) {
        if (selectedBlob) {
          const up = await api.uploadImage(selectedBlob)
          imagePath = up.filename
        }
        await api.updateTransaction(editingTx.id, {
          type: txType,
          amountCents: cents,
          categoryId,
          scope,
          occurredOn,
          note: note.trim(),
          imagePath,
          amortizeMonths: finalAmortize,
        })
        toast('已更新账单')
        bumpDataVersion()
        closeSheet()
        return
      }

      // Create new transaction (with offline queue fallback)
      if (!isOnline) {
        if (user) {
          await queueOfflineTx({
            clientId,
            userId: user.id,
            type: txType,
            amountCents: cents,
            categoryId,
            scope,
            occurredOn,
            note: note.trim(),
            amortizeMonths: finalAmortize,
            imageBlob: selectedBlob || undefined,
            createdAt: new Date().toISOString(),
          })
          toast('离线已暂存，恢复网络后自动同步')
          closeSheet()
        }
        return
      }

      try {
        if (selectedBlob) {
          const up = await api.uploadImage(selectedBlob)
          imagePath = up.filename
        }
        await api.createTransaction({
          clientId,
          type: txType,
          amountCents: cents,
          categoryId,
          scope,
          occurredOn,
          note: note.trim(),
          imagePath,
          amortizeMonths: finalAmortize,
        })
        toast(
          txType === 'expense'
            ? finalAmortize > 1
              ? `已记支出并分摊 ${finalAmortize} 期`
              : '已记一笔支出'
            : '已记一笔收入',
        )
        bumpDataVersion()
        closeSheet()
      } catch (err) {
        if (err instanceof NetworkOfflineError && user) {
          await queueOfflineTx({
            clientId,
            userId: user.id,
            type: txType,
            amountCents: cents,
            categoryId,
            scope,
            occurredOn,
            note: note.trim(),
            amortizeMonths: finalAmortize,
            imageBlob: selectedBlob || undefined,
            createdAt: new Date().toISOString(),
          })
          toast('网络异常，已转入离线队列稍后自动同步')
          closeSheet()
        } else {
          throw err
        }
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败', 'error')
    } finally {
      setSubmitting(false)
    }
  }, [
    submitting,
    amountExpr,
    categoryId,
    txType,
    customAmortize,
    amortizeInput,
    amortizeMonths,
    existingImagePath,
    editingTx,
    selectedBlob,
    scope,
    occurredOn,
    note,
    isOnline,
    user,
    queueOfflineTx,
    toast,
    bumpDataVersion,
    closeSheet,
  ])

  // Desktop physical keyboard support while sheet is open and note is not focused
  useEffect(() => {
    if (!sheetOpen || datePickerOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const activeTag = document.activeElement?.tagName
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return

      if (e.key === 'Escape') {
        e.preventDefault()
        closeSheet()
        return
      }
      if (/^[0-9.+-]$/.test(e.key) || e.key === '*' || e.key === '/') {
        e.preventDefault()
        setAmountExpr((prev) => applyKeypadKey(prev, e.key))
        return
      }
      if (e.key === 'Backspace') {
        e.preventDefault()
        setAmountExpr((prev) => applyKeypadKey(prev, 'backspace'))
        return
      }
      if (e.key === 'Delete') {
        e.preventDefault()
        setAmountExpr('')
        return
      }
      if (e.key === '=') {
        e.preventDefault()
        setAmountExpr((prev) => applyKeypadKey(prev, '='))
        return
      }
      if (e.key === 'Enter') {
        e.preventDefault()
        if (hasPendingOperator(amountExpr)) {
          setAmountExpr((prev) => applyKeypadKey(prev, '='))
        } else {
          void submitTransaction()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [sheetOpen, datePickerOpen, amountExpr, closeSheet, submitTransaction])

  if (!sheetOpen) return null

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const compressed = await compressImage(file)
      if (previewUrl.startsWith('blob:')) URL.revokeObjectURL(previewUrl)
      setSelectedBlob(compressed)
      setExistingImagePath('')
      setPreviewUrl(URL.createObjectURL(compressed))
    } catch {
      toast('图片处理失败，请重试', 'error')
    } finally {
      e.target.value = ''
    }
  }

  const removePhoto = () => {
    if (previewUrl.startsWith('blob:')) URL.revokeObjectURL(previewUrl)
    setSelectedBlob(null)
    setExistingImagePath('')
    setPreviewUrl('')
  }

  const handleDelete = async () => {
    if (!editingTx) return
    const ok = await confirmDialog({
      title: '删除这笔账单？',
      message: '删除后不可恢复，对应预算与统计会同步更新。',
      confirmText: '确认删除',
      danger: true,
    })
    if (!ok) return
    setSubmitting(true)
    try {
      await api.deleteTransaction(editingTx.id)
      toast('已删除账单')
      bumpDataVersion()
      closeSheet()
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除失败', 'error')
    } finally {
      setSubmitting(false)
    }
  }

  const submitLabel = editingTx ? '保存' : isOnline ? '记一笔' : '暂存'

  const restoreKeypad = () => {
    noteInputRef.current?.blur()
    setNoteFocused(false)
  }

  return (
    <>
      <div className="modal-backdrop" onClick={closeSheet}>
        <div
          className="sheet-panel sheet-panel-accounting"
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-label={editingTx ? '编辑账单' : '记一笔'}
        >
          {/* Compact Top Bar: Expense/Income + Personal/Shared + Delete/Close */}
          <div className="tx-sheet-header">
            <div className="segmented">
              <button
                type="button"
                id="sheet-type-expense"
                className={`segmented-btn ${txType === 'expense' ? 'active' : ''}`}
                onClick={() => setTxType('expense')}
              >
                支出
              </button>
              <button
                type="button"
                id="sheet-type-income"
                className={`segmented-btn ${txType === 'income' ? 'active' : ''}`}
                onClick={() => setTxType('income')}
              >
                收入
              </button>
            </div>

            <div className="segmented">
              <button
                type="button"
                id="tx-scope-personal"
                className={`segmented-btn ${scope === 'personal' ? 'active' : ''}`}
                onClick={() => setScope('personal')}
              >
                <UserIcon size={13} /> 个人
              </button>
              <button
                type="button"
                id="tx-scope-shared"
                className={`segmented-btn ${scope === 'shared' ? 'active' : ''}`}
                onClick={() => setScope('shared')}
              >
                <Users size={13} /> 公共
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              {editingTx && (
                <button
                  type="button"
                  id="tx-delete-btn"
                  className="btn-ghost"
                  disabled={submitting}
                  onClick={handleDelete}
                  aria-label="删除账单"
                  title="删除账单"
                >
                  <Trash2 size={18} style={{ color: 'var(--danger)' }} />
                </button>
              )}
              <button type="button" className="btn-ghost" onClick={closeSheet} aria-label="关闭">
                <X size={20} />
              </button>
            </div>
          </div>

          {/* Scrollable Category Grid + Optional Photo Preview */}
          <div className="tx-sheet-scroll">
            <div className="cat-grid">
              {filteredCategories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  id={`cat-opt-${cat.id}`}
                  className={`cat-tile ${categoryId === cat.id ? 'selected' : ''}`}
                  onClick={() => {
                    setCategoryId(cat.id)
                    if (noteFocused) restoreKeypad()
                  }}
                >
                  <div
                    className="cat-badge"
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 11,
                      backgroundColor: `${cat.color}20`,
                    }}
                  >
                    <CategoryIcon name={cat.icon} size={17} color={cat.color} />
                  </div>
                  <span className="cat-tile-label">{cat.name}</span>
                </button>
              ))}
            </div>

            {txType === 'expense' && (
              <div className="tx-amortize-bar">
                <div className="tx-amortize-head">
                  <span className="tx-amortize-label">预算分摊</span>
                  {resolvedAmortizeMonths > 1 && evaluatedCents && evaluatedCents > 0 ? (
                    <span className="tx-amortize-preview num">
                      {evaluatedCents % resolvedAmortizeMonths === 0
                        ? `每期 ${formatMoney(evaluatedCents / resolvedAmortizeMonths)} × ${resolvedAmortizeMonths} 期`
                        : `首期 ${formatMoney(Math.floor(evaluatedCents / resolvedAmortizeMonths) + (evaluatedCents % resolvedAmortizeMonths))}，余期 ${formatMoney(Math.floor(evaluatedCents / resolvedAmortizeMonths))}`}
                    </span>
                  ) : (
                    <span className="tx-amortize-preview">仅按月分摊预算，流水保留实付</span>
                  )}
                </div>
                <div className="tx-amortize-chips">
                  {[
                    { value: 1, label: '不分摊' },
                    { value: 3, label: '3期' },
                    { value: 6, label: '6期' },
                    { value: 12, label: '12期' },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      id={`tx-amortize-${opt.value}`}
                      className={`rec-chip ${!customAmortize && amortizeMonths === opt.value ? 'active' : ''}`}
                      onClick={() => {
                        setCustomAmortize(false)
                        setAmortizeMonths(opt.value)
                        if (noteFocused) restoreKeypad()
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    id="tx-amortize-custom"
                    className={`rec-chip ${customAmortize ? 'active' : ''}`}
                    onClick={() => {
                      setCustomAmortize(true)
                      if (amortizeMonths > 1) {
                        setAmortizeInput(String(amortizeMonths))
                      }
                    }}
                  >
                    自定义
                  </button>
                  {customAmortize && (
                    <label className="tx-amortize-custom-wrap">
                      <input
                        id="tx-amortize-custom-input"
                        className="input num tx-amortize-input"
                        type="number"
                        inputMode="numeric"
                        min={2}
                        max={36}
                        value={amortizeInput}
                        onChange={(e) => setAmortizeInput(e.target.value)}
                        aria-label="自定义分摊期数"
                      />
                      <span>期</span>
                    </label>
                  )}
                </div>
              </div>
            )}

            {previewUrl && (
              <div className="tx-photo-preview-bar">
                <img
                  src={previewUrl}
                  alt="消费照片预览"
                  style={{ width: 44, height: 44, borderRadius: 10, objectFit: 'cover', border: '1px solid var(--border)' }}
                />
                <span style={{ fontSize: 12.5, color: 'var(--text-secondary)', flex: 1 }}>已附小票 / 照片</span>
                <button type="button" className="btn btn-sm btn-secondary" onClick={() => fileInputRef.current?.click()}>
                  换一张
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={removePhoto}>
                  移除
                </button>
              </div>
            )}
          </div>

          {/* Docked Utility Strip (Photo + Note + Amount Display) & Built-in Calculator Keypad */}
          <div className="tx-sheet-dock">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={handleFileChange}
            />

            <div className="tx-utility-bar">
              <button
                type="button"
                id="tx-photo-btn"
                className={`tx-photo-trigger ${previewUrl ? 'has-photo' : ''}`}
                onClick={() => fileInputRef.current?.click()}
                aria-label="添加小票或照片"
                title="添加小票 / 照片"
              >
                <Camera size={17} />
              </button>

              <input
                ref={noteInputRef}
                id="tx-note-input"
                className="tx-note-inline"
                type="text"
                maxLength={120}
                placeholder="写点备注..."
                value={note}
                onChange={(e) => setNote(e.target.value)}
                onFocus={() => setNoteFocused(true)}
                onBlur={() => setNoteFocused(false)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    restoreKeypad()
                  }
                }}
              />

              {/* Interactive Amount Readout (never triggers mobile native keyboard) */}
              <div
                id="tx-amount-input"
                role="button"
                tabIndex={0}
                aria-label="金额输入显示区"
                className={`tx-amount-display ${txType === 'income' ? 'is-income' : ''} ${!noteFocused ? 'is-active' : ''}`}
                onClick={restoreKeypad}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') restoreKeypad()
                }}
              >
                <div className="tx-amount-main num">
                  <span className="tx-amount-currency">¥</span>
                  <span className={amountExpr ? '' : 'tx-amount-placeholder'}>
                    {amountExpr || '0.00'}
                  </span>
                  {!noteFocused && <span className="tx-amount-caret" aria-hidden="true" />}
                </div>
                {pendingOp && evaluatedCents ? (
                  <div className="tx-amount-eval num">= {formatMoney(evaluatedCents)}</div>
                ) : null}
              </div>
            </div>

            {noteFocused ? (
              <div className="tx-note-done-bar">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={restoreKeypad}
                >
                  <Keyboard size={15} /> 返回数字键盘
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={submitting}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void submitTransaction()}
                >
                  <Check size={15} /> {submitting ? '保存中...' : submitLabel}
                </button>
              </div>
            ) : (
              <AmountKeypad
                value={amountExpr}
                dateISO={occurredOn}
                submitLabel={submitLabel}
                submitting={submitting}
                onChange={setAmountExpr}
                onOpenDatePicker={() => setDatePickerOpen(true)}
                onSubmit={() => void submitTransaction()}
              />
            )}
          </div>
        </div>
      </div>

      <DatePickerSheet
        open={datePickerOpen}
        value={occurredOn}
        onChange={setOccurredOn}
        onClose={() => setDatePickerOpen(false)}
        title="选择记账日期"
      />
    </>
  )
}
