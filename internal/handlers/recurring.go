package handlers

import (
	"database/sql"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/YeTianXingShi/OurTab/internal/auth"
	"github.com/YeTianXingShi/OurTab/internal/models"
	"github.com/google/uuid"
)

func (s *Server) HandleListRecurring(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	rows, err := s.Store.DB.Query(`
		SELECT r.id, r.user_id, r.title, r.type, r.amount_cents, r.category_id,
		       c.name, c.icon, c.color, r.scope, r.day_of_month, r.note, r.active, r.created_at
		FROM recurring_rules r
		JOIN categories c ON c.id = r.category_id
		WHERE r.user_id = ?
		ORDER BY r.active DESC, r.day_of_month ASC, r.created_at DESC
	`, myID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取固定周期账单失败")
		return
	}
	defer rows.Close()

	list := make([]models.RecurringRule, 0)
	for rows.Next() {
		var item models.RecurringRule
		var activeInt int
		if err := rows.Scan(
			&item.ID, &item.UserID, &item.Title, &item.Type, &item.AmountCents, &item.CategoryID,
			&item.CategoryName, &item.CategoryIcon, &item.CategoryColor, &item.Scope,
			&item.DayOfMonth, &item.Note, &activeInt, &item.CreatedAt,
		); err != nil {
			writeError(w, http.StatusInternalServerError, "解析周期规则失败")
			return
		}
		item.Active = activeInt == 1
		list = append(list, item)
	}

	writeJSON(w, http.StatusOK, map[string]any{"rules": list})
}

type recurringPayload struct {
	Title       string `json:"title"`
	Type        string `json:"type"`
	AmountCents int64  `json:"amountCents"`
	CategoryID  string `json:"categoryId"`
	Scope       string `json:"scope"`
	DayOfMonth  int    `json:"dayOfMonth"`
	Note        string `json:"note"`
	Active      *bool  `json:"active"`
}

func (s *Server) HandleCreateRecurring(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	var req recurringPayload
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "请求格式不正确")
		return
	}
	req.Title = strings.TrimSpace(req.Title)
	if req.Title == "" || len([]rune(req.Title)) > 32 {
		writeError(w, http.StatusBadRequest, "账单名称需在 1-32 字以内")
		return
	}
	if req.Type != "expense" && req.Type != "income" {
		writeError(w, http.StatusBadRequest, "类型无效")
		return
	}
	if req.AmountCents <= 0 {
		writeError(w, http.StatusBadRequest, "金额必须大于 0")
		return
	}
	if req.DayOfMonth < 1 || req.DayOfMonth > 31 {
		writeError(w, http.StatusBadRequest, "每月提醒日期需在 1-31 号之间")
		return
	}
	if req.Scope != "personal" && req.Scope != "shared" {
		req.Scope = "personal"
	}

	var catType string
	if err := s.Store.DB.QueryRow(`SELECT type FROM categories WHERE id = ?`, req.CategoryID).Scan(&catType); err != nil || catType != req.Type {
		writeError(w, http.StatusBadRequest, "分类无效或与收支类型不匹配")
		return
	}

	id := uuid.NewString()
	now := time.Now().UTC().Format(time.RFC3339)
	activeInt := 1
	if req.Active != nil && !*req.Active {
		activeInt = 0
	}

	if _, err := s.Store.DB.Exec(`
		INSERT INTO recurring_rules (id, user_id, title, type, amount_cents, category_id, scope, day_of_month, note, active, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, id, myID, req.Title, req.Type, req.AmountCents, req.CategoryID, req.Scope, req.DayOfMonth, strings.TrimSpace(req.Note), activeInt, now); err != nil {
		writeError(w, http.StatusInternalServerError, "创建周期规则失败")
		return
	}

	writeJSON(w, http.StatusCreated, map[string]string{"id": id})
}

func (s *Server) HandleUpdateRecurring(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	id := r.PathValue("id")

	var ownerID string
	err := s.Store.DB.QueryRow(`SELECT user_id FROM recurring_rules WHERE id = ?`, id).Scan(&ownerID)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "周期规则不存在")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "查询周期规则失败")
		return
	}
	if ownerID != myID {
		writeError(w, http.StatusForbidden, "无权修改他人的周期规则")
		return
	}

	var req recurringPayload
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "请求格式不正确")
		return
	}
	req.Title = strings.TrimSpace(req.Title)
	if req.Title == "" || len([]rune(req.Title)) > 32 {
		writeError(w, http.StatusBadRequest, "账单名称需在 1-32 字以内")
		return
	}
	if req.Type != "expense" && req.Type != "income" {
		writeError(w, http.StatusBadRequest, "类型无效")
		return
	}
	if req.AmountCents <= 0 {
		writeError(w, http.StatusBadRequest, "金额必须大于 0")
		return
	}
	if req.DayOfMonth < 1 || req.DayOfMonth > 31 {
		writeError(w, http.StatusBadRequest, "每月提醒日期需在 1-31 号之间")
		return
	}
	if req.Scope != "personal" && req.Scope != "shared" {
		req.Scope = "personal"
	}

	var catType string
	if err := s.Store.DB.QueryRow(`SELECT type FROM categories WHERE id = ?`, req.CategoryID).Scan(&catType); err != nil || catType != req.Type {
		writeError(w, http.StatusBadRequest, "分类无效或与收支类型不匹配")
		return
	}

	activeInt := 1
	if req.Active != nil && !*req.Active {
		activeInt = 0
	}

	if _, err := s.Store.DB.Exec(`
		UPDATE recurring_rules
		SET title = ?, type = ?, amount_cents = ?, category_id = ?, scope = ?, day_of_month = ?, note = ?, active = ?
		WHERE id = ? AND user_id = ?
	`, req.Title, req.Type, req.AmountCents, req.CategoryID, req.Scope, req.DayOfMonth, strings.TrimSpace(req.Note), activeInt, id, myID); err != nil {
		writeError(w, http.StatusInternalServerError, "更新周期规则失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) HandleDeleteRecurring(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	id := r.PathValue("id")
	res, err := s.Store.DB.Exec(`DELETE FROM recurring_rules WHERE id = ? AND user_id = ?`, id, myID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "删除周期规则失败")
		return
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		writeError(w, http.StatusNotFound, "周期规则不存在")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

// HandleListPendingRecurring returns all active recurring rules that have reached their due day
// in the current month and have not yet been confirmed or skipped. Never auto-deducts budget.
func (s *Server) HandleListPendingRecurring(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	now := time.Now()
	if rawDate := strings.TrimSpace(r.URL.Query().Get("date")); rawDate != "" {
		if parsed, err := time.Parse("2006-01-02", rawDate); err == nil {
			now = parsed
		}
	}

	ym := now.Format("2006-01")
	maxDay := daysInMonth(now.Year(), now.Month())
	todayDay := now.Day()

	rows, err := s.Store.DB.Query(`
		SELECT r.id, r.user_id, r.title, r.type, r.amount_cents, r.category_id,
		       c.name, c.icon, c.color, r.scope, r.day_of_month, r.note, r.active, r.created_at
		FROM recurring_rules r
		JOIN categories c ON c.id = r.category_id
		LEFT JOIN recurring_occurrences o ON o.rule_id = r.id AND o.period_ym = ?
		WHERE r.user_id = ? AND r.active = 1 AND o.id IS NULL
		ORDER BY r.day_of_month ASC
	`, ym, myID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取待确认账单失败")
		return
	}
	defer rows.Close()

	pending := make([]models.PendingRecurringItem, 0)
	for rows.Next() {
		var rule models.RecurringRule
		var activeInt int
		if err := rows.Scan(
			&rule.ID, &rule.UserID, &rule.Title, &rule.Type, &rule.AmountCents, &rule.CategoryID,
			&rule.CategoryName, &rule.CategoryIcon, &rule.CategoryColor, &rule.Scope,
			&rule.DayOfMonth, &rule.Note, &activeInt, &rule.CreatedAt,
		); err != nil {
			writeError(w, http.StatusInternalServerError, "解析待确认账单失败")
			return
		}
		rule.Active = activeInt == 1
		effectiveDay := rule.DayOfMonth
		if effectiveDay > maxDay {
			effectiveDay = maxDay
		}
		if todayDay >= effectiveDay {
			effectiveDate := fmt.Sprintf("%04d-%02d-%02d", now.Year(), int(now.Month()), effectiveDay)
			pending = append(pending, models.PendingRecurringItem{
				Rule:          rule,
				PeriodYM:      ym,
				EffectiveDate: effectiveDate,
			})
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{"pending": pending})
}

type confirmRecurringRequest struct {
	PeriodYM    string `json:"periodYm"`
	AmountCents *int64 `json:"amountCents"`
	OccurredOn  string `json:"occurredOn"`
	Note        *string `json:"note"`
	Scope       string `json:"scope"`
}

func (s *Server) HandleConfirmRecurring(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	ruleID := r.PathValue("id")

	var req confirmRecurringRequest
	_ = decodeJSON(r, &req)
	if strings.TrimSpace(req.PeriodYM) == "" {
		req.PeriodYM = time.Now().Format("2006-01")
	}

	tx, err := s.Store.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "启动确认事务失败")
		return
	}
	defer tx.Rollback()

	var rule models.RecurringRule
	err = tx.QueryRow(`
		SELECT id, user_id, title, type, amount_cents, category_id, scope, day_of_month, note
		FROM recurring_rules WHERE id = ? AND user_id = ?
	`, ruleID, myID).Scan(
		&rule.ID, &rule.UserID, &rule.Title, &rule.Type, &rule.AmountCents,
		&rule.CategoryID, &rule.Scope, &rule.DayOfMonth, &rule.Note,
	)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "周期规则不存在")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "查询周期规则失败")
		return
	}

	var exists int
	_ = tx.QueryRow(`SELECT COUNT(*) FROM recurring_occurrences WHERE rule_id = ? AND period_ym = ?`, ruleID, req.PeriodYM).Scan(&exists)
	if exists > 0 {
		writeError(w, http.StatusConflict, "本期周期账单已处理")
		return
	}

	amount := rule.AmountCents
	if req.AmountCents != nil && *req.AmountCents > 0 {
		amount = *req.AmountCents
	}
	scope := rule.Scope
	if req.Scope == "personal" || req.Scope == "shared" {
		scope = req.Scope
	}
	note := rule.Note
	if note == "" {
		note = rule.Title
	}
	if req.Note != nil {
		note = strings.TrimSpace(*req.Note)
	}
	occurredOn := strings.TrimSpace(req.OccurredOn)
	if !validateDateStr(occurredOn) {
		occurredOn = time.Now().Format("2006-01-02")
	}

	txID := uuid.NewString()
	now := time.Now().UTC().Format(time.RFC3339)

	if _, err := tx.Exec(`
		INSERT INTO transactions (id, user_id, type, amount_cents, category_id, scope, occurred_on, note, image_path, recurring_rule_id, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?)
	`, txID, myID, rule.Type, amount, rule.CategoryID, scope, occurredOn, note, rule.ID, now, now); err != nil {
		writeError(w, http.StatusInternalServerError, "生成入账记录失败")
		return
	}

	if _, err := tx.Exec(`
		INSERT INTO recurring_occurrences (id, rule_id, period_ym, status, transaction_id, acted_at)
		VALUES (?, ?, ?, 'confirmed', ?, ?)
	`, uuid.NewString(), rule.ID, req.PeriodYM, txID, now); err != nil {
		writeError(w, http.StatusInternalServerError, "标记周期完成失败")
		return
	}

	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, "提交确认失败")
		return
	}

	created, _ := s.fetchTransactionByID(txID)
	writeJSON(w, http.StatusCreated, map[string]any{"transaction": created})
}

type skipRecurringRequest struct {
	PeriodYM string `json:"periodYm"`
}

func (s *Server) HandleSkipRecurring(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	ruleID := r.PathValue("id")

	var req skipRecurringRequest
	_ = decodeJSON(r, &req)
	if strings.TrimSpace(req.PeriodYM) == "" {
		req.PeriodYM = time.Now().Format("2006-01")
	}

	var ownerID string
	err := s.Store.DB.QueryRow(`SELECT user_id FROM recurring_rules WHERE id = ?`, ruleID).Scan(&ownerID)
	if err == sql.ErrNoRows || ownerID != myID {
		writeError(w, http.StatusNotFound, "周期规则不存在")
		return
	}

	now := time.Now().UTC().Format(time.RFC3339)
	if _, err := s.Store.DB.Exec(`
		INSERT OR IGNORE INTO recurring_occurrences (id, rule_id, period_ym, status, acted_at)
		VALUES (?, ?, ?, 'skipped', ?)
	`, uuid.NewString(), ruleID, req.PeriodYM, now); err != nil {
		writeError(w, http.StatusInternalServerError, "跳过本期失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"skipped": true})
}
