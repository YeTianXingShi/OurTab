package handlers_test

import (
	"encoding/json"
	"net/http"
	"path/filepath"
	"testing"

	"github.com/YeTianXingShi/OurTab/internal/db"
	"github.com/YeTianXingShi/OurTab/internal/models"
)

func TestFlexibleRecurringSchedules(t *testing.T) {
	_, h, cleanup := setupHardenedServer(t, "private")
	defer cleanup()

	rec := doReq(t, h, "POST", "/api/auth/setup", map[string]string{
		"username":    "alice",
		"displayName": "Alice",
		"password":    "pass1234",
		"avatar":      "🍑",
	}, nil)
	if rec.Code != http.StatusCreated {
		t.Fatalf("setup failed: %d %s", rec.Code, rec.Body.String())
	}
	cookies := rec.Result().Cookies()

	// 1. Quarterly rent anchored on 2026-01-31 with 5 days advance reminder
	rec = doReq(t, h, "POST", "/api/recurring", map[string]any{
		"title":       "季付房租",
		"type":        "expense",
		"amountCents": 900000,
		"categoryId":  "exp_housing",
		"scope":       "shared",
		"frequency":   "month",
		"interval":    3,
		"startDate":   "2026-01-31",
		"advanceDays": 5,
		"note":        "季度房租",
	}, cookies)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create quarterly rule failed: %d %s", rec.Code, rec.Body.String())
	}
	var rentRule struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &rentRule)

	getPending := func(date string) []models.PendingRecurringItem {
		t.Helper()
		r := doReq(t, h, "GET", "/api/recurring/pending?date="+date, nil, cookies)
		if r.Code != http.StatusOK {
			t.Fatalf("pending(%s) failed: %d %s", date, r.Code, r.Body.String())
		}
		var out struct {
			Pending []models.PendingRecurringItem `json:"pending"`
		}
		if err := json.Unmarshal(r.Body.Bytes(), &out); err != nil {
			t.Fatalf("unmarshal pending: %v", err)
		}
		return out.Pending
	}

	// 6 days before 2026-04-30 -> 2026-04-24 should NOT show 2026-04-30 (and 2026-01-31 is >60d ago)
	if items := getPending("2026-04-24"); len(items) != 0 {
		t.Fatalf("expected 0 pending on 2026-04-24, got %+v", items)
	}

	// 5 days before 2026-04-30 -> 2026-04-25 SHOULD show upcoming 2026-04-30 (month-end clamped from 31)
	items := getPending("2026-04-25")
	if len(items) != 1 || items[0].DueDate != "2026-04-30" || items[0].Status != "upcoming" || items[0].DaysUntilDue != 5 {
		t.Fatalf("expected upcoming 2026-04-30 (+5d) on 2026-04-25, got %+v", items)
	}

	// Confirm early on 2026-04-25 -> recorded on 2026-04-25 (actual payment date)
	rec = doReq(t, h, "POST", "/api/recurring/"+rentRule.ID+"/confirm", map[string]any{
		"dueDate":    "2026-04-30",
		"occurredOn": "2026-04-25",
	}, cookies)
	if rec.Code != http.StatusCreated {
		t.Fatalf("early confirm failed: %d %s", rec.Code, rec.Body.String())
	}
	var confTx struct {
		Transaction models.Transaction `json:"transaction"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &confTx)
	if confTx.Transaction.OccurredOn != "2026-04-25" || confTx.Transaction.AmountCents != 900000 {
		t.Fatalf("unexpected confirmed tx: %+v", confTx.Transaction)
	}

	// After confirming 2026-04-30, querying on 2026-04-30 should return 0 pending
	if items = getPending("2026-04-30"); len(items) != 0 {
		t.Fatalf("expected 0 pending after confirm, got %+v", items)
	}

	// Next occurrence returns to 31st -> 2026-07-31! Check due today on 2026-07-31
	items = getPending("2026-07-31")
	if len(items) != 1 || items[0].DueDate != "2026-07-31" || items[0].Status != "due" || items[0].DaysUntilDue != 0 {
		t.Fatalf("expected due today 2026-07-31, got %+v", items)
	}

	// Overdue 40 days later (2026-09-09) -> still surfaced (<= 60 days)
	items = getPending("2026-09-09")
	if len(items) != 1 || items[0].DueDate != "2026-07-31" || items[0].Status != "overdue" || items[0].DaysUntilDue != -40 {
		t.Fatalf("expected overdue 2026-07-31 (-40d) on 2026-09-09, got %+v", items)
	}

	// Overdue 65 days later (2026-10-04) -> dropped (> 60 days)
	if items = getPending("2026-10-04"); len(items) != 0 {
		t.Fatalf("expected 0 pending beyond 60d lookback on 2026-10-04, got %+v", items)
	}

	// 2. Weekly rule (every 2 weeks) with endDate -> multiple occurrences in same month + auto-end
	rec = doReq(t, h, "POST", "/api/recurring", map[string]any{
		"title":       "双周买花",
		"type":        "expense",
		"amountCents": 8800,
		"categoryId":  "exp_dating",
		"scope":       "shared",
		"frequency":   "week",
		"interval":    2,
		"startDate":   "2026-05-01",
		"endDate":     "2026-05-29",
		"advanceDays": 1,
	}, cookies)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create weekly rule failed: %d %s", rec.Code, rec.Body.String())
	}
	var flowerRule struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &flowerRule)

	// Confirm 2026-05-01 and skip 2026-05-15 in the same month
	rec = doReq(t, h, "POST", "/api/recurring/"+flowerRule.ID+"/confirm", map[string]any{
		"dueDate":    "2026-05-01",
		"occurredOn": "2026-05-01",
	}, cookies)
	if rec.Code != http.StatusCreated {
		t.Fatalf("confirm first May weekly failed: %d %s", rec.Code, rec.Body.String())
	}
	rec = doReq(t, h, "POST", "/api/recurring/"+flowerRule.ID+"/skip", map[string]any{
		"dueDate": "2026-05-15",
	}, cookies)
	if rec.Code != http.StatusOK {
		t.Fatalf("skip second May weekly failed: %d %s", rec.Code, rec.Body.String())
	}

	// 2026-05-28 (1 day before 2026-05-29) -> upcoming 2026-05-29 (last occurrence <= endDate)
	items = getPending("2026-05-28")
	foundLast := false
	for _, it := range items {
		if it.Rule.ID == flowerRule.ID && it.DueDate == "2026-05-29" && it.Status == "upcoming" {
			foundLast = true
		}
	}
	if !foundLast {
		t.Fatalf("expected upcoming 2026-05-29 for flower rule, got %+v", items)
	}

	// After endDate (2026-06-12 is 2 weeks after 2026-05-29) -> must NOT generate 2026-06-12, and 2026-05-29 is >7d old
	items = getPending("2026-06-12")
	for _, it := range items {
		if it.Rule.ID == flowerRule.ID {
			t.Fatalf("expected flower rule to have ended after 2026-05-29, got %+v", it)
		}
	}

	// 3. Daily rule with lookback cap (7 days) and advance cap (at most 1 upcoming item)
	rec = doReq(t, h, "POST", "/api/recurring", map[string]any{
		"title":       "每日咖啡",
		"type":        "expense",
		"amountCents": 1800,
		"categoryId":  "exp_drinks",
		"scope":       "personal",
		"frequency":   "day",
		"interval":    3,
		"startDate":   "2026-06-01",
		"endDate":     "2026-06-30",
		"advanceDays": 10,
	}, cookies)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create daily rule failed: %d %s", rec.Code, rec.Body.String())
	}
	var coffeeRule struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &coffeeRule)

	// On 2026-06-20: 7-day lookback covers 2026-06-13..2026-06-20 -> occurrences: 06-13, 06-16, 06-19; plus at most 1 upcoming: 06-22!
	items = getPending("2026-06-20")
	var coffeeDates []string
	for _, it := range items {
		if it.Rule.ID == coffeeRule.ID {
			coffeeDates = append(coffeeDates, it.DueDate)
		}
	}
	expectedCoffee := []string{"2026-06-13", "2026-06-16", "2026-06-19", "2026-06-22"}
	if len(coffeeDates) != len(expectedCoffee) {
		t.Fatalf("expected coffee pending %v, got %v", expectedCoffee, coffeeDates)
	}
	for i := range expectedCoffee {
		if coffeeDates[i] != expectedCoffee[i] {
			t.Fatalf("expected coffee pending %v, got %v", expectedCoffee, coffeeDates)
		}
	}

	// 4. Yearly leap-day rule (2024-02-29 -> 2025-02-28 -> 2028-02-29)
	rec = doReq(t, h, "POST", "/api/recurring", map[string]any{
		"title":       "年度会员",
		"type":        "expense",
		"amountCents": 19800,
		"categoryId":  "exp_digital",
		"scope":       "personal",
		"frequency":   "year",
		"interval":    1,
		"startDate":   "2024-02-29",
		"advanceDays": 0,
	}, cookies)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create yearly rule failed: %d %s", rec.Code, rec.Body.String())
	}
	var yearlyRule struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &yearlyRule)

	items = getPending("2025-02-28")
	found2025 := false
	for _, it := range items {
		if it.Rule.ID == yearlyRule.ID && it.DueDate == "2025-02-28" && it.Status == "due" {
			found2025 = true
		}
	}
	if !found2025 {
		t.Fatalf("expected leap-day rule due on 2025-02-28, got %+v", items)
	}

	items = getPending("2028-02-29")
	found2028 := false
	for _, it := range items {
		if it.Rule.ID == yearlyRule.ID && it.DueDate == "2028-02-29" && it.Status == "due" {
			found2028 = true
		}
	}
	if !found2028 {
		t.Fatalf("expected leap-day rule due on 2028-02-29, got %+v", items)
	}

	// 5. Reject invalid endDate < startDate
	rec = doReq(t, h, "POST", "/api/recurring", map[string]any{
		"title":       "非法截止日",
		"type":        "expense",
		"amountCents": 1000,
		"categoryId":  "exp_other",
		"scope":       "personal",
		"frequency":   "month",
		"interval":    1,
		"startDate":   "2026-06-10",
		"endDate":     "2026-06-09",
	}, cookies)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for endDate < startDate, got %d %s", rec.Code, rec.Body.String())
	}

	// 6. List recurring returns ended status for past-endDate rule
	rec = doReq(t, h, "GET", "/api/recurring", nil, cookies)
	if rec.Code != http.StatusOK {
		t.Fatalf("list recurring failed: %d", rec.Code)
	}
	var listResp struct {
		Rules []models.RecurringRule `json:"rules"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &listResp)
	var foundEndedFlower bool
	for _, r := range listResp.Rules {
		if r.ID == flowerRule.ID && r.Ended && r.NextDueDate == "" {
			foundEndedFlower = true
		}
	}
	if !foundEndedFlower {
		t.Fatalf("expected flower rule (endDate 2026-05-29) to be marked ended=true, got %+v", listResp.Rules)
	}
}

func TestLegacyRecurringMigrationPreservesAnchorDayAndOccurrences(t *testing.T) {
	tmpDir := t.TempDir()
	dbPath := filepath.Join(tmpDir, "legacy.db")
	uploadsDir := filepath.Join(tmpDir, "uploads")

	store, err := db.Open(dbPath, uploadsDir)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	// Seed a user and simulate a legacy pre-upgrade recurring rule (start_date='' + day_of_month=31 + start_ym='2026-02')
	// and a legacy 7-char occurrence row ('2026-02').
	_, err = store.DB.Exec(`
		INSERT INTO users (id, username, display_name, password_hash, avatar, cycle_start_day, created_at)
		VALUES ('u1', 'u1', 'U1', 'hash', '🍑', 1, '2026-02-01T00:00:00Z')
	`)
	if err != nil {
		t.Fatalf("insert user: %v", err)
	}
	_, err = store.DB.Exec(`
		INSERT INTO recurring_rules (id, user_id, title, type, amount_cents, category_id, scope, day_of_month, frequency, interval_value, start_date, end_date, advance_days, note, active, start_ym, created_at)
		VALUES ('r1', 'u1', '旧房租', 'expense', 300000, 'exp_housing', 'shared', 31, 'month', 1, '', '', 0, '', 1, '2026-02', '2026-02-01T00:00:00Z')
	`)
	if err != nil {
		t.Fatalf("insert legacy rule: %v", err)
	}
	_, err = store.DB.Exec(`
		INSERT INTO recurring_occurrences (id, rule_id, period_ym, status, acted_at)
		VALUES ('o1', 'r1', '2026-02', 'confirmed', '2026-02-28T00:00:00Z')
	`)
	if err != nil {
		t.Fatalf("insert legacy occurrence: %v", err)
	}
	_ = store.Close()

	// Re-open triggers idempotent migration/backfill
	store2, err := db.Open(dbPath, uploadsDir)
	if err != nil {
		t.Fatalf("reopen db: %v", err)
	}
	defer store2.Close()

	var startDate string
	var dayOfMonth int
	if err := store2.DB.QueryRow(`SELECT start_date, day_of_month FROM recurring_rules WHERE id = 'r1'`).Scan(&startDate, &dayOfMonth); err != nil {
		t.Fatalf("query migrated rule: %v", err)
	}
	if startDate != "2026-02-28" || dayOfMonth != 31 {
		t.Fatalf("expected start_date=2026-02-28 and day_of_month=31, got start_date=%s day_of_month=%d", startDate, dayOfMonth)
	}

	var occKey string
	if err := store2.DB.QueryRow(`SELECT period_ym FROM recurring_occurrences WHERE id = 'o1'`).Scan(&occKey); err != nil {
		t.Fatalf("query migrated occurrence: %v", err)
	}
	if occKey != "2026-02-28" {
		t.Fatalf("expected migrated occurrence key 2026-02-28, got %s", occKey)
	}
}
