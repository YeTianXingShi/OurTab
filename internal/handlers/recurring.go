package handlers

import (
	"database/sql"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/YeTianXingShi/OurTab/internal/auth"
	"github.com/YeTianXingShi/OurTab/internal/models"
	"github.com/google/uuid"
)

const (
	recurringFreqDay   = "day"
	recurringFreqWeek  = "week"
	recurringFreqMonth = "month"
	recurringFreqYear  = "year"

	recurringMaxAdvanceDays    = 30
	recurringShortLookbackDays = 7  // day / week lookback cap
	recurringLongLookbackDays  = 60 // month / year lookback cap
)

func validatePeriodYM(s string) bool {
	if len(s) != 7 {
		return false
	}
	parsed, err := time.Parse("2006-01", s)
	return err == nil && parsed.Format("2006-01") == s
}

func parseCalendarDate(s string) (time.Time, bool) {
	if len(s) != 10 {
		return time.Time{}, false
	}
	parsed, err := time.Parse("2006-01-02", s)
	if err != nil || parsed.Format("2006-01-02") != s {
		return time.Time{}, false
	}
	return time.Date(parsed.Year(), parsed.Month(), parsed.Day(), 0, 0, 0, 0, time.UTC), true
}

func calendarDayDiff(from, to time.Time) int {
	f := time.Date(from.Year(), from.Month(), from.Day(), 0, 0, 0, 0, time.UTC)
	t := time.Date(to.Year(), to.Month(), to.Day(), 0, 0, 0, 0, time.UTC)
	return int(t.Sub(f) / (24 * time.Hour))
}

func clampedMonthDate(year int, month time.Month, day int) time.Time {
	maxDay := daysInMonth(year, month)
	d := day
	if d < 1 {
		d = 1
	}
	if d > maxDay {
		d = maxDay
	}
	return time.Date(year, month, d, 0, 0, 0, 0, time.UTC)
}

func normalizeRecurringRule(rule *models.RecurringRule, startYM string) {
	switch rule.Frequency {
	case recurringFreqDay, recurringFreqWeek, recurringFreqMonth, recurringFreqYear:
	default:
		rule.Frequency = recurringFreqMonth
	}
	if rule.Interval < 1 {
		rule.Interval = 1
	}
	if rule.AdvanceDays < 0 {
		rule.AdvanceDays = 0
	}
	if rule.AdvanceDays > recurringMaxAdvanceDays {
		rule.AdvanceDays = recurringMaxAdvanceDays
	}
	if _, ok := parseCalendarDate(rule.StartDate); !ok {
		ym := startYM
		if !validatePeriodYM(ym) && len(rule.CreatedAt) >= 7 {
			ym = rule.CreatedAt[:7]
		}
		if parsedYM, err := time.Parse("2006-01", ym); err == nil {
			rule.StartDate = clampedMonthDate(parsedYM.Year(), parsedYM.Month(), rule.DayOfMonth).Format("2006-01-02")
		}
	}
	if rule.DayOfMonth < 1 || rule.DayOfMonth > 31 {
		if sd, ok := parseCalendarDate(rule.StartDate); ok {
			rule.DayOfMonth = sd.Day()
		} else {
			rule.DayOfMonth = 1
		}
	}
	if rule.EndDate != "" {
		if _, ok := parseCalendarDate(rule.EndDate); !ok {
			rule.EndDate = ""
		}
	}
	if rule.Type != "expense" || rule.AmortizeMonths < 1 {
		rule.AmortizeMonths = 1
	} else if rule.AmortizeMonths > MaxAmortizeMonths {
		rule.AmortizeMonths = MaxAmortizeMonths
	}
}

func recurringOccurrenceAt(rule models.RecurringRule, k int) (time.Time, bool) {
	if k < 0 {
		return time.Time{}, false
	}
	start, ok := parseCalendarDate(rule.StartDate)
	if !ok {
		return time.Time{}, false
	}
	interval := rule.Interval
	if interval < 1 {
		interval = 1
	}

	switch rule.Frequency {
	case recurringFreqDay:
		return start.AddDate(0, 0, k*interval), true
	case recurringFreqWeek:
		return start.AddDate(0, 0, k*interval*7), true
	case recurringFreqYear:
		targetYear := start.Year() + k*interval
		return clampedMonthDate(targetYear, start.Month(), start.Day()), true
	default: // month
		anchorDay := rule.DayOfMonth
		if anchorDay < 1 || anchorDay > 31 {
			anchorDay = start.Day()
		}
		totalMonths := (start.Year()*12 + int(start.Month()-1)) + k*interval
		targetYear := totalMonths / 12
		targetMonth := time.Month(totalMonths%12 + 1)
		return clampedMonthDate(targetYear, targetMonth, anchorDay), true
	}
}

// recurringIndexAtOrBefore returns the largest index k >= 0 such that occurrence(k) <= target.
// Returns -1 if start > target or start is invalid.
func recurringIndexAtOrBefore(rule models.RecurringRule, target time.Time) int {
	start, ok := parseCalendarDate(rule.StartDate)
	if !ok {
		return -1
	}
	t := time.Date(target.Year(), target.Month(), target.Day(), 0, 0, 0, 0, time.UTC)
	if start.After(t) {
		return -1
	}
	interval := rule.Interval
	if interval < 1 {
		interval = 1
	}

	var k int
	switch rule.Frequency {
	case recurringFreqDay:
		return calendarDayDiff(start, t) / interval
	case recurringFreqWeek:
		return calendarDayDiff(start, t) / (interval * 7)
	case recurringFreqYear:
		yearDiff := t.Year() - start.Year()
		if yearDiff < 0 {
			return -1
		}
		k = yearDiff / interval
	default: // month
		monthDiff := (t.Year()-start.Year())*12 + int(t.Month()-start.Month())
		if monthDiff < 0 {
			return -1
		}
		k = monthDiff / interval
	}

	for {
		next, ok := recurringOccurrenceAt(rule, k+1)
		if !ok || next.After(t) {
			break
		}
		k++
	}
	for k >= 0 {
		cur, ok := recurringOccurrenceAt(rule, k)
		if !ok || !cur.After(t) {
			break
		}
		k--
	}
	return k
}

func isOccurrenceHandled(handled map[string]bool, ruleID string, due time.Time) bool {
	if handled[ruleID+"|"+due.Format("2006-01-02")] {
		return true
	}
	if handled[ruleID+"|"+due.Format("2006-01")] {
		return true
	}
	return false
}

func computePendingForRule(rule models.RecurringRule, today time.Time, handled map[string]bool) []models.PendingRecurringItem {
	start, ok := parseCalendarDate(rule.StartDate)
	if !ok {
		return nil
	}
	todayUTC := time.Date(today.Year(), today.Month(), today.Day(), 0, 0, 0, 0, time.UTC)
	endDate, hasEnd := parseCalendarDate(rule.EndDate)

	horizon := todayUTC.AddDate(0, 0, rule.AdvanceDays)
	if hasEnd && endDate.Before(horizon) {
		horizon = endDate
	}
	if start.After(horizon) {
		return nil
	}

	withinEnd := func(d time.Time) bool {
		return !hasEnd || !d.After(endDate)
	}

	candidates := make([]time.Time, 0, 4)

	switch rule.Frequency {
	case recurringFreqDay, recurringFreqWeek:
		minDate := todayUTC.AddDate(0, 0, -recurringShortLookbackDays)
		kBeforeMin := recurringIndexAtOrBefore(rule, minDate.AddDate(0, 0, -1))
		k := kBeforeMin + 1
		if k < 0 {
			k = 0
		}
		upcomingAdded := false
		for step := 0; step < 32; step++ {
			due, ok := recurringOccurrenceAt(rule, k+step)
			if !ok || due.After(horizon) || !withinEnd(due) {
				break
			}
			if due.Before(minDate) {
				continue
			}
			if isOccurrenceHandled(handled, rule.ID, due) {
				continue
			}
			if due.After(todayUTC) {
				if upcomingAdded {
					break
				}
				upcomingAdded = true
			}
			candidates = append(candidates, due)
		}
	default: // month / year
		kLast := recurringIndexAtOrBefore(rule, todayUTC)
		if kLast >= 0 {
			lastDue, ok := recurringOccurrenceAt(rule, kLast)
			if ok {
				// If current month's occurrence has already arrived, allow 1 previous occurrence carryover (within 60d)
				if kLast > 0 && lastDue.Year() == todayUTC.Year() && lastDue.Month() == todayUTC.Month() {
					if prevDue, okPrev := recurringOccurrenceAt(rule, kLast-1); okPrev && withinEnd(prevDue) && calendarDayDiff(prevDue, todayUTC) <= recurringLongLookbackDays {
						candidates = append(candidates, prevDue)
					}
				}
				if withinEnd(lastDue) && calendarDayDiff(lastDue, todayUTC) <= recurringLongLookbackDays {
					candidates = append(candidates, lastDue)
				}
			}
		}
		// Advance reminder: next occurrence strictly after today within horizon
		if nextDue, ok := recurringOccurrenceAt(rule, kLast+1); ok && nextDue.After(todayUTC) && !nextDue.After(horizon) && withinEnd(nextDue) {
			candidates = append(candidates, nextDue)
		}
	}

	items := make([]models.PendingRecurringItem, 0, len(candidates))
	for _, due := range candidates {
		if isOccurrenceHandled(handled, rule.ID, due) {
			continue
		}
		daysUntil := calendarDayDiff(todayUTC, due)
		status := "due"
		if daysUntil > 0 {
			status = "upcoming"
		} else if daysUntil < 0 {
			status = "overdue"
		}
		dueStr := due.Format("2006-01-02")
		items = append(items, models.PendingRecurringItem{
			Rule:          rule,
			PeriodYM:      due.Format("2006-01"),
			DueDate:       dueStr,
			EffectiveDate: dueStr,
			Status:        status,
			DaysUntilDue:  daysUntil,
		})
	}
	return items
}

func computeNextDueForRule(rule models.RecurringRule, today time.Time, handled map[string]bool) (nextDue string, ended bool) {
	if _, ok := parseCalendarDate(rule.StartDate); !ok {
		return "", false
	}
	todayUTC := time.Date(today.Year(), today.Month(), today.Day(), 0, 0, 0, 0, time.UTC)
	endDate, hasEnd := parseCalendarDate(rule.EndDate)

	k := recurringIndexAtOrBefore(rule, todayUTC)
	if k < 0 {
		k = 0
	}
	for step := 0; step < 64; step++ {
		due, ok := recurringOccurrenceAt(rule, k+step)
		if !ok {
			break
		}
		if hasEnd && due.After(endDate) {
			return "", true
		}
		if due.Before(todayUTC) {
			continue
		}
		if isOccurrenceHandled(handled, rule.ID, due) {
			continue
		}
		return due.Format("2006-01-02"), false
	}
	if hasEnd {
		return "", true
	}
	return "", false
}

func (s *Server) HandleListRecurring(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	nowLocal := s.now()
	todayStr := nowLocal.Format("2006-01-02")

	rows, err := s.Store.DB.Query(`
		SELECT r.id, r.user_id, r.title, r.type, r.amount_cents, r.category_id,
		       c.name, c.icon, c.color, r.scope, r.day_of_month,
		       COALESCE(r.frequency, 'month'), COALESCE(r.interval_value, 1),
		       COALESCE(r.start_date, ''), COALESCE(r.end_date, ''), COALESCE(r.advance_days, 0),
		       COALESCE(r.amortize_months, 1), COALESCE(r.start_ym, ''), r.note, r.active, r.created_at
		FROM recurring_rules r
		JOIN categories c ON c.id = r.category_id
		WHERE r.user_id = ?
		ORDER BY r.active DESC, r.created_at DESC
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
		var startYM string
		if err := rows.Scan(
			&item.ID, &item.UserID, &item.Title, &item.Type, &item.AmountCents, &item.CategoryID,
			&item.CategoryName, &item.CategoryIcon, &item.CategoryColor, &item.Scope,
			&item.DayOfMonth, &item.Frequency, &item.Interval,
			&item.StartDate, &item.EndDate, &item.AdvanceDays,
			&item.AmortizeMonths, &startYM, &item.Note, &activeInt, &item.CreatedAt,
		); err != nil {
			writeError(w, http.StatusInternalServerError, "解析周期规则失败")
			return
		}
		item.Active = activeInt == 1
		normalizeRecurringRule(&item, startYM)
		list = append(list, item)
	}
	if err := rows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, "遍历周期规则失败")
		return
	}

	// Load handled occurrences from today onward (including current month YYYY-MM fallback) to compute accurate nextDueDate
	handled := make(map[string]bool)
	occRows, err := s.Store.DB.Query(`
		SELECT o.rule_id, o.period_ym
		FROM recurring_occurrences o
		JOIN recurring_rules r ON r.id = o.rule_id
		WHERE r.user_id = ? AND (o.period_ym >= ? OR o.period_ym = ?)
	`, myID, todayStr, nowLocal.Format("2006-01"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取周期处理记录失败")
		return
	}
	defer occRows.Close()
	for occRows.Next() {
		var rid, key string
		if err := occRows.Scan(&rid, &key); err != nil {
			writeError(w, http.StatusInternalServerError, "解析周期处理记录失败")
			return
		}
		handled[rid+"|"+key] = true
	}
	if err := occRows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, "遍历周期处理记录失败")
		return
	}

	for i := range list {
		nextDue, ended := computeNextDueForRule(list[i], nowLocal, handled)
		list[i].NextDueDate = nextDue
		list[i].Ended = ended
	}

	// Sort: active & not ended (by nextDueDate ASC), then paused & not ended, then ended
	sort.SliceStable(list, func(i, j int) bool {
		rank := func(r models.RecurringRule) int {
			if r.Ended {
				return 2
			}
			if !r.Active {
				return 1
			}
			return 0
		}
		ri, rj := rank(list[i]), rank(list[j])
		if ri != rj {
			return ri < rj
		}
		if list[i].NextDueDate != list[j].NextDueDate {
			if list[i].NextDueDate == "" {
				return false
			}
			if list[j].NextDueDate == "" {
				return true
			}
			return list[i].NextDueDate < list[j].NextDueDate
		}
		return list[i].CreatedAt > list[j].CreatedAt
	})

	writeJSON(w, http.StatusOK, map[string]any{"rules": list})
}

type recurringPayload struct {
	Title          string `json:"title"`
	Type           string `json:"type"`
	AmountCents    int64  `json:"amountCents"`
	CategoryID     string `json:"categoryId"`
	Scope          string `json:"scope"`
	Frequency      string `json:"frequency"`
	Interval       int    `json:"interval"`
	StartDate      string `json:"startDate"`
	EndDate        string `json:"endDate"`
	AdvanceDays    int    `json:"advanceDays"`
	AmortizeMonths int    `json:"amortizeMonths"`
	DayOfMonth     int    `json:"dayOfMonth"`
	Note           string `json:"note"`
	Active         *bool  `json:"active"`
}

func validateRecurringPayload(req *recurringPayload, nowLocal time.Time) (freq string, interval int, startDate string, endDate string, advanceDays int, amortizeMonths int, dayOfMonth int, errMsg string) {
	req.Title = strings.TrimSpace(req.Title)
	if req.Title == "" || utf8.RuneCountInString(req.Title) > 32 {
		return "", 0, "", "", 0, 0, 0, "账单名称需在 1-32 字以内"
	}
	if req.Type != "expense" && req.Type != "income" {
		return "", 0, "", "", 0, 0, 0, "类型无效"
	}
	if req.AmountCents <= 0 || req.AmountCents > MaxAmountCents {
		return "", 0, "", "", 0, 0, 0, "金额需大于 0 且不超过 1 亿元"
	}
	amortizeMonths, errMsg = normalizeAmortizeMonths(req.Type, req.AmortizeMonths)
	if errMsg != "" {
		return "", 0, "", "", 0, 0, 0, errMsg
	}
	if req.Scope != "personal" && req.Scope != "shared" {
		req.Scope = "personal"
	}

	freq = strings.TrimSpace(req.Frequency)
	if freq == "" {
		freq = recurringFreqMonth
	}
	switch freq {
	case recurringFreqDay, recurringFreqWeek, recurringFreqMonth, recurringFreqYear:
	default:
		return "", 0, "", "", 0, 0, 0, "重复周期单位无效"
	}

	interval = req.Interval
	if interval == 0 {
		interval = 1
	}
	maxInterval := 60
	switch freq {
	case recurringFreqDay:
		maxInterval = 365
	case recurringFreqWeek:
		maxInterval = 52
	case recurringFreqMonth:
		maxInterval = 60
	case recurringFreqYear:
		maxInterval = 10
	}
	if interval < 1 || interval > maxInterval {
		return "", 0, "", "", 0, 0, 0, fmt.Sprintf("重复间隔需在 1-%d 之间", maxInterval)
	}

	advanceDays = req.AdvanceDays
	if advanceDays < 0 || advanceDays > recurringMaxAdvanceDays {
		return "", 0, "", "", 0, 0, 0, fmt.Sprintf("提前提醒天数需在 0-%d 天之间", recurringMaxAdvanceDays)
	}

	startDate = strings.TrimSpace(req.StartDate)
	if startDate != "" {
		parsedStart, ok := parseCalendarDate(startDate)
		if !ok || parsedStart.Year() < 2000 || parsedStart.Year() > 2100 {
			return "", 0, "", "", 0, 0, 0, "首次到期日格式必须为 YYYY-MM-DD"
		}
		dayOfMonth = parsedStart.Day()
	} else {
		// Backward-compatible legacy payload with dayOfMonth only
		if freq != recurringFreqMonth {
			return "", 0, "", "", 0, 0, 0, "请选择首次到期日"
		}
		if req.DayOfMonth < 1 || req.DayOfMonth > 31 {
			return "", 0, "", "", 0, 0, 0, "每月提醒日期需在 1-31 号之间"
		}
		dayOfMonth = req.DayOfMonth
		curMax := daysInMonth(nowLocal.Year(), nowLocal.Month())
		effDay := dayOfMonth
		if effDay > curMax {
			effDay = curMax
		}
		if nowLocal.Day() > effDay {
			nextMonth := time.Date(nowLocal.Year(), nowLocal.Month()+1, 1, 0, 0, 0, 0, time.UTC)
			startDate = clampedMonthDate(nextMonth.Year(), nextMonth.Month(), dayOfMonth).Format("2006-01-02")
		} else {
			startDate = clampedMonthDate(nowLocal.Year(), nowLocal.Month(), dayOfMonth).Format("2006-01-02")
		}
	}

	endDate = strings.TrimSpace(req.EndDate)
	if endDate != "" {
		parsedEnd, ok := parseCalendarDate(endDate)
		if !ok || parsedEnd.Year() < 2000 || parsedEnd.Year() > 2100 {
			return "", 0, "", "", 0, 0, 0, "截止日期格式必须为 YYYY-MM-DD"
		}
		if endDate < startDate {
			return "", 0, "", "", 0, 0, 0, "截止日期不能早于首次到期日"
		}
	}

	return freq, interval, startDate, endDate, advanceDays, amortizeMonths, dayOfMonth, ""
}

func (s *Server) HandleCreateRecurring(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	var req recurringPayload
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "请求格式不正确")
		return
	}

	nowLocal := s.now()
	freq, interval, startDate, endDate, advanceDays, amortizeMonths, dayOfMonth, errMsg := validateRecurringPayload(&req, nowLocal)
	if errMsg != "" {
		writeError(w, http.StatusBadRequest, errMsg)
		return
	}

	var catType string
	if err := s.Store.DB.QueryRow(`SELECT type FROM categories WHERE id = ?`, req.CategoryID).Scan(&catType); err != nil || catType != req.Type {
		writeError(w, http.StatusBadRequest, "分类无效或与收支类型不匹配")
		return
	}

	id := uuid.NewString()
	nowUTC := time.Now().UTC().Format(time.RFC3339)
	activeInt := 1
	if req.Active != nil && !*req.Active {
		activeInt = 0
	}
	startYM := startDate[:7]

	if _, err := s.Store.DB.Exec(`
		INSERT INTO recurring_rules (
			id, user_id, title, type, amount_cents, category_id, scope,
			day_of_month, frequency, interval_value, start_date, end_date, advance_days, amortize_months,
			note, active, start_ym, created_at
		)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, id, myID, req.Title, req.Type, req.AmountCents, req.CategoryID, req.Scope,
		dayOfMonth, freq, interval, startDate, endDate, advanceDays, amortizeMonths,
		strings.TrimSpace(req.Note), activeInt, startYM, nowUTC); err != nil {
		writeError(w, http.StatusInternalServerError, "创建周期规则失败")
		return
	}

	writeJSON(w, http.StatusCreated, map[string]string{"id": id})
}

func (s *Server) HandleUpdateRecurring(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	id := r.PathValue("id")

	var ownerID, existingStartDate, existingEndDate, existingFreq string
	var existingInterval, existingAdvance, existingAmortize, existingDay int
	err := s.Store.DB.QueryRow(`
		SELECT user_id, COALESCE(frequency, 'month'), COALESCE(interval_value, 1),
		       COALESCE(start_date, ''), COALESCE(end_date, ''), COALESCE(advance_days, 0),
		       COALESCE(amortize_months, 1), day_of_month
		FROM recurring_rules WHERE id = ?
	`, id).Scan(&ownerID, &existingFreq, &existingInterval, &existingStartDate, &existingEndDate, &existingAdvance, &existingAmortize, &existingDay)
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

	// Preserve existing schedule fields when legacy callers update without passing new fields
	if strings.TrimSpace(req.Frequency) == "" && strings.TrimSpace(req.StartDate) == "" {
		req.Frequency = existingFreq
		if req.Interval == 0 {
			req.Interval = existingInterval
		}
		if req.StartDate == "" && req.DayOfMonth == existingDay {
			req.StartDate = existingStartDate
		}
		if req.EndDate == "" {
			req.EndDate = existingEndDate
		}
		if req.AdvanceDays == 0 {
			req.AdvanceDays = existingAdvance
		}
		if req.AmortizeMonths == 0 && req.Type == "expense" {
			req.AmortizeMonths = existingAmortize
		}
	}

	nowLocal := s.now()
	freq, interval, startDate, endDate, advanceDays, amortizeMonths, dayOfMonth, errMsg := validateRecurringPayload(&req, nowLocal)
	if errMsg != "" {
		writeError(w, http.StatusBadRequest, errMsg)
		return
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
	startYM := startDate[:7]

	if _, err := s.Store.DB.Exec(`
		UPDATE recurring_rules
		SET title = ?, type = ?, amount_cents = ?, category_id = ?, scope = ?,
		    day_of_month = ?, frequency = ?, interval_value = ?, start_date = ?, end_date = ?, advance_days = ?, amortize_months = ?,
		    start_ym = ?, note = ?, active = ?
		WHERE id = ? AND user_id = ?
	`, req.Title, req.Type, req.AmountCents, req.CategoryID, req.Scope,
		dayOfMonth, freq, interval, startDate, endDate, advanceDays, amortizeMonths,
		startYM, strings.TrimSpace(req.Note), activeInt, id, myID); err != nil {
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

// HandleListPendingRecurring returns active recurring occurrences that are overdue (within adaptive lookback),
// due today, or within their configured advance reminder window, and have not yet been confirmed or skipped.
// Never auto-deducts budget.
func (s *Server) HandleListPendingRecurring(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	now := s.now()
	if rawDate := strings.TrimSpace(r.URL.Query().Get("date")); rawDate != "" {
		if parsed, err := time.ParseInLocation("2006-01-02", rawDate, s.tzLocation()); err == nil {
			now = parsed
		}
	}

	rows, err := s.Store.DB.Query(`
		SELECT r.id, r.user_id, r.title, r.type, r.amount_cents, r.category_id,
		       c.name, c.icon, c.color, r.scope, r.day_of_month,
		       COALESCE(r.frequency, 'month'), COALESCE(r.interval_value, 1),
		       COALESCE(r.start_date, ''), COALESCE(r.end_date, ''), COALESCE(r.advance_days, 0),
		       COALESCE(r.amortize_months, 1), COALESCE(r.start_ym, ''), r.note, r.active, r.created_at
		FROM recurring_rules r
		JOIN categories c ON c.id = r.category_id
		WHERE r.user_id = ? AND r.active = 1
		ORDER BY r.created_at ASC
	`, myID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取待确认账单失败")
		return
	}
	defer rows.Close()

	rules := make([]models.RecurringRule, 0)
	for rows.Next() {
		var rule models.RecurringRule
		var activeInt int
		var startYM string
		if err := rows.Scan(
			&rule.ID, &rule.UserID, &rule.Title, &rule.Type, &rule.AmountCents, &rule.CategoryID,
			&rule.CategoryName, &rule.CategoryIcon, &rule.CategoryColor, &rule.Scope,
			&rule.DayOfMonth, &rule.Frequency, &rule.Interval,
			&rule.StartDate, &rule.EndDate, &rule.AdvanceDays,
			&rule.AmortizeMonths, &startYM, &rule.Note, &activeInt, &rule.CreatedAt,
		); err != nil {
			writeError(w, http.StatusInternalServerError, "解析待确认账单失败")
			return
		}
		rule.Active = activeInt == 1
		normalizeRecurringRule(&rule, startYM)
		rules = append(rules, rule)
	}
	if err := rows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, "遍历待确认账单失败")
		return
	}

	// Fetch handled occurrences within lookback..horizon window (plus legacy YYYY-MM rows)
	todayUTC := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	minDateStr := todayUTC.AddDate(0, 0, -(recurringLongLookbackDays + 5)).Format("2006-01-02")
	maxDateStr := todayUTC.AddDate(0, 0, recurringMaxAdvanceDays+5).Format("2006-01-02")
	minYMStr := todayUTC.AddDate(0, -3, 0).Format("2006-01")
	maxYMStr := todayUTC.AddDate(0, 2, 0).Format("2006-01")

	handled := make(map[string]bool)
	occRows, err := s.Store.DB.Query(`
		SELECT o.rule_id, o.period_ym
		FROM recurring_occurrences o
		JOIN recurring_rules r ON r.id = o.rule_id
		WHERE r.user_id = ?
		  AND ((length(o.period_ym) = 10 AND o.period_ym BETWEEN ? AND ?)
		       OR (length(o.period_ym) = 7 AND o.period_ym BETWEEN ? AND ?))
	`, myID, minDateStr, maxDateStr, minYMStr, maxYMStr)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取周期确认记录失败")
		return
	}
	defer occRows.Close()
	for occRows.Next() {
		var rid, key string
		if err := occRows.Scan(&rid, &key); err != nil {
			writeError(w, http.StatusInternalServerError, "解析周期确认记录失败")
			return
		}
		handled[rid+"|"+key] = true
	}
	if err := occRows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, "遍历周期确认记录失败")
		return
	}

	pending := make([]models.PendingRecurringItem, 0)
	for _, rule := range rules {
		items := computePendingForRule(rule, now, handled)
		pending = append(pending, items...)
	}

	sort.SliceStable(pending, func(i, j int) bool {
		if pending[i].DueDate != pending[j].DueDate {
			return pending[i].DueDate < pending[j].DueDate
		}
		return pending[i].Rule.CreatedAt < pending[j].Rule.CreatedAt
	})

	writeJSON(w, http.StatusOK, map[string]any{"pending": pending})
}

func resolveOccurrenceKey(ruleDayOfMonth int, dueDate, periodYM string, nowLocal time.Time) (string, bool) {
	dueDate = strings.TrimSpace(dueDate)
	if dueDate != "" {
		if _, ok := parseCalendarDate(dueDate); !ok {
			return "", false
		}
		return dueDate, true
	}

	periodYM = strings.TrimSpace(periodYM)
	if periodYM == "" {
		return nowLocal.Format("2006-01-02"), true
	}
	if len(periodYM) == 10 {
		if _, ok := parseCalendarDate(periodYM); !ok {
			return "", false
		}
		return periodYM, true
	}
	if validatePeriodYM(periodYM) {
		parsed, _ := time.Parse("2006-01", periodYM)
		return clampedMonthDate(parsed.Year(), parsed.Month(), ruleDayOfMonth).Format("2006-01-02"), true
	}
	return "", false
}

type confirmRecurringRequest struct {
	DueDate        string  `json:"dueDate"`
	PeriodYM       string  `json:"periodYm"`
	AmountCents    *int64  `json:"amountCents"`
	OccurredOn     string  `json:"occurredOn"`
	Note           *string `json:"note"`
	Scope          string  `json:"scope"`
	AmortizeMonths *int    `json:"amortizeMonths"`
}

func (s *Server) HandleConfirmRecurring(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	ruleID := r.PathValue("id")

	var req confirmRecurringRequest
	_ = decodeJSON(r, &req)

	tx, err := s.Store.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "启动确认事务失败")
		return
	}
	defer tx.Rollback()

	var rule models.RecurringRule
	var activeInt int
	err = tx.QueryRow(`
		SELECT id, user_id, title, type, amount_cents, category_id, scope, day_of_month, COALESCE(amortize_months, 1), note, active
		FROM recurring_rules WHERE id = ? AND user_id = ?
	`, ruleID, myID).Scan(
		&rule.ID, &rule.UserID, &rule.Title, &rule.Type, &rule.AmountCents,
		&rule.CategoryID, &rule.Scope, &rule.DayOfMonth, &rule.AmortizeMonths, &rule.Note, &activeInt,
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

	occKey, ok := resolveOccurrenceKey(rule.DayOfMonth, req.DueDate, req.PeriodYM, s.now())
	if !ok {
		writeError(w, http.StatusBadRequest, "期次日期格式不正确，需为 YYYY-MM-DD 或 YYYY-MM")
		return
	}

	var exists int
	if err := tx.QueryRow(
		`SELECT COUNT(*) FROM recurring_occurrences WHERE rule_id = ? AND (period_ym = ? OR period_ym = ?)`,
		ruleID, occKey, occKey[:7],
	).Scan(&exists); err != nil {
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
	amortizeMonths := rule.AmortizeMonths
	if rule.Type != "expense" || amortizeMonths < 1 {
		amortizeMonths = 1
	}
	if req.AmortizeMonths != nil {
		normalized, errMsg := normalizeAmortizeMonths(rule.Type, *req.AmortizeMonths)
		if errMsg != "" {
			writeError(w, http.StatusBadRequest, errMsg)
			return
		}
		amortizeMonths = normalized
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
		INSERT INTO transactions (id, user_id, type, amount_cents, category_id, scope, occurred_on, note, image_path, recurring_rule_id, amortize_months, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?)
	`, txID, myID, rule.Type, amount, rule.CategoryID, scope, occurredOn, note, rule.ID, amortizeMonths, now, now); err != nil {
		writeError(w, http.StatusInternalServerError, "生成入账记录失败")
		return
	}

	if _, err := tx.Exec(`
		INSERT INTO recurring_occurrences (id, rule_id, period_ym, status, transaction_id, acted_at)
		VALUES (?, ?, ?, 'confirmed', ?, ?)
	`, uuid.NewString(), rule.ID, occKey, txID, now); err != nil {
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
	DueDate  string `json:"dueDate"`
	PeriodYM string `json:"periodYm"`
}

func (s *Server) HandleSkipRecurring(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	ruleID := r.PathValue("id")

	var req skipRecurringRequest
	_ = decodeJSON(r, &req)

	var ownerID string
	var activeInt, dayOfMonth int
	err := s.Store.DB.QueryRow(
		`SELECT user_id, active, day_of_month FROM recurring_rules WHERE id = ?`, ruleID,
	).Scan(&ownerID, &activeInt, &dayOfMonth)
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

	occKey, ok := resolveOccurrenceKey(dayOfMonth, req.DueDate, req.PeriodYM, s.now())
	if !ok {
		writeError(w, http.StatusBadRequest, "期次日期格式不正确，需为 YYYY-MM-DD 或 YYYY-MM")
		return
	}

	now := time.Now().UTC().Format(time.RFC3339)
	if _, err := s.Store.DB.Exec(`
		INSERT OR IGNORE INTO recurring_occurrences (id, rule_id, period_ym, status, acted_at)
		VALUES (?, ?, ?, 'skipped', ?)
	`, uuid.NewString(), ruleID, occKey, now); err != nil {
		writeError(w, http.StatusInternalServerError, "跳过本期失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"skipped": true})
}
