package handlers

import (
	"database/sql"
	"net/http"
	"strings"
	"time"

	"github.com/YeTianXingShi/OurTab/internal/auth"
	"github.com/YeTianXingShi/OurTab/internal/models"
	"github.com/google/uuid"
)

func (s *Server) HandleAuthStatus(w http.ResponseWriter, r *http.Request) {
	var count int
	if err := s.Store.DB.QueryRow(`SELECT COUNT(*) FROM users`).Scan(&count); err != nil {
		writeError(w, http.StatusInternalServerError, "读取初始化状态失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"userCount":        count,
		"initialized":      count > 0,
		"registrationOpen": count < 2,
	})
}

type setupRequest struct {
	Username    string `json:"username"`
	DisplayName string `json:"displayName"`
	Password    string `json:"password"`
	Avatar      string `json:"avatar"`
}

func (s *Server) HandleSetup(w http.ResponseWriter, r *http.Request) {
	var req setupRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "请求格式不正确")
		return
	}
	req.Username = strings.ToLower(strings.TrimSpace(req.Username))
	req.DisplayName = strings.TrimSpace(req.DisplayName)
	req.Avatar = strings.TrimSpace(req.Avatar)
	if req.Avatar == "" {
		req.Avatar = "🍑"
	}

	if len(req.Username) < 2 || len(req.Username) > 32 {
		writeError(w, http.StatusBadRequest, "用户名长度需在 2-32 位之间")
		return
	}
	if req.DisplayName == "" {
		req.DisplayName = req.Username
	}
	if len(req.Password) < 6 {
		writeError(w, http.StatusBadRequest, "密码长度至少 6 位")
		return
	}

	tx, err := s.Store.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "初始化事务失败")
		return
	}
	defer tx.Rollback()

	var count int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM users`).Scan(&count); err != nil {
		writeError(w, http.StatusInternalServerError, "检查用户数失败")
		return
	}
	if count > 0 {
		writeError(w, http.StatusConflict, "系统已完成初始化，请直接登录或使用配对码加入")
		return
	}

	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "密码加密失败")
		return
	}

	userID := uuid.NewString()
	now := time.Now().UTC().Format(time.RFC3339)
	if _, err := tx.Exec(
		`INSERT INTO users (id, username, display_name, password_hash, avatar, cycle_start_day, created_at)
		 VALUES (?, ?, ?, ?, ?, 1, ?)`,
		userID, req.Username, req.DisplayName, hash, req.Avatar, now,
	); err != nil {
		writeError(w, http.StatusInternalServerError, "创建首位成员失败")
		return
	}

	inviteCode, err := auth.GenerateInviteCode()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "生成配对邀请码失败")
		return
	}
	if _, err := tx.Exec(
		`INSERT INTO app_settings (key, value, updated_at) VALUES ('invite_code', ?, ?)
		 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
		inviteCode, now,
	); err != nil {
		writeError(w, http.StatusInternalServerError, "保存配对邀请码失败")
		return
	}

	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, "提交初始化失败")
		return
	}

	if err := s.Auth.SetSessionCookie(w, r, userID); err != nil {
		writeError(w, http.StatusInternalServerError, "设置登录会话失败")
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"user": models.User{
			ID:            userID,
			Username:      req.Username,
			DisplayName:   req.DisplayName,
			Avatar:        req.Avatar,
			CycleStartDay: 1,
			CreatedAt:     now,
		},
		"inviteCode": inviteCode,
	})
}

type joinRequest struct {
	InviteCode  string `json:"inviteCode"`
	Username    string `json:"username"`
	DisplayName string `json:"displayName"`
	Password    string `json:"password"`
	Avatar      string `json:"avatar"`
}

func (s *Server) HandleJoin(w http.ResponseWriter, r *http.Request) {
	var req joinRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "请求格式不正确")
		return
	}
	req.InviteCode = strings.ToUpper(strings.TrimSpace(req.InviteCode))
	req.Username = strings.ToLower(strings.TrimSpace(req.Username))
	req.DisplayName = strings.TrimSpace(req.DisplayName)
	req.Avatar = strings.TrimSpace(req.Avatar)
	if req.Avatar == "" {
		req.Avatar = "🥑"
	}

	if req.InviteCode == "" {
		writeError(w, http.StatusBadRequest, "请输入配对邀请码")
		return
	}
	if len(req.Username) < 2 || len(req.Username) > 32 {
		writeError(w, http.StatusBadRequest, "用户名长度需在 2-32 位之间")
		return
	}
	if req.DisplayName == "" {
		req.DisplayName = req.Username
	}
	if len(req.Password) < 6 {
		writeError(w, http.StatusBadRequest, "密码长度至少 6 位")
		return
	}

	tx, err := s.Store.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "注册事务启动失败")
		return
	}
	defer tx.Rollback()

	var count int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM users`).Scan(&count); err != nil {
		writeError(w, http.StatusInternalServerError, "检查成员人数失败")
		return
	}
	if count == 0 {
		writeError(w, http.StatusBadRequest, "请先完成首位成员初始化")
		return
	}
	if count >= 2 {
		writeError(w, http.StatusForbidden, "两位成员已全部就位，注册入口已自动关闭")
		return
	}

	var storedCode string
	err = tx.QueryRow(`SELECT value FROM app_settings WHERE key = 'invite_code'`).Scan(&storedCode)
	if err == sql.ErrNoRows || storedCode == "" || strings.ToUpper(storedCode) != req.InviteCode {
		writeError(w, http.StatusForbidden, "配对邀请码无效，请向另一半确认")
		return
	}

	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "密码加密失败")
		return
	}

	userID := uuid.NewString()
	now := time.Now().UTC().Format(time.RFC3339)
	if _, err := tx.Exec(
		`INSERT INTO users (id, username, display_name, password_hash, avatar, cycle_start_day, created_at)
		 VALUES (?, ?, ?, ?, ?, 1, ?)`,
		userID, req.Username, req.DisplayName, hash, req.Avatar, now,
	); err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			writeError(w, http.StatusConflict, "该用户名已被使用，请换一个")
			return
		}
		writeError(w, http.StatusInternalServerError, "加入失败")
		return
	}

	// Clear invite code once second member joins
	if _, err := tx.Exec(`DELETE FROM app_settings WHERE key = 'invite_code'`); err != nil {
		writeError(w, http.StatusInternalServerError, "清理邀请码失败")
		return
	}

	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, "提交注册失败")
		return
	}

	if err := s.Auth.SetSessionCookie(w, r, userID); err != nil {
		writeError(w, http.StatusInternalServerError, "设置登录会话失败")
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"user": models.User{
			ID:            userID,
			Username:      req.Username,
			DisplayName:   req.DisplayName,
			Avatar:        req.Avatar,
			CycleStartDay: 1,
			CreatedAt:     now,
		},
	})
}

type loginRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

func (s *Server) HandleLogin(w http.ResponseWriter, r *http.Request) {
	var req loginRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "请求格式不正确")
		return
	}
	username := strings.ToLower(strings.TrimSpace(req.Username))
	if username == "" || req.Password == "" {
		writeError(w, http.StatusBadRequest, "请输入用户名和密码")
		return
	}

	var u models.User
	var hash string
	err := s.Store.DB.QueryRow(
		`SELECT id, username, display_name, password_hash, avatar, cycle_start_day, created_at
		 FROM users WHERE username = ?`, username,
	).Scan(&u.ID, &u.Username, &u.DisplayName, &hash, &u.Avatar, &u.CycleStartDay, &u.CreatedAt)
	if err == sql.ErrNoRows || !auth.CheckPassword(hash, req.Password) {
		writeError(w, http.StatusUnauthorized, "用户名或密码不正确")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "登录校验失败")
		return
	}

	if err := s.Auth.SetSessionCookie(w, r, u.ID); err != nil {
		writeError(w, http.StatusInternalServerError, "设置登录会话失败")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{"user": u})
}

func (s *Server) HandleLogout(w http.ResponseWriter, r *http.Request) {
	s.Auth.ClearSessionCookie(w, r)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) HandleMe(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	me, err := s.getUserByID(myID)
	if err != nil || me == nil {
		writeError(w, http.StatusUnauthorized, "用户不存在")
		return
	}
	partner, err := s.getPartnerUser(myID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取伴侣信息失败")
		return
	}
	var inviteCode string
	if partner == nil {
		inviteCode, _ = s.Store.GetSetting("invite_code")
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"user":       me,
		"partner":    partner,
		"inviteCode": inviteCode,
	})
}

func (s *Server) HandleRegenerateInvite(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	partner, err := s.getPartnerUser(myID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取伴侣状态失败")
		return
	}
	if partner != nil {
		writeError(w, http.StatusConflict, "另一半已加入，无需配对码")
		return
	}
	code, err := auth.GenerateInviteCode()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "生成配对码失败")
		return
	}
	if err := s.Store.SetSetting("invite_code", code); err != nil {
		writeError(w, http.StatusInternalServerError, "保存配对码失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"inviteCode": code})
}

type updateProfileRequest struct {
	DisplayName   *string `json:"displayName"`
	Avatar        *string `json:"avatar"`
	CycleStartDay *int    `json:"cycleStartDay"`
	OldPassword   string  `json:"oldPassword"`
	NewPassword   string  `json:"newPassword"`
}

func (s *Server) HandleUpdateProfile(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	var req updateProfileRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "请求格式不正确")
		return
	}

	me, err := s.getUserByID(myID)
	if err != nil || me == nil {
		writeError(w, http.StatusNotFound, "用户不存在")
		return
	}

	displayName := me.DisplayName
	if req.DisplayName != nil {
		dn := strings.TrimSpace(*req.DisplayName)
		if dn == "" || len(dn) > 32 {
			writeError(w, http.StatusBadRequest, "昵称长度需在 1-32 字以内")
			return
		}
		displayName = dn
	}

	avatar := me.Avatar
	if req.Avatar != nil {
		av := strings.TrimSpace(*req.Avatar)
		if av != "" && len(av) <= 64 {
			avatar = av
		}
	}

	cycleDay := me.CycleStartDay
	if req.CycleStartDay != nil {
		if *req.CycleStartDay < 1 || *req.CycleStartDay > 28 {
			writeError(w, http.StatusBadRequest, "每月预算起始日需在 1-28 号之间")
			return
		}
		cycleDay = *req.CycleStartDay
	}

	if req.NewPassword != "" {
		if len(req.NewPassword) < 6 {
			writeError(w, http.StatusBadRequest, "新密码长度至少 6 位")
			return
		}
		var hash string
		if err := s.Store.DB.QueryRow(`SELECT password_hash FROM users WHERE id = ?`, myID).Scan(&hash); err != nil {
			writeError(w, http.StatusInternalServerError, "校验原密码失败")
			return
		}
		if !auth.CheckPassword(hash, req.OldPassword) {
			writeError(w, http.StatusBadRequest, "原密码不正确")
			return
		}
		newHash, err := auth.HashPassword(req.NewPassword)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "加密新密码失败")
			return
		}
		if _, err := s.Store.DB.Exec(`UPDATE users SET password_hash = ? WHERE id = ?`, newHash, myID); err != nil {
			writeError(w, http.StatusInternalServerError, "更新密码失败")
			return
		}
	}

	if _, err := s.Store.DB.Exec(
		`UPDATE users SET display_name = ?, avatar = ?, cycle_start_day = ? WHERE id = ?`,
		displayName, avatar, cycleDay, myID,
	); err != nil {
		writeError(w, http.StatusInternalServerError, "更新资料失败")
		return
	}

	updated, _ := s.getUserByID(myID)
	writeJSON(w, http.StatusOK, map[string]any{"user": updated})
}
