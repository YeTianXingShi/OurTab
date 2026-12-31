package main

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/YeTianXingShi/OurTab/internal/auth"
	"github.com/YeTianXingShi/OurTab/internal/config"
	"github.com/YeTianXingShi/OurTab/internal/db"
	"github.com/YeTianXingShi/OurTab/internal/handlers"
	"github.com/YeTianXingShi/OurTab/internal/logging"
	"github.com/YeTianXingShi/OurTab/internal/updater"
	"github.com/YeTianXingShi/OurTab/internal/version"
	"github.com/YeTianXingShi/OurTab/internal/web"
)

func main() {
	for _, arg := range os.Args[1:] {
		if arg == "--version" || arg == "-v" {
			fmt.Println(version.Version)
			return
		}
	}

	cfg := config.Load()

	logger, err := logging.New(cfg.LogsDir, true)
	if err != nil {
		fmt.Fprintf(os.Stderr, "failed to initialize logger: %v\n", err)
		os.Exit(1)
	}
	defer logger.Close()

	store, err := db.Open(cfg.DBPath, cfg.UploadsDir)
	if err != nil {
		logger.Slog.Error("failed to open database", "source", "backend", "error", err.Error())
		os.Exit(1)
	}
	defer store.Close()

	jwtSecret, err := store.EnsureJWTSecret(cfg.JWTSecret)
	if err != nil {
		logger.Slog.Error("failed to initialize jwt secret", "source", "backend", "error", err.Error())
		os.Exit(1)
	}

	hotUpdateCh := make(chan struct{}, 1)
	upd := updater.New(cfg.GitHubRepo, cfg.BinDir, logger, func() {
		select {
		case hotUpdateCh <- struct{}{}:
		default:
		}
	})

	srv := &handlers.Server{
		Store:     store,
		Auth:      auth.NewManager(jwtSecret, cfg.CookieSecure),
		Cfg:       cfg,
		Logger:    logger,
		Updater:   upd,
		StartedAt: time.Now(),
	}

	httpServer := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           srv.Routes(web.SPAHandler()),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      5 * time.Minute,
		IdleTimeout:       120 * time.Second,
	}

	bgCtx, bgCancel := context.WithCancel(context.Background())
	defer bgCancel()

	// Clear hot-update rollback marker once the server has stayed healthy for 10 seconds
	// (aligned with ourtab-launcher.sh's 10s rollback window). Verify marker version so a
	// newly staged update within the first 10s cannot have its marker cleared prematurely.
	go func() {
		timer := time.NewTimer(10 * time.Second)
		defer timer.Stop()
		select {
		case <-bgCtx.Done():
			return
		case <-timer.C:
		}
		marker := filepath.Join(cfg.BinDir, ".just_updated")
		raw, err := os.ReadFile(marker)
		if err != nil {
			return
		}
		markerVer := strings.TrimSpace(string(raw))
		if markerVer == "" || markerVer == version.Version {
			_ = os.Remove(marker)
			logger.Slog.Info("hot-updated binary confirmed healthy", "source", "updater", "version", version.Version)
		}
	}()

	// Periodically clean up orphaned uploaded photos older than 24h not referenced by any transaction.
	go func() {
		runGC := func() {
			if removed := srv.CleanupOrphanUploads(24 * time.Hour); removed > 0 {
				logger.Slog.Info("cleaned orphan upload files", "source", "backend", "removed", removed)
			}
		}
		initTimer := time.NewTimer(2 * time.Minute)
		defer initTimer.Stop()
		select {
		case <-bgCtx.Done():
			return
		case <-initTimer.C:
			runGC()
		}
		ticker := time.NewTicker(6 * time.Hour)
		defer ticker.Stop()
		for {
			select {
			case <-bgCtx.Done():
				return
			case <-ticker.C:
				runGC()
			}
		}
	}()

	listenErrCh := make(chan error, 1)
	go func() {
		logger.Slog.Info("ourtab server started",
			"source", "backend",
			"port", cfg.Port,
			"data_dir", cfg.DataDir,
			"timezone", cfg.AppTimezone,
			"trusted_proxy", cfg.TrustedProxy,
			"version", version.Version,
			"commit", version.Commit,
			"ops_logs_enabled", cfg.LogAPIToken != "",
		)
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			listenErrCh <- err
		}
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)

	exitCode := 0
	select {
	case err := <-listenErrCh:
		logger.Slog.Error("http server listen failed", "source", "backend", "error", err.Error())
		exitCode = 1
	case sig := <-sigCh:
		logger.Slog.Info("received shutdown signal", "source", "backend", "signal", sig.String())
	case <-hotUpdateCh:
		logger.Slog.Info("restarting for hot update", "source", "updater")
		exitCode = updater.ExitCodeHotUpdate
	}

	bgCancel()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := httpServer.Shutdown(ctx); err != nil {
		logger.Slog.Error("graceful shutdown error", "source", "backend", "error", err.Error())
	}

	store.Close()
	logger.Close()
	if exitCode != 0 {
		os.Exit(exitCode)
	}
}
