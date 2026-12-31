package main

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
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
	}

	// Clear hot-update rollback marker once the server has stayed healthy for 15 seconds.
	go func() {
		time.Sleep(15 * time.Second)
		marker := filepath.Join(cfg.BinDir, ".just_updated")
		if _, err := os.Stat(marker); err == nil {
			_ = os.Remove(marker)
			logger.Slog.Info("hot-updated binary confirmed healthy", "source", "updater", "version", version.Version)
		}
	}()

	go func() {
		logger.Slog.Info("ourtab server started",
			"source", "backend",
			"port", cfg.Port,
			"data_dir", cfg.DataDir,
			"version", version.Version,
			"commit", version.Commit,
			"ops_logs_enabled", cfg.LogAPIToken != "",
		)
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			logger.Slog.Error("http server listen failed", "source", "backend", "error", err.Error())
			os.Exit(1)
		}
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)

	exitCode := 0
	select {
	case sig := <-sigCh:
		logger.Slog.Info("received shutdown signal", "source", "backend", "signal", sig.String())
	case <-hotUpdateCh:
		logger.Slog.Info("restarting for hot update", "source", "updater")
		exitCode = updater.ExitCodeHotUpdate
	}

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
