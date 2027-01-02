import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Camera, Check, Keyboard, Trash, User, Users, X } from '@phosphor-icons/react'
import type { TxScope, TxType } from '../types'
import { useAuth } from '../context/AuthContext'
import { useApp } from '../context/AppContext'
import { api, NetworkOfflineError } from '../lib/api'
import { evaluateAmountExpression, formatMoney, generateUUID, todayISO } from '../lib/format'
import { compressImage } from '../lib/imageCompress'
import { CategoryIcon } from '../lib/icons'
import { AmountKeypad, applyKeypadKey, centsToPlainYuan, hasPendingOperator } from './AmountKeypad'
import { applyNumericKey, NumericKeypadGrid } from './NumericKeypad'
import { DatePickerSheet, useEscapeKey } from './CustomPickers'

export function TransactionSheet() {
  const { user } = useAuth()
  const {
    sheetOpen,
    sheetDefaultDate,
    editingTx,
    closeSheet,
    categories,
    budgetedCategoryIds,
    bumpDataVersion,
    toast,
    isOnline,
    queueOfflineTx,
    confirmDialog,
  } = useApp()

  const [txType, setTxType] = useState<TxType>('expense')
  const [amountExpr, setAmountExpr] = useState('')
  const [amountError, setAmountError] = useState(false)
  const [categoryId, setCategoryId] = useState('')
  const [sideCostCatId, setSideCostCatId] = useState('')
  const [scope, setScope] = useState<TxScope>('personal')
  const [occurredOn, setOccurredOn] = useState(todayISO())
  const [note, setNote] = useState('')
  const [amortizeMonths, setAmortizeMonths] = useState(1)
  const [customAmortize, setCustomAmortize] = useState(false)
  const [amortizeInput, setAmortizeInput] = useState('3')
  const [amortizeEditing, setAmortizeEditing] = useState(false)
  const [amortizeReplacing, setAmortizeReplacing] = useState(false)
  const [amortizeError, setAmortizeError] = useState(false)
  const [existingImagePath, setExistingImagePath] = useState('')
  const [selectedBlob, setSelectedBlob] = useState<Blob | null>(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [datePickerOpen, setDatePickerOpen] = useState(false)
  const [noteFocused, setNoteFocused] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const noteInputRef = useRef<HTMLInputElement | null>(null)

  const topTab: 'expense' | 'income' = txType === 'expense' ? 'expense' : 'income'

  const filteredCategories = useMemo(
    () => categories.filter((c) => c.type === topTab && !c.isArchived),
    [categories, topTab],
  )

  const sideCostCategories = useMemo(
    () => categories.filter((c) => c.type === 'side_cost' && !c.isArchived),
    [categories],
  )

  const isSideIncomeActive = topTab === 'income' && (txType === 'side_cost' || categoryId === 'inc_side')

  useEscapeKey(sheetOpen, closeSheet)

  // Reset form when opening
  useEffect(() => {
    if (!sheetOpen) return
    setDatePickerOpen(false)
    setNoteFocused(false)
    setAmortizeEditing(false)
    setAmortizeReplacing(false)
    setAmortizeError(false)
    setAmountError(false)
    if (editingTx) {
      const initAmortize = editingTx.type === 'expense' ? Math.max(1, editingTx.amortizeMonths || 1) : 1
      const isPreset = initAmortize === 1 || initAmortize === 3 || initAmortize === 6 || initAmortize === 12
      setTxType(editingTx.type)
      setAmountExpr(centsToPlainYuan(editingTx.amountCents))
      setCategoryId(editingTx.categoryId)
      if (editingTx.type === 'side_cost') {
        setSideCostCatId(editingTx.categoryId)
      }
      setScope(editingTx.type === 'side_cost' ? 'personal' : editingTx.scope)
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
      setSideCostCatId('')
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

  useEffect(() => {
    if (!sheetOpen) return
    if (txType === 'side_cost') {
      if (sideCostCategories.length === 0) return
      if (!sideCostCategories.some((c) => c.id === categoryId)) {
        const fallback = sideCostCategories.find((c) => c.id === sideCostCatId)?.id || sideCostCategories[0].id
        setCategoryId(fallback)
        setSideCostCatId(fallback)
      }
      return
    }
    if (filteredCategories.length === 0) return
    if (!filteredCategories.some((c) => c.id === categoryId)) {
      setCategoryId(filteredCategories[0].id)
    }
  }, [sheetOpen, txType, filteredCategories, sideCostCategories, categoryId, sideCostCatId])

  useEffect(() => {
    if (txType !== 'expense') {
      setAmortizeMonths(1)
      setCustomAmortize(false)
      setAmortizeEditing(false)
      setAmortizeReplacing(false)
      setAmortizeError(false)
    }
    if (txType === 'side_cost') {
      setScope('personal')
    }
  }, [txType])

  useEffect(() => {
    return () => {
      if (previewUrl && previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(previewUrl)
      }
    }
  }, [previewUrl])

  const handleAmountChange = useCallback((next: string) => {
    setAmountError(false)
    setAmountExpr(next)
  }, [])

  const triggerAmountShake = useCallback(() => {
    setAmountError(false)
    requestAnimationFrame(() => setAmountError(true))
  }, [])

  const evaluatedCents = useMemo(() => {
    const cleaned = amountExpr.trim().replace(/[+\-*/×÷]+$/, '')
    return evaluateAmountExpression(cleaned)
  }, [amountExpr])
  const pendingOp = hasPendingOperator(amountExpr)

  const canAmortizeCategory = useCallback(
    (catId: string) => {
      if (!catId) return false
      if (budgetedCategoryIds.has(catId)) return true
      return Boolean(
        editingTx &&
          editingTx.type === 'expense' &&
          (editingTx.amortizeMonths || 1) > 1 &&
          editingTx.categoryId === catId,
      )
    },
    [budgetedCategoryIds, editingTx],
  )

  const showAmortize = txType === 'expense' && canAmortizeCategory(categoryId)
  const isAmortizeKeypadActive = showAmortize && customAmortize && amortizeEditing && !noteFocused

  useEffect(() => {
    if (!showAmortize) {
      setAmortizeEditing(false)
      setAmortizeReplacing(false)
      setAmortizeError(false)
    }
  }, [showAmortize])

  const handleAmortizeKey = useCallback(
    (key: string) => {
      setAmortizeError(false)
      const res = applyNumericKey(amortizeInput, key, amortizeReplacing, {
        mode: 'integer',
        maxIntegerDigits: 2,
      })
      setAmortizeInput(res.value)
      setAmortizeReplacing(res.replacing)
    },
    [amortizeInput, amortizeReplacing],
  )

  const confirmAmortizeEdit = useCallback(() => {
    const parsed = parseInt(amortizeInput, 10)
    if (!Number.isFinite(parsed) || parsed < 2 || parsed > 36) {
      setAmortizeError(false)
      requestAnimationFrame(() => setAmortizeError(true))
      toast('分摊期数需在 2–36 期之间', 'error')
      return
    }
    setAmortizeInput(String(parsed))
    setAmortizeEditing(false)
    setAmortizeReplacing(false)
    setAmortizeError(false)
  }, [amortizeInput, toast])

  const resolvedAmortizeMonths = useMemo(() => {
    if (!showAmortize) return 1
    if (!customAmortize) return amortizeMonths
    const parsed = parseInt(amortizeInput, 10)
    if (!Number.isFinite(parsed)) return 0
    return parsed
  }, [showAmortize, customAmortize, amortizeMonths, amortizeInput])

  const submitTransaction = useCallback(async () => {
    if (submitting) return
    const cents = evaluateAmountExpression(amountExpr.trim().replace(/[+\-*/×÷]+$/, ''))
    if (!cents || cents <= 0) {
      triggerAmountShake()
      toast('请输入金额', 'error')
      return
    }
    if (!categoryId) {
      toast('请选择分类', 'error')
      return
    }
    let finalAmortize = 1
    if (showAmortize) {
      if (customAmortize) {
        const parsed = parseInt(amortizeInput, 10)
        if (!Number.isFinite(parsed) || parsed < 2 || parsed > 36) {
          toast('分摊期数需在 2–36 期之间', 'error')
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
      const finalScope: TxScope = txType === 'side_cost' ? 'personal' : scope

      if (editingTx) {
        if (selectedBlob) {
          const up = await api.uploadImage(selectedBlob)
          imagePath = up.filename
        }
        await api.updateTransaction(editingTx.id, {
          type: txType,
          amountCents: cents,
          categoryId,
          scope: finalScope,
          occurredOn,
          note: note.trim(),
          imagePath,
          amortizeMonths: finalAmortize,
        })
        toast('已更新')
        bumpDataVersion()
        closeSheet()
        return
      }

      if (!isOnline) {
        if (user) {
          await queueOfflineTx({
            clientId,
            userId: user.id,
            type: txType,
            amountCents: cents,
            categoryId,
            scope: finalScope,
            occurredOn,
            note: note.trim(),
            amortizeMonths: finalAmortize,
            imageBlob: selectedBlob || undefined,
            createdAt: new Date().toISOString(),
          })
          toast('已离线暂存')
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
          scope: finalScope,
          occurredOn,
          note: note.trim(),
          imagePath,
          amortizeMonths: finalAmortize,
        })
        toast(
          txType === 'expense'
            ? finalAmortize > 1
              ? `已记支出 · 分摊 ${finalAmortize} 期`
              : '已记支出'
            : txType === 'side_cost'
              ? '已记兼职成本'
              : '已记收入',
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
            scope: finalScope,
            occurredOn,
            note: note.trim(),
            amortizeMonths: finalAmortize,
            imageBlob: selectedBlob || undefined,
            createdAt: new Date().toISOString(),
          })
          toast('网络异常，已转入离线暂存')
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
    triggerAmountShake,
    categoryId,
    txType,
    showAmortize,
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

  // Desktop physical keyboard support while sheet is open and no input is focused
  useEffect(() => {
    if (!sheetOpen || datePickerOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const activeTag = document.activeElement?.tagName
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return

      if (isAmortizeKeypadActive) {
        if (/^[0-9]$/.test(e.key)) {
          e.preventDefault()
          handleAmortizeKey(e.key)
          return
        }
        if (e.key === 'Backspace') {
          e.preventDefault()
          handleAmortizeKey('backspace')
          return
        }
        if (e.key === 'Delete') {
          e.preventDefault()
          handleAmortizeKey('clear')
          return
        }
        if (e.key === 'Enter') {
          e.preventDefault()
          confirmAmortizeEdit()
        }
        return
      }

      if (/^[0-9.+-]$/.test(e.key) || e.key === '*' || e.key === '/') {
        e.preventDefault()
        setAmountError(false)
        setAmountExpr((prev) => applyKeypadKey(prev, e.key))
        return
      }
      if (e.key === 'Backspace') {
        e.preventDefault()
        setAmountError(false)
        setAmountExpr((prev) => applyKeypadKey(prev, 'backspace'))
        return
      }
      if (e.key === 'Delete') {
        e.preventDefault()
        setAmountError(false)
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
  }, [sheetOpen, datePickerOpen, isAmortizeKeypadActive, handleAmortizeKey, confirmAmortizeEdit, amountExpr, submitTransaction])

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
      message: '删除后不可恢复，预算与统计会同步更新。',
      confirmText: '删除',
      danger: true,
    })
    if (!ok) return
    setSubmitting(true)
    try {
      await api.deleteTransaction(editingTx.id)
      toast('已删除')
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
    setAmortizeEditing(false)
    setAmortizeReplacing(false)
    setAmortizeError(false)
  }

  const startAmortizeEdit = (nextVal?: string) => {
    noteInputRef.current?.blur()
    setNoteFocused(false)
    const target = nextVal !== undefined ? nextVal : amortizeInput
    if (nextVal !== undefined) {
      setAmortizeInput(nextVal)
    }
    setAmortizeEditing(true)
    setAmortizeReplacing(target.trim().length > 0)
    setAmortizeError(false)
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
          {/* Compact Top Bar */}
          <div className="tx-sheet-header">
            <div className="tx-sheet-header-left">
              <div className="segmented">
                <button
                  type="button"
                  id="sheet-type-expense"
                  className={`segmented-btn ${topTab === 'expense' ? 'active' : ''}`}
                  onClick={() => setTxType('expense')}
                >
                  支出
                </button>
                <button
                  type="button"
                  id="sheet-type-income"
                  className={`segmented-btn ${topTab === 'income' ? 'active' : ''}`}
                  onClick={() => {
                    if (txType === 'expense') setTxType('income')
                  }}
                >
                  收入
                </button>
              </div>

              {txType !== 'side_cost' && (
                <div className="segmented">
                  <button
                    type="button"
                    id="tx-scope-personal"
                    className={`segmented-btn ${scope === 'personal' ? 'active' : ''}`}
                    onClick={() => setScope('personal')}
                  >
                    <User size={13} weight={scope === 'personal' ? 'fill' : 'regular'} aria-hidden="true" /> 个人
                  </button>
                  <button
                    type="button"
                    id="tx-scope-shared"
                    className={`segmented-btn ${scope === 'shared' ? 'active' : ''}`}
                    onClick={() => setScope('shared')}
                  >
                    <Users size={13} weight={scope === 'shared' ? 'fill' : 'regular'} aria-hidden="true" /> 公共
                  </button>
                </div>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 }}>
              {editingTx && (
                <button
                  type="button"
                  id="tx-delete-btn"
                  className="icon-btn-touch"
                  disabled={submitting}
                  onClick={handleDelete}
                  aria-label="删除账单"
                  title="删除账单"
                >
                  <Trash size={18} style={{ color: 'var(--danger)' }} aria-hidden="true" />
                </button>
              )}
              <button type="button" className="icon-btn-touch" onClick={closeSheet} aria-label="关闭">
                <X size={19} weight="bold" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Scrollable Category Grid + Side Cost Sub-Panel + Amortization + Optional Photo */}
          <div className="tx-sheet-scroll">
            <div className="cat-grid">
              {filteredCategories.map((cat) => {
                const isSelected =
                  txType === 'side_cost' ? cat.id === 'inc_side' : categoryId === cat.id
                return (
                  <button
                    key={cat.id}
                    type="button"
                    id={`cat-opt-${cat.id}`}
                    className={`cat-tile ${isSelected ? 'selected' : ''}`}
                    aria-pressed={isSelected}
                    onClick={() => {
                      if (txType === 'side_cost') {
                        if (cat.id !== 'inc_side') {
                          setTxType('income')
                          setCategoryId(cat.id)
                        }
                      } else {
                        setCategoryId(cat.id)
                      }
                      if (!canAmortizeCategory(cat.id)) {
                        setAmortizeMonths(1)
                        setCustomAmortize(false)
                      }
                      if (noteFocused || amortizeEditing) restoreKeypad()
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
                      <CategoryIcon name={cat.icon} size={18} color={cat.color} />
                    </div>
                    <span className="cat-tile-label">{cat.name}</span>
                  </button>
                )
              })}
            </div>

            {isSideIncomeActive && sideCostCategories.length > 0 && (
              <div className="tx-side-cost-panel">
                <div className="tx-side-cost-head">
                  <span className="tx-amortize-label">兼职记账</span>
                  <div className="segmented">
                    <button
                      type="button"
                      id="tx-side-mode-income"
                      className={`segmented-btn ${txType === 'income' ? 'active' : ''}`}
                      onClick={() => {
                        setTxType('income')
                        setCategoryId('inc_side')
                        if (noteFocused || amortizeEditing) restoreKeypad()
                      }}
                    >
                      收款
                    </button>
                    <button
                      type="button"
                      id="tx-side-mode-cost"
                      className={`segmented-btn ${txType === 'side_cost' ? 'active' : ''}`}
                      onClick={() => {
                        const targetCat =
                          sideCostCategories.find((c) => c.id === sideCostCatId)?.id ||
                          sideCostCategories[0].id
                        setTxType('side_cost')
                        setScope('personal')
                        setCategoryId(targetCat)
                        setSideCostCatId(targetCat)
                        if (noteFocused || amortizeEditing) restoreKeypad()
                      }}
                    >
                      记成本
                    </button>
                  </div>
                </div>

                {txType === 'side_cost' && (
                  <div className="tx-side-cost-grid">
                    {sideCostCategories.map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        id={`cat-opt-${cat.id}`}
                        className={`cat-tile ${categoryId === cat.id ? 'selected' : ''}`}
                        aria-pressed={categoryId === cat.id}
                        onClick={() => {
                          setCategoryId(cat.id)
                          setSideCostCatId(cat.id)
                          if (noteFocused || amortizeEditing) restoreKeypad()
                        }}
                      >
                        <div
                          className="cat-badge"
                          style={{
                            width: 32,
                            height: 32,
                            borderRadius: 10,
                            backgroundColor: `${cat.color}20`,
                          }}
                        >
                          <CategoryIcon name={cat.icon} size={17} color={cat.color} />
                        </div>
                        <span className="cat-tile-label">{cat.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {showAmortize && (
              <div className="tx-amortize-bar">
                <div className="tx-amortize-head">
                  <span className="tx-amortize-label">预算分摊</span>
                  {resolvedAmortizeMonths > 1 && (
                    <span className="tx-amortize-preview num">
                      {evaluatedCents && evaluatedCents > 0
                        ? evaluatedCents % resolvedAmortizeMonths === 0
                          ? `每期 ${formatMoney(evaluatedCents / resolvedAmortizeMonths)} × ${resolvedAmortizeMonths} 期`
                          : `首期 ${formatMoney(Math.floor(evaluatedCents / resolvedAmortizeMonths) + (evaluatedCents % resolvedAmortizeMonths))}，余期 ${formatMoney(Math.floor(evaluatedCents / resolvedAmortizeMonths))}`
                        : '按月分摊预算，流水保留实付'}
                    </span>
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
                        if (noteFocused || amortizeEditing) restoreKeypad()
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
                      const nextVal = !customAmortize && amortizeMonths > 1 ? String(amortizeMonths) : amortizeInput || '3'
                      startAmortizeEdit(nextVal)
                    }}
                  >
                    自定义
                  </button>
                  {customAmortize && (
                    <span className="tx-amortize-custom-wrap">
                      <button
                        type="button"
                        id="tx-amortize-custom-input"
                        className={`input num num-field-trigger align-center tx-amortize-input ${isAmortizeKeypadActive ? 'is-active' : ''} ${amortizeError ? 'has-error' : ''}`}
                        aria-label="自定义分摊期数"
                        aria-pressed={isAmortizeKeypadActive}
                        onClick={() => startAmortizeEdit()}
                      >
                        <span className={`tx-amortize-input-val ${isAmortizeKeypadActive && amortizeReplacing ? 'is-replacing' : ''}`}>
                          {amortizeInput || '0'}
                        </span>
                        {isAmortizeKeypadActive && !amortizeReplacing && (
                          <span className="tx-amount-caret" aria-hidden="true" />
                        )}
                      </button>
                      <span>期</span>
                    </span>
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
                <span style={{ fontSize: 12.5, color: 'var(--text-secondary)', flex: 1 }}>已附照片</span>
                <button type="button" className="btn btn-sm btn-secondary" onClick={() => fileInputRef.current?.click()}>
                  更换
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={removePhoto}>
                  移除
                </button>
              </div>
            )}
          </div>

          {/* Docked Utility Strip & Built-in Calculator Keypad */}
          <div className="tx-sheet-dock">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={handleFileChange}
            />

            <div className={`tx-utility-bar ${amountError ? 'has-error' : ''}`}>
              <button
                type="button"
                id="tx-photo-btn"
                className={`tx-photo-trigger ${previewUrl ? 'has-photo' : ''}`}
                onClick={() => fileInputRef.current?.click()}
                aria-label="添加小票或照片"
                title="添加照片"
              >
                <Camera size={18} weight={previewUrl ? 'fill' : 'regular'} aria-hidden="true" />
              </button>

              <input
                ref={noteInputRef}
                id="tx-note-input"
                className="tx-note-inline"
                type="text"
                maxLength={120}
                placeholder="备注..."
                value={note}
                onChange={(e) => setNote(e.target.value)}
                onFocus={() => {
                  setNoteFocused(true)
                  setAmortizeEditing(false)
                  setAmortizeReplacing(false)
                  setAmortizeError(false)
                }}
                onBlur={() => setNoteFocused(false)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    restoreKeypad()
                  }
                }}
              />

              <div
                id="tx-amount-input"
                role="button"
                tabIndex={0}
                aria-label="金额输入显示区"
                className={`tx-amount-display ${txType === 'income' ? 'is-income' : txType === 'side_cost' ? 'is-side-cost' : ''} ${!noteFocused && !isAmortizeKeypadActive ? 'is-active' : ''}`}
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
                  {!noteFocused && !isAmortizeKeypadActive && <span className="tx-amount-caret" aria-hidden="true" />}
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
                  <Keyboard size={15} aria-hidden="true" /> 返回数字键盘
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={submitting}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void submitTransaction()}
                >
                  <Check size={15} weight="bold" aria-hidden="true" /> {submitting ? '保存中...' : submitLabel}
                </button>
              </div>
            ) : isAmortizeKeypadActive ? (
              <NumericKeypadGrid
                mode="integer"
                confirmLabel="完成"
                ariaLabel="分摊期数数字键盘"
                onKey={handleAmortizeKey}
                onConfirm={confirmAmortizeEdit}
              />
            ) : (
              <AmountKeypad
                value={amountExpr}
                dateISO={occurredOn}
                submitLabel={submitLabel}
                submitting={submitting}
                onChange={handleAmountChange}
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
