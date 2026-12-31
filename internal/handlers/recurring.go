package handlers

import (
	"database/sql"
	"fmt"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/YeTianXingShi/OurTab/internal/auth"
	"github.com/YeTianXingShi/OurTab/internal/models"
	"github.com/google/uuid"
)

func validatePeriodYM(s string) bool {
	if len(s) != 7 {
		return false
	}
	_, err := time.Parse("2006-01", s)
	return err == nil
}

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
	if err := rows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, "遍历周期规则失败")
		return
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
	if req.Title == "" || utf8.RuneCountInString(req.Title) > 32 {
		writeError(w, http.StatusBadRequest, "账单名称需在 1-32 字以内")
		return
	}
	if req.Type != "expense" && req.Type != "income" {
		writeError(w, http.StatusBadRequest, "类型无效")
		return
	}
	if req.AmountCents <= 0 || req.AmountCents > MaxAmountCents {
		writeError(w, http.StatusBadRequest, "金额需大于 0 且不超过 1 亿元")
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
	nowLocal := s.now()
	nowUTC := time.Now().UTC().Format(time.RFC3339)
	activeInt := 1
	if req.Active != nil && !*req.Active {
		activeInt = 0
	}

	// If the chosen reminder day has already passed in the current month, start reminding from next month
	// instead of immediately surfacing a retroactive past-due item on creation.
	effectiveDay := req.DayOfMonth
	maxDay := daysInMonth(nowLocal.Year(), nowLocal.Month())
	if effectiveDay > maxDay {
		effectiveDay = maxDay
	}
	startYM := nowLocal.Format("2006-01")
	if nowLocal.Day() > effectiveDay {
		nextMonth := time.Date(nowLocal.Year(), nowLocal.Month()+1, 1, 0, 0, 0, 0, nowLocal.Location())
		startYM = nextMonth.Format("2006-01")
	}

	if _, err := s.Store.DB.Exec(`
		INSERT INTO recurring_rules (id, user_id, title, type, amount_cents, category_id, scope, day_of_month, note, active, start_ym, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, id, myID, req.Title, req.Type, req.AmountCents, req.CategoryID, req.Scope, req.DayOfMonth, strings.TrimSpace(req.Note), activeInt, startYM, nowUTC); err != nil {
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
	if req.Title == "" || utf8.RuneCountInString(req.Title) > 32 {
		writeError(w, http.StatusBadRequest, "账单名称需在 1-32 字以内")
		return
	}
	if req.Type != "expense" && req.Type != "income" {
		writeError(w, http.StatusBadRequest, "类型无效")
		return
	}
	if req.AmountCents <= 0 || req.AmountCents > MaxAmountCents {
		writeError(w, http.StatusBadRequest, "金额需大于 0 且不超过 1 亿元")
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

// HandleListPendingRecurring returns all active recurring rules that are due in the previous month
// (up to 1 month lookback so cross-month reminders are not silently lost) or the current month
// and have not yet been confirmed or skipped. Never auto-deducts budget.
func (s *Server) HandleListPendingRecurring(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	now := s.now()
	if rawDate := strings.TrimSpace(r.URL.Query().Get("date")); rawDate != "" {
		if parsed, err := time.ParseInLocation("2006-01-02", rawDate, s.tzLocation()); err == nil {
			now = parsed
		}
	}

	curYear, curMonth, todayDay := now.Year(), now.Month(), now.Day()
	curYM := fmt.Sprintf("%04d-%02d", curYear, int(curMonth))
	prevTime := time.Date(curYear, curMonth-1, 1, 0, 0, 0, 0, now.Location())
	prevYear, prevMonth := prevTime.Year(), prevTime.Month()
	prevYM := fmt.Sprintf("%04d-%02d", prevYear, int(prevMonth))

	rows, err := s.Store.DB.Query(`
		SELECT r.id, r.user_id, r.title, r.type, r.amount_cents, r.category_id,
		       c.name, c.icon, c.color, r.scope, r.day_of_month, r.note, r.active,
		       COALESCE(r.start_ym, ''), r.created_at
		FROM recurring_rules r
		JOIN categories c ON c.id = r.category_id
		WHERE r.user_id = ? AND r.active = 1
		ORDER BY r.day_of_month ASC, r.created_at ASC
	`, myID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取待确认账单失败")
		return
	}
	defer rows.Close()

	type ruleWithStart struct {
		rule    models.RecurringRule
		startYM string
	}
	var rules []ruleWithStart
	for rows.Next() {
		var rs ruleWithStart
		var activeInt int
		if err := rows.Scan(
			&rs.rule.ID, &rs.rule.UserID, &rs.rule.Title, &rs.rule.Type, &rs.rule.AmountCents, &rs.rule.CategoryID,
			&rs.rule.CategoryName, &rs.rule.CategoryIcon, &rs.rule.CategoryColor, &rs.rule.Scope,
			&rs.rule.DayOfMonth, &rs.rule.Note, &activeInt, &rs.startYM, &rs.rule.CreatedAt,
		); err != nil {
			writeError(w, http.StatusInternalServerError, "解析待确认账单失败")
			return
		}
		rs.rule.Active = activeInt == 1
		rules = append(rules, rs)
	}
	if err := rows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, "遍历待确认账单失败")
		return
	}

	// Fetch all handled occurrences for prevYM and curYM for this user's rules
	handled := make(map[string]bool)
	occRows, err := s.Store.DB.Query(`
		SELECT o.rule_id, o.period_ym
		FROM recurring_occurrences o
		JOIN recurring_rules r ON r.id = o.rule_id
		WHERE r.user_id = ? AND o.period_ym IN (?, ?)
	`, myID, prevYM, curYM)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取周期确认记录失败")
		return
	}
	defer occRows.Close()
	for occRows.Next() {
		var rid, pym string
		if err := occRows.Scan(&rid, &pym); err != nil {
			writeError(w, http.StatusInternalServerError, "解析周期确认记录失败")
			return
		}
		handled[rid+"|"+pym] = true
	}
	if err := occRows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, "遍历周期确认记录失败")
		return
	}

	pending := make([]models.PendingRecurringItem, 0)
	prevMaxDay := daysInMonth(prevYear, prevMonth)
	curMaxDay := daysInMonth(curYear, curMonth)

	// 1. Previous month carryover (at most 1 month lookback, only if rule was active for prevYM)
	for _, rs := range rules {
		ruleStart := rs.startYM
		if ruleStart == "" && len(rs.rule.CreatedAt) >= 7 {
			ruleStart = rs.rule.CreatedAt[:7]
		}
		if ruleStart != "" && prevYM < ruleStart {
			continue
		}
		if handled[rs.rule.ID+"|"+prevYM] {
			continue
		}
		effDay := rs.rule.DayOfMonth
		if effDay > prevMaxDay {
			effDay = prevMaxDay
		}
		pending = append(pending, models.PendingRecurringItem{
			Rule:          rs.rule,
			PeriodYM:      prevYM,
			EffectiveDate: fmt.Sprintf("%04d-%02d-%02d", prevYear, int(prevMonth), effDay),
		})
	}

	// 2. Current month due items
	for _, rs := range rules {
		if rs.startYM != "" && curYM < rs.startYM {
			continue
		}
		if handled[rs.rule.ID+"|"+curYM] {
			continue
		}
		effDay := rs.rule.DayOfMonth
		if effDay > curMaxDay {
			effDay = curMaxDay
		}
		if todayDay >= effDay {
			pending = append(pending, models.PendingRecurringItem{
				Rule:          rs.rule,
				PeriodYM:      curYM,
				EffectiveDate: fmt.Sprintf("%04d-%02d-%02d", curYear, int(curMonth), effDay),
			})
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{"pending": pending})
}

type confirmRecurringRequest struct {
	PeriodYM    string  `json:"periodYm"`
	AmountCents *int64  `json:"amountCents"`
	OccurredOn  string  `json:"occurredOn"`
	Note        *string `json:"note"`
	Scope       string  `json:"scope"`
}

func (s *Server) HandleConfirmRecurring(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	ruleID := r.PathValue("id")

	var req confirmRecurringRequest
	_ = decodeJSON(r, &req)
	req.PeriodYM = strings.TrimSpace(req.PeriodYM)
	if req.PeriodYM == "" {
		req.PeriodYM = s.now().Format("2006-01")
	}
	if !validatePeriodYM(req.PeriodYM) {
		writeError(w, http.StatusBadRequest, "周期月份格式必须为 YYYY-MM")
		return
	}

	tx, err := s.Store.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "启动确认事务失败")
		return
	}
	defer tx.Rollback()

	var rule models.RecurringRule
	var activeInt int
	err = tx.QueryRow(`
		SELECT id, user_id, title, type, amount_cents, category_id, scope, day_of_month, note, active
		FROM recurring_rules WHERE id = ? AND user_id = ?
	`, ruleID, myID).Scan(
		&rule.ID, &rule.UserID, &rule.Title, &rule.Type, &rule.AmountCents,
		&rule.CategoryID, &rule.Scope, &rule.DayOfMonth, &rule.Note, &activeInt,
	)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "周期规则不存在")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "查询周期规则失败")
		return
	}
	if activeInt != 1 {
		writeError(w, http.StatusConflict, "该周期规则已暂停，请先启用后再确认")
		return
	}

	var exists int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM recurring_occurrences WHERE rule_id = ? AND period_ym = ?`, ruleID, req.PeriodYM).Scan(&exists); err != nil {
		writeError(w, http.StatusInternalServerError, "检查周期处理状态失败")
		return
	}
	if exists > 0 {
		writeError(w, http.StatusConflict, "本期周期账单已处理")
		return
	}

	amount := rule.AmountCents
	if req.AmountCents != nil {
		if *req.AmountCents <= 0 || *req.AmountCents > MaxAmountCents {
			writeError(w, http.StatusBadRequest, "金额需大于 0 且不超过 1 亿元")
			return
		}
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
		occurredOn = s.now().Format("2006-01-02")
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

	created, err := s.fetchTransactionByID(txID)
	if err != nil || created == nil {
		writeError(w, http.StatusInternalServerError, "读取入账记录失败")
		return
	}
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
	req.PeriodYM = strings.TrimSpace(req.PeriodYM)
	if req.PeriodYM == "" {
		req.PeriodYM = s.now().Format("2006-01")
	}
	if !validatePeriodYM(req.PeriodYM) {
		writeError(w, http.StatusBadRequest, "周期月份格式必须为 YYYY-MM")
		return
	}

	var ownerID string
	var activeInt int
	err := s.Store.DB.QueryRow(`SELECT user_id, active FROM recurring_rules WHERE id = ?`, ruleID).Scan(&ownerID, &activeInt)
	if err == sql.ErrNoRows || ownerID != myID {
		writeError(w, http.StatusNotFound, "周期规则不存在")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "查询周期规则失败")
		return
	}
	if activeInt != 1 {
		writeError(w, http.StatusConflict, "该周期规则已暂停")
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
