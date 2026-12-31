package handlers

import (
	"net"
	"net/http"
	"net/url"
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

func (s *Server) clientIP(r *http.Request) string {
	if s.Cfg.IsTrustedProxy(r.RemoteAddr) {
		if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
			if idx := strings.Index(xff, ","); idx != -1 {
				if first := strings.TrimSpace(xff[:idx]); first != "" {
					return first
				}
			} else {
				return xff
			}
		}
		if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
			return xri
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func (s *Server) effectiveHost(r *http.Request) string {
	if s.Cfg.IsTrustedProxy(r.RemoteAddr) {
		if xfh := strings.TrimSpace(r.Header.Get("X-Forwarded-Host")); xfh != "" {
			if idx := strings.Index(xfh, ","); idx != -1 {
				xfh = strings.TrimSpace(xfh[:idx])
			}
			if xfh != "" {
				return strings.ToLower(xfh)
			}
		}
	}
	return strings.ToLower(strings.TrimSpace(r.Host))
}

func isMutatingMethod(method string) bool {
	switch method {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		return true
	default:
		return false
	}
}

func (s *Server) checkCSRF(r *http.Request) bool {
	if !isMutatingMethod(r.Method) {
		return true
	}
	if !strings.HasPrefix(r.URL.Path, "/api/") || strings.HasPrefix(r.URL.Path, "/api/ops/") {
		return true
	}

	if sfs := strings.ToLower(strings.TrimSpace(r.Header.Get("Sec-Fetch-Site"))); sfs != "" {
		if sfs != "same-origin" && sfs != "same-site" && sfs != "none" {
			return false
		}
	}

	if origin := strings.TrimSpace(r.Header.Get("Origin")); origin != "" {
		u, err := url.Parse(origin)
		if err != nil || u.Host == "" {
			return false
		}
		originHost := strings.ToLower(u.Host)
		reqHost := s.effectiveHost(r)
		if reqHost != "" && originHost != reqHost {
			// Also check raw r.Host in case proxy didn't set X-Forwarded-Host identically
			if originHost != strings.ToLower(strings.TrimSpace(r.Host)) {
				return false
			}
		}
	}

	return true
}

// ObservabilityMiddleware sets security headers, checks same-origin CSRF on mutating APIs,
// logs structured HTTP request metadata (without sensitive bodies/headers), and recovers panics.
func (s *Server) ObservabilityMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		reqID := uuid.NewString()[:8]
		w.Header().Set("X-Request-Id", reqID)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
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

		if !s.checkCSRF(r) {
			writeError(rec, http.StatusForbidden, "非法跨站请求")
		} else {
			next.ServeHTTP(rec, r)
		}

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
			"ip", s.clientIP(r),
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
