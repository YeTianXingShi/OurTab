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

func (s *Server) computeUserBudgetSummary(u *models.User, ref time.Time) (*models.BudgetSummary, error) {
	start, end := computeBudgetCycle(ref, u.CycleStartDay)
	startStr := start.Format("2006-01-02")
	endStr := end.Format("2006-01-02")

	daysTotal := calendarDaysInclusive(start, end)
	today := time.Date(ref.Year(), ref.Month(), ref.Day(), 0, 0, 0, 0, ref.Location())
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

	var totalSpent, totalIncome int64
	if err := s.Store.DB.QueryRow(`
		SELECT
			COALESCE(SUM(CASE WHEN type = 'expense' THEN amount_cents ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN type = 'income' THEN amount_cents ELSE 0 END), 0)
		FROM transactions
		WHERE user_id = ? AND occurred_on >= ? AND occurred_on <= ?
	`, u.ID, startStr, endStr).Scan(&totalSpent, &totalIncome); err != nil {
		return nil, err
	}

	// Category sub-budgets via single grouped JOIN instead of per-row correlated subquery
	rows, err := s.Store.DB.Query(`
		SELECT b.category_id, c.name, c.icon, c.color, b.amount_cents,
		       COALESCE(sp.spent_cents, 0) AS spent_cents
		FROM budgets b
		JOIN categories c ON c.id = b.category_id
		LEFT JOIN (
			SELECT category_id, SUM(amount_cents) AS spent_cents
			FROM transactions
			WHERE user_id = ? AND type = 'expense'
			  AND occurred_on >= ? AND occurred_on <= ?
			GROUP BY category_id
		) sp ON sp.category_id = b.category_id
		WHERE b.user_id = ? AND b.category_id != '' AND b.amount_cents > 0 AND c.is_archived = 0
		ORDER BY c.sort_order ASC
	`, u.ID, startStr, endStr, u.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	catBudgets := make([]models.CategoryBudgetItem, 0)
	for rows.Next() {
		var item models.CategoryBudgetItem
		if err := rows.Scan(&item.CategoryID, &item.CategoryName, &item.CategoryIcon, &item.CategoryColor, &item.BudgetCents, &item.SpentCents); err != nil {
			return nil, err
		}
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
		TotalIncomeCents:    totalIncome,
		RemainingCents:      remain,
		DailyAvailableCents: dailyAvail,
		CategoryBudgets:     catBudgets,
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

	if partner != nil {
		partnerSum, err := s.computeUserBudgetSummary(partner, ref)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "计算伴侣预算失败")
			return
		}
		combined.TotalBudgetCents += partnerSum.TotalBudgetCents
		combined.TotalSpentCents += partnerSum.TotalSpentCents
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

	if req.CycleStartDay != nil {
		if *req.CycleStartDay < 1 || *req.CycleStartDay > 28 {
			writeError(w, http.StatusBadRequest, "每月预算起始日需在 1-28 号之间")
			return
		}
		if _, err := tx.Exec(`UPDATE users SET cycle_start_day = ? WHERE id = ?`, *req.CycleStartDay, myID); err != nil {
			writeError(w, http.StatusInternalServerError, "更新预算周期失败")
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
	for _, cb := range validCats {
		if _, err := tx.Exec(`
			INSERT INTO budgets (id, user_id, category_id, amount_cents, updated_at)
			VALUES (?, ?, ?, ?, ?)
		`, uuid.NewString(), myID, cb.CategoryID, cb.BudgetCents, now); err != nil {
			writeError(w, http.StatusInternalServerError, "保存分类预算失败")
			return
		}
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
