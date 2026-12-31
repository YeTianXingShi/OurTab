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

type Server struct {
	Store            *db.Store
	Auth             *auth.Manager
	Cfg              *config.Config
	Logger           *logging.Logger
	Updater          *updater.Manager
	StartedAt        time.Time
	opsAuthLimiter   *ipRateLimiter
	clientErrLimiter *ipRateLimiter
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

func daysInMonth(year int, month time.Month) int {
	return time.Date(year, month+1, 0, 0, 0, 0, 0, time.UTC).Day()
}
