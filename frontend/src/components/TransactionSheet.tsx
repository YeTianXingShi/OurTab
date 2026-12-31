import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Camera, Check, Trash2, Users, User as UserIcon, X } from 'lucide-react'
import type { TxScope, TxType } from '../types'
import { useAuth } from '../context/AuthContext'
import { useApp } from '../context/AppContext'
import { api, NetworkOfflineError } from '../lib/api'
import { evaluateAmountExpression, formatMoney, generateUUID, todayISO } from '../lib/format'
import { compressImage } from '../lib/imageCompress'
import { CategoryIcon } from '../lib/icons'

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
  } = useApp()

  const [txType, setTxType] = useState<TxType>('expense')
  const [amountExpr, setAmountExpr] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [scope, setScope] = useState<TxScope>('personal')
  const [occurredOn, setOccurredOn] = useState(todayISO())
  const [note, setNote] = useState('')
  const [existingImagePath, setExistingImagePath] = useState('')
  const [selectedBlob, setSelectedBlob] = useState<Blob | null>(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const filteredCategories = useMemo(
    () => categories.filter((c) => c.type === txType && !c.isArchived),
    [categories, txType],
  )

  // Reset form when opening
  useEffect(() => {
    if (!sheetOpen) return
    if (editingTx) {
      setTxType(editingTx.type)
      setAmountExpr((editingTx.amountCents / 100).toString())
      setCategoryId(editingTx.categoryId)
      setScope(editingTx.scope)
      setOccurredOn(editingTx.occurredOn)
      setNote(editingTx.note || '')
      setExistingImagePath(editingTx.imagePath || '')
      setSelectedBlob(null)
      setPreviewUrl(editingTx.imagePath ? `/api/uploads/${editingTx.imagePath}` : '')
    } else {
      setTxType('expense')
      setAmountExpr('')
      setScope('personal')
      setOccurredOn(sheetDefaultDate || todayISO())
      setNote('')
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
    return () => {
      if (previewUrl && previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(previewUrl)
      }
    }
  }, [previewUrl])

  if (!sheetOpen) return null

  const evaluatedCents = evaluateAmountExpression(amountExpr)
  const hasMathOp = /[+\-*/×÷]/.test(amountExpr.trim().slice(1))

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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!evaluatedCents || evaluatedCents <= 0) {
      toast('请输入有效金额', 'error')
      return
    }
    if (!categoryId) {
      toast('请选择分类', 'error')
      return
    }
    setSubmitting(true)
    try {
      if (editingTx) {
        let imagePath = existingImagePath
        if (selectedBlob) {
          const up = await api.uploadImage(selectedBlob)
          imagePath = up.filename
        }
        await api.updateTransaction(editingTx.id, {
          type: txType,
          amountCents: evaluatedCents,
          categoryId,
          scope,
          occurredOn,
          note: note.trim(),
          imagePath,
        })
        toast('已更新账单')
        bumpDataVersion()
        closeSheet()
        return
      }

      const clientId = generateUUID()
      if (!isOnline) {
        await queueOfflineTx({
          clientId,
          userId: user!.id,
          type: txType,
          amountCents: evaluatedCents,
          categoryId,
          scope,
          occurredOn,
          note: note.trim(),
          imageBlob: selectedBlob || undefined,
          createdAt: new Date().toISOString(),
        })
        toast('已离线暂存，联网后将自动同步')
        closeSheet()
        return
      }

      try {
        let imagePath = ''
        if (selectedBlob) {
          const up = await api.uploadImage(selectedBlob)
          imagePath = up.filename
        }
        await api.createTransaction({
          clientId,
          type: txType,
          amountCents: evaluatedCents,
          categoryId,
          scope,
          occurredOn,
          note: note.trim(),
          imagePath,
        })
        toast(txType === 'expense' ? '已记一笔支出' : '已记一笔收入')
        bumpDataVersion()
        closeSheet()
      } catch (err) {
        if (err instanceof NetworkOfflineError) {
          await queueOfflineTx({
            clientId,
            userId: user!.id,
            type: txType,
            amountCents: evaluatedCents,
            categoryId,
            scope,
            occurredOn,
            note: note.trim(),
            imageBlob: selectedBlob || undefined,
            createdAt: new Date().toISOString(),
          })
          toast('网络异常，已暂存本地等待同步')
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
  }

  const handleDelete = async () => {
    if (!editingTx) return
    if (!window.confirm('确定删除这笔账单吗？')) return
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

  return (
    <div className="modal-backdrop" onClick={closeSheet}>
      <div className="sheet-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={editingTx ? '编辑账单' : '记一笔'}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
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

          <button type="button" className="btn-ghost" onClick={closeSheet} aria-label="关闭">
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Amount Input with simple arithmetic support */}
          <div
            style={{
              background: 'var(--bg)',
              border: '1px solid var(--border-strong)',
              borderRadius: 16,
              padding: '12px 16px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <span style={{ fontSize: 22, fontWeight: 700, color: txType === 'income' ? 'var(--income)' : 'var(--primary)' }}>
                ¥
              </span>
              <input
                id="tx-amount-input"
                type="text"
                inputMode="decimal"
                placeholder="0.00（支持 35+12 运算）"
                value={amountExpr}
                onChange={(e) => setAmountExpr(e.target.value)}
                autoFocus
                className="num"
                style={{
                  border: 'none',
                  background: 'none',
                  outline: 'none',
                  fontSize: 28,
                  fontWeight: 800,
                  width: '100%',
                  color: txType === 'income' ? 'var(--income)' : 'var(--text)',
                }}
              />
            </div>
            {hasMathOp && evaluatedCents && (
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 4 }}>
                计算结果：<strong className="num">{formatMoney(evaluatedCents)}</strong>
              </div>
            )}
          </div>

          {/* Personal vs Shared Tag */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <span className="field-label">这笔账是为了</span>
            <div className="segmented">
              <button
                type="button"
                id="tx-scope-personal"
                className={`segmented-btn ${scope === 'personal' ? 'active' : ''}`}
                onClick={() => setScope('personal')}
              >
                <UserIcon size={14} /> 个人
              </button>
              <button
                type="button"
                id="tx-scope-shared"
                className={`segmented-btn ${scope === 'shared' ? 'active' : ''}`}
                onClick={() => setScope('shared')}
              >
                <Users size={14} /> 公共
              </button>
            </div>
          </div>

          {/* Category Grid */}
          <div>
            <div className="field-label" style={{ marginBottom: 8 }}>
              {txType === 'expense' ? '支出分类' : '收入来源（固定三项）'}
            </div>
            <div className="cat-grid">
              {filteredCategories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  id={`cat-opt-${cat.id}`}
                  className={`cat-tile ${categoryId === cat.id ? 'selected' : ''}`}
                  onClick={() => setCategoryId(cat.id)}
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
          </div>

          {/* Date & Note */}
          <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr', gap: 10 }}>
            <div className="field">
              <label className="field-label" htmlFor="tx-date-input">日期</label>
              <input
                id="tx-date-input"
                className="input"
                type="date"
                value={occurredOn}
                onChange={(e) => setOccurredOn(e.target.value)}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="tx-note-input">备注</label>
              <input
                id="tx-note-input"
                className="input"
                type="text"
                maxLength={120}
                placeholder="写点小备注..."
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          </div>

          {/* Photo Attachment */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={handleFileChange}
            />
            {previewUrl ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <img
                  src={previewUrl}
                  alt="预览"
                  style={{ width: 56, height: 56, borderRadius: 12, objectFit: 'cover', border: '1px solid var(--border)' }}
                />
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn btn-sm btn-secondary" onClick={() => fileInputRef.current?.click()}>
                    换一张
                  </button>
                  <button type="button" className="btn btn-sm btn-ghost" onClick={removePhoto}>
                    移除
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                id="tx-photo-btn"
                className="btn btn-sm btn-secondary"
                onClick={() => fileInputRef.current?.click()}
              >
                <Camera size={15} /> 添加小票 / 生活照片
              </button>
            )}
          </div>

          {/* Submit & Delete */}
          <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
            {editingTx && (
              <button
                type="button"
                id="tx-delete-btn"
                className="btn btn-danger"
                disabled={submitting}
                onClick={handleDelete}
              >
                <Trash2 size={16} /> 删除
              </button>
            )}
            <button
              type="submit"
              id="tx-submit-btn"
              className="btn btn-primary btn-block"
              disabled={submitting}
            >
              <Check size={17} />
              {submitting ? '保存中...' : editingTx ? '保存修改' : isOnline ? '记一笔' : '离线暂存'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
