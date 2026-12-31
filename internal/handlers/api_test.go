package handlers_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/YeTianXingShi/OurTab/internal/auth"
	"github.com/YeTianXingShi/OurTab/internal/config"
	"github.com/YeTianXingShi/OurTab/internal/db"
	"github.com/YeTianXingShi/OurTab/internal/handlers"
)

func setupTestServer(t *testing.T) (http.Handler, func()) {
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
	return srv.Routes(nil), func() { store.Close() }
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

func TestCoupleFlowBudgetRecurringAndStats(t *testing.T) {
	h, cleanup := setupTestServer(t)
	defer cleanup()

	// 1. Setup User 1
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
		InviteCode string `json:"inviteCode"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &setupResp)
	if setupResp.InviteCode == "" {
		t.Fatal("expected invite code")
	}

	// 2. Join User 2 with invite code
	rec = doReq(t, h, "POST", "/api/auth/join", map[string]any{
		"inviteCode":  setupResp.InviteCode,
		"username":    "bob",
		"displayName": "小梨",
		"password":    "password456",
		"avatar":      "🍐",
	}, nil)
	if rec.Code != http.StatusCreated {
		t.Fatalf("join failed: %d %s", rec.Code, rec.Body.String())
	}
	bobCookies := rec.Result().Cookies()

	// 3. Third user must be blocked
	rec = doReq(t, h, "POST", "/api/auth/join", map[string]any{
		"inviteCode": setupResp.InviteCode,
		"username":   "charlie",
		"password":   "password789",
	}, nil)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for 3rd user, got %d", rec.Code)
	}

	// 4. All 16 expense categories and 3 income categories are system-locked presets
	rec = doReq(t, h, "GET", "/api/categories", nil, aliceCookies)
	if rec.Code != http.StatusOK {
		t.Fatalf("list categories failed: %d %s", rec.Code, rec.Body.String())
	}
	var catResp struct {
		Categories []struct {
			ID       string `json:"id"`
			Type     string `json:"type"`
			IsSystem bool   `json:"isSystem"`
		} `json:"categories"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &catResp)
	var expCount, incCount int
	for _, c := range catResp.Categories {
		if !c.IsSystem {
			t.Fatalf("expected all preset categories to be system-locked, got %+v", c)
		}
		if c.Type == "expense" {
			expCount++
		} else if c.Type == "income" {
			incCount++
		}
	}
	if expCount != 16 || incCount != 3 {
		t.Fatalf("expected 16 expense and 3 income preset categories, got %d expense, %d income", expCount, incCount)
	}

	// All create/update/delete/reorder operations on categories must be forbidden (403)
	rec = doReq(t, h, "POST", "/api/categories", map[string]any{"name": "自定义", "icon": "tag", "color": "#7C5CDB"}, aliceCookies)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 creating category, got %d", rec.Code)
	}
	rec = doReq(t, h, "PUT", "/api/categories/exp_food", map[string]any{"name": "改名", "icon": "tag", "color": "#7C5CDB"}, aliceCookies)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 updating expense category, got %d", rec.Code)
	}
	rec = doReq(t, h, "DELETE", "/api/categories/exp_food", nil, aliceCookies)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 deleting expense category, got %d", rec.Code)
	}
	rec = doReq(t, h, "DELETE", "/api/categories/inc_salary", nil, aliceCookies)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 deleting income category, got %d", rec.Code)
	}
	rec = doReq(t, h, "PUT", "/api/categories/reorder", map[string]any{"ids": []string{"exp_other", "exp_food"}}, aliceCookies)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 reordering categories, got %d", rec.Code)
	}

	// 5. Alice sets monthly budget ¥5000:
	// 5a. Sub-budgets not summing to total budget must be rejected (400)
	rec = doReq(t, h, "PUT", "/api/budgets", map[string]any{
		"totalBudgetCents": 500000,
		"cycleStartDay":    1,
		"categoryBudgets": []map[string]any{
			{"categoryId": "exp_food", "budgetCents": 150000},
		},
	}, aliceCookies)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 when sub-budget sum < total, got %d %s", rec.Code, rec.Body.String())
	}

	// 5b. Sub-budgets exceeding total budget must be rejected (400)
	rec = doReq(t, h, "PUT", "/api/budgets", map[string]any{
		"totalBudgetCents": 500000,
		"cycleStartDay":    1,
		"categoryBudgets": []map[string]any{
			{"categoryId": "exp_food", "budgetCents": 300000},
			{"categoryId": "exp_other", "budgetCents": 250000},
		},
	}, aliceCookies)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 when sub-budget sum > total, got %d %s", rec.Code, rec.Body.String())
	}

	// 5c. Duplicate category sub-budget must be rejected (400)
	rec = doReq(t, h, "PUT", "/api/budgets", map[string]any{
		"totalBudgetCents": 500000,
		"cycleStartDay":    1,
		"categoryBudgets": []map[string]any{
			{"categoryId": "exp_food", "budgetCents": 250000},
			{"categoryId": "exp_food", "budgetCents": 250000},
		},
	}, aliceCookies)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for duplicate category sub-budget, got %d %s", rec.Code, rec.Body.String())
	}

	// 5d. Empty category sub-budgets (total budget only) must succeed (200)
	rec = doReq(t, h, "PUT", "/api/budgets", map[string]any{
		"totalBudgetCents": 500000,
		"cycleStartDay":    1,
		"categoryBudgets":  []map[string]any{},
	}, aliceCookies)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for total-only budget, got %d %s", rec.Code, rec.Body.String())
	}

	// 5e. Exact sub-budget sum == total budget (1500 + 3500 = 5000) must succeed (200)
	rec = doReq(t, h, "PUT", "/api/budgets", map[string]any{
		"totalBudgetCents": 500000,
		"cycleStartDay":    1,
		"categoryBudgets": []map[string]any{
			{"categoryId": "exp_food", "budgetCents": 150000},
			{"categoryId": "exp_other", "budgetCents": 350000},
		},
	}, aliceCookies)
	if rec.Code != http.StatusOK {
		t.Fatalf("save balanced budget failed: %d %s", rec.Code, rec.Body.String())
	}

	nowCN := time.Now().In(config.DefaultLocation())
	today := nowCN.Format("2006-01-02")

	// 6. Alice creates an expense with clientId (idempotent offline sync test)
	txPayload := map[string]any{
		"clientId":    "offline-uuid-1",
		"type":        "expense",
		"amountCents": 12800,
		"categoryId":  "exp_food",
		"scope":       "shared",
		"occurredOn":  today,
		"note":        "两人晚餐",
	}
	rec = doReq(t, h, "POST", "/api/transactions", txPayload, aliceCookies)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create tx failed: %d %s", rec.Code, rec.Body.String())
	}
	var createResp struct {
		Transaction struct {
			ID string `json:"id"`
		} `json:"transaction"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &createResp)

	// Re-submit same clientId must deduplicate
	rec2 := doReq(t, h, "POST", "/api/transactions", txPayload, aliceCookies)
	if rec2.Code != http.StatusOK {
		t.Fatalf("expected 200 deduplicated, got %d", rec2.Code)
	}

	// 7. Bob can view Alice's transaction via partner view, but CANNOT delete it
	rec = doReq(t, h, "DELETE", "/api/transactions/"+createResp.Transaction.ID, nil, bobCookies)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when partner deletes own tx, got %d", rec.Code)
	}

	// 8. Check budget remaining = 500000 - 12800 = 487200
	rec = doReq(t, h, "GET", "/api/budgets/summary?view=mine", nil, aliceCookies)
	if rec.Code != http.StatusOK {
		t.Fatalf("get budget summary failed: %d", rec.Code)
	}
	var budgetSum struct {
		RemainingCents int64 `json:"remainingCents"`
		TotalSpent     int64 `json:"totalSpentCents"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &budgetSum)
	if budgetSum.TotalSpent != 12800 || budgetSum.RemainingCents != 487200 {
		t.Fatalf("unexpected budget summary: %+v", budgetSum)
	}

	// 9. Recurring rule due today -> shows in pending (does NOT auto-deduct) -> confirm deducts
	rec = doReq(t, h, "POST", "/api/recurring", map[string]any{
		"title":       "房租",
		"type":        "expense",
		"amountCents": 200000,
		"categoryId":  "exp_housing",
		"scope":       "shared",
		"dayOfMonth":  nowCN.Day(),
		"note":        "月租",
	}, aliceCookies)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create recurring failed: %d %s", rec.Code, rec.Body.String())
	}
	var recCreate struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &recCreate)

	rec = doReq(t, h, "GET", "/api/recurring/pending", nil, aliceCookies)
	var pendingResp struct {
		Pending []struct {
			PeriodYM string `json:"periodYm"`
		} `json:"pending"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &pendingResp)
	if len(pendingResp.Pending) != 1 {
		t.Fatalf("expected 1 pending recurring item, got %d", len(pendingResp.Pending))
	}

	// Confirm pending item with adjusted amount
	rec = doReq(t, h, "POST", "/api/recurring/"+recCreate.ID+"/confirm", map[string]any{
		"periodYm":    pendingResp.Pending[0].PeriodYM,
		"amountCents": 210000,
		"occurredOn":  today,
	}, aliceCookies)
	if rec.Code != http.StatusCreated {
		t.Fatalf("confirm recurring failed: %d %s", rec.Code, rec.Body.String())
	}

	// Budget remaining should now be 500000 - 12800 - 210000 = 277200
	rec = doReq(t, h, "GET", "/api/budgets/summary?view=mine", nil, aliceCookies)
	_ = json.Unmarshal(rec.Body.Bytes(), &budgetSum)
	if budgetSum.RemainingCents != 277200 {
		t.Fatalf("expected 277200 remaining after confirm, got %d", budgetSum.RemainingCents)
	}
}
