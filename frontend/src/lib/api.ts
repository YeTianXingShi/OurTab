import type {
  AuthStatus,
  BudgetHistoryResponse,
  BudgetSummary,
  CalendarDaySummary,
  Category,
  PendingRecurringItem,
  RecurringRule,
  RecurringTxType,
  StatsResponse,
  Transaction,
  TxFilterType,
  TxScope,
  TxType,
  UpdateStatus,
  User,
  ViewScope,
} from '../types'

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export class NetworkOfflineError extends Error {
  constructor() {
    super('当前处于离线状态')
  }
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException
    ? err.name === 'AbortError'
    : err instanceof Error && err.name === 'AbortError'
}

let unauthorizedHandler: (() => void) | null = null

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      credentials: 'same-origin',
      headers: {
        ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        ...(init?.headers || {}),
      },
      ...init,
    })
  } catch (err) {
    if (isAbortError(err)) {
      throw err
    }
    throw new NetworkOfflineError()
  }

  const text = await res.text()
  let data: Record<string, unknown> = {}
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      // ignore non-json
    }
  }
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/auth/') && unauthorizedHandler) {
      unauthorizedHandler()
    }
    const msg = typeof data.error === 'string' ? data.error : `请求失败 (${res.status})`
    throw new ApiError(msg, res.status)
  }
  return data as T
}

export const api = {
  // Auth
  authStatus: () => request<AuthStatus>('/api/auth/status', { cache: 'no-store' }),
  setup: (body: { username: string; displayName: string; password: string; avatar: string }) =>
    request<{ user: User; inviteCode: string }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  join: (body: { inviteCode: string; username: string; displayName: string; password: string; avatar: string }) =>
    request<{ user: User }>('/api/auth/join', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  login: (body: { username: string; password: string }) =>
    request<{ user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  me: () => request<{ user: User; partner: User | null; inviteCode: string }>('/api/me', { cache: 'no-store' }),
  updateProfile: (body: {
    displayName?: string
    avatar?: string
    cycleStartDay?: number
    oldPassword?: string
    newPassword?: string
  }) => request<{ user: User }>('/api/me', { method: 'PUT', body: JSON.stringify(body) }),
  regenerateInvite: () => request<{ inviteCode: string }>('/api/invite/regenerate', { method: 'POST' }),

  // Categories (system-locked presets)
  listCategories: () => request<{ categories: Category[] }>('/api/categories'),

  // Transactions
  listTransactions: (
    params: {
      view: ViewScope
      startDate?: string
      endDate?: string
      type?: TxFilterType | ''
      scope?: TxScope | ''
      categoryId?: string
      q?: string
      limit?: number
      offset?: number
    },
    signal?: AbortSignal,
  ) => {
    const sp = new URLSearchParams()
    sp.set('view', params.view)
    if (params.startDate) sp.set('startDate', params.startDate)
    if (params.endDate) sp.set('endDate', params.endDate)
    if (params.type) sp.set('type', params.type)
    if (params.scope) sp.set('scope', params.scope)
    if (params.categoryId) sp.set('categoryId', params.categoryId)
    if (params.q) sp.set('q', params.q)
    if (params.limit) sp.set('limit', String(params.limit))
    if (params.offset && params.offset > 0) sp.set('offset', String(params.offset))
    return request<{ transactions: Transaction[]; hasMore?: boolean; nextOffset?: number }>(
      `/api/transactions?${sp.toString()}`,
      { signal },
    )
  },
  createTransaction: (body: {
    clientId?: string
    type: TxType
    amountCents: number
    categoryId: string
    scope: TxScope
    occurredOn: string
    note: string
    imagePath: string
    amortizeMonths?: number
  }) =>
    request<{ transaction: Transaction; deduplicated?: boolean }>('/api/transactions', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateTransaction: (
    id: string,
    body: {
      type: TxType
      amountCents: number
      categoryId: string
      scope: TxScope
      occurredOn: string
      note: string
      imagePath: string
      amortizeMonths?: number
    },
  ) =>
    request<{ transaction: Transaction }>(`/api/transactions/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  deleteTransaction: (id: string) =>
    request<{ deleted: boolean }>(`/api/transactions/${id}`, { method: 'DELETE' }),
  uploadImage: async (blob: Blob) => {
    const fd = new FormData()
    fd.append('file', blob, 'photo.jpg')
    return request<{ filename: string; url: string }>('/api/uploads', {
      method: 'POST',
      body: fd,
    })
  },

  // Budgets
  getBudgetSummary: (view: ViewScope, date?: string, signal?: AbortSignal) => {
    const sp = new URLSearchParams({ view })
    if (date) sp.set('date', date)
    return request<BudgetSummary>(`/api/budgets/summary?${sp.toString()}`, { signal })
  },
  getBudgetHistory: (view: ViewScope, months: 6 | 12 = 6, signal?: AbortSignal) => {
    const sp = new URLSearchParams({ view, months: String(months) })
    return request<BudgetHistoryResponse>(`/api/budgets/history?${sp.toString()}`, { signal })
  },
  saveBudgets: (body: {
    totalBudgetCents: number
    cycleStartDay: number
    categoryBudgets: { categoryId: string; budgetCents: number }[]
  }) => request<BudgetSummary>('/api/budgets', { method: 'PUT', body: JSON.stringify(body) }),

  // Recurring
  listRecurring: () => request<{ rules: RecurringRule[] }>('/api/recurring'),
  createRecurring: (body: {
    title: string
    type: RecurringTxType
    amountCents: number
    categoryId: string
    scope: TxScope
    frequency: 'day' | 'week' | 'month' | 'year'
    interval: number
    startDate: string
    endDate: string
    advanceDays: number
    amortizeMonths?: number
    note: string
    active?: boolean
  }) => request<{ id: string }>('/api/recurring', { method: 'POST', body: JSON.stringify(body) }),
  updateRecurring: (
    id: string,
    body: {
      title: string
      type: RecurringTxType
      amountCents: number
      categoryId: string
      scope: TxScope
      frequency: 'day' | 'week' | 'month' | 'year'
      interval: number
      startDate: string
      endDate: string
      advanceDays: number
      amortizeMonths?: number
      note: string
      active: boolean
    },
  ) => request<{ ok: boolean }>(`/api/recurring/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteRecurring: (id: string) =>
    request<{ deleted: boolean }>(`/api/recurring/${id}`, { method: 'DELETE' }),
  listPendingRecurring: (signal?: AbortSignal) =>
    request<{ pending: PendingRecurringItem[] }>('/api/recurring/pending', { signal }),
  confirmRecurring: (
    id: string,
    body: {
      dueDate: string
      periodYm?: string
      amountCents?: number
      occurredOn?: string
      note?: string
      scope?: TxScope
      amortizeMonths?: number
    },
  ) =>
    request<{ transaction: Transaction }>(`/api/recurring/${id}/confirm`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  skipRecurring: (id: string, dueDate: string, periodYm?: string) =>
    request<{ skipped: boolean }>(`/api/recurring/${id}/skip`, {
      method: 'POST',
      body: JSON.stringify({ dueDate, periodYm }),
    }),

  // Stats & Calendar
  getStats: (params: { view: ViewScope; period: 'month' | 'year'; date?: string }, signal?: AbortSignal) => {
    const sp = new URLSearchParams({ view: params.view, period: params.period })
    if (params.date) sp.set('date', params.date)
    return request<StatsResponse>(`/api/stats?${sp.toString()}`, { signal })
  },
  getCalendar: (view: ViewScope, month: string, signal?: AbortSignal) => {
    const sp = new URLSearchParams({ view, month })
    return request<{ month: string; viewScope: ViewScope; days: CalendarDaySummary[] }>(
      `/api/calendar?${sp.toString()}`,
      { signal },
    )
  },

  // System update, health & client error reporting
  health: () => request<{ status: string; version: string }>('/api/health', { cache: 'no-store' }),
  checkUpdate: (force = false) =>
    request<UpdateStatus>(`/api/system/update/check${force ? '?force=1' : ''}`, { cache: 'no-store' }),
  applyUpdate: () =>
    request<{ updating: boolean; targetVersion: string }>('/api/system/update/apply', {
      method: 'POST',
    }),
  reportClientError: (body: {
    kind: string
    message: string
    stack: string
    url: string
    userAgent: string
    context: string
  }) =>
    request<{ ok?: boolean }>('/api/client-errors', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
}
