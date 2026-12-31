package handlers

import (
	"net"
	"net/http"
	"runtime/debug"
	"strings"
	"time"

	"github.com/google/uuid"
)

type statusRecorder struct {
	http.ResponseWriter
	status int
	bytes  int
}

func (sr *statusRecorder) WriteHeader(code int) {
	sr.status = code
	sr.ResponseWriter.WriteHeader(code)
}

func (sr *statusRecorder) Write(b []byte) (int, error) {
	n, err := sr.ResponseWriter.Write(b)
	sr.bytes += n
	return n, err
}

func clientIP(r *http.Request) string {
	if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
		if idx := strings.Index(xff, ","); idx != -1 {
			return strings.TrimSpace(xff[:idx])
		}
		return xff
	}
	if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
		return xri
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// ObservabilityMiddleware logs structured HTTP request metadata (without sensitive bodies/headers)
// and recovers panics with stack traces so remote diagnostics can pinpoint crashes.
func (s *Server) ObservabilityMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		reqID := uuid.NewString()[:8]
		w.Header().Set("X-Request-Id", reqID)
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}

		defer func() {
			if pv := recover(); pv != nil {
				if s.Logger != nil {
					s.Logger.Slog.Error("http panic recovered",
						"source", "backend",
						"request_id", reqID,
						"method", r.Method,
						"path", r.URL.Path,
						"panic", pv,
						"stack", string(debug.Stack()),
					)
				}
				writeError(rec, http.StatusInternalServerError, "服务器内部错误")
			}
		}()

		next.ServeHTTP(rec, r)

		if s.Logger == nil {
			return
		}
		path := r.URL.Path
		// Skip static assets and healthy healthchecks to keep logs crisp and signal-dense
		if !strings.HasPrefix(path, "/api/") {
			return
		}
		if path == "/api/health" && rec.status < 400 {
			return
		}
		// Never recursively log log-fetch endpoints unless failed
		if strings.HasPrefix(path, "/api/ops/") && rec.status < 400 {
			return
		}

		latencyMs := float64(time.Since(start).Microseconds()) / 1000.0
		attrs := []any{
			"source", "http",
			"request_id", reqID,
			"method", r.Method,
			"path", path,
			"status", rec.status,
			"latency_ms", latencyMs,
			"bytes", rec.bytes,
			"ip", clientIP(r),
		}
		if rec.status >= 500 {
			s.Logger.Slog.Error("api request failed", attrs...)
		} else if rec.status >= 400 {
			s.Logger.Slog.Warn("api request client error", attrs...)
		} else {
			s.Logger.Slog.Info("api request", attrs...)
		}
	})
}
