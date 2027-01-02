package handlers

import (
	"bytes"
	"database/sql"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	_ "golang.org/x/image/webp"

	"github.com/YeTianXingShi/OurTab/internal/auth"
	"github.com/YeTianXingShi/OurTab/internal/models"
	"github.com/google/uuid"
)

const (
	maxUploadSize     = 8 << 20 // 8MB
	maxImageDimension = 6000
	maxImagePixels    = 25_000_000 // 25MP decompression-bomb cap
)

func (s *Server) fetchTransactionByID(id string) (*models.Transaction, error) {
	var t models.Transaction
	var clientID sql.NullString
	var recurringID sql.NullString
	err := s.Store.DB.QueryRow(`
		SELECT t.id, t.client_id, t.user_id, u.display_name, u.avatar,
		       t.type, t.amount_cents, t.category_id, c.name, c.icon, c.color,
		       t.scope, t.occurred_on, t.note, t.image_path, t.recurring_rule_id,
		       COALESCE(t.amortize_months, 1), t.created_at, t.updated_at
		FROM transactions t
		JOIN users u ON u.id = t.user_id
		JOIN categories c ON c.id = t.category_id
		WHERE t.id = ?
	`, id).Scan(
		&t.ID, &clientID, &t.UserID, &t.UserName, &t.UserAvatar,
		&t.Type, &t.AmountCents, &t.CategoryID, &t.CategoryName, &t.CategoryIcon, &t.CategoryColor,
		&t.Scope, &t.OccurredOn, &t.Note, &t.ImagePath, &recurringID,
		&t.AmortizeMonths, &t.CreatedAt, &t.UpdatedAt,
	)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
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
		writeJSON(w, http.StatusOK, map[string]any{
			"transactions": []models.Transaction{},
			"hasMore":      false,
			"nextOffset":   0,
		})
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
	switch txType := strings.TrimSpace(q.Get("type")); txType {
	case "expense", "income", "side_cost":
		where = append(where, "t.type = ?")
		args = append(args, txType)
	case "side_business":
		where = append(where, "(t.type = 'side_cost' OR (t.type = 'income' AND t.category_id = 'inc_side'))")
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
		where = append(where, `(t.note LIKE ? ESCAPE '\' OR c.name LIKE ? ESCAPE '\')`)
		pattern := "%" + escapeLikePattern(search) + "%"
		args = append(args, pattern, pattern)
	}

	limit := 200
	if rawLimit := strings.TrimSpace(q.Get("limit")); rawLimit != "" {
		if parsed, err := strconv.Atoi(rawLimit); err == nil && parsed > 0 && parsed <= 1000 {
			limit = parsed
		}
	}
	offset := 0
	if rawOffset := strings.TrimSpace(q.Get("offset")); rawOffset != "" {
		if parsed, err := strconv.Atoi(rawOffset); err == nil && parsed >= 0 && parsed <= 1_000_000 {
			offset = parsed
		}
	}

	query := fmt.Sprintf(`
		SELECT t.id, t.client_id, t.user_id, u.display_name, u.avatar,
		       t.type, t.amount_cents, t.category_id, c.name, c.icon, c.color,
		       t.scope, t.occurred_on, t.note, t.image_path, t.recurring_rule_id,
		       COALESCE(t.amortize_months, 1), t.created_at, t.updated_at
		FROM transactions t
		JOIN users u ON u.id = t.user_id
		JOIN categories c ON c.id = t.category_id
		WHERE %s
		ORDER BY t.occurred_on DESC, t.created_at DESC, t.id DESC
		LIMIT ? OFFSET ?
	`, strings.Join(where, " AND "))
	args = append(args, limit+1, offset)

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
			&t.AmortizeMonths, &t.CreatedAt, &t.UpdatedAt,
		); err != nil {
			writeError(w, http.StatusInternalServerError, "读取账单数据失败")
			return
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
		list = append(list, t)
	}
	if err := rows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, "遍历账单数据失败")
		return
	}

	hasMore := false
	if len(list) > limit {
		hasMore = true
		list = list[:limit]
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"transactions": list,
		"hasMore":      hasMore,
		"nextOffset":   offset + len(list),
	})
}

type transactionPayload struct {
	ClientID       string `json:"clientId"`
	Type           string `json:"type"`
	AmountCents    int64  `json:"amountCents"`
	CategoryID     string `json:"categoryId"`
	Scope          string `json:"scope"`
	OccurredOn     string `json:"occurredOn"`
	Note           string `json:"note"`
	ImagePath      string `json:"imagePath"`
	AmortizeMonths int    `json:"amortizeMonths"`
}

func validateDateStr(s string) bool {
	_, err := time.Parse("2006-01-02", s)
	return err == nil
}

// ensureUploadOwnership verifies that filename exists on disk and belongs to myID
// (either recorded in uploads or already attached to one of myID's transactions).
func (s *Server) ensureUploadOwnership(myID, filename string) (int, string) {
	if filename == "" {
		return 0, ""
	}
	fullPath := filepath.Join(s.Cfg.UploadsDir, filename)
	if _, err := os.Stat(fullPath); err != nil {
		return http.StatusBadRequest, "所引用的图片不存在或已失效"
	}

	var uploadOwner string
	err := s.Store.DB.QueryRow(`SELECT user_id FROM uploads WHERE filename = ?`, filename).Scan(&uploadOwner)
	if err == nil {
		if uploadOwner != myID {
			return http.StatusForbidden, "无权引用他人的上传图片"
		}
		return 0, ""
	}
	if err != sql.ErrNoRows {
		return http.StatusInternalServerError, "校验图片归属失败"
	}

	// Fallback for legacy images not yet in uploads table: must already belong to myID
	var ownCount int
	if err := s.Store.DB.QueryRow(`SELECT COUNT(*) FROM transactions WHERE image_path = ? AND user_id = ?`, filename, myID).Scan(&ownCount); err != nil {
		return http.StatusInternalServerError, "校验图片归属失败"
	}
	if ownCount > 0 {
		return 0, ""
	}
	return http.StatusForbidden, "无权引用未归属当前账号的图片"
}

func (s *Server) HandleCreateTransaction(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	var req transactionPayload
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "请求格式不正确")
		return
	}

	// Idempotent offline sync: return existing transaction if clientId already synced by this user
	req.ClientID = strings.TrimSpace(req.ClientID)
	if req.ClientID != "" {
		var existingID string
		err := s.Store.DB.QueryRow(`SELECT id FROM transactions WHERE client_id = ? AND user_id = ?`, req.ClientID, myID).Scan(&existingID)
		if err == nil && existingID != "" {
			txObj, fetchErr := s.fetchTransactionByID(existingID)
			if fetchErr == nil && txObj != nil {
				writeJSON(w, http.StatusOK, map[string]any{"transaction": txObj, "deduplicated": true})
				return
			}
		}
	}

	if req.Type != "expense" && req.Type != "income" && req.Type != "side_cost" {
		writeError(w, http.StatusBadRequest, "账单类型必须为 expense、income 或 side_cost")
		return
	}
	if req.AmountCents <= 0 || req.AmountCents > MaxAmountCents {
		writeError(w, http.StatusBadRequest, "金额需大于 0 且不超过 1 亿元")
		return
	}
	amortizeMonths, errMsg := normalizeAmortizeMonths(req.Type, req.AmortizeMonths)
	if errMsg != "" {
		writeError(w, http.StatusBadRequest, errMsg)
		return
	}
	if req.Type == "side_cost" {
		req.Scope = "personal"
	} else if req.Scope != "personal" && req.Scope != "shared" {
		req.Scope = "personal"
	}
	if !validateDateStr(req.OccurredOn) {
		writeError(w, http.StatusBadRequest, "日期格式必须为 YYYY-MM-DD")
		return
	}
	req.Note = strings.TrimSpace(req.Note)
	req.ImagePath = sanitizeImageFilename(req.ImagePath)
	if status, msg := s.ensureUploadOwnership(myID, req.ImagePath); status != 0 {
		writeError(w, status, msg)
		return
	}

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
		INSERT INTO transactions (id, client_id, user_id, type, amount_cents, category_id, scope, occurred_on, note, image_path, amortize_months, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, id, clientIDArg, myID, req.Type, req.AmountCents, req.CategoryID, req.Scope, req.OccurredOn, req.Note, req.ImagePath, amortizeMonths, now, now); err != nil {
		// Handle concurrent duplicate client_id race atomically instead of returning 500
		if req.ClientID != "" && strings.Contains(strings.ToLower(err.Error()), "unique") {
			var existingID string
			if qErr := s.Store.DB.QueryRow(`SELECT id FROM transactions WHERE client_id = ? AND user_id = ?`, req.ClientID, myID).Scan(&existingID); qErr == nil && existingID != "" {
				if txObj, fetchErr := s.fetchTransactionByID(existingID); fetchErr == nil && txObj != nil {
					writeJSON(w, http.StatusOK, map[string]any{"transaction": txObj, "deduplicated": true})
					return
				}
			}
			writeError(w, http.StatusConflict, "账单客户端标识已存在")
			return
		}
		writeError(w, http.StatusInternalServerError, "保存账单失败")
		return
	}

	created, err := s.fetchTransactionByID(id)
	if err != nil || created == nil {
		writeError(w, http.StatusInternalServerError, "读取已保存账单失败")
		return
	}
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
	if req.Type != "expense" && req.Type != "income" && req.Type != "side_cost" {
		writeError(w, http.StatusBadRequest, "账单类型无效")
		return
	}
	if req.AmountCents <= 0 || req.AmountCents > MaxAmountCents {
		writeError(w, http.StatusBadRequest, "金额需大于 0 且不超过 1 亿元")
		return
	}
	amortizeMonths, errMsg := normalizeAmortizeMonths(req.Type, req.AmortizeMonths)
	if errMsg != "" {
		writeError(w, http.StatusBadRequest, errMsg)
		return
	}
	if req.Type == "side_cost" {
		req.Scope = "personal"
	} else if req.Scope != "personal" && req.Scope != "shared" {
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
	if newImage != "" && newImage != oldImage {
		if status, msg := s.ensureUploadOwnership(myID, newImage); status != 0 {
			writeError(w, status, msg)
			return
		}
	}

	now := time.Now().UTC().Format(time.RFC3339)
	if _, err := s.Store.DB.Exec(`
		UPDATE transactions
		SET type = ?, amount_cents = ?, category_id = ?, scope = ?, occurred_on = ?, note = ?, image_path = ?, amortize_months = ?, updated_at = ?
		WHERE id = ? AND user_id = ?
	`, req.Type, req.AmountCents, req.CategoryID, req.Scope, req.OccurredOn, strings.TrimSpace(req.Note), newImage, amortizeMonths, now, id, myID); err != nil {
		writeError(w, http.StatusInternalServerError, "更新账单失败")
		return
	}

	if oldImage != "" && oldImage != newImage {
		s.cleanupUploadIfUnused(oldImage)
	}

	updated, err := s.fetchTransactionByID(id)
	if err != nil || updated == nil {
		writeError(w, http.StatusInternalServerError, "读取更新后的账单失败")
		return
	}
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

	tx, err := s.Store.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "启动删除事务失败")
		return
	}
	defer tx.Rollback()

	// If this transaction was created by confirming a recurring bill, remove its occurrence record
	// so the user can re-confirm or skip that period cleanly.
	if _, err := tx.Exec(`DELETE FROM recurring_occurrences WHERE transaction_id = ?`, id); err != nil {
		writeError(w, http.StatusInternalServerError, "清理周期关联失败")
		return
	}
	if _, err := tx.Exec(`DELETE FROM transactions WHERE id = ? AND user_id = ?`, id, myID); err != nil {
		writeError(w, http.StatusInternalServerError, "删除账单失败")
		return
	}
	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, "提交删除失败")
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
		_, _ = s.Store.DB.Exec(`DELETE FROM uploads WHERE filename = ?`, filename)
	}
}

// CleanupOrphanUploads deletes uploaded image files older than maxAge that are not referenced by any transaction.
func (s *Server) CleanupOrphanUploads(maxAge time.Duration) int {
	if s.Cfg == nil || s.Cfg.UploadsDir == "" || s.Store == nil {
		return 0
	}
	entries, err := os.ReadDir(s.Cfg.UploadsDir)
	if err != nil {
		return 0
	}
	cutoff := time.Now().Add(-maxAge)
	removed := 0

	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		name := sanitizeImageFilename(e.Name())
		if name == "" || name != e.Name() {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		if info.ModTime().After(cutoff) {
			continue
		}
		var count int
		if err := s.Store.DB.QueryRow(`SELECT COUNT(*) FROM transactions WHERE image_path = ?`, name).Scan(&count); err != nil {
			continue
		}
		if count == 0 {
			if err := os.Remove(filepath.Join(s.Cfg.UploadsDir, name)); err == nil {
				_, _ = s.Store.DB.Exec(`DELETE FROM uploads WHERE filename = ?`, name)
				removed++
			}
		}
	}
	return removed
}

func imageHasTransparency(img image.Image) bool {
	if opaque, ok := img.(interface{ Opaque() bool }); ok {
		return !opaque.Opaque()
	}
	return false
}

// sanitizeAndReencodeImage validates format and dimensions, decodes JPEG/PNG/WebP,
// and re-encodes into clean JPEG or PNG bytes with all EXIF/GPS/metadata stripped.
func sanitizeAndReencodeImage(raw []byte) ([]byte, string, error) {
	cfg, format, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil {
		return nil, "", fmt.Errorf("仅支持有效的 JPG、PNG 或 WebP 格式图片")
	}
	switch format {
	case "jpeg", "png", "webp":
	default:
		return nil, "", fmt.Errorf("仅支持 JPG、PNG 或 WebP 格式图片")
	}
	if cfg.Width <= 0 || cfg.Height <= 0 ||
		cfg.Width > maxImageDimension || cfg.Height > maxImageDimension ||
		int64(cfg.Width)*int64(cfg.Height) > maxImagePixels {
		return nil, "", fmt.Errorf("图片分辨率超出限制（最大支持 %d×%d）", maxImageDimension, maxImageDimension)
	}

	img, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, "", fmt.Errorf("图片解码失败，请重新选择有效图片")
	}

	var out bytes.Buffer
	if format == "png" || (format == "webp" && imageHasTransparency(img)) {
		if err := png.Encode(&out, img); err != nil {
			return nil, "", fmt.Errorf("图片重编码失败")
		}
		return out.Bytes(), ".png", nil
	}

	if err := jpeg.Encode(&out, img, &jpeg.Options{Quality: 85}); err != nil {
		return nil, "", fmt.Errorf("图片重编码失败")
	}
	return out.Bytes(), ".jpg", nil
}

func (s *Server) HandleUploadImage(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	if s.uploadLimiter != nil {
		key := myID
		if key == "" {
			key = s.clientIP(r)
		}
		if s.uploadLimiter.isBlocked(key) {
			writeError(w, http.StatusTooManyRequests, "图片上传过于频繁，请稍后再试")
			return
		}
		s.uploadLimiter.record(key)
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxUploadSize)
	if err := r.ParseMultipartForm(maxUploadSize); err != nil {
		writeError(w, http.StatusBadRequest, "图片过大（最大支持 8MB）")
		return
	}
	if r.MultipartForm != nil {
		defer r.MultipartForm.RemoveAll()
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

	cleanBytes, ext, err := sanitizeAndReencodeImage(data)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	filename := uuid.NewString() + ext
	dst := filepath.Join(s.Cfg.UploadsDir, filename)
	if err := os.WriteFile(dst, cleanBytes, 0o644); err != nil {
		writeError(w, http.StatusInternalServerError, "保存图片失败")
		return
	}

	now := time.Now().UTC().Format(time.RFC3339)
	if _, err := s.Store.DB.Exec(
		`INSERT INTO uploads (filename, user_id, created_at) VALUES (?, ?, ?)`,
		filename, myID, now,
	); err != nil {
		_ = os.Remove(dst)
		writeError(w, http.StatusInternalServerError, "登记图片归属失败")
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
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`inline; filename="%s"`, filename))
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	http.ServeFile(w, r, fullPath)
}
