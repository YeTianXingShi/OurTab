package handlers_test

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/YeTianXingShi/OurTab/internal/auth"
	"github.com/YeTianXingShi/OurTab/internal/config"
	"github.com/YeTianXingShi/OurTab/internal/db"
	"github.com/YeTianXingShi/OurTab/internal/handlers"
	"github.com/YeTianXingShi/OurTab/internal/logging"
	"github.com/YeTianXingShi/OurTab/internal/updater"
	"github.com/YeTianXingShi/OurTab/internal/version"
)

func TestOpsLogsAuthDiagnosticsAndClientErrors(t *testing.T) {
	dir := t.TempDir()
	logger, err := logging.New(filepath.Join(dir, "logs"), false)
	if err != nil {
		t.Fatal(err)
	}
	defer logger.Close()

	cfg := &config.Config{
		Port:         "0",
		DataDir:      dir,
		DBPath:       filepath.Join(dir, "test.db"),
		UploadsDir:   filepath.Join(dir, "uploads"),
		LogsDir:      filepath.Join(dir, "logs"),
		BinDir:       filepath.Join(dir, "bin"),
		CookieSecure: "false",
		LogAPIToken:  "", // disabled first
		GitHubRepo:   "YeTianXingShi/OurTab",
	}
	store, err := db.Open(cfg.DBPath, cfg.UploadsDir)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	secret, _ := store.EnsureJWTSecret("")
	srv := &handlers.Server{
		Store:     store,
		Auth:      auth.NewManager(secret, "false"),
		Cfg:       cfg,
		Logger:    logger,
		StartedAt: time.Now().Add(-5 * time.Second),
	}
	h := srv.Routes(nil)

	// 1. When LOG_API_TOKEN is empty, /api/ops/* must return 404
	rec := doReq(t, h, "GET", "/api/ops/logs", nil, nil)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 when LOG_API_TOKEN unset, got %d", rec.Code)
	}

	// 2. Enable LOG_API_TOKEN
	cfg.LogAPIToken = "super-secret-ops-token-123"

	// Wrong token -> 401
	req := httptest.NewRequest("GET", "/api/ops/logs", nil)
	req.Header.Set("Authorization", "Bearer wrong-token")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for wrong token, got %d", rec.Code)
	}

	// Create user and report a frontend error
	setupRec := doReq(t, h, "POST", "/api/auth/setup", map[string]any{
		"username": "alice", "displayName": "小桃", "password": "password123",
	}, nil)
	cookies := setupRec.Result().Cookies()

	errRec := doReq(t, h, "POST", "/api/client-errors", map[string]any{
		"kind":    "pwa_sync",
		"message": "IndexedDB sync test error",
		"context": "offlineQueue",
	}, cookies)
	if errRec.Code != http.StatusAccepted {
		t.Fatalf("expected 202 for client error report, got %d", errRec.Code)
	}

	// 3. Query logs with valid token filtered by source=frontend
	req = httptest.NewRequest("GET", "/api/ops/logs?source=frontend&format=json", nil)
	req.Header.Set("Authorization", "Bearer "+cfg.LogAPIToken)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for valid ops token, got %d %s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "IndexedDB sync test error") {
		t.Fatalf("expected frontend error in ops logs, got: %s", rec.Body.String())
	}

	// 4. Diagnostics snapshot
	req = httptest.NewRequest("GET", "/api/ops/diagnostics", nil)
	req.Header.Set("Authorization", "Bearer "+cfg.LogAPIToken)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for diagnostics, got %d", rec.Code)
	}
	var diag map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &diag); err != nil {
		t.Fatal(err)
	}
	if diag["recentErrorCount24h"].(float64) < 1 {
		t.Fatalf("expected recentErrorCount24h >= 1, got %v", diag["recentErrorCount24h"])
	}
}

func TestUpdaterCheckAndHotApplyWithSHA256(t *testing.T) {
	if !version.IsNewer("v1.2.0", "v1.1.0") || version.IsNewer("v1.1.0", "v1.2.0") || version.IsNewer("v1.1.0", "v1.1.0") {
		t.Fatal("semver IsNewer logic failed")
	}

	// Create a tiny fake executable shell script that prints v1.2.0 on --version
	fakeBinContent := []byte("#!/bin/sh\necho v1.2.0\n")
	sum := sha256.Sum256(fakeBinContent)
	sumHex := hex.EncodeToString(sum[:])
	assetName := fmt.Sprintf("ourtab-%s-%s", runtime.GOOS, runtime.GOARCH)

	var mockGH *httptest.Server
	mockGH = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/repos/YeTianXingShi/OurTab/releases/latest":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"tag_name":     "v1.2.0",
				"name":         "OurTab v1.2.0",
				"body":         "- 新增网页端热更新\n- 新增远程日志",
				"html_url":     "https://github.com/YeTianXingShi/OurTab/releases/tag/v1.2.0",
				"published_at": "2026-12-31T15:00:00Z",
				"assets": []map[string]any{
					{"name": assetName, "browser_download_url": mockGH.URL + "/dl/" + assetName},
					{"name": "checksums.txt", "browser_download_url": mockGH.URL + "/dl/checksums.txt"},
				},
			})
		case "/dl/" + assetName:
			_, _ = w.Write(fakeBinContent)
		case "/dl/checksums.txt":
			fmt.Fprintf(w, "%s  %s\n", sumHex, assetName)
		default:
			http.NotFound(w, r)
		}
	}))
	defer mockGH.Close()

	dir := t.TempDir()
	logger, _ := logging.New(filepath.Join(dir, "logs"), false)
	defer logger.Close()

	var restarted atomic.Bool
	mgr := updater.New("YeTianXingShi/OurTab", filepath.Join(dir, "bin"), logger, func() {
		restarted.Store(true)
	})
	mgr.SetAPIBaseURLForTest(mockGH.URL)
	mgr.SetHotUpdateReadyForTest(true)

	st, err := mgr.Check(t.Context(), true)
	if err != nil {
		t.Fatalf("check failed: %v", err)
	}
	if !st.UpdateAvailable || !st.CanApply || st.LatestVersion != "v1.2.0" {
		t.Fatalf("unexpected update status: %+v", st)
	}

	targetVer, err := mgr.Apply(t.Context())
	if err != nil {
		t.Fatalf("apply failed: %v", err)
	}
	if targetVer != "v1.2.0" {
		t.Fatalf("expected v1.2.0, got %s", targetVer)
	}

	// Verify staged binary and marker exist
	if _, err := os.Stat(filepath.Join(dir, "bin", "ourtab")); err != nil {
		t.Fatalf("expected staged binary: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "bin", ".just_updated")); err != nil {
		t.Fatalf("expected .just_updated marker: %v", err)
	}

	time.Sleep(450 * time.Millisecond)
	if !restarted.Load() {
		t.Fatal("expected onRestart callback to be invoked")
	}
}

func TestUpdaterDevCommitFallback(t *testing.T) {
	origVer, origCommit := version.Version, version.Commit
	defer func() {
		version.Version = origVer
		version.Commit = origCommit
	}()
	version.Version = "dev-287ffb3"
	version.Commit = "287ffb3"

	mockGH := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/repos/YeTianXingShi/OurTab/releases/latest":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"tag_name": "v1.0.0",
				"name":     "OurTab v1.0.0",
				"assets":   []map[string]any{},
			})
		case "/repos/YeTianXingShi/OurTab/commits/v1.0.0":
			_, _ = w.Write([]byte("287ffb3999999999999999999999999999999999\n"))
		default:
			http.NotFound(w, r)
		}
	}))
	defer mockGH.Close()

	mgr := updater.New("YeTianXingShi/OurTab", filepath.Join(t.TempDir(), "bin"), nil, nil)
	mgr.SetAPIBaseURLForTest(mockGH.URL)

	st, err := mgr.Check(t.Context(), true)
	if err != nil {
		t.Fatalf("check failed: %v", err)
	}
	if st.UpdateAvailable {
		t.Fatalf("expected UpdateAvailable=false when dev commit matches release commit, got %+v", st)
	}
}

