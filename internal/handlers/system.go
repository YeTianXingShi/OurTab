package handlers

import (
	"context"
	"net/http"
	"strings"
	"time"
)

func (s *Server) HandleCheckUpdate(w http.ResponseWriter, r *http.Request) {
	if s.Updater == nil {
		writeError(w, http.StatusServiceUnavailable, "更新服务未启用")
		return
	}
	force := r.URL.Query().Get("force") == "1" || strings.EqualFold(r.URL.Query().Get("force"), "true")
	st, err := s.Updater.Check(r.Context(), force)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) HandleApplyUpdate(w http.ResponseWriter, r *http.Request) {
	if s.Updater == nil {
		writeError(w, http.StatusServiceUnavailable, "更新服务未启用")
		return
	}
	// Detach from request context so a client disconnect or proxy timeout mid-download
	// does not abort a staged hot-update.
	applyCtx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()

	targetVersion, err := s.Updater.Apply(applyCtx)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{
		"updating":      true,
		"targetVersion": targetVersion,
	})
}
