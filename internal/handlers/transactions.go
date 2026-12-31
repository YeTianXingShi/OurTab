package handlers

import (
	"database/sql"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/YeTianXingShi/OurTab/internal/auth"
	"github.com/YeTianXingShi/OurTab/internal/models"
	"github.com/google/uuid"
)

const maxUploadSize = 8 << 20 // 8MB

func (s *Server) fetchTransactionByID(id string) (*models.Transaction, error) {
	var t models.Transaction
	var clientID sql.NullString
	var recurringID sql.NullString
	err := s.Store.DB.QueryRow(`
		SELECT t.id, t.client_id, t.user_id, u.display_name, u.avatar,
		       t.type, t.amount_cents, t.category_id, c.name, c.icon, c.color,
		       t.scope, t.occurred_on, t.note, t.image_path, t.recurring_rule_id,
		       t.created_at, t.updated_at
		FROM transactions t
		JOIN users u ON u.id = t.user_id
		JOIN categories c ON c.id = t.category_id
		WHERE t.id = ?
	`, id).Scan(
		&t.ID, &clientID, &t.UserID, &t.UserName, &t.UserAvatar,
		&t.Type, &t.AmountCents, &t.CategoryID, &t.CategoryName, &t.CategoryIcon, &t.CategoryColor,
		&t.Scope, &t.OccurredOn, &t.Note, &t.ImagePath, &recurringID,
		&t.CreatedAt, &t.UpdatedAt,
	)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if clientID.Valid {
		t.ClientID = clientID.String
	}
	if recurringID.Valid {
		v := recurringID.String
		t.RecurringRuleID = &v
	}
	return &t, nil
}

func (s *Server) HandleListTransactions(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	q := r.URL.Query()
	userIDs, _, err := s.resolveViewUsers(myID, q.Get("view"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "解析查看视角失败")
		return
	}
	if len(userIDs) == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"transactions": []models.Transaction{}})
		return
	}

	var where []string
	var args []any

	placeholders := make([]string, len(userIDs))
	for i, uid := range userIDs {
		placeholders[i] = "?"
		args = append(args, uid)
	}
	where = append(where, fmt.Sprintf("t.user_id IN (%s)", strings.Join(placeholders, ",")))

	if startDate := strings.TrimSpace(q.Get("startDate")); startDate != "" {
		where = append(where, "t.occurred_on >= ?")
		args = append(args, startDate)
	}
	if endDate := strings.TrimSpace(q.Get("endDate")); endDate != "" {
		where = append(where, "t.occurred_on <= ?")
		args = append(args, endDate)
	}
	if txType := strings.TrimSpace(q.Get("type")); txType == "expense" || txType == "income" {
		where = append(where, "t.type = ?")
		args = append(args, txType)
	}
	if scope := strings.TrimSpace(q.Get("scope")); scope == "personal" || scope == "shared" {
		where = append(where, "t.scope = ?")
		args = append(args, scope)
	}
	if catID := strings.TrimSpace(q.Get("categoryId")); catID != "" {
		where = append(where, "t.category_id = ?")
		args = append(args, catID)
	}
	if search := strings.TrimSpace(q.Get("q")); search != "" {
		where = append(where, "(t.note LIKE ? OR c.name LIKE ?)")
		pattern := "%" + search + "%"
		args = append(args, pattern, pattern)
	}

	limit := 200
	if rawLimit := strings.TrimSpace(q.Get("limit")); rawLimit != "" {
		if parsed, err := strconv.Atoi(rawLimit); err == nil && parsed > 0 && parsed <= 1000 {
			limit = parsed
		}
	}

	query := fmt.Sprintf(`
		SELECT t.id, t.client_id, t.user_id, u.display_name, u.avatar,
		       t.type, t.amount_cents, t.category_id, c.name, c.icon, c.color,
		       t.scope, t.occurred_on, t.note, t.image_path, t.recurring_rule_id,
		       t.created_at, t.updated_at
		FROM transactions t
		JOIN users u ON u.id = t.user_id
		JOIN categories c ON c.id = t.category_id
		WHERE %s
		ORDER BY t.occurred_on DESC, t.created_at DESC
		LIMIT ?
	`, strings.Join(where, " AND "))
	args = append(args, limit)

	rows, err := s.Store.DB.Query(query, args...)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "查询账单列表失败")
		return
	}
	defer rows.Close()

	list := make([]models.Transaction, 0)
	for rows.Next() {
		var t models.Transaction
		var clientID sql.NullString
		var recurringID sql.NullString
		if err := rows.Scan(
			&t.ID, &clientID, &t.UserID, &t.UserName, &t.UserAvatar,
			&t.Type, &t.AmountCents, &t.CategoryID, &t.CategoryName, &t.CategoryIcon, &t.CategoryColor,
			&t.Scope, &t.OccurredOn, &t.Note, &t.ImagePath, &recurringID,
			&t.CreatedAt, &t.UpdatedAt,
		); err != nil {
			writeError(w, http.StatusInternalServerError, "读取账单数据失败")
			return
		}
		if clientID.Valid {
			t.ClientID = clientID.String
		}
		if recurringID.Valid {
			v := recurringID.String
			t.RecurringRuleID = &v
		}
		list = append(list, t)
	}

	writeJSON(w, http.StatusOK, map[string]any{"transactions": list})
}

type transactionPayload struct {
	ClientID    string `json:"clientId"`
	Type        string `json:"type"`
	AmountCents int64  `json:"amountCents"`
	CategoryID  string `json:"categoryId"`
	Scope       string `json:"scope"`
	OccurredOn  string `json:"occurredOn"`
	Note        string `json:"note"`
	ImagePath   string `json:"imagePath"`
}

func validateDateStr(s string) bool {
	_, err := time.Parse("2006-01-02", s)
	return err == nil
}

func (s *Server) HandleCreateTransaction(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	var req transactionPayload
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "请求格式不正确")
		return
	}

	// Idempotent offline sync: return existing transaction if clientId already synced
	req.ClientID = strings.TrimSpace(req.ClientID)
	if req.ClientID != "" {
		var existingID string
		err := s.Store.DB.QueryRow(`SELECT id FROM transactions WHERE client_id = ?`, req.ClientID).Scan(&existingID)
		if err == nil && existingID != "" {
			txObj, _ := s.fetchTransactionByID(existingID)
			if txObj != nil {
				writeJSON(w, http.StatusOK, map[string]any{"transaction": txObj, "deduplicated": true})
				return
			}
		}
	}

	if req.Type != "expense" && req.Type != "income" {
		writeError(w, http.StatusBadRequest, "账单类型必须为 expense 或 income")
		return
	}
	if req.AmountCents <= 0 {
		writeError(w, http.StatusBadRequest, "金额必须大于 0")
		return
	}
	if req.Scope != "personal" && req.Scope != "shared" {
		req.Scope = "personal"
	}
	if !validateDateStr(req.OccurredOn) {
		writeError(w, http.StatusBadRequest, "日期格式必须为 YYYY-MM-DD")
		return
	}
	req.Note = strings.TrimSpace(req.Note)
	req.ImagePath = sanitizeImageFilename(req.ImagePath)

	var catType string
	err := s.Store.DB.QueryRow(`SELECT type FROM categories WHERE id = ?`, req.CategoryID).Scan(&catType)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusBadRequest, "所选分类不存在")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "校验分类失败")
		return
	}
	if catType != req.Type {
		writeError(w, http.StatusBadRequest, "所选分类与收支类型不匹配")
		return
	}

	id := uuid.NewString()
	now := time.Now().UTC().Format(time.RFC3339)
	var clientIDArg any
	if req.ClientID != "" {
		clientIDArg = req.ClientID
	}

	if _, err := s.Store.DB.Exec(`
		INSERT INTO transactions (id, client_id, user_id, type, amount_cents, category_id, scope, occurred_on, note, image_path, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, id, clientIDArg, myID, req.Type, req.AmountCents, req.CategoryID, req.Scope, req.OccurredOn, req.Note, req.ImagePath, now, now); err != nil {
		writeError(w, http.StatusInternalServerError, "保存账单失败")
		return
	}

	created, _ := s.fetchTransactionByID(id)
	writeJSON(w, http.StatusCreated, map[string]any{"transaction": created})
}

func (s *Server) HandleUpdateTransaction(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	id := r.PathValue("id")

	var ownerID, oldImage string
	err := s.Store.DB.QueryRow(`SELECT user_id, image_path FROM transactions WHERE id = ?`, id).Scan(&ownerID, &oldImage)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "账单不存在")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "查询账单失败")
		return
	}
	if ownerID != myID {
		writeError(w, http.StatusForbidden, "只能修改自己账本的记录")
		return
	}

	var req transactionPayload
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "请求格式不正确")
		return
	}
	if req.Type != "expense" && req.Type != "income" {
		writeError(w, http.StatusBadRequest, "账单类型无效")
		return
	}
	if req.AmountCents <= 0 {
		writeError(w, http.StatusBadRequest, "金额必须大于 0")
		return
	}
	if req.Scope != "personal" && req.Scope != "shared" {
		req.Scope = "personal"
	}
	if !validateDateStr(req.OccurredOn) {
		writeError(w, http.StatusBadRequest, "日期格式必须为 YYYY-MM-DD")
		return
	}

	var catType string
	if err := s.Store.DB.QueryRow(`SELECT type FROM categories WHERE id = ?`, req.CategoryID).Scan(&catType); err != nil || catType != req.Type {
		writeError(w, http.StatusBadRequest, "分类无效或与收支类型不匹配")
		return
	}

	newImage := sanitizeImageFilename(req.ImagePath)
	now := time.Now().UTC().Format(time.RFC3339)
	if _, err := s.Store.DB.Exec(`
		UPDATE transactions
		SET type = ?, amount_cents = ?, category_id = ?, scope = ?, occurred_on = ?, note = ?, image_path = ?, updated_at = ?
		WHERE id = ? AND user_id = ?
	`, req.Type, req.AmountCents, req.CategoryID, req.Scope, req.OccurredOn, strings.TrimSpace(req.Note), newImage, now, id, myID); err != nil {
		writeError(w, http.StatusInternalServerError, "更新账单失败")
		return
	}

	if oldImage != "" && oldImage != newImage {
		s.cleanupUploadIfUnused(oldImage)
	}

	updated, _ := s.fetchTransactionByID(id)
	writeJSON(w, http.StatusOK, map[string]any{"transaction": updated})
}

func (s *Server) HandleDeleteTransaction(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	id := r.PathValue("id")

	var ownerID, oldImage string
	err := s.Store.DB.QueryRow(`SELECT user_id, image_path FROM transactions WHERE id = ?`, id).Scan(&ownerID, &oldImage)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "账单不存在")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "查询账单失败")
		return
	}
	if ownerID != myID {
		writeError(w, http.StatusForbidden, "只能删除自己账本的记录")
		return
	}

	if _, err := s.Store.DB.Exec(`DELETE FROM transactions WHERE id = ? AND user_id = ?`, id, myID); err != nil {
		writeError(w, http.StatusInternalServerError, "删除账单失败")
		return
	}
	if oldImage != "" {
		s.cleanupUploadIfUnused(oldImage)
	}
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

func sanitizeImageFilename(name string) string {
	name = strings.TrimSpace(name)
	if name == "" {
		return ""
	}
	base := filepath.Base(name)
	if base == "." || base == "/" || strings.Contains(base, "..") {
		return ""
	}
	return base
}

func (s *Server) cleanupUploadIfUnused(filename string) {
	filename = sanitizeImageFilename(filename)
	if filename == "" {
		return
	}
	var count int
	if err := s.Store.DB.QueryRow(`SELECT COUNT(*) FROM transactions WHERE image_path = ?`, filename).Scan(&count); err == nil && count == 0 {
		_ = os.Remove(filepath.Join(s.Cfg.UploadsDir, filename))
	}
}

func (s *Server) HandleUploadImage(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, maxUploadSize)
	if err := r.ParseMultipartForm(maxUploadSize); err != nil {
		writeError(w, http.StatusBadRequest, "图片过大（最大支持 8MB）")
		return
	}
	file, _, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "未找到上传的图片文件")
		return
	}
	defer file.Close()

	data, err := io.ReadAll(io.LimitReader(file, maxUploadSize+1))
	if err != nil {
		writeError(w, http.StatusBadRequest, "读取图片失败")
		return
	}
	if len(data) == 0 || len(data) > maxUploadSize {
		writeError(w, http.StatusBadRequest, "图片大小无效（最大 8MB）")
		return
	}

	mimeType := http.DetectContentType(data)
	var ext string
	switch mimeType {
	case "image/jpeg":
		ext = ".jpg"
	case "image/png":
		ext = ".png"
	case "image/webp":
		ext = ".webp"
	default:
		writeError(w, http.StatusBadRequest, "仅支持 JPG、PNG 或 WebP 格式图片")
		return
	}

	filename := uuid.NewString() + ext
	dst := filepath.Join(s.Cfg.UploadsDir, filename)
	if err := os.WriteFile(dst, data, 0o644); err != nil {
		writeError(w, http.StatusInternalServerError, "保存图片失败")
		return
	}

	writeJSON(w, http.StatusCreated, map[string]string{
		"filename": filename,
		"url":      "/api/uploads/" + filename,
	})
}

func (s *Server) HandleServeUpload(w http.ResponseWriter, r *http.Request) {
	filename := sanitizeImageFilename(r.PathValue("filename"))
	if filename == "" {
		http.NotFound(w, r)
		return
	}
	fullPath := filepath.Join(s.Cfg.UploadsDir, filename)
	if _, err := os.Stat(fullPath); err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	http.ServeFile(w, r, fullPath)
}
