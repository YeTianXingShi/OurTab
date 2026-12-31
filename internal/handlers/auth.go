package handlers

import (
	"crypto/subtle"
	"database/sql"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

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

	userLen := utf8.RuneCountInString(req.Username)
	if userLen < 2 || userLen > 32 {
		writeError(w, http.StatusBadRequest, "用户名长度需在 2-32 位之间")
		return
	}
	if req.DisplayName == "" {
		req.DisplayName = req.Username
	}
	if utf8.RuneCountInString(req.DisplayName) > 32 {
		writeError(w, http.StatusBadRequest, "昵称长度需在 1-32 字以内")
		return
	}
	if msg := auth.ValidatePassword(req.Password); msg != "" {
		writeError(w, http.StatusBadRequest, msg)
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
		`INSERT INTO users (id, username, display_name, password_hash, avatar, cycle_start_day, token_version, created_at)
		 VALUES (?, ?, ?, ?, ?, 1, 1, ?)`,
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

	if err := s.Auth.SetSessionCookieWithVersion(w, r, userID, 1); err != nil {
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
	ip := s.clientIP(r)
	if s.joinLimiter != nil && s.joinLimiter.isBlocked(ip) {
		writeError(w, http.StatusTooManyRequests, "尝试次数过多，请稍后再试")
		return
	}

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
	userLen := utf8.RuneCountInString(req.Username)
	if userLen < 2 || userLen > 32 {
		writeError(w, http.StatusBadRequest, "用户名长度需在 2-32 位之间")
		return
	}
	if req.DisplayName == "" {
		req.DisplayName = req.Username
	}
	if utf8.RuneCountInString(req.DisplayName) > 32 {
		writeError(w, http.StatusBadRequest, "昵称长度需在 1-32 字以内")
		return
	}
	if msg := auth.ValidatePassword(req.Password); msg != "" {
		writeError(w, http.StatusBadRequest, msg)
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
	storedUpper := strings.ToUpper(strings.TrimSpace(storedCode))
	if err == sql.ErrNoRows || storedUpper == "" || subtle.ConstantTimeCompare([]byte(storedUpper), []byte(req.InviteCode)) != 1 {
		if s.joinLimiter != nil {
			s.joinLimiter.record(ip)
		}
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
		`INSERT INTO users (id, username, display_name, password_hash, avatar, cycle_start_day, token_version, created_at)
		 VALUES (?, ?, ?, ?, ?, 1, 1, ?)`,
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

	if err := s.Auth.SetSessionCookieWithVersion(w, r, userID, 1); err != nil {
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
	ip := s.clientIP(r)
	if s.loginLimiter != nil && s.loginLimiter.isBlocked(ip) {
		writeError(w, http.StatusTooManyRequests, "登录尝试次数过多，请稍后再试")
		return
	}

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
	var tokenVersion int
	err := s.Store.DB.QueryRow(
		`SELECT id, username, display_name, password_hash, avatar, cycle_start_day, token_version, created_at
		 FROM users WHERE username = ?`, username,
	).Scan(&u.ID, &u.Username, &u.DisplayName, &hash, &u.Avatar, &u.CycleStartDay, &tokenVersion, &u.CreatedAt)
	if err == sql.ErrNoRows {
		auth.CheckDummyPassword(req.Password)
		if s.loginLimiter != nil {
			s.loginLimiter.record(ip)
		}
		writeError(w, http.StatusUnauthorized, "用户名或密码不正确")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "登录校验失败")
		return
	}
	if !auth.CheckPassword(hash, req.Password) {
		if s.loginLimiter != nil {
			s.loginLimiter.record(ip)
		}
		writeError(w, http.StatusUnauthorized, "用户名或密码不正确")
		return
	}

	if err := s.Auth.SetSessionCookieWithVersion(w, r, u.ID, tokenVersion); err != nil {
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
		dnLen := utf8.RuneCountInString(dn)
		if dnLen == 0 || dnLen > 32 {
			writeError(w, http.StatusBadRequest, "昵称长度需在 1-32 字以内")
			return
		}
		displayName = dn
	}

	avatar := me.Avatar
	if req.Avatar != nil {
		av := strings.TrimSpace(*req.Avatar)
		if av != "" && utf8.RuneCountInString(av) <= 16 {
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

	var newHash string
	passwordChanged := req.NewPassword != ""
	if passwordChanged {
		if msg := auth.ValidatePassword(req.NewPassword); msg != "" {
			writeError(w, http.StatusBadRequest, msg)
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
		h, err := auth.HashPassword(req.NewPassword)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "加密新密码失败")
			return
		}
		newHash = h
	}

	tx, err := s.Store.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "启动更新事务失败")
		return
	}
	defer tx.Rollback()

	var newTokenVersion int
	if passwordChanged {
		if _, err := tx.Exec(
			`UPDATE users
			 SET display_name = ?, avatar = ?, cycle_start_day = ?, password_hash = ?, token_version = token_version + 1
			 WHERE id = ?`,
			displayName, avatar, cycleDay, newHash, myID,
		); err != nil {
			writeError(w, http.StatusInternalServerError, "更新密码与资料失败")
			return
		}
		if err := tx.QueryRow(`SELECT token_version FROM users WHERE id = ?`, myID).Scan(&newTokenVersion); err != nil {
			writeError(w, http.StatusInternalServerError, "读取会话版本失败")
			return
		}
	} else {
		if _, err := tx.Exec(
			`UPDATE users SET display_name = ?, avatar = ?, cycle_start_day = ? WHERE id = ?`,
			displayName, avatar, cycleDay, myID,
		); err != nil {
			writeError(w, http.StatusInternalServerError, "更新资料失败")
			return
		}
	}

	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, "提交资料更新失败")
		return
	}

	if passwordChanged {
		// Re-issue cookie for the current device so it stays signed in while older sessions are revoked
		_ = s.Auth.SetSessionCookieWithVersion(w, r, myID, newTokenVersion)
	}

	updated, err := s.getUserByID(myID)
	if err != nil || updated == nil {
		writeError(w, http.StatusInternalServerError, "刷新用户资料失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"user": updated})
}
