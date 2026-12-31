package handlers

import (
	"net/http"

	"github.com/YeTianXingShi/OurTab/internal/models"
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
	if err := rows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, "遍历分类失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"categories": list})
}

func (s *Server) HandleCreateCategory(w http.ResponseWriter, r *http.Request) {
	writeError(w, http.StatusForbidden, "收支分类均为系统预制，不支持自定义新增")
}

func (s *Server) HandleUpdateCategory(w http.ResponseWriter, r *http.Request) {
	writeError(w, http.StatusForbidden, "收支分类均为系统预制，不支持修改")
}

func (s *Server) HandleDeleteCategory(w http.ResponseWriter, r *http.Request) {
	writeError(w, http.StatusForbidden, "收支分类均为系统预制，不支持删除")
}

func (s *Server) HandleReorderCategories(w http.ResponseWriter, r *http.Request) {
	writeError(w, http.StatusForbidden, "收支分类顺序已由系统固定，不支持重排")
}
