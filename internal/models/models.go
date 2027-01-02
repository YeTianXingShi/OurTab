package models

type User struct {
	ID            string `json:"id"`
	Username      string `json:"username"`
	DisplayName   string `json:"displayName"`
	Avatar        string `json:"avatar"`
	CycleStartDay int    `json:"cycleStartDay"`
	CreatedAt     string `json:"createdAt"`
}

type Category struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Type       string `json:"type"` // "expense" | "income" | "side_cost"
	Icon       string `json:"icon"`
	Color      string `json:"color"`
	SortOrder  int    `json:"sortOrder"`
	IsSystem   bool   `json:"isSystem"`
	IsArchived bool   `json:"isArchived"`
}

type Transaction struct {
	ID              string  `json:"id"`
	ClientID        string  `json:"clientId,omitempty"`
	UserID          string  `json:"userId"`
	UserName        string  `json:"userName,omitempty"`
	UserAvatar      string  `json:"userAvatar,omitempty"`
	Type            string  `json:"type"` // "expense" | "income" | "side_cost"
	AmountCents     int64   `json:"amountCents"`
	CategoryID      string  `json:"categoryId"`
	CategoryName    string  `json:"categoryName,omitempty"`
	CategoryIcon    string  `json:"categoryIcon,omitempty"`
	CategoryColor   string  `json:"categoryColor,omitempty"`
	Scope           string  `json:"scope"` // "personal" | "shared"
	OccurredOn      string  `json:"occurredOn"` // YYYY-MM-DD
	Note            string  `json:"note"`
	ImagePath       string  `json:"imagePath"`
	RecurringRuleID *string `json:"recurringRuleId,omitempty"`
	AmortizeMonths  int     `json:"amortizeMonths"`
	CreatedAt       string  `json:"createdAt"`
	UpdatedAt       string  `json:"updatedAt"`
}

type CategoryBudgetItem struct {
	CategoryID    string `json:"categoryId"`
	CategoryName  string `json:"categoryName"`
	CategoryIcon  string `json:"categoryIcon"`
	CategoryColor string `json:"categoryColor"`
	BudgetCents   int64  `json:"budgetCents"`
	SpentCents    int64  `json:"spentCents"`
	RemainCents   int64  `json:"remainCents"`
}

type AmortizedBudgetItem struct {
	Transaction       Transaction `json:"transaction"`
	PeriodIndex       int         `json:"periodIndex"`      // 1..AmortizeMonths
	AmortizeMonths    int         `json:"amortizeMonths"`   // >= 2
	PeriodAmountCents int64       `json:"periodAmountCents"`
}

type BudgetSummary struct {
	ViewScope           string                `json:"viewScope"` // "mine" | "partner" | "both"
	CycleStart          string                `json:"cycleStart"`
	CycleEnd            string                `json:"cycleEnd"`
	CycleStartDay       int                   `json:"cycleStartDay"`
	DaysTotal           int                   `json:"daysTotal"`
	DaysLeft            int                   `json:"daysLeft"`
	TotalBudgetCents    int64                 `json:"totalBudgetCents"`
	TotalSpentCents     int64                 `json:"totalSpentCents"`
	AmortizedSpentCents int64                 `json:"amortizedSpentCents"`
	TotalIncomeCents    int64                 `json:"totalIncomeCents"`
	RemainingCents      int64                 `json:"remainingCents"`
	DailyAvailableCents int64                 `json:"dailyAvailableCents"`
	CategoryBudgets     []CategoryBudgetItem  `json:"categoryBudgets"`
	AmortizedItems      []AmortizedBudgetItem `json:"amortizedItems"`
}

type BudgetHistoryItem struct {
	CycleStart            string               `json:"cycleStart"`
	CycleEnd              string               `json:"cycleEnd"`
	CycleStartDay         int                  `json:"cycleStartDay"`
	HasBudget             bool                 `json:"hasBudget"`
	TotalBudgetCents      int64                `json:"totalBudgetCents"`
	TotalSpentCents       int64                `json:"totalSpentCents"`
	RemainingCents        int64                `json:"remainingCents"` // >0 surplus, <0 overspend, 0 when !HasBudget
	UsagePercent          float64              `json:"usagePercent"`
	IsOverBudget          bool                 `json:"isOverBudget"`
	IsEstimated           bool                 `json:"isEstimated"`
	DifferentCycles       bool                 `json:"differentCycles,omitempty"`
	CategoryBudgets       []CategoryBudgetItem `json:"categoryBudgets"`
	UnallocatedSpentCents int64                `json:"unallocatedSpentCents"`
}

type BudgetHistoryResponse struct {
	ViewScope                string              `json:"viewScope"` // "mine" | "partner" | "both"
	Months                   int                 `json:"months"`
	BudgetedCycles           int                 `json:"budgetedCycles"`
	WithinBudgetCycles       int                 `json:"withinBudgetCycles"`
	OverBudgetCycles         int                 `json:"overBudgetCycles"`
	CumulativeBudgetCents    int64               `json:"cumulativeBudgetCents"`
	CumulativeSpentCents     int64               `json:"cumulativeSpentCents"`
	CumulativeRemainingCents int64               `json:"cumulativeRemainingCents"`
	Cycles                   []BudgetHistoryItem `json:"cycles"`
}

type RecurringRule struct {
	ID             string `json:"id"`
	UserID         string `json:"userId"`
	Title          string `json:"title"`
	Type           string `json:"type"` // "expense" | "income"
	AmountCents    int64  `json:"amountCents"`
	CategoryID     string `json:"categoryId"`
	CategoryName   string `json:"categoryName,omitempty"`
	CategoryIcon   string `json:"categoryIcon,omitempty"`
	CategoryColor  string `json:"categoryColor,omitempty"`
	Scope          string `json:"scope"`          // "personal" | "shared"
	Frequency      string `json:"frequency"`      // "day" | "week" | "month" | "year"
	Interval       int    `json:"interval"`       // >= 1
	StartDate      string `json:"startDate"`      // YYYY-MM-DD
	EndDate        string `json:"endDate"`        // "" or YYYY-MM-DD
	AdvanceDays    int    `json:"advanceDays"`    // 0..30
	AmortizeMonths int    `json:"amortizeMonths"` // 1..36 (1 = no amortization)
	DayOfMonth     int    `json:"dayOfMonth"`     // anchor day of month (1..31)
	Note           string `json:"note"`
	Active         bool   `json:"active"`
	NextDueDate    string `json:"nextDueDate,omitempty"` // YYYY-MM-DD, empty if ended
	Ended          bool   `json:"ended"`
	CreatedAt      string `json:"createdAt"`
}

type PendingRecurringItem struct {
	Rule          RecurringRule `json:"rule"`
	PeriodYM      string        `json:"periodYm"`      // YYYY-MM (backward-compatible month prefix)
	DueDate       string        `json:"dueDate"`       // YYYY-MM-DD (unique occurrence key)
	EffectiveDate string        `json:"effectiveDate"` // YYYY-MM-DD (alias of DueDate)
	Status        string        `json:"status"`        // "upcoming" | "due" | "overdue"
	DaysUntilDue  int           `json:"daysUntilDue"`  // >0 upcoming, 0 due today, <0 overdue
}

type CategoryBreakdown struct {
	CategoryID    string  `json:"categoryId"`
	CategoryName  string  `json:"categoryName"`
	CategoryIcon  string  `json:"categoryIcon"`
	CategoryColor string  `json:"categoryColor"`
	AmountCents   int64   `json:"amountCents"`
	Count         int     `json:"count"`
	Percent       float64 `json:"percent"`
}

type TrendPoint struct {
	Label         string `json:"label"` // "2026-12" or "2026-12-01"
	ExpenseCents  int64  `json:"expenseCents"`
	IncomeCents   int64  `json:"incomeCents"`
	SideCostCents int64  `json:"sideCostCents,omitempty"`
}

type SideBusinessPeriodSummary struct {
	GrossIncomeCents int64               `json:"grossIncomeCents"`
	TotalCostCents   int64               `json:"totalCostCents"`
	NetProfitCents   int64               `json:"netProfitCents"`
	IncomeCount      int                 `json:"incomeCount"`
	CostCount        int                 `json:"costCount"`
	CostBreakdown    []CategoryBreakdown `json:"costBreakdown"`
}

type SideBusinessSummary struct {
	Period     SideBusinessPeriodSummary `json:"period"`
	Cumulative SideBusinessPeriodSummary `json:"cumulative"`
	HasAnyData bool                      `json:"hasAnyData"`
}

type StatsResponse struct {
	Period           string               `json:"period"`  // "month" | "year"
	DateRef          string               `json:"dateRef"` // "2026-12" or "2026"
	ViewScope        string               `json:"viewScope"`
	StartDate        string               `json:"startDate"`
	EndDate          string               `json:"endDate"`
	TotalExpense     int64                `json:"totalExpense"`
	TotalIncome      int64                `json:"totalIncome"`
	NetSavings       int64                `json:"netSavings"`
	SavingsRate      float64              `json:"savingsRate"`
	ExpenseBreakdown []CategoryBreakdown  `json:"expenseBreakdown"`
	IncomeBreakdown  []CategoryBreakdown  `json:"incomeBreakdown"`
	SideBusiness     *SideBusinessSummary `json:"sideBusiness,omitempty"`
	Trends           []TrendPoint         `json:"trends"`
}

type CalendarDaySummary struct {
	Date          string `json:"date"` // YYYY-MM-DD
	ExpenseCents  int64  `json:"expenseCents"`
	IncomeCents   int64  `json:"incomeCents"`
	SideCostCents int64  `json:"sideCostCents"`
	Count         int    `json:"count"`
}
