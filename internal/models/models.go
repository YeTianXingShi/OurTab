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
	Type       string `json:"type"` // "expense" | "income"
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
	Type            string  `json:"type"` // "expense" | "income"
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

type BudgetSummary struct {
	ViewScope           string               `json:"viewScope"` // "mine" | "partner" | "both"
	CycleStart          string               `json:"cycleStart"`
	CycleEnd            string               `json:"cycleEnd"`
	CycleStartDay       int                  `json:"cycleStartDay"`
	DaysTotal           int                  `json:"daysTotal"`
	DaysLeft            int                  `json:"daysLeft"`
	TotalBudgetCents    int64                `json:"totalBudgetCents"`
	TotalSpentCents     int64                `json:"totalSpentCents"`
	TotalIncomeCents    int64                `json:"totalIncomeCents"`
	RemainingCents      int64                `json:"remainingCents"`
	DailyAvailableCents int64                `json:"dailyAvailableCents"`
	CategoryBudgets     []CategoryBudgetItem `json:"categoryBudgets"`
}

type RecurringRule struct {
	ID            string `json:"id"`
	UserID        string `json:"userId"`
	Title         string `json:"title"`
	Type          string `json:"type"` // "expense" | "income"
	AmountCents   int64  `json:"amountCents"`
	CategoryID    string `json:"categoryId"`
	CategoryName  string `json:"categoryName,omitempty"`
	CategoryIcon  string `json:"categoryIcon,omitempty"`
	CategoryColor string `json:"categoryColor,omitempty"`
	Scope         string `json:"scope"` // "personal" | "shared"
	DayOfMonth    int    `json:"dayOfMonth"`
	Note          string `json:"note"`
	Active        bool   `json:"active"`
	CreatedAt     string `json:"createdAt"`
}

type PendingRecurringItem struct {
	Rule          RecurringRule `json:"rule"`
	PeriodYM      string        `json:"periodYm"`
	EffectiveDate string        `json:"effectiveDate"`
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
	Label        string `json:"label"` // "2026-12" or "12-01"
	ExpenseCents int64  `json:"expenseCents"`
	IncomeCents  int64  `json:"incomeCents"`
}

type StatsResponse struct {
	Period           string              `json:"period"` // "month" | "year"
	DateRef          string              `json:"dateRef"` // "2026-12" or "2026"
	ViewScope        string              `json:"viewScope"`
	StartDate        string              `json:"startDate"`
	EndDate          string              `json:"endDate"`
	TotalExpense     int64               `json:"totalExpense"`
	TotalIncome      int64               `json:"totalIncome"`
	NetSavings       int64               `json:"netSavings"`
	SavingsRate      float64             `json:"savingsRate"`
	ExpenseBreakdown []CategoryBreakdown `json:"expenseBreakdown"`
	IncomeBreakdown  []CategoryBreakdown `json:"incomeBreakdown"`
	Trends           []TrendPoint        `json:"trends"`
}

type CalendarDaySummary struct {
	Date         string `json:"date"` // YYYY-MM-DD
	ExpenseCents int64  `json:"expenseCents"`
	IncomeCents  int64  `json:"incomeCents"`
	Count        int    `json:"count"`
}
