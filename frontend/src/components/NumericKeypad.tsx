import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Backspace } from '@phosphor-icons/react'
import { BottomPickerSheet } from './CustomPickers'

function triggerHaptic(pattern: number | number[] = 8) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern)
    }
  } catch {
    // ignore unsupported environments
  }
}

export type NumericKeypadMode = 'decimal' | 'integer'

export interface NumericKeyResult {
  value: string
  replacing: boolean
}

export interface NumericKeyOptions {
  mode: NumericKeypadMode
  maxIntegerDigits?: number
  maxDecimals?: number
}

function appendSingleDigit(
  current: string,
  digit: string,
  mode: NumericKeypadMode,
  maxIntegerDigits: number,
  maxDecimals: number,
): string {
  if (mode === 'decimal' && current.includes('.')) {
    const decimals = current.split('.')[1] ?? ''
    if (decimals.length >= maxDecimals) return current
    return current + digit
  }
  if (current === '0') {
    return digit
  }
  if (current.length >= maxIntegerDigits) return current
  return current + digit
}

export function applyNumericKey(
  current: string,
  key: string,
  replacing: boolean,
  options: NumericKeyOptions,
): NumericKeyResult {
  const { mode } = options
  const maxIntegerDigits = options.maxIntegerDigits ?? (mode === 'decimal' ? 8 : 4)
  const maxDecimals = options.maxDecimals ?? 2

  if (key === 'clear') {
    return { value: '', replacing: false }
  }

  if (key === 'backspace') {
    return { value: current.slice(0, -1), replacing: false }
  }

  if (key === '.') {
    if (mode !== 'decimal') return { value: current, replacing }
    if (replacing) return { value: '0.', replacing: false }
    if (current.includes('.')) return { value: current, replacing: false }
    if (!current) return { value: '0.', replacing: false }
    return { value: current + '.', replacing: false }
  }

  if (key === '00') {
    if (mode !== 'decimal') return { value: current, replacing }
    if (replacing) return { value: '0', replacing: false }
    const step1 = appendSingleDigit(current, '0', mode, maxIntegerDigits, maxDecimals)
    const step2 = appendSingleDigit(step1, '0', mode, maxIntegerDigits, maxDecimals)
    return { value: step2, replacing: false }
  }

  if (/^[0-9]$/.test(key)) {
    if (replacing) {
      return { value: key, replacing: false }
    }
    return {
      value: appendSingleDigit(current, key, mode, maxIntegerDigits, maxDecimals),
      replacing: false,
    }
  }

  return { value: current, replacing }
}

interface NumericKeypadGridProps {
  mode: NumericKeypadMode
  confirmLabel?: string
  ariaLabel?: string
  onKey: (key: string) => void
  onConfirm: () => void
}

export function NumericKeypadGrid({
  mode,
  confirmLabel = '确定',
  ariaLabel,
  onKey,
  onConfirm,
}: NumericKeypadGridProps) {
  const longPressTimerRef = useRef<number | null>(null)
  const didLongPressRef = useRef(false)

  const pressKey = (key: string) => {
    triggerHaptic(8)
    onKey(key)
  }

  const startBackspaceHold = () => {
    didLongPressRef.current = false
    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current)
    longPressTimerRef.current = window.setTimeout(() => {
      didLongPressRef.current = true
      triggerHaptic([10, 24, 10])
      onKey('clear')
    }, 420)
  }

  const cancelBackspaceHold = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = null
    }
  }

  useEffect(() => cancelBackspaceHold, [])

  const handleBackspaceClick = () => {
    if (didLongPressRef.current) {
      didLongPressRef.current = false
      return
    }
    pressKey('backspace')
  }

  const handleConfirmClick = () => {
    triggerHaptic(12)
    onConfirm()
  }

  return (
    <div
      className="calc-keypad calc-keypad-numeric"
      role="group"
      aria-label={ariaLabel || (mode === 'decimal' ? '金额数字键盘' : '整数数字键盘')}
    >
      {/* Row 1 */}
      <button type="button" className="calc-key num" onClick={() => pressKey('7')}>7</button>
      <button type="button" className="calc-key num" onClick={() => pressKey('8')}>8</button>
      <button type="button" className="calc-key num" onClick={() => pressKey('9')}>9</button>
      <button
        type="button"
        className="calc-key calc-key-op"
        aria-label="退格（长按清空）"
        title="点击退格，长按清空"
        onPointerDown={startBackspaceHold}
        onPointerUp={cancelBackspaceHold}
        onPointerLeave={cancelBackspaceHold}
        onPointerCancel={cancelBackspaceHold}
        onClick={handleBackspaceClick}
      >
        <Backspace size={20} weight="regular" aria-hidden="true" />
      </button>

      {/* Row 2 */}
      <button type="button" className="calc-key num" onClick={() => pressKey('4')}>4</button>
      <button type="button" className="calc-key num" onClick={() => pressKey('5')}>5</button>
      <button type="button" className="calc-key num" onClick={() => pressKey('6')}>6</button>
      <button
        type="button"
        className="calc-key calc-key-clear"
        aria-label="清空"
        onClick={() => pressKey('clear')}
      >
        清空
      </button>

      {/* Row 3 */}
      <button type="button" className="calc-key num" onClick={() => pressKey('1')}>1</button>
      <button type="button" className="calc-key num" onClick={() => pressKey('2')}>2</button>
      <button type="button" className="calc-key num" onClick={() => pressKey('3')}>3</button>
      <button
        type="button"
        className="calc-key calc-key-submit calc-key-confirm-tall"
        onClick={handleConfirmClick}
      >
        {confirmLabel}
      </button>

      {/* Row 4 */}
      {mode === 'decimal' ? (
        <>
          <button type="button" className="calc-key num" onClick={() => pressKey('.')}>.</button>
          <button type="button" className="calc-key num" onClick={() => pressKey('0')}>0</button>
          <button type="button" className="calc-key num calc-key-double-zero" onClick={() => pressKey('00')}>
            00
          </button>
        </>
      ) : (
        <button
          type="button"
          className="calc-key num calc-key-zero-wide"
          onClick={() => pressKey('0')}
        >
          0
        </button>
      )}
    </div>
  )
}

export interface NumericKeypadSheetProps {
  open: boolean
  title: string
  subtitle?: string
  mode: NumericKeypadMode
  value: string
  prefix?: string
  suffix?: string
  placeholder?: string
  min?: number
  max?: number
  allowEmpty?: boolean
  maxIntegerDigits?: number
  confirmLabel?: string
  onConfirm: (nextValue: string) => void
  onClose: () => void
}

export function NumericKeypadSheet({
  open,
  title,
  subtitle,
  mode,
  value,
  prefix,
  suffix,
  placeholder,
  min,
  max,
  allowEmpty = false,
  maxIntegerDigits,
  confirmLabel = '确定',
  onConfirm,
  onClose,
}: NumericKeypadSheetProps) {
  const [draft, setDraft] = useState('')
  const [replacing, setReplacing] = useState(false)
  const [errorText, setErrorText] = useState('')
  const [errorShake, setErrorShake] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const openerRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!open) return
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const trimmed = value.trim()
    setDraft(trimmed)
    setReplacing(trimmed.length > 0)
    setErrorText('')
    setErrorShake(false)
    requestAnimationFrame(() => {
      containerRef.current?.focus()
    })
    return () => {
      const opener = openerRef.current
      openerRef.current = null
      if (opener && opener.isConnected) {
        opener.focus()
      }
    }
  }, [open, value])

  const triggerError = useCallback((msg: string) => {
    setErrorText(msg)
    setErrorShake(false)
    requestAnimationFrame(() => setErrorShake(true))
  }, [])

  const handleKey = useCallback(
    (key: string) => {
      setErrorText('')
      setErrorShake(false)
      const res = applyNumericKey(draft, key, replacing, {
        mode,
        maxIntegerDigits,
      })
      setDraft(res.value)
      setReplacing(res.replacing)
    },
    [draft, replacing, mode, maxIntegerDigits],
  )

  const handleConfirm = useCallback(() => {
    const cleaned = draft.trim().replace(/\.$/, '')
    if (!cleaned) {
      if (allowEmpty) {
        onConfirm('')
        onClose()
        return
      }
      triggerError(prefix === '¥' ? '请输入有效金额' : '请输入有效数值')
      return
    }

    const num = mode === 'integer' ? parseInt(cleaned, 10) : parseFloat(cleaned)
    if (!Number.isFinite(num)) {
      triggerError('请输入有效数值')
      return
    }

    const unit = suffix || ''
    if (min !== undefined && num < min) {
      if (max !== undefined) {
        triggerError(`需在 ${min}–${max}${unit} 之间`)
      } else if (prefix === '¥' && min > 0) {
        triggerError('金额需大于 0')
      } else {
        triggerError(`不能小于 ${min}${unit}`)
      }
      return
    }
    if (max !== undefined && num > max) {
      if (min !== undefined) {
        triggerError(`需在 ${min}–${max}${unit} 之间`)
      } else {
        triggerError(`不能大于 ${max}${unit}`)
      }
      return
    }

    const normalized = mode === 'integer' ? String(num) : String(Math.round(num * 100) / 100)
    onConfirm(normalized)
    onClose()
  }, [draft, allowEmpty, mode, min, max, prefix, suffix, onConfirm, onClose, triggerError])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault()
        e.stopPropagation()
        handleKey(e.key)
        return
      }
      if (e.key === '.' && mode === 'decimal') {
        e.preventDefault()
        e.stopPropagation()
        handleKey('.')
        return
      }
      if (e.key === 'Backspace') {
        e.preventDefault()
        e.stopPropagation()
        handleKey('backspace')
        return
      }
      if (e.key === 'Delete') {
        e.preventDefault()
        e.stopPropagation()
        handleKey('clear')
        return
      }
      if (e.key === 'Enter') {
        e.preventDefault()
        e.stopPropagation()
        handleConfirm()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [open, mode, handleKey, handleConfirm])

  const displayPlaceholder = placeholder ?? (mode === 'decimal' ? '0.00' : '0')

  return (
    <BottomPickerSheet open={open} title={title} subtitle={subtitle} onClose={onClose}>
      <div
        ref={containerRef}
        tabIndex={-1}
        className="num-sheet-content"
      >
        <div
          className={`num-sheet-display ${errorShake ? 'has-error' : ''}`}
          aria-live="polite"
        >
          <div className="num-sheet-value-row num">
            {prefix && <span className="num-sheet-affix">{prefix}</span>}
            {draft ? (
              <span className={`num-sheet-value ${replacing ? 'is-replacing' : ''}`}>
                {draft}
              </span>
            ) : (
              <span className="num-sheet-placeholder">{displayPlaceholder}</span>
            )}
            {!replacing && <span className="tx-amount-caret" aria-hidden="true" />}
            {suffix && <span className="num-sheet-affix num-sheet-suffix">{suffix}</span>}
          </div>
        </div>

        {errorText && (
          <div className="num-sheet-error" role="alert">
            {errorText}
          </div>
        )}

        <NumericKeypadGrid
          mode={mode}
          confirmLabel={confirmLabel}
          onKey={handleKey}
          onConfirm={handleConfirm}
        />
      </div>
    </BottomPickerSheet>
  )
}

export interface NumericFieldTriggerProps {
  id?: string
  value: string
  placeholder?: string
  prefix?: string
  suffix?: string
  ariaLabel?: string
  className?: string
  style?: React.CSSProperties
  align?: 'left' | 'center' | 'right'
  active?: boolean
  onClick: () => void
}

export function NumericFieldTrigger({
  id,
  value,
  placeholder = '',
  prefix,
  suffix,
  ariaLabel,
  className = '',
  style,
  align = 'left',
  active = false,
  onClick,
}: NumericFieldTriggerProps) {
  const hasValue = value.trim().length > 0

  return (
    <button
      id={id}
      type="button"
      className={`input num num-field-trigger align-${align} ${active ? 'is-active' : ''} ${className}`.trim()}
      style={style}
      aria-label={ariaLabel}
      aria-haspopup="dialog"
      onClick={onClick}
    >
      {prefix && <span className="num-field-affix">{prefix}</span>}
      <span className={`num-field-val ${hasValue ? '' : 'is-placeholder'}`}>
        {hasValue ? value : placeholder}
      </span>
      {suffix && <span className="num-field-affix">{suffix}</span>}
    </button>
  )
}
