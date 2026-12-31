package handlers

import (
	"database/sql"
	"net/http"
	"strings"

	"github.com/YeTianXingShi/OurTab/internal/models"
	"github.com/google/uuid"
)

func (s *Server) HandleListCategories(w http.ResponseWriter, r *http.Request) {
	includeArchived := r.URL.Query().Get("includeArchived") == "1"
	query := `SELECT id, name, type, icon, color, sort_order, is_system, is_archived FROM categories`
	if !includeArchived {
		query += ` WHERE is_archived = 0`
	}
	query += ` ORDER BY type ASC, sort_order ASC, name ASC`

	rows, err := s.Store.DB.Query(query)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取分类列表失败")
		return
	}
	defer rows.Close()

	list := make([]models.Category, 0)
	for rows.Next() {
		var c models.Category
		var isSys, isArch int
		if err := rows.Scan(&c.ID, &c.Name, &c.Type, &c.Icon, &c.Color, &c.SortOrder, &isSys, &isArch); err != nil {
			writeError(w, http.StatusInternalServerError, "解析分类失败")
			return
		}
		c.IsSystem = isSys == 1
		c.IsArchived = isArch == 1
		list = append(list, c)
	}
	writeJSON(w, http.StatusOK, map[string]any{"categories": list})
}

type categoryPayload struct {
	Name      string `json:"name"`
	Icon      string `json:"icon"`
	Color     string `json:"color"`
	SortOrder *int   `json:"sortOrder"`
}

func (s *Server) HandleCreateCategory(w http.ResponseWriter, r *http.Request) {
	var req categoryPayload
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "请求格式不正确")
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	req.Icon = strings.TrimSpace(req.Icon)
	req.Color = strings.TrimSpace(req.Color)
	if req.Name == "" || len([]rune(req.Name)) > 16 {
		writeError(w, http.StatusBadRequest, "分类名称需在 1-16 个字以内")
		return
	}
	if req.Icon == "" {
		req.Icon = "tag"
	}
	if req.Color == "" {
		req.Color = "#D97757"
	}

	var maxOrder int
	_ = s.Store.DB.QueryRow(`SELECT COALESCE(MAX(sort_order), 0) FROM categories WHERE type = 'expense'`).Scan(&maxOrder)
	order := maxOrder + 1
	if req.SortOrder != nil {
		order = *req.SortOrder
	}

	id := "exp_" + strings.ReplaceAll(uuid.NewString()[:8], "-", "")
	if _, err := s.Store.DB.Exec(
		`INSERT INTO categories (id, name, type, icon, color, sort_order, is_system, is_archived)
		 VALUES (?, ?, 'expense', ?, ?, ?, 0, 0)`,
		id, req.Name, req.Icon, req.Color, order,
	); err != nil {
		writeError(w, http.StatusInternalServerError, "创建支出分类失败")
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"category": models.Category{
			ID:        id,
			Name:      req.Name,
			Type:      "expense",
			Icon:      req.Icon,
			Color:     req.Color,
			SortOrder: order,
		},
	})
}

func (s *Server) HandleUpdateCategory(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var catType string
	var isSys int
	err := s.Store.DB.QueryRow(`SELECT type, is_system FROM categories WHERE id = ?`, id).Scan(&catType, &isSys)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "分类不存在")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "查询分类失败")
		return
	}
	if isSys == 1 || catType == "income" {
		writeError(w, http.StatusForbidden, "收入分类为固定系统项，不可修改")
		return
	}

	var req categoryPayload
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "请求格式不正确")
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" || len([]rune(req.Name)) > 16 {
		writeError(w, http.StatusBadRequest, "分类名称需在 1-16 个字以内")
		return
	}
	if req.Icon == "" {
		req.Icon = "tag"
	}
	if req.Color == "" {
		req.Color = "#D97757"
	}

	if req.SortOrder != nil {
		_, err = s.Store.DB.Exec(
			`UPDATE categories SET name = ?, icon = ?, color = ?, sort_order = ? WHERE id = ?`,
			req.Name, req.Icon, req.Color, *req.SortOrder, id,
		)
	} else {
		_, err = s.Store.DB.Exec(
			`UPDATE categories SET name = ?, icon = ?, color = ? WHERE id = ?`,
			req.Name, req.Icon, req.Color, id,
		)
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "更新分类失败")
		return
	}

	var c models.Category
	var sFlag, aFlag int
	_ = s.Store.DB.QueryRow(
		`SELECT id, name, type, icon, color, sort_order, is_system, is_archived FROM categories WHERE id = ?`, id,
	).Scan(&c.ID, &c.Name, &c.Type, &c.Icon, &c.Color, &c.SortOrder, &sFlag, &aFlag)
	c.IsSystem = sFlag == 1
	c.IsArchived = aFlag == 1
	writeJSON(w, http.StatusOK, map[string]any{"category": c})
}

func (s *Server) HandleDeleteCategory(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var catType string
	var isSys int
	err := s.Store.DB.QueryRow(`SELECT type, is_system FROM categories WHERE id = ?`, id).Scan(&catType, &isSys)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "分类不存在")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "查询分类失败")
		return
	}
	if isSys == 1 || catType == "income" {
		writeError(w, http.StatusForbidden, "收入分类为固定系统项，不可删除")
		return
	}

	var refCount int
	_ = s.Store.DB.QueryRow(`SELECT COUNT(*) FROM transactions WHERE category_id = ?`, id).Scan(&refCount)
	var recCount int
	_ = s.Store.DB.QueryRow(`SELECT COUNT(*) FROM recurring_rules WHERE category_id = ?`, id).Scan(&recCount)

	if refCount > 0 || recCount > 0 {
		// Soft-archive to preserve historical ledger integrity
		if _, err := s.Store.DB.Exec(`UPDATE categories SET is_archived = 1 WHERE id = ?`, id); err != nil {
			writeError(w, http.StatusInternalServerError, "归档分类失败")
			return
		}
		_, _ = s.Store.DB.Exec(`DELETE FROM budgets WHERE category_id = ?`, id)
		writeJSON(w, http.StatusOK, map[string]any{"archived": true})
		return
	}

	_, _ = s.Store.DB.Exec(`DELETE FROM budgets WHERE category_id = ?`, id)
	if _, err := s.Store.DB.Exec(`DELETE FROM categories WHERE id = ?`, id); err != nil {
		writeError(w, http.StatusInternalServerError, "删除分类失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

type reorderCategoriesRequest struct {
	IDs []string `json:"ids"`
}

func (s *Server) HandleReorderCategories(w http.ResponseWriter, r *http.Request) {
	var req reorderCategoriesRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "请求格式不正确")
		return
	}
	tx, err := s.Store.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "排序更新失败")
		return
	}
	defer tx.Rollback()
	for i, id := range req.IDs {
		if _, err := tx.Exec(`UPDATE categories SET sort_order = ? WHERE id = ? AND type = 'expense'`, i+1, id); err != nil {
			writeError(w, http.StatusInternalServerError, "更新分类顺序失败")
			return
		}
	}
	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, "提交排序失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
