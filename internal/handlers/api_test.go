package handlers_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/YeTianXingShi/OurTab/internal/auth"
	"github.com/YeTianXingShi/OurTab/internal/config"
	"github.com/YeTianXingShi/OurTab/internal/db"
	"github.com/YeTianXingShi/OurTab/internal/handlers"
	"github.com/YeTianXingShi/OurTab/internal/models"
)

type testEnv struct {
	srv     *handlers.Server
	handler http.Handler
	store   *db.Store
	cfg     *config.Config
}

func setupTestEnv(t *testing.T) (*testEnv, func()) {
	t.Helper()
	dir := t.TempDir()
	cfg := &config.Config{
		Port:         "0",
		DataDir:      dir,
		DBPath:       filepath.Join(dir, "test.db"),
		UploadsDir:   filepath.Join(dir, "uploads"),
		LogsDir:      filepath.Join(dir, "logs"),
		BinDir:       filepath.Join(dir, "bin"),
		CookieSecure: "false",
		TrustedProxy: "private",
		GitHubRepo:   "YeTianXingShi/OurTab",
	}
	store, err := db.Open(cfg.DBPath, cfg.UploadsDir)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	secret, err := store.EnsureJWTSecret("")
	if err != nil {
		store.Close()
		t.Fatalf("jwt secret: %v", err)
	}
	srv := &handlers.Server{
		Store:     store,
		Auth:      auth.NewManager(secret, cfg.CookieSecure),
		Cfg:       cfg,
		StartedAt: time.Now().Add(-5 * time.Second),
	}
	env := &testEnv{
		srv:     srv,
		handler: srv.Routes(nil),
		store:   store,
		cfg:     cfg,
	}
	return env, func() { store.Close() }
}

func doReq(t *testing.T, h http.Handler, method, path string, body any, cookies []*http.Cookie) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatal(err)
		}
	}
	req := httptest.NewRequest(method, path, &buf)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for _, c := range cookies {
		req.AddCookie(c)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func setupCouple(t *testing.T, h http.Handler) (aliceID string, aliceCookies []*http.Cookie, bobID string, bobCookies []*http.Cookie, inviteCode string) {
	t.Helper()
	rec := doReq(t, h, "POST", "/api/auth/setup", map[string]any{
		"username":    "alice",
		"displayName": "小桃",
		"password":    "password123",
		"avatar":      "🍑",
	}, nil)
	if rec.Code != http.StatusCreated {
		t.Fatalf("setup alice failed: %d %s", rec.Code, rec.Body.String())
	}
	aliceCookies = rec.Result().Cookies()
	var setupResp struct {
		InviteCode string      `json:"inviteCode"`
		User       models.User `json:"user"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &setupResp)
	aliceID = setupResp.User.ID
	inviteCode = setupResp.InviteCode

	rec = doReq(t, h, "POST", "/api/auth/join", map[string]any{
		"inviteCode":  inviteCode,
		"username":    "bob",
		"displayName": "小梨",
		"password":    "password456",
		"avatar":      "🍐",
	}, nil)
	if rec.Code != http.StatusCreated {
		t.Fatalf("join bob failed: %d %s", rec.Code, rec.Body.String())
	}
	bobCookies = rec.Result().Cookies()
	var joinResp struct {
		User models.User `json:"user"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &joinResp)
	bobID = joinResp.User.ID
	return
}

// TestCoupleCoreFlow verifies couple onboarding, 2-user limit, locked preset categories,
// idempotent transaction creation, partner read-only isolation, and anti-comparison stats.
func TestCoupleCoreFlow(t *testing.T) {
	env, cleanup := setupTestEnv(t)
	defer cleanup()

	_, aliceCookies, _, bobCookies, inviteCode := setupCouple(t, env.handler)

	// 1. Third user must be blocked
	rec := doReq(t, env.handler, "POST", "/api/auth/join", map[string]any{
		"inviteCode": inviteCode,
		"username":   "charlie",
		"password":   "password789",
	}, nil)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for 3rd user, got %d", rec.Code)
	}

	// 2. Preset categories are locked (16 expense + 3 income + 3 side_cost, mutations forbidden)
	rec = doReq(t, env.handler, "GET", "/api/categories", nil, aliceCookies)
	if rec.Code != http.StatusOK {
		t.Fatalf("list categories failed: %d", rec.Code)
	}
	var catResp struct {
		Categories []models.Category `json:"categories"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &catResp)
	var expCount, incCount, sideCostCount int
	for _, c := range catResp.Categories {
		switch c.Type {
		case "expense":
			expCount++
		case "income":
			incCount++
		case "side_cost":
			sideCostCount++
		}
	}
	if expCount != 16 || incCount != 3 || sideCostCount != 3 {
		t.Fatalf("expected 16 expense + 3 income + 3 side_cost preset categories, got %d + %d + %d", expCount, incCount, sideCostCount)
	}
	if r := doReq(t, env.handler, "POST", "/api/categories", map[string]any{"name": "自定义", "type": "expense"}, aliceCookies); r.Code != http.StatusForbidden {
		t.Fatalf("expected 403 creating category, got %d", r.Code)
	}
	if r := doReq(t, env.handler, "DELETE", "/api/categories/exp_food", nil, aliceCookies); r.Code != http.StatusForbidden {
		t.Fatalf("expected 403 deleting category, got %d", r.Code)
	}

	// 3. Transaction creation + offline clientId idempotency
	nowLocal := time.Now().In(config.DefaultLocation())
	today := nowLocal.Format("2006-01-02")
	txPayload := map[string]any{
		"clientId":    "offline-tx-001",
		"type":        "expense",
		"amountCents": 12800,
		"categoryId":  "exp_food",
		"scope":       "shared",
		"occurredOn":  today,
		"note":        "晚饭火锅",
	}
	rec = doReq(t, env.handler, "POST", "/api/transactions", txPayload, aliceCookies)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create tx failed: %d %s", rec.Code, rec.Body.String())
	}
	var txResp struct {
		Transaction models.Transaction `json:"transaction"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &txResp)

	dupRec := doReq(t, env.handler, "POST", "/api/transactions", txPayload, aliceCookies)
	if dupRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on duplicate clientId, got %d", dupRec.Code)
	}

	// 4. Partner can view but cannot edit or delete Alice's transaction
	if r := doReq(t, env.handler, "PUT", "/api/transactions/"+txResp.Transaction.ID, txPayload, bobCookies); r.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when partner edits tx, got %d", r.Code)
	}
	if r := doReq(t, env.handler, "DELETE", "/api/transactions/"+txResp.Transaction.ID, nil, bobCookies); r.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when partner deletes tx, got %d", r.Code)
	}

	// 5. Side-business cost: forced personal scope, isolated from living budget & expense,
	//    net profit folded into stats/budget income, and cumulative P&L tracked across months.
	scRec := doReq(t, env.handler, "POST", "/api/transactions", map[string]any{
		"type": "side_cost", "amountCents": 50000, "categoryId": "sc_procurement",
		"scope": "shared", "occurredOn": today, "note": "上游 token 采购",
	}, aliceCookies)
	if scRec.Code != http.StatusCreated {
		t.Fatalf("create side_cost failed: %d %s", scRec.Code, scRec.Body.String())
	}
	var scResp struct {
		Transaction models.Transaction `json:"transaction"`
	}
	_ = json.Unmarshal(scRec.Body.Bytes(), &scResp)
	if scResp.Transaction.Scope != "personal" {
		t.Fatalf("side_cost must be forced to personal scope, got %q", scResp.Transaction.Scope)
	}
	// Current-month side income ¥200 (period net -¥300) + prior-month side income ¥1000 (cumulative net +¥700)
	prevMonthDate := time.Date(nowLocal.Year(), nowLocal.Month()-1, 15, 0, 0, 0, 0, config.DefaultLocation()).Format("2006-01-02")
	for _, p := range []map[string]any{
		{"type": "income", "amountCents": 20000, "categoryId": "inc_side", "scope": "personal", "occurredOn": today, "note": "本月售出"},
		{"type": "income", "amountCents": 100000, "categoryId": "inc_side", "scope": "personal", "occurredOn": prevMonthDate, "note": "上月售出"},
	} {
		if r := doReq(t, env.handler, "POST", "/api/transactions", p, aliceCookies); r.Code != http.StatusCreated {
			t.Fatalf("create side income failed: %d %s", r.Code, r.Body.String())
		}
	}

	budgetRec := doReq(t, env.handler, "GET", "/api/budgets/summary?view=mine", nil, aliceCookies)
	var bSum models.BudgetSummary
	_ = json.Unmarshal(budgetRec.Body.Bytes(), &bSum)
	if bSum.TotalSpentCents != 12800 || bSum.TotalIncomeCents != -30000 {
		t.Fatalf("expected living spent=12800 & net income=-30000, got spent=%d income=%d", bSum.TotalSpentCents, bSum.TotalIncomeCents)
	}

	// 6. Combined stats: net side profit, cumulative P&L, and never expose per-user comparison fields
	statsRec := doReq(t, env.handler, "GET", "/api/stats?view=both&period=month&date="+today[:7], nil, aliceCookies)
	if statsRec.Code != http.StatusOK {
		t.Fatalf("get stats failed: %d %s", statsRec.Code, statsRec.Body.String())
	}
	bodyLower := strings.ToLower(statsRec.Body.String())
	if strings.Contains(bodyLower, "partnercomparison") || strings.Contains(bodyLower, "byuser") {
		t.Fatalf("stats response leaked comparison fields: %s", statsRec.Body.String())
	}
	var st models.StatsResponse
	_ = json.Unmarshal(statsRec.Body.Bytes(), &st)
	if st.TotalExpense != 12800 || st.TotalIncome != -30000 || st.NetSavings != -42800 {
		t.Fatalf("unexpected stats totals: exp=%d inc=%d net=%d", st.TotalExpense, st.TotalIncome, st.NetSavings)
	}
	if st.SideBusiness == nil || !st.SideBusiness.HasAnyData || st.SideBusiness.Period.NetProfitCents != -30000 || st.SideBusiness.Cumulative.NetProfitCents != 70000 {
		t.Fatalf("unexpected sideBusiness summary: %+v", st.SideBusiness)
	}

	// Calendar separates sideCostCents from living expenseCents; side_business filter returns both
	calRec := doReq(t, env.handler, "GET", "/api/calendar?view=mine&month="+today[:7], nil, aliceCookies)
	var calResp struct {
		Days []models.CalendarDaySummary `json:"days"`
	}
	_ = json.Unmarshal(calRec.Body.Bytes(), &calResp)
	if len(calResp.Days) != 1 || calResp.Days[0].ExpenseCents != 12800 || calResp.Days[0].IncomeCents != 20000 || calResp.Days[0].SideCostCents != 50000 {
		t.Fatalf("unexpected calendar summary: %+v", calResp.Days)
	}
	sbListRec := doReq(t, env.handler, "GET", "/api/transactions?view=mine&type=side_business&startDate="+today[:7]+"-01&endDate="+today[:7]+"-31", nil, aliceCookies)
	var sbList struct {
		Transactions []models.Transaction `json:"transactions"`
	}
	_ = json.Unmarshal(sbListRec.Body.Bytes(), &sbList)
	if len(sbList.Transactions) != 2 {
		t.Fatalf("expected 2 side_business transactions in current month, got %d", len(sbList.Transactions))
	}
}

// TestBudgetAndHistorySurplus verifies sub-budget sum enforcement, real-time deduction,
// historical cycle snapshots, unallocated spend reconciliation, no fabricated budgets
// for unset prior cycles, payday cycles, and combined couple views.
func TestBudgetAndHistorySurplus(t *testing.T) {
	env, cleanup := setupTestEnv(t)
	defer cleanup()

	aliceID, aliceCookies, bobID, bobCookies, _ := setupCouple(t, env.handler)

	// 1. Sub-budget sum validation (mismatch rejected, exact sum accepted)
	badRec := doReq(t, env.handler, "PUT", "/api/budgets", map[string]any{
		"totalBudgetCents": 500000,
		"cycleStartDay":    1,
		"categoryBudgets": []map[string]any{
			{"categoryId": "exp_food", "budgetCents": 200000},
		},
	}, aliceCookies)
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 when sub-budget sum != total, got %d", badRec.Code)
	}

	// Alice sets ¥3000 (food ¥2000 + transport ¥1000, payday 15th); Bob sets ¥2000 (transport ¥2000, 1st)
	if r := doReq(t, env.handler, "PUT", "/api/budgets", map[string]any{
		"totalBudgetCents": 300000,
		"cycleStartDay":    15,
		"categoryBudgets": []map[string]any{
			{"categoryId": "exp_food", "budgetCents": 200000},
			{"categoryId": "exp_transport", "budgetCents": 100000},
		},
	}, aliceCookies); r.Code != http.StatusOK {
		t.Fatalf("save alice budget failed: %d %s", r.Code, r.Body.String())
	}
	if r := doReq(t, env.handler, "PUT", "/api/budgets", map[string]any{
		"totalBudgetCents": 200000,
		"cycleStartDay":    1,
		"categoryBudgets": []map[string]any{
			{"categoryId": "exp_transport", "budgetCents": 200000},
		},
	}, bobCookies); r.Code != http.StatusOK {
		t.Fatalf("save bob budget failed: %d %s", r.Code, r.Body.String())
	}

	// 2. Real-time deduction in current cycle
	today := time.Now().In(config.DefaultLocation()).Format("2006-01-02")
	if r := doReq(t, env.handler, "POST", "/api/transactions", map[string]any{
		"type": "expense", "amountCents": 45000, "categoryId": "exp_food",
		"scope": "personal", "occurredOn": today, "note": "生鲜",
	}, aliceCookies); r.Code != http.StatusCreated {
		t.Fatalf("create current expense failed: %d", r.Code)
	}
	sumRec := doReq(t, env.handler, "GET", "/api/budgets/summary?view=mine", nil, aliceCookies)
	var sum models.BudgetSummary
	_ = json.Unmarshal(sumRec.Body.Bytes(), &sum)
	if sum.RemainingCents != 255000 {
		t.Fatalf("expected remaining 255000, got %d", sum.RemainingCents)
	}

	// 3. Historical cycles:
	// - Alice registered 2026-09-20 (earliest cycle 2026-09-15..10-14)
	// - Alice's current budget updated_at pinned to 2027-01-01 (so pre-snapshot cycles MUST NOT fabricate budget!)
	// - Alice has explicit snapshot starting 2026-10-15 (¥4000: food ¥2500 + transport ¥1500), inherited by 2026-11-15
	// - Bob registered 2026-11-01, has snapshot 2026-11-01 (¥2000: transport ¥2000)
	if _, err := env.store.DB.Exec(`UPDATE users SET created_at = '2026-09-20T08:00:00Z' WHERE id = ?`, aliceID); err != nil {
		t.Fatal(err)
	}
	if _, err := env.store.DB.Exec(`UPDATE users SET created_at = '2026-11-01T08:00:00Z' WHERE id = ?`, bobID); err != nil {
		t.Fatal(err)
	}
	if _, err := env.store.DB.Exec(`UPDATE budgets SET updated_at = '2027-01-01T02:00:00Z' WHERE user_id IN (?, ?)`, aliceID, bobID); err != nil {
		t.Fatal(err)
	}
	if _, err := env.store.DB.Exec(`DELETE FROM budget_snapshots WHERE user_id IN (?, ?)`, aliceID, bobID); err != nil {
		t.Fatal(err)
	}
	if _, err := env.store.DB.Exec(`
		INSERT INTO budget_snapshots (id, user_id, cycle_start, cycle_end, cycle_start_day, total_budget_cents, category_budgets_json, updated_at)
		VALUES
		  ('s_a_oct', ?, '2026-10-15', '2026-11-14', 15, 400000, '[{"categoryId":"exp_food","budgetCents":250000},{"categoryId":"exp_transport","budgetCents":150000}]', '2026-10-15T00:00:00Z'),
		  ('s_b_nov', ?, '2026-11-01', '2026-11-30', 1, 200000, '[{"categoryId":"exp_transport","budgetCents":200000}]', '2026-11-01T00:00:00Z')
	`, aliceID, bobID); err != nil {
		t.Fatal(err)
	}

	for _, item := range []struct {
		cookies []*http.Cookie
		body    map[string]any
	}{
		// Alice cycle 2026-11-15..12-14 (inherits ¥4000): spent ¥1800 food + ¥700 trans + ¥500 shopping (unallocated) = ¥3000 -> +¥1000
		{aliceCookies, map[string]any{"type": "expense", "amountCents": 180000, "categoryId": "exp_food", "scope": "personal", "occurredOn": "2026-12-01", "note": "a food"}},
		{aliceCookies, map[string]any{"type": "expense", "amountCents": 70000, "categoryId": "exp_transport", "scope": "personal", "occurredOn": "2026-11-20", "note": "a trans"}},
		{aliceCookies, map[string]any{"type": "expense", "amountCents": 50000, "categoryId": "exp_shopping", "scope": "personal", "occurredOn": "2026-12-10", "note": "a shop"}},
		// Alice cycle 2026-10-15..11-14 (exact ¥4000): spent ¥4500 -> -¥500 overspend
		{aliceCookies, map[string]any{"type": "expense", "amountCents": 450000, "categoryId": "exp_food", "scope": "personal", "occurredOn": "2026-10-25", "note": "a oct"}},
		// Bob cycle 2026-11-01..11-30 (exact ¥2000): spent ¥400 food + ¥500 trans = ¥900 -> +¥1100
		{bobCookies, map[string]any{"type": "expense", "amountCents": 40000, "categoryId": "exp_food", "scope": "shared", "occurredOn": "2026-11-10", "note": "b food"}},
		{bobCookies, map[string]any{"type": "expense", "amountCents": 50000, "categoryId": "exp_transport", "scope": "personal", "occurredOn": "2026-11-25", "note": "b trans"}},
	} {
		if r := doReq(t, env.handler, "POST", "/api/transactions", item.body, item.cookies); r.Code != http.StatusCreated {
			t.Fatalf("seed tx failed: %d %s", r.Code, r.Body.String())
		}
	}

	// Query Alice's history as of 2026-12-20 -> 3 cycles: 11-15 (surplus ¥1000), 10-15 (over ¥500), 09-15 (unset!)
	histRec := doReq(t, env.handler, "GET", "/api/budgets/history?view=mine&months=6&date=2026-12-20", nil, aliceCookies)
	if histRec.Code != http.StatusOK {
		t.Fatalf("get history failed: %d %s", histRec.Code, histRec.Body.String())
	}
	var hist models.BudgetHistoryResponse
	_ = json.Unmarshal(histRec.Body.Bytes(), &hist)
	if len(hist.Cycles) != 3 {
		t.Fatalf("expected 3 cycles for Alice, got %d", len(hist.Cycles))
	}
	c0, c1, c2 := hist.Cycles[0], hist.Cycles[1], hist.Cycles[2]
	if c0.CycleStart != "2026-11-15" || c0.RemainingCents != 100000 || c0.UnallocatedSpentCents != 50000 || c0.IsEstimated {
		t.Fatalf("unexpected Alice last cycle: %+v", c0)
	}
	if c1.CycleStart != "2026-10-15" || c1.RemainingCents != -50000 || !c1.IsOverBudget {
		t.Fatalf("unexpected Alice oct cycle: %+v", c1)
	}
	if c2.CycleStart != "2026-09-15" || c2.HasBudget || c2.RemainingCents != 0 || c2.IsEstimated {
		t.Fatalf("unset cycle prior to budget creation must never fabricate surplus: %+v", c2)
	}
	if hist.BudgetedCycles != 2 || hist.WithinBudgetCycles != 1 || hist.CumulativeRemainingCents != 50000 {
		t.Fatalf("unexpected cumulative summary: %+v", hist)
	}

	// Query combined ("both") view: merges Alice 11-15 (¥4000 / ¥3000) + Bob 11-01 (¥2000 / ¥900) = ¥6000 / ¥3900 -> +¥2100
	bothRec := doReq(t, env.handler, "GET", "/api/budgets/history?view=both&months=6&date=2026-12-20", nil, aliceCookies)
	var bothHist models.BudgetHistoryResponse
	_ = json.Unmarshal(bothRec.Body.Bytes(), &bothHist)
	merged := bothHist.Cycles[0]
	if !merged.DifferentCycles || merged.TotalBudgetCents != 600000 || merged.TotalSpentCents != 390000 || merged.RemainingCents != 210000 || merged.UnallocatedSpentCents != 50000 {
		t.Fatalf("unexpected merged couple history: %+v", merged)
	}
}

// TestRecurringBillLifecycle verifies manual-confirm recurring rules do not auto-deduct budget,
// support advance reminders, skip, multi-interval scheduling, and re-surface after confirmed tx deletion.
func TestRecurringBillLifecycle(t *testing.T) {
	env, cleanup := setupTestEnv(t)
	defer cleanup()

	_, aliceCookies, _, _, _ := setupCouple(t, env.handler)

	// Set budget ¥5000
	if r := doReq(t, env.handler, "PUT", "/api/budgets", map[string]any{
		"totalBudgetCents": 500000,
		"cycleStartDay":    1,
	}, aliceCookies); r.Code != http.StatusOK {
		t.Fatalf("save budget failed: %d", r.Code)
	}

	getPending := func(date string) []models.PendingRecurringItem {
		t.Helper()
		r := doReq(t, env.handler, "GET", "/api/recurring/pending?date="+date, nil, aliceCookies)
		if r.Code != http.StatusOK {
			t.Fatalf("pending(%s) failed: %d %s", date, r.Code, r.Body.String())
		}
		var out struct {
			Pending []models.PendingRecurringItem `json:"pending"`
		}
		_ = json.Unmarshal(r.Body.Bytes(), &out)
		return out.Pending
	}

	// 1. Quarterly rent anchored on 2026-01-31 with 5-day advance reminder & 3-month budget amortization
	rec := doReq(t, env.handler, "POST", "/api/recurring", map[string]any{
		"title":          "季付房租",
		"type":           "expense",
		"amountCents":    200000,
		"categoryId":     "exp_housing",
		"scope":          "shared",
		"frequency":      "month",
		"interval":       3,
		"startDate":      "2026-01-31",
		"advanceDays":    5,
		"amortizeMonths": 3,
	}, aliceCookies)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create recurring failed: %d %s", rec.Code, rec.Body.String())
	}
	var rentRule struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &rentRule)

	// On 2026-04-25 (5 days before clamped 2026-04-30): upcoming pending, budget NOT auto-deducted
	items := getPending("2026-04-25")
	if len(items) != 1 || items[0].DueDate != "2026-04-30" || items[0].Status != "upcoming" || items[0].Rule.AmortizeMonths != 3 {
		t.Fatalf("expected upcoming 2026-04-30 with amortizeMonths=3, got %+v", items)
	}
	sumRec := doReq(t, env.handler, "GET", "/api/budgets/summary?view=mine&date=2026-04-25", nil, aliceCookies)
	var sum models.BudgetSummary
	_ = json.Unmarshal(sumRec.Body.Bytes(), &sum)
	if sum.TotalSpentCents != 0 {
		t.Fatalf("pending recurring must not auto-deduct budget, got spent=%d", sum.TotalSpentCents)
	}

	// Confirm with ¥2100.01 (remainder 1 cent -> period 1 = 70001, periods 2 & 3 = 70000)
	confRec := doReq(t, env.handler, "POST", "/api/recurring/"+rentRule.ID+"/confirm", map[string]any{
		"dueDate":     "2026-04-30",
		"occurredOn":  "2026-04-25",
		"amountCents": 210001,
	}, aliceCookies)
	if confRec.Code != http.StatusCreated {
		t.Fatalf("confirm failed: %d %s", confRec.Code, confRec.Body.String())
	}
	var confResp struct {
		Transaction models.Transaction `json:"transaction"`
	}
	_ = json.Unmarshal(confRec.Body.Bytes(), &confResp)
	if confResp.Transaction.AmortizeMonths != 3 {
		t.Fatalf("expected confirmed tx amortizeMonths=3, got %d", confResp.Transaction.AmortizeMonths)
	}

	// Period 1 (Apr): 70001; Period 2 (May): 70000; Period 4 (Jul): 0; Stats (Apr) keeps real cashflow 210001
	sumRec = doReq(t, env.handler, "GET", "/api/budgets/summary?view=mine&date=2026-04-25", nil, aliceCookies)
	_ = json.Unmarshal(sumRec.Body.Bytes(), &sum)
	if sum.TotalSpentCents != 70001 || sum.AmortizedSpentCents != 70001 || sum.RemainingCents != 429999 || len(sum.AmortizedItems) != 1 || sum.AmortizedItems[0].PeriodIndex != 1 {
		t.Fatalf("unexpected Apr amortized summary: %+v", sum)
	}
	sumRec = doReq(t, env.handler, "GET", "/api/budgets/summary?view=mine&date=2026-05-10", nil, aliceCookies)
	_ = json.Unmarshal(sumRec.Body.Bytes(), &sum)
	if sum.TotalSpentCents != 70000 || sum.AmortizedSpentCents != 70000 || len(sum.AmortizedItems) != 1 || sum.AmortizedItems[0].PeriodIndex != 2 {
		t.Fatalf("unexpected May amortized summary: %+v", sum)
	}
	sumRec = doReq(t, env.handler, "GET", "/api/budgets/summary?view=mine&date=2026-07-10", nil, aliceCookies)
	_ = json.Unmarshal(sumRec.Body.Bytes(), &sum)
	if sum.TotalSpentCents != 0 || len(sum.AmortizedItems) != 0 {
		t.Fatalf("expected Jul cycle expired (0 spent), got %+v", sum)
	}
	var hist models.BudgetHistoryResponse
	histRec := doReq(t, env.handler, "GET", "/api/budgets/history?view=mine&months=6&date=2026-07-10", nil, aliceCookies)
	_ = json.Unmarshal(histRec.Body.Bytes(), &hist)
	if len(hist.Cycles) < 3 || hist.Cycles[0].TotalSpentCents != 70000 || hist.Cycles[1].TotalSpentCents != 70000 || hist.Cycles[2].TotalSpentCents != 70001 {
		t.Fatalf("unexpected amortized history cycles: %+v", hist.Cycles)
	}
	var stats models.StatsResponse
	statsRec := doReq(t, env.handler, "GET", "/api/stats?view=mine&period=month&date=2026-04", nil, aliceCookies)
	_ = json.Unmarshal(statsRec.Body.Bytes(), &stats)
	if stats.TotalExpense != 210001 {
		t.Fatalf("stats must preserve real payment cashflow 210001, got %d", stats.TotalExpense)
	}
	if len(getPending("2026-04-30")) != 0 {
		t.Fatal("expected 0 pending after confirm")
	}

	// Delete confirmed transaction -> revokes all amortized periods and resurfaces pending occurrence
	if r := doReq(t, env.handler, "DELETE", "/api/transactions/"+confResp.Transaction.ID, nil, aliceCookies); r.Code != http.StatusOK {
		t.Fatalf("delete confirmed tx failed: %d", r.Code)
	}
	sumRec = doReq(t, env.handler, "GET", "/api/budgets/summary?view=mine&date=2026-05-10", nil, aliceCookies)
	_ = json.Unmarshal(sumRec.Body.Bytes(), &sum)
	if sum.TotalSpentCents != 0 {
		t.Fatalf("expected May amortized spend revoked after delete, got %d", sum.TotalSpentCents)
	}
	if items = getPending("2026-04-30"); len(items) != 1 || items[0].DueDate != "2026-04-30" {
		t.Fatalf("expected 2026-04-30 to resurface after tx deletion, got %+v", items)
	}
	if r := doReq(t, env.handler, "POST", "/api/recurring/"+rentRule.ID+"/skip", map[string]any{"dueDate": "2026-04-30"}, aliceCookies); r.Code != http.StatusOK {
		t.Fatalf("skip failed: %d", r.Code)
	}

	// Next quarterly occurrence returns to day 31 -> 2026-07-31 due today
	if items = getPending("2026-07-31"); len(items) != 1 || items[0].DueDate != "2026-07-31" || items[0].Status != "due" {
		t.Fatalf("expected due 2026-07-31, got %+v", items)
	}
}
