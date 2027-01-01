package handlers_test

import (
	"encoding/json"
	"net/http"
	"path/filepath"
	"testing"

	"github.com/YeTianXingShi/OurTab/internal/auth"
	"github.com/YeTianXingShi/OurTab/internal/config"
	"github.com/YeTianXingShi/OurTab/internal/db"
	"github.com/YeTianXingShi/OurTab/internal/handlers"
	"github.com/YeTianXingShi/OurTab/internal/models"
)

func setupTestServerWithStore(t *testing.T) (http.Handler, *db.Store, func()) {
	t.Helper()
	dir := t.TempDir()
	cfg := &config.Config{
		Port:         "0",
		DataDir:      dir,
		DBPath:       filepath.Join(dir, "test.db"),
		UploadsDir:   filepath.Join(dir, "uploads"),
		CookieSecure: "false",
	}
	store, err := db.Open(cfg.DBPath, cfg.UploadsDir)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	secret, err := store.EnsureJWTSecret("")
	if err != nil {
		t.Fatalf("jwt secret: %v", err)
	}
	srv := &handlers.Server{
		Store: store,
		Auth:  auth.NewManager(secret, cfg.CookieSecure),
		Cfg:   cfg,
	}
	return srv.Routes(nil), store, func() { store.Close() }
}

func TestBudgetHistorySnapshotLifecycleAndEstimation(t *testing.T) {
	h, store, cleanup := setupTestServerWithStore(t)
	defer cleanup()

	// 1. Setup Alice
	rec := doReq(t, h, "POST", "/api/auth/setup", map[string]any{
		"username":    "alice",
		"displayName": "小桃",
		"password":    "password123",
		"avatar":      "🍑",
	}, nil)
	if rec.Code != http.StatusCreated {
		t.Fatalf("setup failed: %d %s", rec.Code, rec.Body.String())
	}
	aliceCookies := rec.Result().Cookies()
	var setupResp struct {
		User struct {
			ID string `json:"id"`
		} `json:"user"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &setupResp); err != nil {
		t.Fatalf("decode setup: %v", err)
	}
	aliceID := setupResp.User.ID

	// Fresh user on first cycle has no completed historical cycles yet
	rec = doReq(t, h, "GET", "/api/budgets/history?view=mine&months=6", nil, aliceCookies)
	if rec.Code != http.StatusOK {
		t.Fatalf("get empty history failed: %d %s", rec.Code, rec.Body.String())
	}
	var emptyHist models.BudgetHistoryResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &emptyHist); err != nil {
		t.Fatalf("decode empty history: %v", err)
	}
	if len(emptyHist.Cycles) != 0 {
		t.Fatalf("expected 0 completed cycles for fresh user, got %d", len(emptyHist.Cycles))
	}

	// 2. Save current budget via API (¥3000 = 餐饮 ¥2000 + 交通 ¥1000) -> writes current snapshot
	rec = doReq(t, h, "PUT", "/api/budgets", map[string]any{
		"totalBudgetCents": 300000,
		"cycleStartDay":    1,
		"categoryBudgets": []map[string]any{
			{"categoryId": "exp_food", "budgetCents": 200000},
			{"categoryId": "exp_transport", "budgetCents": 100000},
		},
	}, aliceCookies)
	if rec.Code != http.StatusOK {
		t.Fatalf("save budget failed: %d %s", rec.Code, rec.Body.String())
	}

	var snapCount int
	if err := store.DB.QueryRow(`SELECT COUNT(*) FROM budget_snapshots WHERE user_id = ?`, aliceID).Scan(&snapCount); err != nil {
		t.Fatalf("count snapshots: %v", err)
	}
	if snapCount != 1 {
		t.Fatalf("expected 1 snapshot after save, got %d", snapCount)
	}

	// Backdate user creation to 2026-07-05, set budgets.updated_at to 2026-08-05, and seed historical snapshots:
	// - 2026-09-01: ¥4000 (餐饮 ¥2500, 交通 ¥1500) -> should apply to BOTH Sep and Oct
	// - 2026-11-01: ¥0 (cleared budget) -> Nov should be "unset budget"
	// - Aug (2026-08) is on/after budgets.updated_at (2026-08-05) -> fallback ¥3000 with isEstimated=true
	// - Jul (2026-07) is BEFORE budgets.updated_at (2026-08-05) -> must remain "unset budget" (never fabricate surplus!)
	if _, err := store.DB.Exec(`UPDATE users SET created_at = '2026-07-05T08:00:00Z' WHERE id = ?`, aliceID); err != nil {
		t.Fatalf("backdate user: %v", err)
	}
	if _, err := store.DB.Exec(`UPDATE budgets SET updated_at = '2026-08-05T08:00:00Z' WHERE user_id = ?`, aliceID); err != nil {
		t.Fatalf("backdate budgets: %v", err)
	}
	if _, err := store.DB.Exec(`DELETE FROM budget_snapshots WHERE user_id = ?`, aliceID); err != nil {
		t.Fatalf("clear current snapshot: %v", err)
	}
	if _, err := store.DB.Exec(`
		INSERT INTO budget_snapshots (id, user_id, cycle_start, cycle_end, cycle_start_day, total_budget_cents, category_budgets_json, updated_at)
		VALUES
		  ('snap_sep', ?, '2026-09-01', '2026-09-30', 1, 400000, '[{"categoryId":"exp_food","budgetCents":250000},{"categoryId":"exp_transport","budgetCents":150000}]', '2026-09-01T00:00:00Z'),
		  ('snap_nov', ?, '2026-11-01', '2026-11-30', 1, 0, '[]', '2026-11-01T00:00:00Z')
	`, aliceID, aliceID); err != nil {
		t.Fatalf("seed historical snapshots: %v", err)
	}

	// Seed historical expenses across Jul..Nov 2026 + an income record (must not affect budget spend)
	seedTxs := []map[string]any{
		// Nov (unset budget): ¥1200 spent
		{"type": "expense", "amountCents": 120000, "categoryId": "exp_food", "scope": "personal", "occurredOn": "2026-11-12", "note": "nov food"},
		// Oct (inherits Sep ¥4000): ¥4500 spent -> overspend ¥500
		{"type": "expense", "amountCents": 300000, "categoryId": "exp_food", "scope": "personal", "occurredOn": "2026-10-10", "note": "oct food"},
		{"type": "expense", "amountCents": 150000, "categoryId": "exp_transport", "scope": "personal", "occurredOn": "2026-10-20", "note": "oct transport"},
		// Sep (exact ¥4000, 餐饮 ¥2500, 交通 ¥1500): ¥1800 food + ¥700 transport + ¥500 shopping (unallocated!) = ¥3000 -> surplus ¥1000
		{"type": "expense", "amountCents": 180000, "categoryId": "exp_food", "scope": "personal", "occurredOn": "2026-09-05", "note": "sep food"},
		{"type": "expense", "amountCents": 70000, "categoryId": "exp_transport", "scope": "shared", "occurredOn": "2026-09-18", "note": "sep transport"},
		{"type": "expense", "amountCents": 50000, "categoryId": "exp_shopping", "scope": "personal", "occurredOn": "2026-09-25", "note": "sep unallocated"},
		{"type": "income", "amountCents": 900000, "categoryId": "inc_salary", "scope": "personal", "occurredOn": "2026-09-15", "note": "salary"},
		// Aug (estimated ¥3000): ¥2000 spent -> surplus ¥1000
		{"type": "expense", "amountCents": 200000, "categoryId": "exp_food", "scope": "personal", "occurredOn": "2026-08-14", "note": "aug food"},
		// Jul (before budget was ever configured): ¥0 spent -> must stay unset (no fake surplus)
		// Dec (current cycle when ref=2026-12-15): must NOT appear in history
		{"type": "expense", "amountCents": 99900, "categoryId": "exp_food", "scope": "personal", "occurredOn": "2026-12-03", "note": "dec current"},
	}
	for _, tx := range seedTxs {
		r := doReq(t, h, "POST", "/api/transactions", tx, aliceCookies)
		if r.Code != http.StatusCreated {
			t.Fatalf("create tx %v failed: %d %s", tx["note"], r.Code, r.Body.String())
		}
	}

	rec = doReq(t, h, "GET", "/api/budgets/history?view=mine&months=6&date=2026-12-15", nil, aliceCookies)
	if rec.Code != http.StatusOK {
		t.Fatalf("get history failed: %d %s", rec.Code, rec.Body.String())
	}
	var hist models.BudgetHistoryResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &hist); err != nil {
		t.Fatalf("decode history: %v", err)
	}

	// Truncated at Jul 2026 (5 completed cycles: Nov, Oct, Sep, Aug, Jul)
	if len(hist.Cycles) != 5 {
		t.Fatalf("expected 5 cycles (truncated at 2026-07), got %d: %+v", len(hist.Cycles), hist.Cycles)
	}

	// Index 0: Nov 2026 (unset budget)
	nov := hist.Cycles[0]
	if nov.CycleStart != "2026-11-01" || nov.HasBudget || nov.IsEstimated || nov.RemainingCents != 0 || nov.TotalSpentCents != 120000 {
		t.Fatalf("unexpected Nov cycle: %+v", nov)
	}

	// Index 1: Oct 2026 (inherits Sep ¥4000, overspend ¥500)
	oct := hist.Cycles[1]
	if oct.CycleStart != "2026-10-01" || !oct.HasBudget || oct.IsEstimated || oct.TotalBudgetCents != 400000 || oct.TotalSpentCents != 450000 || oct.RemainingCents != -50000 || !oct.IsOverBudget {
		t.Fatalf("unexpected Oct cycle: %+v", oct)
	}

	// Index 2: Sep 2026 (exact ¥4000, spent ¥3000 incl ¥500 unallocated, surplus ¥1000)
	sep := hist.Cycles[2]
	if sep.CycleStart != "2026-09-01" || !sep.HasBudget || sep.IsEstimated || sep.TotalBudgetCents != 400000 || sep.TotalSpentCents != 300000 || sep.RemainingCents != 100000 || sep.IsOverBudget {
		t.Fatalf("unexpected Sep cycle: %+v", sep)
	}
	if sep.UnallocatedSpentCents != 50000 {
		t.Fatalf("expected Sep unallocatedSpentCents=50000, got %d", sep.UnallocatedSpentCents)
	}
	var catSpentSum int64
	for _, cb := range sep.CategoryBudgets {
		catSpentSum += cb.SpentCents
	}
	if catSpentSum+sep.UnallocatedSpentCents != sep.TotalSpentCents {
		t.Fatalf("Sep category reconciliation mismatch: %d + %d != %d", catSpentSum, sep.UnallocatedSpentCents, sep.TotalSpentCents)
	}

	// Index 3: Aug 2026 (pre-snapshot fallback ¥3000, estimated=true, surplus ¥1000)
	aug := hist.Cycles[3]
	if aug.CycleStart != "2026-08-01" || !aug.HasBudget || !aug.IsEstimated || aug.TotalBudgetCents != 300000 || aug.RemainingCents != 100000 {
		t.Fatalf("unexpected Aug cycle: %+v", aug)
	}

	// Index 4: Jul 2026 (before budgets.updated_at -> unset budget, no fake surplus)
	jul := hist.Cycles[4]
	if jul.CycleStart != "2026-07-01" || jul.HasBudget || jul.IsEstimated || jul.TotalBudgetCents != 0 || jul.RemainingCents != 0 {
		t.Fatalf("unexpected Jul cycle (expected unset budget): %+v", jul)
	}

	// Summary stats exclude Nov and Jul (both unset budget):
	// BudgetedCycles = 3 (Oct, Sep, Aug)
	// WithinBudgetCycles = 2 (Sep, Aug), OverBudgetCycles = 1 (Oct)
	// CumulativeRemaining = -50000 + 100000 + 100000 = 150000
	if hist.BudgetedCycles != 3 || hist.WithinBudgetCycles != 2 || hist.OverBudgetCycles != 1 {
		t.Fatalf("unexpected cycle counts: budgeted=%d within=%d over=%d", hist.BudgetedCycles, hist.WithinBudgetCycles, hist.OverBudgetCycles)
	}
	if hist.CumulativeRemainingCents != 150000 {
		t.Fatalf("expected cumulativeRemainingCents=150000, got %d", hist.CumulativeRemainingCents)
	}
	if hist.CumulativeBudgetCents != 1100000 || hist.CumulativeSpentCents != 950000 {
		t.Fatalf("unexpected cumulative budget/spent: %d / %d", hist.CumulativeBudgetCents, hist.CumulativeSpentCents)
	}
}

func TestBudgetHistoryPaydayCyclePartnerAndBothViews(t *testing.T) {
	h, store, cleanup := setupTestServerWithStore(t)
	defer cleanup()

	// Setup Alice & Bob
	rec := doReq(t, h, "POST", "/api/auth/setup", map[string]any{
		"username":    "alice",
		"displayName": "小桃",
		"password":    "password123",
		"avatar":      "🍑",
	}, nil)
	aliceCookies := rec.Result().Cookies()
	var setupResp struct {
		InviteCode string `json:"inviteCode"`
		User       struct {
			ID string `json:"id"`
		} `json:"user"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &setupResp)
	aliceID := setupResp.User.ID

	rec = doReq(t, h, "POST", "/api/auth/join", map[string]any{
		"inviteCode":  setupResp.InviteCode,
		"username":    "bob",
		"displayName": "小梨",
		"password":    "password456",
		"avatar":      "🍐",
	}, nil)
	bobCookies := rec.Result().Cookies()
	var joinResp struct {
		User struct {
			ID string `json:"id"`
		} `json:"user"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &joinResp)
	bobID := joinResp.User.ID

	// Alice uses payday cycle_start_day=15; Bob uses natural month cycle_start_day=1
	rec = doReq(t, h, "PUT", "/api/budgets", map[string]any{
		"totalBudgetCents": 300000,
		"cycleStartDay":    15,
		"categoryBudgets": []map[string]any{
			{"categoryId": "exp_food", "budgetCents": 300000},
		},
	}, aliceCookies)
	if rec.Code != http.StatusOK {
		t.Fatalf("alice save budget failed: %d %s", rec.Code, rec.Body.String())
	}

	rec = doReq(t, h, "PUT", "/api/budgets", map[string]any{
		"totalBudgetCents": 200000,
		"cycleStartDay":    1,
		"categoryBudgets": []map[string]any{
			{"categoryId": "exp_transport", "budgetCents": 200000},
		},
	}, bobCookies)
	if rec.Code != http.StatusOK {
		t.Fatalf("bob save budget failed: %d %s", rec.Code, rec.Body.String())
	}

	// Backdate both users to 2026-11-01 and record exact snapshots for their previous cycles
	if _, err := store.DB.Exec(`UPDATE users SET created_at = '2026-11-01T00:00:00Z'`); err != nil {
		t.Fatalf("backdate users: %v", err)
	}
	if _, err := store.DB.Exec(`
		INSERT OR REPLACE INTO budget_snapshots (id, user_id, cycle_start, cycle_end, cycle_start_day, total_budget_cents, category_budgets_json, updated_at)
		VALUES
		  ('snap_a_nov', ?, '2026-11-15', '2026-12-14', 15, 300000, '[{"categoryId":"exp_food","budgetCents":300000}]', '2026-11-15T00:00:00Z'),
		  ('snap_b_nov', ?, '2026-11-01', '2026-11-30', 1, 200000, '[{"categoryId":"exp_transport","budgetCents":200000}]', '2026-11-01T00:00:00Z')
	`, aliceID, bobID); err != nil {
		t.Fatalf("seed couple snapshots: %v", err)
	}

	// Ref date will be 2026-12-20:
	// - Alice last completed cycle: 2026-11-15 ~ 2026-12-14 (spends ¥1000 food + ¥200 transport + ¥100 shopping)
	// - Bob last completed cycle:   2026-11-01 ~ 2026-11-30 (spends ¥400 food + ¥500 transport)
	for _, tx := range []struct {
		cookies []*http.Cookie
		body    map[string]any
	}{
		{aliceCookies, map[string]any{"type": "expense", "amountCents": 100000, "categoryId": "exp_food", "scope": "personal", "occurredOn": "2026-12-01", "note": "a food"}},
		{aliceCookies, map[string]any{"type": "expense", "amountCents": 20000, "categoryId": "exp_transport", "scope": "personal", "occurredOn": "2026-11-20", "note": "a trans"}},
		{aliceCookies, map[string]any{"type": "expense", "amountCents": 10000, "categoryId": "exp_shopping", "scope": "personal", "occurredOn": "2026-12-10", "note": "a shop"}},
		{bobCookies, map[string]any{"type": "expense", "amountCents": 40000, "categoryId": "exp_food", "scope": "shared", "occurredOn": "2026-11-10", "note": "b food"}},
		{bobCookies, map[string]any{"type": "expense", "amountCents": 50000, "categoryId": "exp_transport", "scope": "personal", "occurredOn": "2026-11-25", "note": "b trans"}},
	} {
		r := doReq(t, h, "POST", "/api/transactions", tx.body, tx.cookies)
		if r.Code != http.StatusCreated {
			t.Fatalf("create tx failed: %d %s", r.Code, r.Body.String())
		}
	}

	// Check partner view (Alice viewing Bob)
	rec = doReq(t, h, "GET", "/api/budgets/history?view=partner&months=6&date=2026-12-20", nil, aliceCookies)
	if rec.Code != http.StatusOK {
		t.Fatalf("partner history failed: %d %s", rec.Code, rec.Body.String())
	}
	var partnerHist models.BudgetHistoryResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &partnerHist)
	if len(partnerHist.Cycles) != 1 {
		t.Fatalf("expected 1 completed cycle for Bob, got %d", len(partnerHist.Cycles))
	}
	if partnerHist.Cycles[0].CycleStart != "2026-11-01" || partnerHist.Cycles[0].CycleEnd != "2026-11-30" {
		t.Fatalf("unexpected Bob cycle bounds: %+v", partnerHist.Cycles[0])
	}
	if partnerHist.Cycles[0].TotalBudgetCents != 200000 || partnerHist.Cycles[0].TotalSpentCents != 90000 || partnerHist.Cycles[0].RemainingCents != 110000 {
		t.Fatalf("unexpected Bob totals: %+v", partnerHist.Cycles[0])
	}

	// Check both view (Alice viewing combined)
	rec = doReq(t, h, "GET", "/api/budgets/history?view=both&months=6&date=2026-12-20", nil, aliceCookies)
	if rec.Code != http.StatusOK {
		t.Fatalf("both history failed: %d %s", rec.Code, rec.Body.String())
	}
	var bothHist models.BudgetHistoryResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &bothHist)
	if len(bothHist.Cycles) < 1 {
		t.Fatalf("expected at least 1 merged cycle, got %d", len(bothHist.Cycles))
	}
	last := bothHist.Cycles[0]
	if !last.DifferentCycles {
		t.Fatalf("expected DifferentCycles=true when Alice=15th and Bob=1st")
	}
	// Combined budget = 3000 + 2000 = 5000; Combined spent = 1300 + 900 = 2200; Remaining = 2800
	if last.TotalBudgetCents != 500000 || last.TotalSpentCents != 220000 || last.RemainingCents != 280000 {
		t.Fatalf("unexpected merged totals: %+v", last)
	}
	// Merged categories have BOTH food (1000+400=1400) and transport (200+500=700); shopping (100) is unallocated
	if last.UnallocatedSpentCents != 10000 {
		t.Fatalf("expected merged unallocatedSpentCents=10000, got %d", last.UnallocatedSpentCents)
	}
	var mergedCatSpent int64
	for _, cb := range last.CategoryBudgets {
		mergedCatSpent += cb.SpentCents
	}
	if mergedCatSpent+last.UnallocatedSpentCents != last.TotalSpentCents {
		t.Fatalf("merged reconciliation mismatch: %d + %d != %d", mergedCatSpent, last.UnallocatedSpentCents, last.TotalSpentCents)
	}
}

func TestBudgetSnapshotBackfillOnMigration(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "legacy.db")
	uploadsDir := filepath.Join(dir, "uploads")

	store, err := db.Open(dbPath, uploadsDir)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}

	// Simulate legacy user with budgets configured but zero budget_snapshots rows
	if _, err := store.DB.Exec(`
		INSERT INTO users (id, username, display_name, password_hash, avatar, cycle_start_day, token_version, created_at)
		VALUES ('u_legacy', 'legacy', '旧用户', 'hash', '🍑', 10, 1, '2026-01-01T00:00:00Z')
	`); err != nil {
		t.Fatalf("insert user: %v", err)
	}
	if _, err := store.DB.Exec(`
		INSERT INTO budgets (id, user_id, category_id, amount_cents, updated_at)
		VALUES
		  ('b_total', 'u_legacy', '', 450000, '2026-05-01T00:00:00Z'),
		  ('b_food', 'u_legacy', 'exp_food', 450000, '2026-05-01T00:00:00Z')
	`); err != nil {
		t.Fatalf("insert budgets: %v", err)
	}
	if err := store.Close(); err != nil {
		t.Fatalf("close db: %v", err)
	}

	// Re-open to trigger migration backfill
	reopened, err := db.Open(dbPath, uploadsDir)
	if err != nil {
		t.Fatalf("reopen db: %v", err)
	}
	defer reopened.Close()

	var cycleStart, cycleEnd string
	var totalCents int64
	var cycleStartDay int
	var catJSON string
	if err := reopened.DB.QueryRow(`
		SELECT cycle_start, cycle_end, total_budget_cents, cycle_start_day, category_budgets_json
		FROM budget_snapshots
		WHERE user_id = 'u_legacy'
	`).Scan(&cycleStart, &cycleEnd, &totalCents, &cycleStartDay, &catJSON); err != nil {
		t.Fatalf("expected backfilled budget snapshot, got error: %v", err)
	}
	if totalCents != 450000 || cycleStartDay != 10 || cycleStart != "2026-04-10" || cycleEnd != "2026-05-09" {
		t.Fatalf("unexpected backfilled snapshot values: start=%s end=%s total=%d day=%d cats=%s", cycleStart, cycleEnd, totalCents, cycleStartDay, catJSON)
	}
}

func TestBudgetHistoryNeverFabricatesBudgetForUnsetPriorCycle(t *testing.T) {
	h, store, cleanup := setupTestServerWithStore(t)
	defer cleanup()

	rec := doReq(t, h, "POST", "/api/auth/setup", map[string]any{
		"username":    "bear",
		"displayName": "小熊",
		"password":    "password123",
		"avatar":      "🐻",
	}, nil)
	if rec.Code != http.StatusCreated {
		t.Fatalf("setup failed: %d %s", rec.Code, rec.Body.String())
	}
	cookies := rec.Result().Cookies()
	var setupResp struct {
		User struct {
			ID string `json:"id"`
		} `json:"user"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &setupResp)
	userID := setupResp.User.ID

	// Account registered in Dec 2026 with NO budget set in Dec 2026
	if _, err := store.DB.Exec(`UPDATE users SET created_at = '2026-12-31T15:00:00Z' WHERE id = ?`, userID); err != nil {
		t.Fatalf("update created_at: %v", err)
	}

	// User sets first budget (¥5000) in Jan 2027 (2027-01-01 CST)
	rec = doReq(t, h, "PUT", "/api/budgets", map[string]any{
		"totalBudgetCents": 500000,
		"cycleStartDay":    1,
		"categoryBudgets": []map[string]any{
			{"categoryId": "exp_food", "budgetCents": 200000},
			{"categoryId": "exp_housing", "budgetCents": 230000},
			{"categoryId": "exp_transport", "budgetCents": 15000},
			{"categoryId": "exp_shopping", "budgetCents": 55000},
		},
	}, cookies)
	if rec.Code != http.StatusOK {
		t.Fatalf("save budget failed: %d %s", rec.Code, rec.Body.String())
	}

	// Pin both budgets.updated_at and snapshot cycle_start to Jan 2027 (2027-01-01T02:00:00Z = 2027-01-01 10:00 CST)
	if _, err := store.DB.Exec(`UPDATE budgets SET updated_at = '2027-01-01T02:00:00Z' WHERE user_id = ?`, userID); err != nil {
		t.Fatalf("pin budgets.updated_at: %v", err)
	}
	if _, err := store.DB.Exec(`UPDATE budget_snapshots SET cycle_start = '2027-01-01', cycle_end = '2027-01-31' WHERE user_id = ?`, userID); err != nil {
		t.Fatalf("pin snapshot cycle: %v", err)
	}

	rec = doReq(t, h, "GET", "/api/budgets/history?view=mine&months=6&date=2027-01-01", nil, cookies)
	if rec.Code != http.StatusOK {
		t.Fatalf("get history failed: %d %s", rec.Code, rec.Body.String())
	}
	var hist models.BudgetHistoryResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &hist); err != nil {
		t.Fatalf("decode history: %v", err)
	}
	if len(hist.Cycles) != 1 {
		t.Fatalf("expected 1 completed cycle (2026-12), got %d", len(hist.Cycles))
	}
	dec := hist.Cycles[0]
	if dec.CycleStart != "2026-12-01" || dec.HasBudget || dec.IsEstimated || dec.TotalBudgetCents != 0 || dec.RemainingCents != 0 {
		t.Fatalf("Dec 2026 must be unset budget with 0 remaining, got: %+v", dec)
	}
	if hist.BudgetedCycles != 0 || hist.WithinBudgetCycles != 0 || hist.CumulativeRemainingCents != 0 {
		t.Fatalf("cumulative stats must ignore unset prior cycle, got: %+v", hist)
	}
}

