package handlers

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/YeTianXingShi/OurTab/internal/auth"
	"github.com/YeTianXingShi/OurTab/internal/models"
	"github.com/google/uuid"
)

func (s *Server) computeUserBudgetSummary(u *models.User, ref time.Time) (*models.BudgetSummary, error) {
	loc := ref.Location()
	start, end := computeBudgetCycle(ref, u.CycleStartDay)
	startStr := start.Format("2006-01-02")
	endStr := end.Format("2006-01-02")
	targetIdx := cycleMonthIndex(start)
	lookbackStartStr := start.AddDate(0, -MaxAmortizeMonths, 0).Format("2006-01-02")

	daysTotal := calendarDaysInclusive(start, end)
	today := time.Date(ref.Year(), ref.Month(), ref.Day(), 0, 0, 0, 0, loc)
	daysLeft := calendarDaysInclusive(today, end)
	if daysLeft < 1 {
		daysLeft = 1
	}

	var totalBudget int64
	err := s.Store.DB.QueryRow(
		`SELECT amount_cents FROM budgets WHERE user_id = ? AND category_id = ''`, u.ID,
	).Scan(&totalBudget)
	if err == sql.ErrNoRows {
		totalBudget = 0
	} else if err != nil {
		return nil, err
	}

	var totalIncome int64
	if err := s.Store.DB.QueryRow(`
		SELECT COALESCE(SUM(
			CASE
				WHEN type = 'income' THEN amount_cents
				WHEN type = 'side_cost' THEN -amount_cents
				ELSE 0
			END
		), 0)
		FROM transactions
		WHERE user_id = ? AND type IN ('income', 'side_cost') AND occurred_on >= ? AND occurred_on <= ?
	`, u.ID, startStr, endStr).Scan(&totalIncome); err != nil {
		return nil, err
	}

	expRows, err := s.Store.DB.Query(`
		SELECT t.id, t.client_id, t.user_id, u.display_name, u.avatar,
		       t.type, t.amount_cents, t.category_id, c.name, c.icon, c.color,
		       t.scope, t.occurred_on, t.note, t.image_path, t.recurring_rule_id,
		       COALESCE(t.amortize_months, 1), t.created_at, t.updated_at
		FROM transactions t
		JOIN users u ON u.id = t.user_id
		JOIN categories c ON c.id = t.category_id
		WHERE t.user_id = ? AND t.type = 'expense'
		  AND (
		    (t.occurred_on >= ? AND t.occurred_on <= ?)
		    OR (t.amortize_months > 1 AND t.occurred_on >= ? AND t.occurred_on < ?)
		  )
		ORDER BY t.occurred_on DESC, t.created_at DESC, t.id DESC
	`, u.ID, startStr, endStr, lookbackStartStr, startStr)
	if err != nil {
		return nil, err
	}
	defer expRows.Close()

	var totalSpent, amortizedSpent int64
	spentByCat := make(map[string]int64)
	amortizedItems := make([]models.AmortizedBudgetItem, 0)

	for expRows.Next() {
		var t models.Transaction
		var clientID sql.NullString
		var recurringID sql.NullString
		if err := expRows.Scan(
			&t.ID, &clientID, &t.UserID, &t.UserName, &t.UserAvatar,
			&t.Type, &t.AmountCents, &t.CategoryID, &t.CategoryName, &t.CategoryIcon, &t.CategoryColor,
			&t.Scope, &t.OccurredOn, &t.Note, &t.ImagePath, &recurringID,
			&t.AmortizeMonths, &t.CreatedAt, &t.UpdatedAt,
		); err != nil {
			return nil, err
		}
		if t.AmortizeMonths < 1 {
			t.AmortizeMonths = 1
		}
		if clientID.Valid {
			t.ClientID = clientID.String
		}
		if recurringID.Valid {
			v := recurringID.String
			t.RecurringRuleID = &v
		}

		txDate, parseErr := time.ParseInLocation("2006-01-02", t.OccurredOn, loc)
		if parseErr != nil {
			continue
		}
		txCycleStart, _ := computeBudgetCycle(txDate, u.CycleStartDay)
		offset := targetIdx - cycleMonthIndex(txCycleStart)
		if offset < 0 || offset >= t.AmortizeMonths {
			continue
		}
		periodAmt := amortizedPeriodAmount(t.AmountCents, t.AmortizeMonths, offset)
		totalSpent += periodAmt
		spentByCat[t.CategoryID] += periodAmt
		if t.AmortizeMonths > 1 {
			amortizedSpent += periodAmt
			amortizedItems = append(amortizedItems, models.AmortizedBudgetItem{
				Transaction:       t,
				PeriodIndex:       offset + 1,
				AmortizeMonths:    t.AmortizeMonths,
				PeriodAmountCents: periodAmt,
			})
		}
	}
	if err := expRows.Err(); err != nil {
		return nil, err
	}

	rows, err := s.Store.DB.Query(`
		SELECT b.category_id, c.name, c.icon, c.color, b.amount_cents
		FROM budgets b
		JOIN categories c ON c.id = b.category_id
		WHERE b.user_id = ? AND b.category_id != '' AND b.amount_cents > 0 AND c.is_archived = 0
		ORDER BY c.sort_order ASC
	`, u.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	catBudgets := make([]models.CategoryBudgetItem, 0)
	for rows.Next() {
		var item models.CategoryBudgetItem
		if err := rows.Scan(&item.CategoryID, &item.CategoryName, &item.CategoryIcon, &item.CategoryColor, &item.BudgetCents); err != nil {
			return nil, err
		}
		item.SpentCents = spentByCat[item.CategoryID]
		item.RemainCents = item.BudgetCents - item.SpentCents
		catBudgets = append(catBudgets, item)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	remain := totalBudget - totalSpent
	var dailyAvail int64
	if remain > 0 && daysLeft > 0 {
		dailyAvail = remain / int64(daysLeft)
	}

	return &models.BudgetSummary{
		CycleStart:          startStr,
		CycleEnd:            endStr,
		CycleStartDay:       u.CycleStartDay,
		DaysTotal:           daysTotal,
		DaysLeft:            daysLeft,
		TotalBudgetCents:    totalBudget,
		TotalSpentCents:     totalSpent,
		AmortizedSpentCents: amortizedSpent,
		TotalIncomeCents:    totalIncome,
		RemainingCents:      remain,
		DailyAvailableCents: dailyAvail,
		CategoryBudgets:     catBudgets,
		AmortizedItems:      amortizedItems,
	}, nil
}

func (s *Server) HandleGetBudgetSummary(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	view := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("view")))
	if view == "" {
		view = "mine"
	}

	ref := s.now()
	if rawDate := strings.TrimSpace(r.URL.Query().Get("date")); rawDate != "" {
		if parsed, err := time.ParseInLocation("2006-01-02", rawDate, s.tzLocation()); err == nil {
			ref = parsed
		}
	}

	me, err := s.getUserByID(myID)
	if err != nil || me == nil {
		writeError(w, http.StatusUnauthorized, "用户不存在")
		return
	}

	if view == "mine" {
		summary, err := s.computeUserBudgetSummary(me, ref)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "计算预算汇总失败")
			return
		}
		summary.ViewScope = "mine"
		writeJSON(w, http.StatusOK, summary)
		return
	}

	partner, err := s.getPartnerUser(myID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取伴侣信息失败")
		return
	}

	if view == "partner" {
		if partner == nil {
			writeJSON(w, http.StatusOK, &models.BudgetSummary{
				ViewScope:       "partner",
				CategoryBudgets: []models.CategoryBudgetItem{},
				AmortizedItems:  []models.AmortizedBudgetItem{},
			})
			return
		}
		summary, err := s.computeUserBudgetSummary(partner, ref)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "计算伴侣预算失败")
			return
		}
		summary.ViewScope = "partner"
		writeJSON(w, http.StatusOK, summary)
		return
	}

	// "both": combined active-cycle totals without comparing individual contributions
	mySum, err := s.computeUserBudgetSummary(me, ref)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "计算预算汇总失败")
		return
	}
	combined := *mySum
	combined.ViewScope = "both"
	combined.AmortizedItems = append([]models.AmortizedBudgetItem{}, mySum.AmortizedItems...)

	if partner != nil {
		partnerSum, err := s.computeUserBudgetSummary(partner, ref)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "计算伴侣预算失败")
			return
		}
		combined.TotalBudgetCents += partnerSum.TotalBudgetCents
		combined.TotalSpentCents += partnerSum.TotalSpentCents
		combined.AmortizedSpentCents += partnerSum.AmortizedSpentCents
		combined.TotalIncomeCents += partnerSum.TotalIncomeCents
		combined.RemainingCents = combined.TotalBudgetCents - combined.TotalSpentCents
		if combined.RemainingCents > 0 && combined.DaysLeft > 0 {
			combined.DailyAvailableCents = combined.RemainingCents / int64(combined.DaysLeft)
		} else {
			combined.DailyAvailableCents = 0
		}

		// Merge category budgets by categoryId
		catMap := make(map[string]int)
		mergedCats := make([]models.CategoryBudgetItem, 0, len(mySum.CategoryBudgets)+len(partnerSum.CategoryBudgets))
		for _, item := range mySum.CategoryBudgets {
			catMap[item.CategoryID] = len(mergedCats)
			mergedCats = append(mergedCats, item)
		}
		for _, item := range partnerSum.CategoryBudgets {
			if idx, ok := catMap[item.CategoryID]; ok {
				mergedCats[idx].BudgetCents += item.BudgetCents
				mergedCats[idx].SpentCents += item.SpentCents
				mergedCats[idx].RemainCents = mergedCats[idx].BudgetCents - mergedCats[idx].SpentCents
			} else {
				catMap[item.CategoryID] = len(mergedCats)
				mergedCats = append(mergedCats, item)
			}
		}
		combined.CategoryBudgets = mergedCats

		combined.AmortizedItems = append(combined.AmortizedItems, partnerSum.AmortizedItems...)
		sort.SliceStable(combined.AmortizedItems, func(i, j int) bool {
			a, b := combined.AmortizedItems[i].Transaction, combined.AmortizedItems[j].Transaction
			if a.OccurredOn != b.OccurredOn {
				return a.OccurredOn > b.OccurredOn
			}
			if a.CreatedAt != b.CreatedAt {
				return a.CreatedAt > b.CreatedAt
			}
			return a.ID > b.ID
		})
	}

	writeJSON(w, http.StatusOK, &combined)
}

type upsertBudgetsRequest struct {
	TotalBudgetCents int64 `json:"totalBudgetCents"`
	CycleStartDay    *int  `json:"cycleStartDay"`
	CategoryBudgets  []struct {
		CategoryID  string `json:"categoryId"`
		BudgetCents int64  `json:"budgetCents"`
	} `json:"categoryBudgets"`
}

func (s *Server) HandleSaveBudgets(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	var req upsertBudgetsRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "请求格式不正确")
		return
	}
	if req.TotalBudgetCents < 0 || req.TotalBudgetCents > MaxAmountCents {
		writeError(w, http.StatusBadRequest, "预算金额需在 0 至 1 亿元之间")
		return
	}

	type cleanCatBudget struct {
		CategoryID  string
		BudgetCents int64
	}
	seenCats := make(map[string]struct{}, len(req.CategoryBudgets))
	validCats := make([]cleanCatBudget, 0, len(req.CategoryBudgets))
	var catSumCents int64

	for _, cb := range req.CategoryBudgets {
		catID := strings.TrimSpace(cb.CategoryID)
		if catID == "" {
			continue
		}
		if cb.BudgetCents < 0 || cb.BudgetCents > MaxAmountCents {
			writeError(w, http.StatusBadRequest, "分类子预算金额无效")
			return
		}
		if cb.BudgetCents == 0 {
			continue
		}
		if _, dup := seenCats[catID]; dup {
			writeError(w, http.StatusBadRequest, "存在重复的支出分类子预算，请合并后再保存")
			return
		}
		seenCats[catID] = struct{}{}
		validCats = append(validCats, cleanCatBudget{CategoryID: catID, BudgetCents: cb.BudgetCents})
		catSumCents += cb.BudgetCents
		if catSumCents > MaxAmountCents {
			writeError(w, http.StatusBadRequest, "分类子预算累计金额超出上限")
			return
		}
	}

	if len(validCats) > 0 {
		if req.TotalBudgetCents <= 0 {
			writeError(w, http.StatusBadRequest, "请先设置大于 0 的月度总预算，再分配分类子预算")
			return
		}
		if catSumCents != req.TotalBudgetCents {
			writeError(
				w,
				http.StatusBadRequest,
				fmt.Sprintf("分类子预算累计（¥%.2f）必须等于月度总预算（¥%.2f）", float64(catSumCents)/100, float64(req.TotalBudgetCents)/100),
			)
			return
		}
	}

	// Validate all expense categories in one query instead of N+1 inside the transaction loop
	validExpenseCats := make(map[string]bool)
	if len(validCats) > 0 {
		catRows, err := s.Store.DB.Query(`SELECT id FROM categories WHERE type = 'expense' AND is_archived = 0`)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "校验支出分类失败")
			return
		}
		for catRows.Next() {
			var cid string
			if err := catRows.Scan(&cid); err != nil {
				catRows.Close()
				writeError(w, http.StatusInternalServerError, "读取支出分类失败")
				return
			}
			validExpenseCats[cid] = true
		}
		catErr := catRows.Err()
		catRows.Close()
		if catErr != nil {
			writeError(w, http.StatusInternalServerError, "校验支出分类失败")
			return
		}
		for _, cb := range validCats {
			if !validExpenseCats[cb.CategoryID] {
				writeError(w, http.StatusBadRequest, "分类子预算仅支持有效的支出分类")
				return
			}
		}
	}

	tx, err := s.Store.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "启动预算保存事务失败")
		return
	}
	defer tx.Rollback()

	now := time.Now().UTC().Format(time.RFC3339)
	effectiveCycleDay := 1

	if req.CycleStartDay != nil {
		if *req.CycleStartDay < 1 || *req.CycleStartDay > 28 {
			writeError(w, http.StatusBadRequest, "每月预算起始日需在 1-28 号之间")
			return
		}
		effectiveCycleDay = *req.CycleStartDay
		if _, err := tx.Exec(`UPDATE users SET cycle_start_day = ? WHERE id = ?`, effectiveCycleDay, myID); err != nil {
			writeError(w, http.StatusInternalServerError, "更新预算周期失败")
			return
		}
	} else {
		if err := tx.QueryRow(`SELECT cycle_start_day FROM users WHERE id = ?`, myID).Scan(&effectiveCycleDay); err != nil {
			writeError(w, http.StatusInternalServerError, "读取预算周期失败")
			return
		}
	}

	// Upsert total budget (category_id = '')
	if _, err := tx.Exec(`
		INSERT INTO budgets (id, user_id, category_id, amount_cents, updated_at)
		VALUES (?, ?, '', ?, ?)
		ON CONFLICT(user_id, category_id) DO UPDATE SET amount_cents = excluded.amount_cents, updated_at = excluded.updated_at
	`, uuid.NewString(), myID, req.TotalBudgetCents, now); err != nil {
		writeError(w, http.StatusInternalServerError, "保存总预算失败")
		return
	}

	// Replace category sub-budgets cleanly
	if _, err := tx.Exec(`DELETE FROM budgets WHERE user_id = ? AND category_id != ''`, myID); err != nil {
		writeError(w, http.StatusInternalServerError, "重置分类预算失败")
		return
	}
	snapshotCats := make([]budgetSnapshotCat, 0, len(validCats))
	for _, cb := range validCats {
		if _, err := tx.Exec(`
			INSERT INTO budgets (id, user_id, category_id, amount_cents, updated_at)
			VALUES (?, ?, ?, ?, ?)
		`, uuid.NewString(), myID, cb.CategoryID, cb.BudgetCents, now); err != nil {
			writeError(w, http.StatusInternalServerError, "保存分类预算失败")
			return
		}
		snapshotCats = append(snapshotCats, budgetSnapshotCat{
			CategoryID:  cb.CategoryID,
			BudgetCents: cb.BudgetCents,
		})
	}

	// Record/update current-cycle budget snapshot so future edits never mutate completed past cycles
	catJSON, err := json.Marshal(snapshotCats)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "序列化分类预算快照失败")
		return
	}
	cycleStart, cycleEnd := computeBudgetCycle(s.now(), effectiveCycleDay)
	if _, err := tx.Exec(`
		INSERT INTO budget_snapshots (
			id, user_id, cycle_start, cycle_end, cycle_start_day,
			total_budget_cents, category_budgets_json, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(user_id, cycle_start) DO UPDATE SET
			cycle_end = excluded.cycle_end,
			cycle_start_day = excluded.cycle_start_day,
			total_budget_cents = excluded.total_budget_cents,
			category_budgets_json = excluded.category_budgets_json,
			updated_at = excluded.updated_at
	`, uuid.NewString(), myID, cycleStart.Format("2006-01-02"), cycleEnd.Format("2006-01-02"), effectiveCycleDay, req.TotalBudgetCents, string(catJSON), now); err != nil {
		writeError(w, http.StatusInternalServerError, "保存预算快照失败")
		return
	}

	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, "提交预算保存失败")
		return
	}

	me, err := s.getUserByID(myID)
	if err != nil || me == nil {
		writeError(w, http.StatusUnauthorized, "用户不存在")
		return
	}
	summary, err := s.computeUserBudgetSummary(me, s.now())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "刷新预算汇总失败")
		return
	}
	summary.ViewScope = "mine"
	writeJSON(w, http.StatusOK, summary)
}

type budgetSnapshotCat struct {
	CategoryID  string `json:"categoryId"`
	BudgetCents int64  `json:"budgetCents"`
}

type storedBudgetSnapshot struct {
	CycleStart       string
	CycleEnd         string
	CycleStartDay    int
	TotalBudgetCents int64
	BudgetByCat      map[string]int64
}

type expenseCategoryMeta struct {
	ID        string
	Name      string
	Icon      string
	Color     string
	SortOrder int
}

type userCycleHistory struct {
	CycleStart       string
	CycleEnd         string
	CycleStartDay    int
	TotalBudgetCents int64
	TotalSpentCents  int64
	IsEstimated      bool
	BudgetByCat      map[string]int64
	SpentByCat       map[string]int64
}

func (s *Server) loadExpenseCategoryMeta() (map[string]expenseCategoryMeta, error) {
	rows, err := s.Store.DB.Query(`
		SELECT id, name, icon, color, sort_order
		FROM categories
		WHERE type = 'expense'
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	meta := make(map[string]expenseCategoryMeta)
	for rows.Next() {
		var m expenseCategoryMeta
		if err := rows.Scan(&m.ID, &m.Name, &m.Icon, &m.Color, &m.SortOrder); err != nil {
			return nil, err
		}
		meta[m.ID] = m
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return meta, nil
}

func (s *Server) loadUserBudgetSnapshots(userID string) ([]storedBudgetSnapshot, error) {
	rows, err := s.Store.DB.Query(`
		SELECT cycle_start, cycle_end, cycle_start_day, total_budget_cents, category_budgets_json
		FROM budget_snapshots
		WHERE user_id = ?
		ORDER BY cycle_start DESC
	`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	snaps := make([]storedBudgetSnapshot, 0)
	for rows.Next() {
		var snap storedBudgetSnapshot
		var rawCats string
		if err := rows.Scan(&snap.CycleStart, &snap.CycleEnd, &snap.CycleStartDay, &snap.TotalBudgetCents, &rawCats); err != nil {
			return nil, err
		}
		snap.BudgetByCat = make(map[string]int64)
		if rawCats != "" {
			var parsed []budgetSnapshotCat
			if err := json.Unmarshal([]byte(rawCats), &parsed); err == nil {
				for _, entry := range parsed {
					if entry.CategoryID != "" && entry.BudgetCents > 0 {
						snap.BudgetByCat[entry.CategoryID] = entry.BudgetCents
					}
				}
			}
		}
		snaps = append(snaps, snap)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return snaps, nil
}

func (s *Server) loadUserCurrentBudgets(userID string) (int64, map[string]int64, string, error) {
	rows, err := s.Store.DB.Query(`
		SELECT category_id, amount_cents, updated_at
		FROM budgets
		WHERE user_id = ?
	`, userID)
	if err != nil {
		return 0, nil, "", err
	}
	defer rows.Close()

	var totalCents int64
	var updatedAt string
	byCat := make(map[string]int64)
	for rows.Next() {
		var catID, rowUpdatedAt string
		var amt int64
		if err := rows.Scan(&catID, &amt, &rowUpdatedAt); err != nil {
			return 0, nil, "", err
		}
		if catID == "" {
			totalCents = amt
			if rowUpdatedAt != "" {
				updatedAt = rowUpdatedAt
			}
		} else if amt > 0 {
			byCat[catID] = amt
			if updatedAt == "" && rowUpdatedAt != "" {
				updatedAt = rowUpdatedAt
			}
		}
	}
	if err := rows.Err(); err != nil {
		return 0, nil, "", err
	}
	return totalCents, byCat, updatedAt, nil
}

func (s *Server) resolveUserEarliestCycleStart(u *models.User, snaps []storedBudgetSnapshot, ref time.Time) (time.Time, error) {
	loc := s.tzLocation()
	candidates := make([]string, 0, 3)

	if u.CreatedAt != "" {
		if parsed, err := time.Parse(time.RFC3339, u.CreatedAt); err == nil {
			candidates = append(candidates, parsed.In(loc).Format("2006-01-02"))
		} else if len(u.CreatedAt) >= 10 {
			if _, err := time.ParseInLocation("2006-01-02", u.CreatedAt[:10], loc); err == nil {
				candidates = append(candidates, u.CreatedAt[:10])
			}
		}
	}

	var minTxDate string
	if err := s.Store.DB.QueryRow(`SELECT COALESCE(MIN(occurred_on), '') FROM transactions WHERE user_id = ?`, u.ID).Scan(&minTxDate); err != nil {
		return time.Time{}, err
	}
	if len(minTxDate) == 10 {
		candidates = append(candidates, minTxDate)
	}

	if len(snaps) > 0 {
		earliestSnap := snaps[len(snaps)-1].CycleStart
		if len(earliestSnap) == 10 {
			candidates = append(candidates, earliestSnap)
		}
	}

	earliestStr := ""
	for _, c := range candidates {
		if earliestStr == "" || c < earliestStr {
			earliestStr = c
		}
	}
	if earliestStr == "" {
		curStart, _ := computeBudgetCycle(ref, u.CycleStartDay)
		return curStart, nil
	}
	earliestTime, err := time.ParseInLocation("2006-01-02", earliestStr, loc)
	if err != nil {
		curStart, _ := computeBudgetCycle(ref, u.CycleStartDay)
		return curStart, nil
	}
	earliestCycleStart, _ := computeBudgetCycle(earliestTime, u.CycleStartDay)
	return earliestCycleStart, nil
}

func (s *Server) computeUserBudgetHistory(u *models.User, ref time.Time, months int) ([]userCycleHistory, error) {
	snaps, err := s.loadUserBudgetSnapshots(u.ID)
	if err != nil {
		return nil, err
	}
	fallbackTotal, fallbackCats, fallbackUpdatedAt, err := s.loadUserCurrentBudgets(u.ID)
	if err != nil {
		return nil, err
	}
	fallbackUpdatedCycleStart := ""
	if fallbackUpdatedAt != "" {
		loc := s.tzLocation()
		if parsed, err := time.Parse(time.RFC3339, fallbackUpdatedAt); err == nil {
			fbStart, _ := computeBudgetCycle(parsed.In(loc), u.CycleStartDay)
			fallbackUpdatedCycleStart = fbStart.Format("2006-01-02")
		} else if len(fallbackUpdatedAt) >= 10 {
			if parsedDate, err := time.ParseInLocation("2006-01-02", fallbackUpdatedAt[:10], loc); err == nil {
				fbStart, _ := computeBudgetCycle(parsedDate, u.CycleStartDay)
				fallbackUpdatedCycleStart = fbStart.Format("2006-01-02")
			}
		}
	}

	earliestCycleStart, err := s.resolveUserEarliestCycleStart(u, snaps, ref)
	if err != nil {
		return nil, err
	}

	curStart, _ := computeBudgetCycle(ref, u.CycleStartDay)
	cursor := curStart

	type cycleWindow struct {
		startStr string
		endStr   string
		cycleIdx int
		startAt  time.Time
	}
	windows := make([]cycleWindow, 0, months)
	for i := 0; i < months; i++ {
		prevRef := cursor.AddDate(0, 0, -1)
		pStart, pEnd := computeBudgetCycle(prevRef, u.CycleStartDay)
		if pStart.Before(earliestCycleStart) {
			break
		}
		windows = append(windows, cycleWindow{
			startStr: pStart.Format("2006-01-02"),
			endStr:   pEnd.Format("2006-01-02"),
			cycleIdx: cycleMonthIndex(pStart),
			startAt:  pStart,
		})
		cursor = pStart
	}

	if len(windows) == 0 {
		return []userCycleHistory{}, nil
	}

	results := make([]userCycleHistory, len(windows))
	for i, w := range windows {
		results[i] = userCycleHistory{
			CycleStart:    w.startStr,
			CycleEnd:      w.endStr,
			CycleStartDay: u.CycleStartDay,
			BudgetByCat:   make(map[string]int64),
			SpentByCat:    make(map[string]int64),
		}
	}

	// Single range query covering all completed cycles plus prior amortized expenses that still overlap
	oldestStart := windows[len(windows)-1].startStr
	newestEnd := windows[0].endStr
	lookbackStart := windows[len(windows)-1].startAt.AddDate(0, -MaxAmortizeMonths, 0).Format("2006-01-02")
	txRows, err := s.Store.DB.Query(`
		SELECT occurred_on, category_id, amount_cents, COALESCE(amortize_months, 1)
		FROM transactions
		WHERE user_id = ? AND type = 'expense'
		  AND (
		    (occurred_on >= ? AND occurred_on <= ?)
		    OR (amortize_months > 1 AND occurred_on >= ? AND occurred_on < ?)
		  )
	`, u.ID, oldestStart, newestEnd, lookbackStart, oldestStart)
	if err != nil {
		return nil, err
	}
	defer txRows.Close()

	loc := ref.Location()
	for txRows.Next() {
		var occurredOn, catID string
		var amt int64
		var amortizeMonths int
		if err := txRows.Scan(&occurredOn, &catID, &amt, &amortizeMonths); err != nil {
			return nil, err
		}
		if amortizeMonths < 1 {
			amortizeMonths = 1
		}
		txDate, parseErr := time.ParseInLocation("2006-01-02", occurredOn, loc)
		if parseErr != nil {
			continue
		}
		txCycleStart, _ := computeBudgetCycle(txDate, u.CycleStartDay)
		txIdx := cycleMonthIndex(txCycleStart)

		for i := range results {
			offset := windows[i].cycleIdx - txIdx
			if offset >= 0 && offset < amortizeMonths {
				periodAmt := amortizedPeriodAmount(amt, amortizeMonths, offset)
				results[i].TotalSpentCents += periodAmt
				results[i].SpentByCat[catID] += periodAmt
				if amortizeMonths <= 1 {
					break
				}
			}
		}
	}
	if err := txRows.Err(); err != nil {
		return nil, err
	}

	// Resolve effective budget for each historical cycle:
	// 1. Latest snapshot with cycle_start <= target cycle_start (exact recorded budget)
	// 2. Fallback to current budgets table ONLY when budgets.updated_at proves the budget
	//    already existed on or before that cycle (never fabricate budgets for earlier unset cycles)
	for i := range results {
		cycleStartStr := results[i].CycleStart
		matched := false
		for _, snap := range snaps {
			if snap.CycleStart <= cycleStartStr {
				results[i].TotalBudgetCents = snap.TotalBudgetCents
				for k, v := range snap.BudgetByCat {
					results[i].BudgetByCat[k] = v
				}
				results[i].IsEstimated = false
				matched = true
				break
			}
		}
		if !matched && fallbackTotal > 0 && fallbackUpdatedCycleStart != "" && fallbackUpdatedCycleStart <= cycleStartStr {
			results[i].TotalBudgetCents = fallbackTotal
			for k, v := range fallbackCats {
				results[i].BudgetByCat[k] = v
			}
			results[i].IsEstimated = true
		}
	}

	return results, nil
}

func buildBudgetHistoryItem(c userCycleHistory, differentCycles bool, catMeta map[string]expenseCategoryMeta) models.BudgetHistoryItem {
	hasBudget := c.TotalBudgetCents > 0
	var remain int64
	var usagePct float64
	var isOver bool
	if hasBudget {
		remain = c.TotalBudgetCents - c.TotalSpentCents
		usagePct = math.Round(float64(c.TotalSpentCents)/float64(c.TotalBudgetCents)*1000) / 10
		isOver = remain < 0
	}

	catBudgets := make([]models.CategoryBudgetItem, 0, len(c.BudgetByCat))
	var allocatedSpent int64
	if hasBudget {
		type sortableCat struct {
			sortOrder int
			item      models.CategoryBudgetItem
		}
		sorted := make([]sortableCat, 0, len(c.BudgetByCat))
		for catID, budgetCents := range c.BudgetByCat {
			if budgetCents <= 0 {
				continue
			}
			meta, ok := catMeta[catID]
			if !ok {
				continue
			}
			spent := c.SpentByCat[catID]
			allocatedSpent += spent
			sorted = append(sorted, sortableCat{
				sortOrder: meta.SortOrder,
				item: models.CategoryBudgetItem{
					CategoryID:    meta.ID,
					CategoryName:  meta.Name,
					CategoryIcon:  meta.Icon,
					CategoryColor: meta.Color,
					BudgetCents:   budgetCents,
					SpentCents:    spent,
					RemainCents:   budgetCents - spent,
				},
			})
		}
		sort.Slice(sorted, func(i, j int) bool {
			if sorted[i].sortOrder != sorted[j].sortOrder {
				return sorted[i].sortOrder < sorted[j].sortOrder
			}
			return sorted[i].item.CategoryID < sorted[j].item.CategoryID
		})
		for _, s := range sorted {
			catBudgets = append(catBudgets, s.item)
		}
	}

	var unallocatedSpent int64
	if len(catBudgets) > 0 && c.TotalSpentCents > allocatedSpent {
		unallocatedSpent = c.TotalSpentCents - allocatedSpent
	}

	return models.BudgetHistoryItem{
		CycleStart:            c.CycleStart,
		CycleEnd:              c.CycleEnd,
		CycleStartDay:         c.CycleStartDay,
		HasBudget:             hasBudget,
		TotalBudgetCents:      c.TotalBudgetCents,
		TotalSpentCents:       c.TotalSpentCents,
		RemainingCents:        remain,
		UsagePercent:          usagePct,
		IsOverBudget:          isOver,
		IsEstimated:           hasBudget && c.IsEstimated,
		DifferentCycles:       differentCycles,
		CategoryBudgets:       catBudgets,
		UnallocatedSpentCents: unallocatedSpent,
	}
}

func summarizeBudgetHistory(viewScope string, months int, items []models.BudgetHistoryItem) *models.BudgetHistoryResponse {
	resp := &models.BudgetHistoryResponse{
		ViewScope: viewScope,
		Months:    months,
		Cycles:    items,
	}
	for _, item := range items {
		if !item.HasBudget {
			continue
		}
		resp.BudgetedCycles++
		resp.CumulativeBudgetCents += item.TotalBudgetCents
		resp.CumulativeSpentCents += item.TotalSpentCents
		resp.CumulativeRemainingCents += item.RemainingCents
		if item.IsOverBudget {
			resp.OverBudgetCycles++
		} else {
			resp.WithinBudgetCycles++
		}
	}
	return resp
}

func (s *Server) HandleGetBudgetHistory(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	view := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("view")))
	if view == "" {
		view = "mine"
	}

	months := 6
	if rawMonths := strings.TrimSpace(r.URL.Query().Get("months")); rawMonths != "" {
		if parsed, err := strconv.Atoi(rawMonths); err == nil {
			if parsed < 1 {
				parsed = 1
			}
			if parsed > 12 {
				parsed = 12
			}
			months = parsed
		}
	}

	ref := s.now()
	if rawDate := strings.TrimSpace(r.URL.Query().Get("date")); rawDate != "" {
		if parsed, err := time.ParseInLocation("2006-01-02", rawDate, s.tzLocation()); err == nil {
			ref = parsed
		}
	}

	me, err := s.getUserByID(myID)
	if err != nil || me == nil {
		writeError(w, http.StatusUnauthorized, "用户不存在")
		return
	}

	catMeta, err := s.loadExpenseCategoryMeta()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取支出分类失败")
		return
	}

	if view == "mine" {
		rawCycles, err := s.computeUserBudgetHistory(me, ref, months)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "计算历史预算结余失败")
			return
		}
		items := make([]models.BudgetHistoryItem, 0, len(rawCycles))
		for _, c := range rawCycles {
			items = append(items, buildBudgetHistoryItem(c, false, catMeta))
		}
		writeJSON(w, http.StatusOK, summarizeBudgetHistory("mine", months, items))
		return
	}

	partner, err := s.getPartnerUser(myID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取伴侣信息失败")
		return
	}

	if view == "partner" {
		if partner == nil {
			writeJSON(w, http.StatusOK, summarizeBudgetHistory("partner", months, []models.BudgetHistoryItem{}))
			return
		}
		rawCycles, err := s.computeUserBudgetHistory(partner, ref, months)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "计算伴侣历史预算结余失败")
			return
		}
		items := make([]models.BudgetHistoryItem, 0, len(rawCycles))
		for _, c := range rawCycles {
			items = append(items, buildBudgetHistoryItem(c, false, catMeta))
		}
		writeJSON(w, http.StatusOK, summarizeBudgetHistory("partner", months, items))
		return
	}

	// "both": combined historical totals aligned by completed-cycle offset without per-user comparisons
	myCycles, err := s.computeUserBudgetHistory(me, ref, months)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "计算历史预算结余失败")
		return
	}
	var partnerCycles []userCycleHistory
	if partner != nil {
		partnerCycles, err = s.computeUserBudgetHistory(partner, ref, months)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "计算伴侣历史预算结余失败")
			return
		}
	}

	totalLen := len(myCycles)
	if len(partnerCycles) > totalLen {
		totalLen = len(partnerCycles)
	}
	if totalLen > months {
		totalLen = months
	}

	items := make([]models.BudgetHistoryItem, 0, totalLen)
	for i := 0; i < totalLen; i++ {
		hasMy := i < len(myCycles)
		hasPartner := i < len(partnerCycles)
		if hasMy && !hasPartner {
			items = append(items, buildBudgetHistoryItem(myCycles[i], false, catMeta))
			continue
		}
		if !hasMy && hasPartner {
			items = append(items, buildBudgetHistoryItem(partnerCycles[i], false, catMeta))
			continue
		}

		a := myCycles[i]
		b := partnerCycles[i]
		merged := userCycleHistory{
			CycleStart:       a.CycleStart,
			CycleEnd:         a.CycleEnd,
			CycleStartDay:    a.CycleStartDay,
			TotalBudgetCents: a.TotalBudgetCents + b.TotalBudgetCents,
			TotalSpentCents:  a.TotalSpentCents + b.TotalSpentCents,
			IsEstimated:      a.IsEstimated || b.IsEstimated,
			BudgetByCat:      make(map[string]int64),
			SpentByCat:       make(map[string]int64),
		}
		for k, v := range a.BudgetByCat {
			merged.BudgetByCat[k] += v
		}
		for k, v := range b.BudgetByCat {
			merged.BudgetByCat[k] += v
		}
		for k, v := range a.SpentByCat {
			merged.SpentByCat[k] += v
		}
		for k, v := range b.SpentByCat {
			merged.SpentByCat[k] += v
		}
		diffCycles := a.CycleStart != b.CycleStart || a.CycleEnd != b.CycleEnd
		items = append(items, buildBudgetHistoryItem(merged, diffCycles, catMeta))
	}

	writeJSON(w, http.StatusOK, summarizeBudgetHistory("both", months, items))
}

