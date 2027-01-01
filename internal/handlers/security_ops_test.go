package handlers_test

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/YeTianXingShi/OurTab/internal/logging"
	"github.com/YeTianXingShi/OurTab/internal/updater"
	"github.com/YeTianXingShi/OurTab/internal/version"
)

func makeTinyJPEG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 8, 8))
	img.Set(0, 0, color.RGBA{R: 124, G: 92, B: 219, A: 255})
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 80}); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// TestSecurityCoreGuardrails verifies high-risk security boundaries:
// cross-origin CSRF rejection, immediate token revocation on password change,
// and cross-user upload ownership enforcement.
func TestSecurityCoreGuardrails(t *testing.T) {
	env, cleanup := setupTestEnv(t)
	defer cleanup()

	_, aliceDevice1, _, bobCookies, _ := setupCouple(t, env.handler)

	// Second device logs in as Alice
	loginRec := doReq(t, env.handler, "POST", "/api/auth/login", map[string]any{
		"username": "alice",
		"password": "password123",
	}, nil)
	if loginRec.Code != http.StatusOK {
		t.Fatalf("second device login failed: %d", loginRec.Code)
	}
	aliceDevice2 := loginRec.Result().Cookies()

	// 1. CSRF blocks cross-origin mutating requests
	csrfReq := httptest.NewRequest("POST", "/api/transactions", strings.NewReader(`{}`))
	csrfReq.Host = "ourtab.example.com"
	csrfReq.Header.Set("Origin", "https://evil.example.net")
	for _, c := range aliceDevice1 {
		csrfReq.AddCookie(c)
	}
	csrfRec := httptest.NewRecorder()
	env.handler.ServeHTTP(csrfRec, csrfReq)
	if csrfRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 on cross-origin POST, got %d", csrfRec.Code)
	}

	// 2. Password change bumps token_version: device1 refreshed, device2 immediately revoked (401)
	pwRec := doReq(t, env.handler, "PUT", "/api/me", map[string]any{
		"oldPassword": "password123",
		"newPassword": "newpassword456",
	}, aliceDevice1)
	if pwRec.Code != http.StatusOK {
		t.Fatalf("password change failed: %d %s", pwRec.Code, pwRec.Body.String())
	}
	refreshedDevice1 := pwRec.Result().Cookies()

	if r := doReq(t, env.handler, "GET", "/api/me", nil, aliceDevice2); r.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for revoked device2, got %d", r.Code)
	}
	if r := doReq(t, env.handler, "GET", "/api/me", nil, refreshedDevice1); r.Code != http.StatusOK {
		t.Fatalf("expected 200 for refreshed device1, got %d", r.Code)
	}

	// 3. Cross-user upload ownership: Bob cannot attach Alice's uploaded image
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	fw, _ := mw.CreateFormFile("file", "receipt.jpg")
	_, _ = fw.Write(makeTinyJPEG(t))
	_ = mw.Close()

	upReq := httptest.NewRequest("POST", "/api/uploads", &body)
	upReq.Header.Set("Content-Type", mw.FormDataContentType())
	for _, c := range refreshedDevice1 {
		upReq.AddCookie(c)
	}
	upRec := httptest.NewRecorder()
	env.handler.ServeHTTP(upRec, upReq)
	if upRec.Code != http.StatusCreated {
		t.Fatalf("upload failed: %d %s", upRec.Code, upRec.Body.String())
	}
	var upResp struct {
		Filename string `json:"filename"`
	}
	_ = json.Unmarshal(upRec.Body.Bytes(), &upResp)

	attachRec := doReq(t, env.handler, "POST", "/api/transactions", map[string]any{
		"type":        "expense",
		"amountCents": 1000,
		"categoryId":  "exp_food",
		"scope":       "personal",
		"occurredOn":  "2026-12-20",
		"imagePath":   upResp.Filename,
	}, bobCookies)
	if attachRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when attaching partner's upload, got %d", attachRec.Code)
	}
}

// TestOpsAuthAndUpdaterSHA256 verifies remote ops token isolation (404/401/200)
// and GitHub Releases binary hot-update with SHA-256 verification.
func TestOpsAuthAndUpdaterSHA256(t *testing.T) {
	env, cleanup := setupTestEnv(t)
	defer cleanup()

	logger, err := logging.New(env.cfg.LogsDir, false)
	if err != nil {
		t.Fatal(err)
	}
	defer logger.Close()
	env.srv.Logger = logger

	// 1. Ops endpoints disabled (404) when LOG_API_TOKEN is empty
	if r := doReq(t, env.handler, "GET", "/api/ops/logs", nil, nil); r.Code != http.StatusNotFound {
		t.Fatalf("expected 404 when LOG_API_TOKEN unset, got %d", r.Code)
	}

	// Enable token: wrong token -> 401, valid token -> 200
	env.cfg.LogAPIToken = "ops-secret-token"
	badReq := httptest.NewRequest("GET", "/api/ops/logs", nil)
	badReq.Header.Set("Authorization", "Bearer wrong")
	badRec := httptest.NewRecorder()
	env.handler.ServeHTTP(badRec, badReq)
	if badRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for wrong ops token, got %d", badRec.Code)
	}

	okReq := httptest.NewRequest("GET", "/api/ops/diagnostics", nil)
	okReq.Header.Set("Authorization", "Bearer "+env.cfg.LogAPIToken)
	okRec := httptest.NewRecorder()
	env.handler.ServeHTTP(okRec, okReq)
	if okRec.Code != http.StatusOK {
		t.Fatalf("expected 200 for valid ops token, got %d", okRec.Code)
	}

	// 2. Hot-updater semver check + SHA-256 verified binary staging
	if !version.IsNewer("v1.2.0", "v1.1.0") || version.IsNewer("v1.1.0", "v1.2.0") {
		t.Fatal("semver comparison failed")
	}

	fakeBin := []byte("#!/bin/sh\necho v1.2.0\n")
	sum := sha256.Sum256(fakeBin)
	sumHex := hex.EncodeToString(sum[:])
	assetName := fmt.Sprintf("ourtab-%s-%s", runtime.GOOS, runtime.GOARCH)

	var mockGH *httptest.Server
	mockGH = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/repos/YeTianXingShi/OurTab/releases/latest":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"tag_name":     "v1.2.0",
				"name":         "OurTab v1.2.0",
				"body":         "release notes",
				"html_url":     "https://github.com/YeTianXingShi/OurTab/releases/tag/v1.2.0",
				"published_at": "2026-12-31T15:00:00Z",
				"assets": []map[string]any{
					{"name": assetName, "browser_download_url": mockGH.URL + "/dl/" + assetName},
					{"name": "checksums.txt", "browser_download_url": mockGH.URL + "/dl/checksums.txt"},
				},
			})
		case "/dl/" + assetName:
			_, _ = w.Write(fakeBin)
		case "/dl/checksums.txt":
			fmt.Fprintf(w, "%s  %s\n", sumHex, assetName)
		default:
			http.NotFound(w, r)
		}
	}))
	defer mockGH.Close()

	var restarted atomic.Bool
	mgr := updater.New("YeTianXingShi/OurTab", env.cfg.BinDir, logger, func() {
		restarted.Store(true)
	})
	mgr.SetAPIBaseURLForTest(mockGH.URL)
	mgr.SetHotUpdateReadyForTest(true)

	st, err := mgr.Check(t.Context(), true)
	if err != nil || !st.UpdateAvailable || !st.CanApply || st.LatestVersion != "v1.2.0" {
		t.Fatalf("unexpected update check: err=%v status=%+v", err, st)
	}
	if targetVer, err := mgr.Apply(t.Context()); err != nil || targetVer != "v1.2.0" {
		t.Fatalf("apply failed: ver=%s err=%v", targetVer, err)
	}
	if _, err := os.Stat(filepath.Join(env.cfg.BinDir, "ourtab")); err != nil {
		t.Fatalf("expected staged binary: %v", err)
	}

	deadline := time.Now().Add(600 * time.Millisecond)
	for !restarted.Load() && time.Now().Before(deadline) {
		time.Sleep(25 * time.Millisecond)
	}
	if !restarted.Load() {
		t.Fatal("expected onRestart callback to be invoked")
	}
}
