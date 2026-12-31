import type { RecurringFrequency, RecurringRule } from '../types'

const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

export interface RecurringPreset {
  id: string
  label: string
  frequency: RecurringFrequency
  interval: number
}

export const RECURRING_PRESETS: RecurringPreset[] = [
  { id: 'monthly', label: '每月', frequency: 'month', interval: 1 },
  { id: 'quarterly', label: '每季 (3个月)', frequency: 'month', interval: 3 },
  { id: 'semiannual', label: '每半年', frequency: 'month', interval: 6 },
  { id: 'yearly', label: '每年', frequency: 'year', interval: 1 },
  { id: 'weekly', label: '每周', frequency: 'week', interval: 1 },
]

export const FREQUENCY_UNITS: { value: RecurringFrequency; label: string; maxInterval: number }[] = [
  { value: 'day', label: '天', maxInterval: 365 },
  { value: 'week', label: '周', maxInterval: 52 },
  { value: 'month', label: '月', maxInterval: 60 },
  { value: 'year', label: '年', maxInterval: 10 },
]

export const ADVANCE_DAY_PRESETS = [0, 1, 3, 7]

function parseISODate(iso: string): { y: number; m: number; d: number } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return null
  }
  return { y, m, d }
}

function formatUTCDate(dt: Date): string {
  const y = dt.getUTCFullYear()
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const d = String(dt.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function daysInMonthUTC(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate()
}

export function addDaysISO(iso: string, deltaDays: number): string {
  const p = parseISODate(iso)
  if (!p) return iso
  const dt = new Date(Date.UTC(p.y, p.m - 1, p.d + deltaDays))
  return formatUTCDate(dt)
}

export function addMonthsISO(iso: string, deltaMonths: number, anchorDay?: number): string {
  const p = parseISODate(iso)
  if (!p) return iso
  const total = p.y * 12 + (p.m - 1) + deltaMonths
  const y = Math.floor(total / 12)
  const m = (total % 12) + 1
  const targetDay = anchorDay ?? p.d
  const d = Math.min(targetDay, daysInMonthUTC(y, m))
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

export function getWeekdayLabel(iso: string): string {
  const p = parseISODate(iso)
  if (!p) return ''
  const dt = new Date(Date.UTC(p.y, p.m - 1, p.d))
  return WEEKDAY_NAMES[dt.getUTCDay()] || ''
}

export function formatRecurringFrequencyLabel(
  rule: Pick<RecurringRule, 'frequency' | 'interval' | 'startDate' | 'dayOfMonth'>,
): string {
  const interval = Math.max(1, rule.interval || 1)
  const p = parseISODate(rule.startDate)
  const anchorDay = rule.dayOfMonth || p?.d || 1

  switch (rule.frequency) {
    case 'day':
      return interval === 1 ? '每天' : `每 ${interval} 天`
    case 'week': {
      const wd = getWeekdayLabel(rule.startDate)
      if (interval === 1) return wd ? `每${wd}` : '每周'
      return wd ? `每 ${interval} 周 · ${wd}` : `每 ${interval} 周`
    }
    case 'year': {
      const md = p ? `${p.m}月${p.d}日` : ''
      if (interval === 1) return md ? `每年 ${md}` : '每年'
      return md ? `每 ${interval} 年 · ${md}` : `每 ${interval} 年`
    }
    case 'month':
    default: {
      if (interval === 1) return `每月 ${anchorDay} 号`
      if (interval === 3) return `每季 (${anchorDay}号)`
      if (interval === 6) return `每半年 (${anchorDay}号)`
      return `每 ${interval} 个月 (${anchorDay}号)`
    }
  }
}

export interface PreviewOccurrence {
  dueDate: string
  remindDate: string
}

export function previewRecurringOccurrences(params: {
  frequency: RecurringFrequency
  interval: number
  startDate: string
  endDate: string
  advanceDays: number
  count?: number
}): PreviewOccurrence[] {
  const { frequency, startDate, endDate, count = 3 } = params
  const interval = Math.max(1, Math.floor(params.interval || 1))
  const advanceDays = Math.max(0, Math.min(30, Math.floor(params.advanceDays || 0)))
  const p = parseISODate(startDate)
  if (!p) return []

  const endParsed = endDate ? parseISODate(endDate) : null
  const endISO = endParsed ? endDate : ''
  if (endISO && endISO < startDate) return []

  const out: PreviewOccurrence[] = []
  for (let k = 0; k < count; k++) {
    let dueDate: string
    if (frequency === 'day') {
      dueDate = addDaysISO(startDate, k * interval)
    } else if (frequency === 'week') {
      dueDate = addDaysISO(startDate, k * interval * 7)
    } else if (frequency === 'year') {
      const y = p.y + k * interval
      const d = Math.min(p.d, daysInMonthUTC(y, p.m))
      dueDate = `${String(y).padStart(4, '0')}-${String(p.m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    } else {
      dueDate = addMonthsISO(startDate, k * interval, p.d)
    }
    if (endISO && dueDate > endISO) {
      break
    }
    out.push({
      dueDate,
      remindDate: advanceDays > 0 ? addDaysISO(dueDate, -advanceDays) : dueDate,
    })
  }
  return out
}
