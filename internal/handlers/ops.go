package handlers

import (
	"crypto/subtle"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/YeTianXingShi/OurTab/internal/auth"
	"github.com/YeTianXingShi/OurTab/internal/logging"
	"github.com/YeTianXingShi/OurTab/internal/version"
)

// Simple in-memory sliding-window rate limiter to protect public auth and ops endpoints against brute force.
type ipRateLimiter struct {
	mu          sync.Mutex
	attempts    map[string][]time.Time
	limit       int
	window      time.Duration
	lastSweep   time.Time
	maxKeysSoft int
}

func newIPRateLimiter(limit int, window time.Duration) *ipRateLimiter {
	return &ipRateLimiter{
		attempts:    make(map[string][]time.Time),
		limit:       limit,
		window:      window,
		lastSweep:   time.Now(),
		maxKeysSoft: 1024,
	}
}

func (rl *ipRateLimiter) sweepLocked(now time.Time) {
	if now.Sub(rl.lastSweep) < rl.window && len(rl.attempts) < rl.maxKeysSoft {
		return
	}
	cutoff := now.Add(-rl.window)
	for key, list := range rl.attempts {
		kept := list[:0]
		for _, ts := range list {
			if ts.After(cutoff) {
				kept = append(kept, ts)
			}
		}
		if len(kept) == 0 {
			delete(rl.attempts, key)
		} else {
			rl.attempts[key] = kept
		}
	}
	rl.lastSweep = now
}

func (rl *ipRateLimiter) isBlocked(ip string) bool {
	rl.mu.Lock()
	defer rl.mu.Unlock()
	now := time.Now()
	rl.sweepLocked(now)
	cutoff := now.Add(-rl.window)
	list := rl.attempts[ip]
	kept := list[:0]
	for _, ts := range list {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	if len(kept) == 0 {
		delete(rl.attempts, ip)
		return false
	}
	rl.attempts[ip] = kept
	return len(kept) >= rl.limit
}

func (rl *ipRateLimiter) record(ip string) {
	rl.mu.Lock()
	defer rl.mu.Unlock()
	now := time.Now()
	rl.sweepLocked(now)
	cutoff := now.Add(-rl.window)
	list := rl.attempts[ip]
	kept := list[:0]
	for _, ts := range list {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	kept = append(kept, now)
	rl.attempts[ip] = kept
}

func (s *Server) authenticateOpsToken(w http.ResponseWriter, r *http.Request) bool {
	if s.Cfg.LogAPIToken == "" {
		// Completely hidden/disabled when LOG_API_TOKEN is unset
		http.NotFound(w, r)
		return false
	}

	ip := s.clientIP(r)
	if s.opsAuthLimiter != nil && s.opsAuthLimiter.isBlocked(ip) {
		writeError(w, http.StatusTooManyRequests, "鉴权失败次数过多，请稍后再试")
		return false
	}

	authHeader := strings.TrimSpace(r.Header.Get("Authorization"))
	const prefix = "Bearer "
	if !strings.HasPrefix(authHeader, prefix) {
		if s.opsAuthLimiter != nil {
			s.opsAuthLimiter.record(ip)
		}
		writeError(w, http.StatusUnauthorized, "缺少有效的 Bearer Token")
		return false
	}
	provided := strings.TrimSpace(strings.TrimPrefix(authHeader, prefix))
	if subtle.ConstantTimeCompare([]byte(provided), []byte(s.Cfg.LogAPIToken)) != 1 {
		if s.opsAuthLimiter != nil {
			s.opsAuthLimiter.record(ip)
		}
		if s.Logger != nil {
			s.Logger.Slog.Warn("ops api invalid token", "source", "backend", "ip", ip, "path", r.URL.Path)
		}
		writeError(w, http.StatusUnauthorized, "Token 无效")
		return false
	}
	return true
}

func parseSinceParam(raw string) *time.Time {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil
	}
	if strings.HasSuffix(raw, "d") {
		if days, err := strconv.Atoi(strings.TrimSuffix(raw, "d")); err == nil && days > 0 {
			t := time.Now().Add(-time.Duration(days) * 24 * time.Hour)
			return &t
		}
	}
	if dur, err := time.ParseDuration(raw); err == nil && dur > 0 {
		t := time.Now().Add(-dur)
		return &t
	}
	if ts, err := time.Parse(time.RFC3339, raw); err == nil {
		return &ts
	}
	return nil
}

// HandleOpsLogs serves filtered structured logs authenticated strictly via LOG_API_TOKEN.
func (s *Server) HandleOpsLogs(w http.ResponseWriter, r *http.Request) {
	if !s.authenticateOpsToken(w, r) {
		return
	}
	if s.Logger == nil {
		writeError(w, http.StatusServiceUnavailable, "日志服务未启用")
		return
	}

	q := r.URL.Query()
	lines := 200
	if rawLines := strings.TrimSpace(q.Get("lines")); rawLines != "" {
		if n, err := strconv.Atoi(rawLines); err == nil && n > 0 {
			lines = n
		}
	}
	opts := logging.QueryOptions{
		Lines:  lines,
		Level:  strings.TrimSpace(q.Get("level")),
		Source: strings.TrimSpace(q.Get("source")),
		Since:  parseSinceParam(q.Get("since")),
		Query:  strings.TrimSpace(q.Get("q")),
	}

	entries, err := s.Logger.Query(opts)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取日志失败")
		return
	}

	format := strings.ToLower(strings.TrimSpace(q.Get("format")))
	switch format {
	case "text":
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		for _, e := range entries {
			ts, _ := e.Parsed["time"].(string)
			lvl, _ := e.Parsed["level"].(string)
			src, _ := e.Parsed["source"].(string)
			msg, _ := e.Parsed["msg"].(string)
			fmt.Fprintf(w, "%s [%s] (%s) %s | %s\n", ts, lvl, src, msg, e.Raw)
		}
	case "json":
		parsed := make([]map[string]any, 0, len(entries))
		for _, e := range entries {
			parsed = append(parsed, e.Parsed)
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"count": len(parsed),
			"logs":  parsed,
		})
	default: // jsonl (most compact and friendly for AI analysis & piping)
		w.Header().Set("Content-Type", "application/x-ndjson; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		for _, e := range entries {
			_, _ = w.Write([]byte(e.Raw + "\n"))
		}
	}
}

func dirStats(dir string) (count int, size int64) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return 0, 0
	}
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		count++
		if info, err := e.Info(); err == nil {
			size += info.Size()
		}
	}
	return count, size
}

func diskFreeBytes(path string) uint64 {
	var stat syscall.Statfs_t
	if err := syscall.Statfs(path, &stat); err != nil {
		return 0
	}
	return stat.Bavail * uint64(stat.Bsize)
}

// HandleOpsDiagnostics returns non-sensitive runtime health and storage metrics for remote debugging.
func (s *Server) HandleOpsDiagnostics(w http.ResponseWriter, r *http.Request) {
	if !s.authenticateOpsToken(w, r) {
		return
	}

	var mem runtime.MemStats
	runtime.ReadMemStats(&mem)

	var dbSize int64
	if info, err := os.Stat(s.Cfg.DBPath); err == nil {
		dbSize = info.Size()
	}
	// Include WAL size if present
	if info, err := os.Stat(s.Cfg.DBPath + "-wal"); err == nil {
		dbSize += info.Size()
	}

	uploadsCount, uploadsSize := dirStats(s.Cfg.UploadsDir)

	var userCount, txCount, recurringCount int
	_ = s.Store.DB.QueryRow(`SELECT COUNT(*) FROM users`).Scan(&userCount)
	_ = s.Store.DB.QueryRow(`SELECT COUNT(*) FROM transactions`).Scan(&txCount)
	_ = s.Store.DB.QueryRow(`SELECT COUNT(*) FROM recurring_rules`).Scan(&recurringCount)

	var logsBytes int64
	var recentErrors int
	if s.Logger != nil {
		logsBytes = s.Logger.TotalBytes()
		recentErrors = s.Logger.CountRecentErrors(24 * time.Hour)
	}

	execPath, _ := os.Executable()
	hotBinaryActive := strings.HasPrefix(filepath.Clean(execPath), filepath.Clean(s.Cfg.BinDir))

	writeJSON(w, http.StatusOK, map[string]any{
		"version":              version.Version,
		"commit":               version.Commit,
		"buildTime":            version.BuildTime,
		"goVersion":            runtime.Version(),
		"os":                   runtime.GOOS,
		"arch":                 runtime.GOARCH,
		"hotBinaryActive":      hotBinaryActive,
		"uptimeSec":            int64(time.Since(s.StartedAt).Seconds()),
		"memoryAllocMB":        float64(mem.Alloc) / (1024 * 1024),
		"memorySysMB":          float64(mem.Sys) / (1024 * 1024),
		"goroutines":           runtime.NumGoroutine(),
		"dbSizeBytes":          dbSize,
		"uploadsCount":         uploadsCount,
		"uploadsSizeBytes":     uploadsSize,
		"logsSizeBytes":        logsBytes,
		"diskFreeBytes":        diskFreeBytes(s.Cfg.DataDir),
		"userCount":            userCount,
		"transactionCount":     txCount,
		"recurringRuleCount":   recurringCount,
		"recentErrorCount24h":  recentErrors,
		"serverTime":           time.Now().UTC().Format(time.RFC3339),
	})
}

type clientErrorRequest struct {
	Kind      string `json:"kind"` // "js_error" | "unhandled_rejection" | "pwa_sync"
	Message   string `json:"message"`
	Stack     string `json:"stack"`
	URL       string `json:"url"`
	UserAgent string `json:"userAgent"`
	Context   string `json:"context"`
}

func truncateStr(s string, max int) string {
	s = strings.TrimSpace(s)
	runes := []rune(s)
	if len(runes) <= max {
		return s
	}
	return string(runes[:max]) + "..."
}

// HandleReportClientError ingests authenticated frontend JS & PWA sync errors into the structured log stream.
func (s *Server) HandleReportClientError(w http.ResponseWriter, r *http.Request) {
	myID := auth.UserIDFromContext(r.Context())
	if s.clientErrLimiter != nil && s.clientErrLimiter.isBlocked(myID) {
		writeJSON(w, http.StatusTooManyRequests, map[string]bool{"throttled": true})
		return
	}
	if s.clientErrLimiter != nil {
		s.clientErrLimiter.record(myID)
	}

	var req clientErrorRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "请求格式不正确")
		return
	}
	if strings.TrimSpace(req.Message) == "" {
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
		return
	}

	if s.Logger != nil {
		s.Logger.Slog.Error("client runtime error",
			"source", "frontend",
			"user_id", myID,
			"kind", truncateStr(req.Kind, 40),
			"message", truncateStr(req.Message, 500),
			"stack", truncateStr(req.Stack, 1500),
			"url", truncateStr(req.URL, 200),
			"context", truncateStr(req.Context, 200),
			"user_agent", truncateStr(req.UserAgent, 200),
		)
	}
	writeJSON(w, http.StatusAccepted, map[string]bool{"ok": true})
}
