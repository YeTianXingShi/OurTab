package auth

import (
	"context"
	"crypto/rand"
	"encoding/base32"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/crypto/bcrypt"
)

const (
	CookieName      = "ourtab_session"
	TokenTTL        = 90 * 24 * time.Hour
	RefreshInterval = 30 * 24 * time.Hour
	MinPasswordLen  = 6
	MaxPasswordBytes = 72 // bcrypt hard input limit
)

var dummyPasswordHash []byte

func init() {
	// Precomputed dummy hash used when a username is not found to balance login response timing.
	h, err := bcrypt.GenerateFromPassword([]byte("ourtab-timing-balance-dummy-secret"), bcrypt.DefaultCost)
	if err == nil {
		dummyPasswordHash = h
	}
}

type ctxKey string

const userIDKey ctxKey = "user_id"

type Claims struct {
	UserID       string `json:"uid"`
	TokenVersion int    `json:"tv,omitempty"`
	jwt.RegisteredClaims
}

type Manager struct {
	secret         []byte
	cookieSecure   string // "auto", "true", "false"
	trustedProxyFn func(remoteAddr string) bool
	tokenVersionFn func(userID string) (int, error)
}

func NewManager(secret, cookieSecure string) *Manager {
	return &Manager{
		secret:       []byte(secret),
		cookieSecure: cookieSecure,
	}
}

func (m *Manager) SetTrustedProxyChecker(fn func(remoteAddr string) bool) {
	m.trustedProxyFn = fn
}

func (m *Manager) SetTokenVersionLookup(fn func(userID string) (int, error)) {
	m.tokenVersionFn = fn
}

func ValidatePassword(password string) string {
	if len(password) < MinPasswordLen {
		return "密码长度至少 6 位"
	}
	if len([]byte(password)) > MaxPasswordBytes {
		return "密码长度不能超过 72 字节"
	}
	return ""
}

func HashPassword(password string) (string, error) {
	b, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	return string(b), err
}

func CheckPassword(hash, password string) bool {
	if len([]byte(password)) > MaxPasswordBytes {
		return false
	}
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) == nil
}

func CheckDummyPassword(password string) {
	if len(dummyPasswordHash) == 0 || len([]byte(password)) > MaxPasswordBytes {
		return
	}
	_ = bcrypt.CompareHashAndPassword(dummyPasswordHash, []byte(password))
}

func GenerateInviteCode() (string, error) {
	b := make([]byte, 5)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	// 8 uppercase base32 chars without padding, formatted as XXXX-XXXX
	raw := base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(b)
	return raw[:4] + "-" + raw[4:8], nil
}

func (m *Manager) IssueToken(userID string) (string, error) {
	return m.IssueTokenWithVersion(userID, 1)
}

func (m *Manager) IssueTokenWithVersion(userID string, tokenVersion int) (string, error) {
	if tokenVersion <= 0 {
		tokenVersion = 1
	}
	now := time.Now()
	claims := Claims{
		UserID:       userID,
		TokenVersion: tokenVersion,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   userID,
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(TokenTTL)),
		},
	}
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	return token.SignedString(m.secret)
}

func (m *Manager) ParseToken(tokenStr string) (*Claims, error) {
	token, err := jwt.ParseWithClaims(tokenStr, &Claims{}, func(t *jwt.Token) (any, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, errors.New("unexpected signing method")
		}
		return m.secret, nil
	})
	if err != nil {
		return nil, err
	}
	claims, ok := token.Claims.(*Claims)
	if !ok || !token.Valid || claims.UserID == "" {
		return nil, errors.New("invalid token")
	}
	return claims, nil
}

func (m *Manager) isSecureRequest(r *http.Request) bool {
	switch m.cookieSecure {
	case "true":
		return true
	case "false":
		return false
	default:
		if r.TLS != nil {
			return true
		}
		if m.trustedProxyFn == nil || m.trustedProxyFn(r.RemoteAddr) {
			proto := strings.ToLower(strings.TrimSpace(r.Header.Get("X-Forwarded-Proto")))
			if idx := strings.Index(proto, ","); idx != -1 {
				proto = strings.TrimSpace(proto[:idx])
			}
			return proto == "https"
		}
		return false
	}
}

func (m *Manager) SetSessionCookie(w http.ResponseWriter, r *http.Request, userID string) error {
	ver := 1
	if m.tokenVersionFn != nil {
		if v, err := m.tokenVersionFn(userID); err == nil && v > 0 {
			ver = v
		}
	}
	return m.SetSessionCookieWithVersion(w, r, userID, ver)
}

func (m *Manager) SetSessionCookieWithVersion(w http.ResponseWriter, r *http.Request, userID string, tokenVersion int) error {
	tok, err := m.IssueTokenWithVersion(userID, tokenVersion)
	if err != nil {
		return err
	}
	http.SetCookie(w, &http.Cookie{
		Name:     CookieName,
		Value:    tok,
		Path:     "/",
		HttpOnly: true,
		Secure:   m.isSecureRequest(r),
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int(TokenTTL.Seconds()),
	})
	return nil
}

func (m *Manager) ClearSessionCookie(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     CookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		Secure:   m.isSecureRequest(r),
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})
}

func writeAuthUnauthorized(w http.ResponseWriter, msg string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(http.StatusUnauthorized)
	_, _ = w.Write([]byte(`{"error":"` + msg + `"}`))
}

func (m *Manager) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie(CookieName)
		if err != nil || c.Value == "" {
			writeAuthUnauthorized(w, "未登录或登录已过期")
			return
		}
		claims, err := m.ParseToken(c.Value)
		if err != nil {
			writeAuthUnauthorized(w, "登录状态无效，请重新登录")
			return
		}

		currentVer := claims.TokenVersion
		if currentVer <= 0 {
			currentVer = 1
		}
		if m.tokenVersionFn != nil {
			dbVer, err := m.tokenVersionFn(claims.UserID)
			if err != nil || dbVer <= 0 || dbVer != currentVer {
				m.ClearSessionCookie(w, r)
				writeAuthUnauthorized(w, "登录状态已失效，请重新登录")
				return
			}
		}

		// Sliding refresh if less than 60 days remain
		if claims.ExpiresAt != nil && time.Until(claims.ExpiresAt.Time) < TokenTTL-RefreshInterval {
			_ = m.SetSessionCookieWithVersion(w, r, claims.UserID, currentVer)
		}
		ctx := context.WithValue(r.Context(), userIDKey, claims.UserID)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func UserIDFromContext(ctx context.Context) string {
	v, _ := ctx.Value(userIDKey).(string)
	return v
}
