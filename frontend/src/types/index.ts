export type ViewScope = 'mine' | 'partner' | 'both'
export type TxType = 'expense' | 'income' | 'side_cost'
export type RecurringTxType = 'expense' | 'income'
export type TxFilterType = TxType | 'side_business'
export type TxScope = 'personal' | 'shared'
export type NavTab = 'home' | 'calendar' | 'stats' | 'budget' | 'settings'

export interface User {
  id: string
  username: string
  displayName: string
  avatar: string
  cycleStartDay: number
  createdAt: string
}

export interface AuthStatus {
  userCount: number
  initialized: boolean
  registrationOpen: boolean
}

export interface Category {
  id: string
  name: string
  type: TxType
  icon: string
  color: string
  sortOrder: number
  isSystem: boolean
  isArchived: boolean
}

export interface Transaction {
  id: string
  clientId?: string
  userId: string
  userName?: string
  userAvatar?: string
  type: TxType
  amountCents: number
  categoryId: string
  categoryName?: string
  categoryIcon?: string
  categoryColor?: string
  scope: TxScope
  occurredOn: string // YYYY-MM-DD
  note: string
  imagePath: string
  recurringRuleId?: string | null
  amortizeMonths?: number
  createdAt: string
  updatedAt: string
  // Client-only optimistic flag for offline queue items
  pendingSync?: boolean
  localImageUrl?: string
}

export interface CategoryBudgetItem {
  categoryId: string
  categoryName: string
  categoryIcon: string
  categoryColor: string
  budgetCents: number
  spentCents: number
  remainCents: number
}

export interface AmortizedBudgetItem {
  transaction: Transaction
  periodIndex: number
  amortizeMonths: number
  periodAmountCents: number
}

export interface BudgetSummary {
  viewScope: ViewScope
  cycleStart: string
  cycleEnd: string
  cycleStartDay: number
  daysTotal: number
  daysLeft: number
  totalBudgetCents: number
  totalSpentCents: number
  amortizedSpentCents: number
  totalIncomeCents: number
  remainingCents: number
  dailyAvailableCents: number
  categoryBudgets: CategoryBudgetItem[]
  amortizedItems: AmortizedBudgetItem[]
}

export interface BudgetHistoryItem {
  cycleStart: string
  cycleEnd: string
  cycleStartDay: number
  hasBudget: boolean
  totalBudgetCents: number
  totalSpentCents: number
  remainingCents: number
  usagePercent: number
  isOverBudget: boolean
  isEstimated: boolean
  differentCycles?: boolean
  categoryBudgets: CategoryBudgetItem[]
  unallocatedSpentCents: number
}

export interface BudgetHistoryResponse {
  viewScope: ViewScope
  months: number
  budgetedCycles: number
  withinBudgetCycles: number
  overBudgetCycles: number
  cumulativeBudgetCents: number
  cumulativeSpentCents: number
  cumulativeRemainingCents: number
  cycles: BudgetHistoryItem[]
}

export type RecurringFrequency = 'day' | 'week' | 'month' | 'year'
export type PendingRecurringStatus = 'upcoming' | 'due' | 'overdue'

export interface RecurringRule {
  id: string
  userId: string
  title: string
  type: RecurringTxType
  amountCents: number
  categoryId: string
  categoryName?: string
  categoryIcon?: string
  categoryColor?: string
  scope: TxScope
  frequency: RecurringFrequency
  interval: number
  startDate: string
  endDate: string
  advanceDays: number
  amortizeMonths?: number
  dayOfMonth: number
  note: string
  active: boolean
  nextDueDate?: string
  ended: boolean
  createdAt: string
}

export interface PendingRecurringItem {
  rule: RecurringRule
  periodYm: string
  dueDate: string
  effectiveDate: string
  status: PendingRecurringStatus
  daysUntilDue: number
}

export interface CategoryBreakdown {
  categoryId: string
  categoryName: string
  categoryIcon: string
  categoryColor: string
  amountCents: number
  count: number
  percent: number
}

export interface TrendPoint {
  label: string
  expenseCents: number
  incomeCents: number
  sideCostCents?: number
}

export interface SideBusinessPeriodSummary {
  grossIncomeCents: number
  totalCostCents: number
  netProfitCents: number
  incomeCount: number
  costCount: number
  costBreakdown: CategoryBreakdown[]
}

export interface SideBusinessSummary {
  period: SideBusinessPeriodSummary
  cumulative: SideBusinessPeriodSummary
  hasAnyData: boolean
}

export interface StatsResponse {
  period: 'month' | 'year'
  dateRef: string
  viewScope: ViewScope
  startDate: string
  endDate: string
  totalExpense: number
  totalIncome: number
  netSavings: number
  savingsRate: number
  expenseBreakdown: CategoryBreakdown[]
  incomeBreakdown: CategoryBreakdown[]
  sideBusiness?: SideBusinessSummary
  trends: TrendPoint[]
}

export interface CalendarDaySummary {
  date: string
  expenseCents: number
  incomeCents: number
  sideCostCents: number
  count: number
}

export interface UpdateStatus {
  currentVersion: string
  currentCommit: string
  buildTime: string
  arch: string
  latestVersion: string
  releaseName: string
  releaseNotes: string
  releaseUrl: string
  publishedAt: string
  checkedAt: string
  updateAvailable: boolean
  canApply: boolean
  hotUpdateReady: boolean
  updating: boolean
  message?: string
}

