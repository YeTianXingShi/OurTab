export function formatMoney(cents: number, showSign = false): string {
  const abs = Math.abs(cents) / 100
  const formatted = abs.toLocaleString('zh-CN', {
    minimumFractionDigits: abs % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })
  if (cents < 0) return `-¥${formatted}`
  if (showSign && cents > 0) return `+¥${formatted}`
  return `¥${formatted}`
}

export function formatMoneyExact(cents: number): string {
  const abs = Math.abs(cents) / 100
  const formatted = abs.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  return cents < 0 ? `-¥${formatted}` : `¥${formatted}`
}

export function formatShortMoney(cents: number): string {
  const yuan = Math.abs(cents) / 100
  if (yuan >= 10000) return `${(yuan / 10000).toFixed(1)}w`
  if (yuan >= 1000) return `${(yuan / 1000).toFixed(1)}k`
  return yuan % 1 === 0 ? String(yuan) : yuan.toFixed(1)
}

export function todayISO(): string {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function currentMonthISO(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export function formatDateHeading(iso: string): string {
  const today = todayISO()
  if (iso === today) return `今天 · ${iso.slice(5)}`
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  if (
    dt.getFullYear() === yesterday.getFullYear() &&
    dt.getMonth() === yesterday.getMonth() &&
    dt.getDate() === yesterday.getDate()
  ) {
    return `昨天 · ${iso.slice(5)}`
  }
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  return `${m}月${d}日 ${weekdays[dt.getDay()]}`
}

export function evaluateAmountExpression(expr: string): number | null {
  const cleaned = expr.replace(/\s+/g, '').replace(/×/g, '*').replace(/÷/g, '/')
  if (!cleaned) return null
  if (!/^[0-9.+*/-]+$/.test(cleaned)) return null
  // Safe simple arithmetic parser (+ and - and * and / without eval)
  try {
    const tokens = cleaned.match(/(\d+\.?\d*|\.\d+|[+\-*/])/g)
    if (!tokens || tokens.join('') !== cleaned) return null
    // First pass: * and /
    const stack: (number | string)[] = []
    let i = 0
    while (i < tokens.length) {
      const t = tokens[i]
      if (t === '*' || t === '/') {
        const prev = stack.pop()
        const next = Number(tokens[i + 1])
        if (typeof prev !== 'number' || Number.isNaN(next)) return null
        if (t === '/' && next === 0) return null
        stack.push(t === '*' ? prev * next : prev / next)
        i += 2
      } else if (t === '+' || t === '-') {
        stack.push(t)
        i += 1
      } else {
        const n = Number(t)
        if (Number.isNaN(n)) return null
        stack.push(n)
        i += 1
      }
    }
    // Second pass: + and -
    let result = typeof stack[0] === 'number' ? stack[0] : 0
    let j = typeof stack[0] === 'number' ? 1 : 0
    while (j < stack.length) {
      const op = stack[j]
      const val = stack[j + 1]
      if ((op === '+' || op === '-') && typeof val === 'number') {
        result = op === '+' ? result + val : result - val
        j += 2
      } else {
        return null
      }
    }
    if (!Number.isFinite(result) || result <= 0) return null
    return Math.round(result * 100)
  } catch {
    return null
  }
}

export function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}
