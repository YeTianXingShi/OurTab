package handlers_test

import (
	"bytes"
	"encoding/binary"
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
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/YeTianXingShi/OurTab/internal/auth"
	"github.com/YeTianXingShi/OurTab/internal/config"
	"github.com/YeTianXingShi/OurTab/internal/db"
	"github.com/YeTianXingShi/OurTab/internal/handlers"
	"github.com/YeTianXingShi/OurTab/internal/version"
	"github.com/YeTianXingShi/OurTab/internal/web"
)

func setupHardenedServer(t *testing.T, trustedProxy string) (*handlers.Server, http.Handler, func()) {
	t.Helper()
	dir := t.TempDir()
	cfg := &config.Config{
		Port:         "0",
		DataDir:      dir,
		DBPath:       filepath.Join(dir, "test.db"),
		UploadsDir:   filepath.Join(dir, "uploads"),
		CookieSecure: "false",
		AppTimezone:  "Asia/Shanghai",
		Location:     config.DefaultLocation(),
		TrustedProxy: trustedProxy,
	}
	store, err := db.Open(cfg.DBPath, cfg.UploadsDir)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	secret, err := store.EnsureJWTSecret("")
	if err != nil {
		t.Fatalf("jwt secret: %v", err)
	}
	srv := &handlers.Server{
		Store: store,
		Auth:  auth.NewManager(secret, cfg.CookieSecure),
		Cfg:   cfg,
	}
	return srv, srv.Routes(web.SPAHandler()), func() { store.Close() }
}

func TestSecurityAuthRevocationRateLimitAndCSRF(t *testing.T) {
	_, h, cleanup := setupHardenedServer(t, "private")
	defer cleanup()

	// 1. Over-72-byte password must return 400 (not bcrypt 500)
	longPw := strings.Repeat("a", 80)
	rec := doReq(t, h, "POST", "/api/auth/setup", map[string]any{
		"username":    "alice",
		"displayName": "小桃",
		"password":    longPw,
	}, nil)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for >72-byte password, got %d %s", rec.Code, rec.Body.String())
	}

	// Verify security headers are set
	if rec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("missing X-Content-Type-Options nosniff header")
	}
	if rec.Header().Get("X-Frame-Options") != "DENY" {
		t.Fatalf("missing X-Frame-Options DENY header")
	}

	// 2. Setup Alice properly
	rec = doReq(t, h, "POST", "/api/auth/setup", map[string]any{
		"username":    "alice",
		"displayName": "小桃",
		"password":    "secret123",
	}, nil)
	if rec.Code != http.StatusCreated {
		t.Fatalf("setup failed: %d %s", rec.Code, rec.Body.String())
	}
	device1Cookies := rec.Result().Cookies()

	// Second device logs in
	rec = doReq(t, h, "POST", "/api/auth/login", map[string]any{
		"username": "alice",
		"password": "secret123",
	}, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("login failed: %d", rec.Code)
	}
	device2Cookies := rec.Result().Cookies()

	// 3. CSRF blocks cross-origin mutating requests
	csrfReq := httptest.NewRequest("POST", "/api/transactions", strings.NewReader(`{}`))
	csrfReq.Host = "ourtab.example.com"
	csrfReq.Header.Set("Origin", "https://evil.example.net")
	for _, c := range device1Cookies {
		csrfReq.AddCookie(c)
	}
	csrfRec := httptest.NewRecorder()
	h.ServeHTTP(csrfRec, csrfReq)
	if csrfRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 on cross-origin POST, got %d", csrfRec.Code)
	}

	// 4. Password change bumps token_version: device1 gets fresh cookie, device2 is immediately revoked with JSON 401
	rec = doReq(t, h, "PUT", "/api/me", map[string]any{
		"oldPassword": "secret123",
		"newPassword": "newsecret456",
	}, device1Cookies)
	if rec.Code != http.StatusOK {
		t.Fatalf("password change failed: %d %s", rec.Code, rec.Body.String())
	}
	refreshedDevice1Cookies := rec.Result().Cookies()
	if len(refreshedDevice1Cookies) == 0 {
		t.Fatalf("expected refreshed session cookie after password change")
	}

	// Old device2 cookie must fail with 401 application/json
	rec = doReq(t, h, "GET", "/api/me", nil, device2Cookies)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for revoked old device session, got %d", rec.Code)
	}
	if !strings.Contains(rec.Header().Get("Content-Type"), "application/json") {
		t.Fatalf("expected application/json on 401, got %q", rec.Header().Get("Content-Type"))
	}

	// Refreshed device1 cookie must remain valid
	rec = doReq(t, h, "GET", "/api/me", nil, refreshedDevice1Cookies)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected refreshed cookie to remain valid, got %d", rec.Code)
	}

	// 5. Login rate limiter cannot be bypassed with spoofed X-Forwarded-For from a public remote IP
	for i := 0; i < 15; i++ {
		req := httptest.NewRequest("POST", "/api/auth/login", strings.NewReader(`{"username":"alice","password":"wrong"}`))
		req.RemoteAddr = "203.0.113.55:12345" // public non-trusted IP
		req.Header.Set("X-Forwarded-For", fmt.Sprintf("198.51.100.%d", i+1))
		r := httptest.NewRecorder()
		h.ServeHTTP(r, req)
		if r.Code != http.StatusUnauthorized {
			t.Fatalf("attempt %d expected 401, got %d", i+1, r.Code)
		}
	}
	blockedReq := httptest.NewRequest("POST", "/api/auth/login", strings.NewReader(`{"username":"alice","password":"wrong"}`))
	blockedReq.RemoteAddr = "203.0.113.55:12345"
	blockedReq.Header.Set("X-Forwarded-For", "198.51.100.99")
	blockedRec := httptest.NewRecorder()
	h.ServeHTTP(blockedRec, blockedReq)
	if blockedRec.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 after 15 failed logins despite spoofed XFF, got %d", blockedRec.Code)
	}
}

func makeJPEGWithFakeEXIF(t *testing.T, markerPayload string) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 16, 16))
	for y := 0; y < 16; y++ {
		for x := 0; x < 16; x++ {
			img.Set(x, y, color.RGBA{R: 124, G: 92, B: 219, A: 255})
		}
	}
	var raw bytes.Buffer
	if err := jpeg.Encode(&raw, img, &jpeg.Options{Quality: 90}); err != nil {
		t.Fatal(err)
	}
	b := raw.Bytes()
	// Inject an APP1 EXIF segment right after SOI (FF D8)
	exifBody := append([]byte("Exif\x00\x00"), []byte(markerPayload)...)
	segLen := uint16(len(exifBody) + 2)
	var out bytes.Buffer
	out.Write(b[:2]) // FF D8
	out.Write([]byte{0xFF, 0xE1})
	_ = binary.Write(&out, binary.BigEndian, segLen)
	out.Write(exifBody)
	out.Write(b[2:])
	return out.Bytes()
}

func uploadMultipartImage(t *testing.T, h http.Handler, payload []byte, cookies []*http.Cookie) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	fw, err := mw.CreateFormFile("file", "receipt.jpg")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := fw.Write(payload); err != nil {
		t.Fatal(err)
	}
	_ = mw.Close()
	req := httptest.NewRequest("POST", "/api/uploads", &body)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	for _, c := range cookies {
		req.AddCookie(c)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestUploadsEXIFStrippingOwnershipAndOrphanGC(t *testing.T) {
	srv, h, cleanup := setupHardenedServer(t, "private")
	defer cleanup()

	// Setup Alice & Bob
	rec := doReq(t, h, "POST", "/api/auth/setup", map[string]any{
		"username": "alice", "password": "password123",
	}, nil)
	aliceCookies := rec.Result().Cookies()
	var setupResp struct {
		InviteCode string `json:"inviteCode"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &setupResp)

	rec = doReq(t, h, "POST", "/api/auth/join", map[string]any{
		"inviteCode": setupResp.InviteCode, "username": "bob", "password": "password456",
	}, nil)
	bobCookies := rec.Result().Cookies()

	// 1. Upload JPEG with fake GPS/EXIF payload -> must be re-encoded and stripped
	const secretGPS = "SECRET_GPS_COORD_30.6586_104.0648"
	jpegWithExif := makeJPEGWithFakeEXIF(t, secretGPS)
	if !bytes.Contains(jpegWithExif, []byte(secretGPS)) {
		t.Fatal("test fixture missing EXIF payload")
	}

	upRec := uploadMultipartImage(t, h, jpegWithExif, aliceCookies)
	if upRec.Code != http.StatusCreated {
		t.Fatalf("upload failed: %d %s", upRec.Code, upRec.Body.String())
	}
	var upResp struct {
		Filename string `json:"filename"`
	}
	_ = json.Unmarshal(upRec.Body.Bytes(), &upResp)
	storedBytes, err := os.ReadFile(filepath.Join(srv.Cfg.UploadsDir, upResp.Filename))
	if err != nil {
		t.Fatalf("read stored upload: %v", err)
	}
	if bytes.Contains(storedBytes, []byte(secretGPS)) {
		t.Fatalf("expected EXIF payload to be stripped after re-encoding")
	}

	// 2. Bob must NOT be allowed to attach Alice's uploaded image to his transaction
	rec = doReq(t, h, "POST", "/api/transactions", map[string]any{
		"type":        "expense",
		"amountCents": 1000,
		"categoryId":  "exp_food",
		"scope":       "personal",
		"occurredOn":  "2026-12-20",
		"imagePath":   upResp.Filename,
	}, bobCookies)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when attaching partner's upload, got %d %s", rec.Code, rec.Body.String())
	}

	// 3. Alice attaches her own image -> succeeds
	rec = doReq(t, h, "POST", "/api/transactions", map[string]any{
		"type":        "expense",
		"amountCents": 1000,
		"categoryId":  "exp_food",
		"scope":       "personal",
		"occurredOn":  "2026-12-20",
		"imagePath":   upResp.Filename,
	}, aliceCookies)
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 attaching own upload, got %d %s", rec.Code, rec.Body.String())
	}

	// 4. Upload a second orphan image, backdate mtime > 24h, verify CleanupOrphanUploads deletes orphan but keeps attached
	orphanRec := uploadMultipartImage(t, h, jpegWithExif, aliceCookies)
	var orphanResp struct {
		Filename string `json:"filename"`
	}
	_ = json.Unmarshal(orphanRec.Body.Bytes(), &orphanResp)
	orphanPath := filepath.Join(srv.Cfg.UploadsDir, orphanResp.Filename)
	oldTime := time.Now().Add(-48 * time.Hour)
	_ = os.Chtimes(orphanPath, oldTime, oldTime)
	// Also backdate attached file to verify it is NOT deleted
	attachedPath := filepath.Join(srv.Cfg.UploadsDir, upResp.Filename)
	_ = os.Chtimes(attachedPath, oldTime, oldTime)

	removed := srv.CleanupOrphanUploads(24 * time.Hour)
	if removed != 1 {
		t.Fatalf("expected 1 orphan removed, got %d", removed)
	}
	if _, err := os.Stat(orphanPath); !os.IsNotExist(err) {
		t.Fatalf("expected orphan file to be deleted")
	}
	if _, err := os.Stat(attachedPath); err != nil {
		t.Fatalf("expected attached file to remain: %v", err)
	}
}

func TestPaginationLikeEscapingAndConcurrentIdempotency(t *testing.T) {
	_, h, cleanup := setupHardenedServer(t, "private")
	defer cleanup()

	rec := doReq(t, h, "POST", "/api/auth/setup", map[string]any{
		"username": "alice", "password": "password123",
	}, nil)
	cookies := rec.Result().Cookies()

	// Amount cap check
	rec = doReq(t, h, "POST", "/api/transactions", map[string]any{
		"type":        "expense",
		"amountCents": handlers.MaxAmountCents + 1,
		"categoryId":  "exp_food",
		"scope":       "personal",
		"occurredOn":  "2026-12-20",
	}, cookies)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for amount over cap, got %d", rec.Code)
	}

	// Create 5 transactions, one containing literal "%" in note
	notes := []string{"普通午餐", "折扣 50% 优惠", "咖啡", "地铁", "水果"}
	for i, note := range notes {
		rec = doReq(t, h, "POST", "/api/transactions", map[string]any{
			"type":        "expense",
			"amountCents": int64((i + 1) * 1000),
			"categoryId":  "exp_food",
			"scope":       "personal",
			"occurredOn":  fmt.Sprintf("2026-12-%02d", 10+i),
			"note":        note,
		}, cookies)
		if rec.Code != http.StatusCreated {
			t.Fatalf("create tx %d failed: %d", i, rec.Code)
		}
	}

	// Pagination: limit=2 offset=0 -> hasMore=true, nextOffset=2
	rec = doReq(t, h, "GET", "/api/transactions?view=mine&limit=2&offset=0", nil, cookies)
	var page1 struct {
		Transactions []map[string]any `json:"transactions"`
		HasMore      bool             `json:"hasMore"`
		NextOffset   int              `json:"nextOffset"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &page1)
	if len(page1.Transactions) != 2 || !page1.HasMore || page1.NextOffset != 2 {
		t.Fatalf("unexpected page1: len=%d hasMore=%v nextOffset=%d", len(page1.Transactions), page1.HasMore, page1.NextOffset)
	}

	// Page 3: offset=4 -> 1 item, hasMore=false
	rec = doReq(t, h, "GET", "/api/transactions?view=mine&limit=2&offset=4", nil, cookies)
	var page3 struct {
		Transactions []map[string]any `json:"transactions"`
		HasMore      bool             `json:"hasMore"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &page3)
	if len(page3.Transactions) != 1 || page3.HasMore {
		t.Fatalf("unexpected page3: len=%d hasMore=%v", len(page3.Transactions), page3.HasMore)
	}

	// LIKE wildcard escaping: searching "%" must only return the 1 item containing literal "%"
	rec = doReq(t, h, "GET", "/api/transactions?view=mine&q=%25", nil, cookies)
	var searchResp struct {
		Transactions []struct {
			Note string `json:"note"`
		} `json:"transactions"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &searchResp)
	if len(searchResp.Transactions) != 1 || searchResp.Transactions[0].Note != "折扣 50% 优惠" {
		t.Fatalf("expected literal %% search to return 1 item, got %+v", searchResp.Transactions)
	}

	// Concurrent duplicate clientId submissions must never return 500
	var wg sync.WaitGroup
	errs := make(chan string, 6)
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			r := doReq(t, h, "POST", "/api/transactions", map[string]any{
				"clientId":    "race-client-id-1",
				"type":        "expense",
				"amountCents": 2500,
				"categoryId":  "exp_food",
				"scope":       "personal",
				"occurredOn":  "2026-12-20",
				"note":        "并发测试",
			}, cookies)
			if r.Code != http.StatusCreated && r.Code != http.StatusOK {
				errs <- fmt.Sprintf("unexpected status %d: %s", r.Code, r.Body.String())
			}
		}()
	}
	wg.Wait()
	close(errs)
	for e := range errs {
		t.Fatal(e)
	}
}

func TestRecurringCarryoverDeferralAndDeleteReconfirm(t *testing.T) {
	_, h, cleanup := setupHardenedServer(t, "private")
	defer cleanup()

	rec := doReq(t, h, "POST", "/api/auth/setup", map[string]any{
		"username": "alice", "password": "password123",
	}, nil)
	cookies := rec.Result().Cookies()

	nowCN := time.Now().In(config.DefaultLocation())
	curYM := nowCN.Format("2006-01")
	nextMonth := time.Date(nowCN.Year(), nowCN.Month()+1, 15, 0, 0, 0, 0, nowCN.Location())
	nextMonthDate := nextMonth.Format("2006-01-02")
	nextMonthYM := nextMonth.Format("2006-01")
	twoMonthsLaterDate := time.Date(nowCN.Year(), nowCN.Month()+2, 15, 0, 0, 0, 0, nowCN.Location()).Format("2006-01-02")

	// 1. Rule due today starts in curYM
	rec = doReq(t, h, "POST", "/api/recurring", map[string]any{
		"title":       "房租",
		"type":        "expense",
		"amountCents": 200000,
		"categoryId":  "exp_housing",
		"scope":       "shared",
		"dayOfMonth":  nowCN.Day(),
	}, cookies)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create rule failed: %d", rec.Code)
	}
	var ruleResp struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &ruleResp)

	// Querying next month without confirming curYM should surface curYM as carryover!
	rec = doReq(t, h, "GET", "/api/recurring/pending?date="+nextMonthDate, nil, cookies)
	var pendResp struct {
		Pending []struct {
			PeriodYM string `json:"periodYm"`
		} `json:"pending"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &pendResp)
	foundPrev := false
	for _, p := range pendResp.Pending {
		if p.PeriodYM == curYM {
			foundPrev = true
		}
	}
	if !foundPrev {
		t.Fatalf("expected unconfirmed previous month (%s) to carry over on %s, got %+v", curYM, nextMonthDate, pendResp.Pending)
	}

	// Querying 2 months later must NOT include curYM (at most 1 month lookback)
	rec = doReq(t, h, "GET", "/api/recurring/pending?date="+twoMonthsLaterDate, nil, cookies)
	_ = json.Unmarshal(rec.Body.Bytes(), &pendResp)
	for _, p := range pendResp.Pending {
		if p.PeriodYM == curYM {
			t.Fatalf("expected 1-month lookback cap, but found %s on %s", curYM, twoMonthsLaterDate)
		}
	}

	// 2. Confirm curYM -> delete generated transaction -> curYM must reappear in pending and allow re-confirm
	rec = doReq(t, h, "POST", "/api/recurring/"+ruleResp.ID+"/confirm", map[string]any{
		"periodYm":   curYM,
		"occurredOn": nowCN.Format("2006-01-02"),
	}, cookies)
	if rec.Code != http.StatusCreated {
		t.Fatalf("confirm failed: %d %s", rec.Code, rec.Body.String())
	}
	var confResp struct {
		Transaction struct {
			ID string `json:"id"`
		} `json:"transaction"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &confResp)

	// Delete confirmed transaction
	rec = doReq(t, h, "DELETE", "/api/transactions/"+confResp.Transaction.ID, nil, cookies)
	if rec.Code != http.StatusOK {
		t.Fatalf("delete tx failed: %d", rec.Code)
	}

	// Re-confirming curYM must now succeed instead of 409 Conflict
	rec = doReq(t, h, "POST", "/api/recurring/"+ruleResp.ID+"/confirm", map[string]any{
		"periodYm":   curYM,
		"occurredOn": nowCN.Format("2006-01-02"),
	}, cookies)
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected re-confirm to succeed after tx delete, got %d %s", rec.Code, rec.Body.String())
	}

	// 3. Invalid periodYm must be rejected with 400
	rec = doReq(t, h, "POST", "/api/recurring/"+ruleResp.ID+"/skip", map[string]any{
		"periodYm": "not-a-month",
	}, cookies)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid periodYm, got %d", rec.Code)
	}

	// 4. If today > 1, creating a rule for day 1 defers start_ym to next month
	if nowCN.Day() > 1 {
		rec = doReq(t, h, "POST", "/api/recurring", map[string]any{
			"title":       "水电费",
			"type":        "expense",
			"amountCents": 15000,
			"categoryId":  "exp_housing",
			"scope":       "personal",
			"dayOfMonth":  1,
		}, cookies)
		if rec.Code != http.StatusCreated {
			t.Fatalf("create past-day rule failed: %d", rec.Code)
		}
		// Should NOT appear in curYM pending
		rec = doReq(t, h, "GET", "/api/recurring/pending", nil, cookies)
		var curPend struct {
			Pending []struct {
				Rule struct {
					Title string `json:"title"`
				} `json:"rule"`
				PeriodYM string `json:"periodYm"`
			} `json:"pending"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &curPend)
		for _, p := range curPend.Pending {
			if p.Rule.Title == "水电费" && p.PeriodYM == curYM {
				t.Fatalf("expected past-day rule created mid-month to defer to %s, not show in %s", nextMonthYM, curYM)
			}
		}
	}
}

func TestStaticAssets404AndSemverPrerelease(t *testing.T) {
	_, h, cleanup := setupHardenedServer(t, "private")
	defer cleanup()

	// Missing hashed JS asset must return 404 (not 200 index.html)
	rec := doReq(t, h, "GET", "/assets/nonexistent-chunk.js", nil, nil)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for missing /assets/* file, got %d", rec.Code)
	}

	// Health endpoint returns 200 and Cache-Control: no-store
	rec = doReq(t, h, "GET", "/api/health", nil, nil)
	if rec.Code != http.StatusOK || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("unexpected health response: %d cache=%q", rec.Code, rec.Header().Get("Cache-Control"))
	}

	// Pre-release semver comparison
	if !version.IsNewer("v1.2.0", "v1.2.0-rc1") {
		t.Fatalf("expected v1.2.0 to be newer than v1.2.0-rc1")
	}
	if version.IsNewer("v1.2.0-rc1", "v1.2.0") {
		t.Fatalf("expected v1.2.0-rc1 NOT to be newer than v1.2.0")
	}
}
