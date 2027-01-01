import { useEffect, useRef } from 'react'
import { Backspace, CalendarBlank } from '@phosphor-icons/react'
import { evaluateAmountExpression } from '../lib/format'
import { formatShortDateLabel } from './CustomPickers'

function triggerHaptic(pattern: number | number[] = 8) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern)
    }
  } catch {
    // ignore unsupported environments
  }
}

export function centsToPlainYuan(cents: number): string {
  const yuan = cents / 100
  if (Number.isInteger(yuan)) return String(yuan)
  return yuan.toFixed(2).replace(/0$/, '')
}

export function hasPendingOperator(expr: string): boolean {
  const trimmed = expr.trim()
  if (!trimmed) return false
  return /[+\-*/×÷]/.test(trimmed.slice(1))
}

export function evaluateExprToString(expr: string): string | null {
  const trimmed = expr.trim().replace(/[+\-*/×÷]+$/, '')
  if (!trimmed) return null
  const cents = evaluateAmountExpression(trimmed)
  if (!cents || cents <= 0) return null
  return centsToPlainYuan(cents)
}

export function applyKeypadKey(current: string, key: string): string {
  if (key === 'clear') return ''
  if (key === 'backspace') return current.slice(0, -1)

  if (key === '=') {
    const resolved = evaluateExprToString(current)
    return resolved ?? current
  }

  if (key === '+' || key === '-' || key === '*' || key === '/') {
    if (!current) return ''
    if (/[+\-*/×÷]$/.test(current)) {
      return current.slice(0, -1) + key
    }
    const base = current.endsWith('.') ? current.slice(0, -1) : current
    if (!base) return ''
    // Collapse intermediate calculation if valid so display stays compact
    if (hasPendingOperator(base)) {
      const resolved = evaluateExprToString(base)
      if (resolved) return resolved + key
    }
    return base + key
  }

  // Extract active trailing numeric token
  const parts = current.split(/[+\-*/×÷]/)
  const lastToken = parts[parts.length - 1] ?? ''

  if (key === '.') {
    if (lastToken.includes('.')) return current
    if (!lastToken) return current + '0.'
    return current + '.'
  }

  if (/^[0-9]$/.test(key)) {
    if (lastToken.includes('.')) {
      const decimals = lastToken.split('.')[1] ?? ''
      if (decimals.length >= 2) return current
    } else {
      if (lastToken.length >= 8) return current
      if (lastToken === '0') {
        return current.slice(0, -1) + key
      }
    }
    return current + key
  }

  return current
}

interface AmountKeypadProps {
  value: string
  dateISO: string
  submitLabel: string
  submitting?: boolean
  onChange: (next: string) => void
  onOpenDatePicker: () => void
  onSubmit: () => void
}

export function AmountKeypad({
  value,
  dateISO,
  submitLabel,
  submitting = false,
  onChange,
  onOpenDatePicker,
  onSubmit,
}: AmountKeypadProps) {
  const longPressTimerRef = useRef<number | null>(null)
  const didLongPressRef = useRef(false)

  const pendingOp = hasPendingOperator(value)
  const dateLabel = formatShortDateLabel(dateISO)
  const isNotToday = dateLabel !== '今天'

  const pressKey = (key: string) => {
    triggerHaptic(8)
    onChange(applyKeypadKey(value, key))
  }

  const handlePrimaryAction = () => {
    if (submitting) return
    if (pendingOp) {
      triggerHaptic(10)
      onChange(applyKeypadKey(value, '='))
    } else {
      triggerHaptic(12)
      onSubmit()
    }
  }

  const startBackspaceHold = () => {
    didLongPressRef.current = false
    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current)
    longPressTimerRef.current = window.setTimeout(() => {
      didLongPressRef.current = true
      triggerHaptic([10, 24, 10])
      onChange('')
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

  return (
    <div className="calc-keypad" role="group" aria-label="金额计算器键盘">
      {/* Row 1 */}
      <button type="button" className="calc-key num" onClick={() => pressKey('7')}>7</button>
      <button type="button" className="calc-key num" onClick={() => pressKey('8')}>8</button>
      <button type="button" className="calc-key num" onClick={() => pressKey('9')}>9</button>
      <button
        type="button"
        id="keypad-date-btn"
        className={`calc-key calc-key-date ${isNotToday ? 'has-custom-date' : ''}`}
        onClick={() => {
          triggerHaptic(8)
          onOpenDatePicker()
        }}
      >
        <CalendarBlank size={15} weight="bold" aria-hidden="true" />
        <span>{dateLabel}</span>
      </button>

      {/* Row 2 */}
      <button type="button" className="calc-key num" onClick={() => pressKey('4')}>4</button>
      <button type="button" className="calc-key num" onClick={() => pressKey('5')}>5</button>
      <button type="button" className="calc-key num" onClick={() => pressKey('6')}>6</button>
      <button type="button" className="calc-key calc-key-op" aria-label="加" onClick={() => pressKey('+')}>+</button>

      {/* Row 3 */}
      <button type="button" className="calc-key num" onClick={() => pressKey('1')}>1</button>
      <button type="button" className="calc-key num" onClick={() => pressKey('2')}>2</button>
      <button type="button" className="calc-key num" onClick={() => pressKey('3')}>3</button>
      <button type="button" className="calc-key calc-key-op" aria-label="减" onClick={() => pressKey('-')}>−</button>

      {/* Row 4 */}
      <button type="button" className="calc-key num" onClick={() => pressKey('.')}>.</button>
      <button type="button" className="calc-key num" onClick={() => pressKey('0')}>0</button>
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
      <button
        type="button"
        id="tx-submit-btn"
        className={`calc-key calc-key-submit ${pendingOp ? 'is-eval' : ''}`}
        disabled={submitting}
        onClick={handlePrimaryAction}
      >
        {submitting ? '保存中' : pendingOp ? '=' : submitLabel}
      </button>
    </div>
  )
}
