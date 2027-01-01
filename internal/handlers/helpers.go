package handlers

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/YeTianXingShi/OurTab/internal/auth"
	"github.com/YeTianXingShi/OurTab/internal/config"
	"github.com/YeTianXingShi/OurTab/internal/db"
	"github.com/YeTianXingShi/OurTab/internal/logging"
	"github.com/YeTianXingShi/OurTab/internal/models"
	"github.com/YeTianXingShi/OurTab/internal/updater"
)

// MaxAmountCents caps any single transaction, budget, or recurring amount at 100,000,000.00 yuan
// (1e10 cents) to prevent integer overflow during aggregations while far exceeding real household needs.
const MaxAmountCents int64 = 10_000_000_000

// MaxAmortizeMonths caps multi-month budget amortization at 36 billing cycles (3 years).
const MaxAmortizeMonths = 36

type Server struct {
	Store            *db.Store
	Auth             *auth.Manager
	Cfg              *config.Config
	Logger           *logging.Logger
	Updater          *updater.Manager
	StartedAt        time.Time
	opsAuthLimiter   *ipRateLimiter
	clientErrLimiter *ipRateLimiter
	loginLimiter     *ipRateLimiter
	joinLimiter      *ipRateLimiter
	uploadLimiter    *ipRateLimiter
}

func (s *Server) InitRuntime() {
	if s.StartedAt.IsZero() {
		s.StartedAt = time.Now()
	}
	if s.opsAuthLimiter == nil {
		s.opsAuthLimiter = newIPRateLimiter(10, 15*time.Minute)
	}
	if s.clientErrLimiter == nil {
		s.clientErrLimiter = newIPRateLimiter(30, 5*time.Minute)
	}
	if s.loginLimiter == nil {
		s.loginLimiter = newIPRateLimiter(15, 15*time.Minute)
	}
	if s.joinLimiter == nil {
		s.joinLimiter = newIPRateLimiter(10, 15*time.Minute)
	}
	if s.uploadLimiter == nil {
		s.uploadLimiter = newIPRateLimiter(40, 10*time.Minute)
	}
	if s.Auth != nil {
		s.Auth.SetTrustedProxyChecker(func(remoteAddr string) bool {
			return s.Cfg.IsTrustedProxy(remoteAddr)
		})
		if s.Store != nil {
			s.Auth.SetTokenVersionLookup(s.getUserTokenVersion)
		}
	}
}

func (s *Server) now() time.Time {
	return s.Cfg.Now()
}

func (s *Server) tzLocation() *time.Location {
	return s.Cfg.TZLocation()
}

func (s *Server) getUserTokenVersion(userID string) (int, error) {
	var ver int
	err := s.Store.DB.QueryRow(`SELECT token_version FROM users WHERE id = ?`, userID).Scan(&ver)
	if err != nil {
		return 0, err
	}
	return ver, nil
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func decodeJSON(r *http.Request, dst any) error {
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<20))
	return dec.Decode(dst)
}

func escapeLikePattern(s string) string {
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return r.Replace(s)
}

func (s *Server) getUserByID(id string) (*models.User, error) {
	var u models.User
	err := s.Store.DB.QueryRow(
		`SELECT id, username, display_name, avatar, cycle_start_day, created_at FROM users WHERE id = ?`, id,
	).Scan(&u.ID, &u.Username, &u.DisplayName, &u.Avatar, &u.CycleStartDay, &u.CreatedAt)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &u, nil
}

func (s *Server) getPartnerUser(myID string) (*models.User, error) {
	var u models.User
	err := s.Store.DB.QueryRow(
		`SELECT id, username, display_name, avatar, cycle_start_day, created_at FROM users WHERE id != ? ORDER BY created_at ASC LIMIT 1`, myID,
	).Scan(&u.ID, &u.Username, &u.DisplayName, &u.Avatar, &u.CycleStartDay, &u.CreatedAt)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &u, nil
}

// resolveViewUsers returns the list of user IDs matching viewScope ("mine" | "partner" | "both").
func (s *Server) resolveViewUsers(myID, viewScope string) ([]string, string, error) {
	scope := strings.ToLower(strings.TrimSpace(viewScope))
	switch scope {
	case "partner":
		partner, err := s.getPartnerUser(myID)
		if err != nil {
			return nil, "", err
		}
		if partner == nil {
			return []string{}, "partner", nil
		}
		return []string{partner.ID}, "partner", nil
	case "both":
		rows, err := s.Store.DB.Query(`SELECT id FROM users ORDER BY created_at ASC`)
		if err != nil {
			return nil, "", err
		}
		defer rows.Close()
		var ids []string
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err != nil {
				return nil, "", err
			}
			ids = append(ids, id)
		}
		if err := rows.Err(); err != nil {
			return nil, "", err
		}
		return ids, "both", nil
	default:
		return []string{myID}, "mine", nil
	}
}

// computeBudgetCycle computes [start, end] inclusive dates for a reference date and cycleStartDay (1..28).
func computeBudgetCycle(ref time.Time, startDay int) (time.Time, time.Time) {
	if startDay < 1 {
		startDay = 1
	}
	if startDay > 28 {
		startDay = 28
	}
	loc := ref.Location()
	y, m, d := ref.Date()

	var start time.Time
	if d >= startDay {
		start = time.Date(y, m, startDay, 0, 0, 0, 0, loc)
	} else {
		start = time.Date(y, m-1, startDay, 0, 0, 0, 0, loc)
	}
	nextStart := time.Date(start.Year(), start.Month()+1, startDay, 0, 0, 0, 0, loc)
	end := nextStart.AddDate(0, 0, -1)
	return start, end
}

// calendarDaysInclusive returns the inclusive number of calendar days between start and end,
// immune to 23-hour/25-hour DST transition days.
func calendarDaysInclusive(start, end time.Time) int {
	s := time.Date(start.Year(), start.Month(), start.Day(), 0, 0, 0, 0, time.UTC)
	e := time.Date(end.Year(), end.Month(), end.Day(), 0, 0, 0, 0, time.UTC)
	return int(e.Sub(s)/(24*time.Hour)) + 1
}

func daysInMonth(year int, month time.Month) int {
	return time.Date(year, month+1, 0, 0, 0, 0, 0, time.UTC).Day()
}

func normalizeAmortizeMonths(txType string, raw int) (int, string) {
	if raw == 0 {
		return 1, ""
	}
	if raw < 1 || raw > MaxAmortizeMonths {
		return 0, "分摊期数需在 1 至 36 个月之间"
	}
	if txType != "expense" && raw > 1 {
		return 0, "仅支出账单支持按月分摊"
	}
	if txType != "expense" {
		return 1, ""
	}
	return raw, ""
}

func cycleMonthIndex(cycleStart time.Time) int {
	return cycleStart.Year()*12 + int(cycleStart.Month()-1)
}

// amortizedPeriodAmount splits amountCents across amortizeMonths periods with any remainder
// assigned to the first period (periodOffset == 0) so the sum strictly equals amountCents.
func amortizedPeriodAmount(amountCents int64, amortizeMonths int, periodOffset int) int64 {
	if amortizeMonths <= 1 {
		return amountCents
	}
	n := int64(amortizeMonths)
	base := amountCents / n
	if periodOffset == 0 {
		return base + (amountCents % n)
	}
	return base
}
