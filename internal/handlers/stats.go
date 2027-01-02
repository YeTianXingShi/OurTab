package handlers

import (
	"fmt"
	"math"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/YeTianXingShi/OurTab/internal/auth"
	"github.com/YeTianXingShi/OurTab/internal/models"
)

// HandleStats returns monthly or yearly statistics (living expense totals, net income totals,
// savings rate, expense category breakdown, 3-income breakdown with side-business net profit,
// side-business period/cumulative breakdown, and trend series).
// By design, it NEVER computes or compares "who spent more on shared expenses".
func (s *Server) HandleStats(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	q := r.URL.Query()

	period := strings.ToLower(strings.TrimSpace(q.Get("period")))
	if period != "year" {
		period = "month"
	}

	userIDs, viewScope, err := s.resolveViewUsers(myID, q.Get("view"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "解析统计视角失败")
		return
	}

	now := s.now()
	dateRef := strings.TrimSpace(q.Get("date"))
	var startDate, endDate string
	var trendLabels []string

	if period == "year" {
		year := now.Year()
		if len(dateRef) >= 4 {
			if parsed, err := time.Parse("2006", dateRef[:4]); err == nil {
				year = parsed.Year()
			}
		}
		dateRef = fmt.Sprintf("%04d", year)
		startDate = fmt.Sprintf("%04d-01-01", year)
		endDate = fmt.Sprintf("%04d-12-31", year)
		for m := 1; m <= 12; m++ {
			trendLabels = append(trendLabels, fmt.Sprintf("%04d-%02d", year, m))
		}
	} else {
		y, m := now.Year(), now.Month()
		if len(dateRef) >= 7 {
			if parsed, err := time.Parse("2006-01", dateRef[:7]); err == nil {
				y, m = parsed.Year(), parsed.Month()
			}
		}
		dateRef = fmt.Sprintf("%04d-%02d", y, int(m))
		maxDay := daysInMonth(y, m)
		startDate = fmt.Sprintf("%04d-%02d-01", y, int(m))
		endDate = fmt.Sprintf("%04d-%02d-%02d", y, int(m), maxDay)
		for d := 1; d <= maxDay; d++ {
			trendLabels = append(trendLabels, fmt.Sprintf("%04d-%02d-%02d", y, int(m), d))
		}
	}

	resp := models.StatsResponse{
		Period:           period,
		DateRef:          dateRef,
		ViewScope:        viewScope,
		StartDate:        startDate,
		EndDate:          endDate,
		ExpenseBreakdown: make([]models.CategoryBreakdown, 0),
		IncomeBreakdown:  make([]models.CategoryBreakdown, 0),
		Trends:           make([]models.TrendPoint, 0, len(trendLabels)),
	}

	if len(userIDs) == 0 {
		for _, lbl := range trendLabels {
			resp.Trends = append(resp.Trends, models.TrendPoint{Label: lbl})
		}
		writeJSON(w, http.StatusOK, resp)
		return
	}

	placeholders := make([]string, len(userIDs))
	userArgs := make([]any, 0, len(userIDs))
	for i, uid := range userIDs {
		placeholders[i] = "?"
		userArgs = append(userArgs, uid)
	}
	userClause := fmt.Sprintf("t.user_id IN (%s)", strings.Join(placeholders, ","))
	baseArgs := append(append([]any{}, userArgs...), startDate, endDate)

	// 1. Category Breakdown (expense, income, side_cost)
	rows, err := s.Store.DB.Query(fmt.Sprintf(`
		SELECT t.type, t.category_id, c.name, c.icon, c.color, SUM(t.amount_cents) AS total_cents, COUNT(*) AS cnt
		FROM transactions t
		JOIN categories c ON c.id = t.category_id
		WHERE %s AND t.occurred_on >= ? AND t.occurred_on <= ?
		GROUP BY t.type, t.category_id
		ORDER BY total_cents DESC
	`, userClause), baseArgs...)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "统计分类占比失败")
		return
	}
	defer rows.Close()

	sidePeriod := models.SideBusinessPeriodSummary{
		CostBreakdown: make([]models.CategoryBreakdown, 0),
	}
	var sideIncomeCat *models.CategoryBreakdown

	for rows.Next() {
		var txType string
		var b models.CategoryBreakdown
		if err := rows.Scan(&txType, &b.CategoryID, &b.CategoryName, &b.CategoryIcon, &b.CategoryColor, &b.AmountCents, &b.Count); err != nil {
			writeError(w, http.StatusInternalServerError, "读取分类统计失败")
			return
		}
		switch txType {
		case "expense":
			resp.TotalExpense += b.AmountCents
			resp.ExpenseBreakdown = append(resp.ExpenseBreakdown, b)
		case "income":
			if b.CategoryID == "inc_side" {
				sidePeriod.GrossIncomeCents += b.AmountCents
				sidePeriod.IncomeCount += b.Count
				cp := b
				sideIncomeCat = &cp
			} else {
				resp.TotalIncome += b.AmountCents
				resp.IncomeBreakdown = append(resp.IncomeBreakdown, b)
			}
		case "side_cost":
			sidePeriod.TotalCostCents += b.AmountCents
			sidePeriod.CostCount += b.Count
			sidePeriod.CostBreakdown = append(sidePeriod.CostBreakdown, b)
		}
	}
	if err := rows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, "遍历分类统计失败")
		return
	}

	sidePeriod.NetProfitCents = sidePeriod.GrossIncomeCents - sidePeriod.TotalCostCents
	if sidePeriod.TotalCostCents > 0 {
		for i := range sidePeriod.CostBreakdown {
			sidePeriod.CostBreakdown[i].Percent = math.Round(float64(sidePeriod.CostBreakdown[i].AmountCents)/float64(sidePeriod.TotalCostCents)*1000) / 10
		}
	}

	// Fold side-business net profit (can be negative) into inc_side in IncomeBreakdown & TotalIncome
	if sidePeriod.IncomeCount > 0 || sidePeriod.CostCount > 0 {
		if sideIncomeCat == nil {
			var cat models.CategoryBreakdown
			cat.CategoryID = "inc_side"
			cat.CategoryName = "兼职收入"
			cat.CategoryIcon = "sparkles"
			cat.CategoryColor = "#C8943E"
			_ = s.Store.DB.QueryRow(`SELECT name, icon, color FROM categories WHERE id = 'inc_side'`).Scan(
				&cat.CategoryName, &cat.CategoryIcon, &cat.CategoryColor,
			)
			sideIncomeCat = &cat
		}
		sideIncomeCat.AmountCents = sidePeriod.NetProfitCents
		sideIncomeCat.Count = sidePeriod.IncomeCount + sidePeriod.CostCount
		resp.TotalIncome += sidePeriod.NetProfitCents
		resp.IncomeBreakdown = append(resp.IncomeBreakdown, *sideIncomeCat)
		sort.SliceStable(resp.IncomeBreakdown, func(i, j int) bool {
			return resp.IncomeBreakdown[i].AmountCents > resp.IncomeBreakdown[j].AmountCents
		})
	}

	resp.NetSavings = resp.TotalIncome - resp.TotalExpense
	if resp.TotalIncome > 0 {
		resp.SavingsRate = math.Round(float64(resp.NetSavings)/float64(resp.TotalIncome)*1000) / 10
	}
	if resp.TotalExpense > 0 {
		for i := range resp.ExpenseBreakdown {
			resp.ExpenseBreakdown[i].Percent = math.Round(float64(resp.ExpenseBreakdown[i].AmountCents)/float64(resp.TotalExpense)*1000) / 10
		}
	}
	var positiveIncomeSum int64
	for _, item := range resp.IncomeBreakdown {
		if item.AmountCents > 0 {
			positiveIncomeSum += item.AmountCents
		}
	}
	if positiveIncomeSum > 0 {
		for i := range resp.IncomeBreakdown {
			if resp.IncomeBreakdown[i].AmountCents > 0 {
				resp.IncomeBreakdown[i].Percent = math.Round(float64(resp.IncomeBreakdown[i].AmountCents)/float64(positiveIncomeSum)*1000) / 10
			} else {
				resp.IncomeBreakdown[i].Percent = 0
			}
		}
	}

	// 2. All-time cumulative side-business summary for payback & total P&L tracking
	cumRows, err := s.Store.DB.Query(fmt.Sprintf(`
		SELECT t.type, t.category_id, c.name, c.icon, c.color, SUM(t.amount_cents) AS total_cents, COUNT(*) AS cnt
		FROM transactions t
		JOIN categories c ON c.id = t.category_id
		WHERE %s AND (t.type = 'side_cost' OR (t.type = 'income' AND t.category_id = 'inc_side'))
		GROUP BY t.type, t.category_id
		ORDER BY total_cents DESC
	`, userClause), userArgs...)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "统计兼职累计盈亏失败")
		return
	}
	defer cumRows.Close()

	sideCumulative := models.SideBusinessPeriodSummary{
		CostBreakdown: make([]models.CategoryBreakdown, 0),
	}
	for cumRows.Next() {
		var txType string
		var b models.CategoryBreakdown
		if err := cumRows.Scan(&txType, &b.CategoryID, &b.CategoryName, &b.CategoryIcon, &b.CategoryColor, &b.AmountCents, &b.Count); err != nil {
			writeError(w, http.StatusInternalServerError, "读取兼职累计统计失败")
			return
		}
		if txType == "income" {
			sideCumulative.GrossIncomeCents += b.AmountCents
			sideCumulative.IncomeCount += b.Count
		} else if txType == "side_cost" {
			sideCumulative.TotalCostCents += b.AmountCents
			sideCumulative.CostCount += b.Count
			sideCumulative.CostBreakdown = append(sideCumulative.CostBreakdown, b)
		}
	}
	if err := cumRows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, "遍历兼职累计统计失败")
		return
	}
	sideCumulative.NetProfitCents = sideCumulative.GrossIncomeCents - sideCumulative.TotalCostCents
	if sideCumulative.TotalCostCents > 0 {
		for i := range sideCumulative.CostBreakdown {
			sideCumulative.CostBreakdown[i].Percent = math.Round(float64(sideCumulative.CostBreakdown[i].AmountCents)/float64(sideCumulative.TotalCostCents)*1000) / 10
		}
	}
	hasSideData := sideCumulative.IncomeCount > 0 || sideCumulative.CostCount > 0
	resp.SideBusiness = &models.SideBusinessSummary{
		Period:     sidePeriod,
		Cumulative: sideCumulative,
		HasAnyData: hasSideData,
	}

	// 3. Trends (daily for month view, monthly for year view)
	bucketExpr := "t.occurred_on"
	if period == "year" {
		bucketExpr = "substr(t.occurred_on, 1, 7)"
	}
	trendRows, err := s.Store.DB.Query(fmt.Sprintf(`
		SELECT %s AS bucket,
		       COALESCE(SUM(CASE WHEN t.type = 'expense' THEN t.amount_cents ELSE 0 END), 0),
		       COALESCE(SUM(CASE WHEN t.type = 'income' THEN t.amount_cents ELSE 0 END), 0),
		       COALESCE(SUM(CASE WHEN t.type = 'side_cost' THEN t.amount_cents ELSE 0 END), 0)
		FROM transactions t
		WHERE %s AND t.occurred_on >= ? AND t.occurred_on <= ?
		GROUP BY bucket
	`, bucketExpr, userClause), baseArgs...)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "统计收支趋势失败")
		return
	}
	defer trendRows.Close()

	trendMap := make(map[string]models.TrendPoint)
	for trendRows.Next() {
		var pt models.TrendPoint
		if err := trendRows.Scan(&pt.Label, &pt.ExpenseCents, &pt.IncomeCents, &pt.SideCostCents); err != nil {
			writeError(w, http.StatusInternalServerError, "读取趋势数据失败")
			return
		}
		trendMap[pt.Label] = pt
	}
	if err := trendRows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, "遍历趋势数据失败")
		return
	}

	for _, lbl := range trendLabels {
		if pt, ok := trendMap[lbl]; ok {
			resp.Trends = append(resp.Trends, pt)
		} else {
			resp.Trends = append(resp.Trends, models.TrendPoint{Label: lbl})
		}
	}

	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) HandleCalendar(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	q := r.URL.Query()
	userIDs, viewScope, err := s.resolveViewUsers(myID, q.Get("view"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "解析日历视角失败")
		return
	}

	now := s.now()
	y, m := now.Year(), now.Month()
	if monthParam := strings.TrimSpace(q.Get("month")); len(monthParam) >= 7 {
		if parsed, err := time.Parse("2006-01", monthParam[:7]); err == nil {
			y, m = parsed.Year(), parsed.Month()
		}
	}
	ym := fmt.Sprintf("%04d-%02d", y, int(m))
	maxDay := daysInMonth(y, m)
	startDate := fmt.Sprintf("%04d-%02d-01", y, int(m))
	endDate := fmt.Sprintf("%04d-%02d-%02d", y, int(m), maxDay)

	days := make([]models.CalendarDaySummary, 0)
	if len(userIDs) == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"month": ym, "viewScope": viewScope, "days": days})
		return
	}

	placeholders := make([]string, len(userIDs))
	args := make([]any, 0, len(userIDs)+2)
	for i, uid := range userIDs {
		placeholders[i] = "?"
		args = append(args, uid)
	}
	args = append(args, startDate, endDate)

	rows, err := s.Store.DB.Query(fmt.Sprintf(`
		SELECT occurred_on,
		       COALESCE(SUM(CASE WHEN type = 'expense' THEN amount_cents ELSE 0 END), 0),
		       COALESCE(SUM(CASE WHEN type = 'income' THEN amount_cents ELSE 0 END), 0),
		       COALESCE(SUM(CASE WHEN type = 'side_cost' THEN amount_cents ELSE 0 END), 0),
		       COUNT(*)
		FROM transactions
		WHERE user_id IN (%s) AND occurred_on >= ? AND occurred_on <= ?
		GROUP BY occurred_on
		ORDER BY occurred_on ASC
	`, strings.Join(placeholders, ",")), args...)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取日历账单失败")
		return
	}
	defer rows.Close()

	for rows.Next() {
		var d models.CalendarDaySummary
		if err := rows.Scan(&d.Date, &d.ExpenseCents, &d.IncomeCents, &d.SideCostCents, &d.Count); err != nil {
			writeError(w, http.StatusInternalServerError, "解析日历数据失败")
			return
		}
		days = append(days, d)
	}
	if err := rows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, "遍历日历数据失败")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"month":     ym,
		"viewScope": viewScope,
		"days":      days,
	})
}
