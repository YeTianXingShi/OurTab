package handlers

import (
	"net/http"

	"github.com/YeTianXingShi/OurTab/internal/version"
)

func (s *Server) Routes(spaHandler http.Handler) http.Handler {
	s.InitRuntime()
	mux := http.NewServeMux()

	// Healthcheck (pings SQLite and returns version so frontend can detect hot-update completion)
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		if s.Store != nil && s.Store.DB != nil {
			if err := s.Store.DB.PingContext(r.Context()); err != nil {
				writeJSON(w, http.StatusServiceUnavailable, map[string]string{
					"status":  "unhealthy",
					"version": version.Version,
				})
				return
			}
		}
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, http.StatusOK, map[string]string{
			"status":  "ok",
			"version": version.Version,
		})
	})

	// Remote ops endpoints (strictly protected by LOG_API_TOKEN env var; 404 when unset)
	mux.HandleFunc("GET /api/ops/logs", s.HandleOpsLogs)
	mux.HandleFunc("GET /api/ops/diagnostics", s.HandleOpsDiagnostics)

	// Public auth endpoints
	mux.HandleFunc("GET /api/auth/status", s.HandleAuthStatus)
	mux.HandleFunc("POST /api/auth/setup", s.HandleSetup)
	mux.HandleFunc("POST /api/auth/join", s.HandleJoin)
	mux.HandleFunc("POST /api/auth/login", s.HandleLogin)
	mux.HandleFunc("POST /api/auth/logout", s.HandleLogout)

	// Protected API endpoints
	api := http.NewServeMux()
	api.HandleFunc("GET /api/me", s.HandleMe)
	api.HandleFunc("PUT /api/me", s.HandleUpdateProfile)
	api.HandleFunc("POST /api/invite/regenerate", s.HandleRegenerateInvite)

	// Categories
	api.HandleFunc("GET /api/categories", s.HandleListCategories)
	api.HandleFunc("POST /api/categories", s.HandleCreateCategory)
	api.HandleFunc("PUT /api/categories/reorder", s.HandleReorderCategories)
	api.HandleFunc("PUT /api/categories/{id}", s.HandleUpdateCategory)
	api.HandleFunc("DELETE /api/categories/{id}", s.HandleDeleteCategory)

	// Transactions & Uploads
	api.HandleFunc("GET /api/transactions", s.HandleListTransactions)
	api.HandleFunc("POST /api/transactions", s.HandleCreateTransaction)
	api.HandleFunc("PUT /api/transactions/{id}", s.HandleUpdateTransaction)
	api.HandleFunc("DELETE /api/transactions/{id}", s.HandleDeleteTransaction)
	api.HandleFunc("POST /api/uploads", s.HandleUploadImage)
	api.HandleFunc("GET /api/uploads/{filename}", s.HandleServeUpload)

	// Budgets
	api.HandleFunc("GET /api/budgets/summary", s.HandleGetBudgetSummary)
	api.HandleFunc("GET /api/budgets/history", s.HandleGetBudgetHistory)
	api.HandleFunc("PUT /api/budgets", s.HandleSaveBudgets)

	// Recurring bills (manual confirm / skip on due date)
	api.HandleFunc("GET /api/recurring", s.HandleListRecurring)
	api.HandleFunc("POST /api/recurring", s.HandleCreateRecurring)
	api.HandleFunc("PUT /api/recurring/{id}", s.HandleUpdateRecurring)
	api.HandleFunc("DELETE /api/recurring/{id}", s.HandleDeleteRecurring)
	api.HandleFunc("GET /api/recurring/pending", s.HandleListPendingRecurring)
	api.HandleFunc("POST /api/recurring/{id}/confirm", s.HandleConfirmRecurring)
	api.HandleFunc("POST /api/recurring/{id}/skip", s.HandleSkipRecurring)

	// Stats & Calendar
	api.HandleFunc("GET /api/stats", s.HandleStats)
	api.HandleFunc("GET /api/calendar", s.HandleCalendar)

	// System updates & frontend error reporting
	api.HandleFunc("GET /api/system/update/check", s.HandleCheckUpdate)
	api.HandleFunc("POST /api/system/update/apply", s.HandleApplyUpdate)
	api.HandleFunc("POST /api/client-errors", s.HandleReportClientError)

	mux.Handle("/api/", s.Auth.Middleware(api))

	// SPA Frontend fallback
	if spaHandler != nil {
		mux.Handle("/", spaHandler)
	}

	return s.ObservabilityMiddleware(mux)
}
