package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/YeTianXingShi/OurTab/internal/auth"
	"github.com/YeTianXingShi/OurTab/internal/config"
	"github.com/YeTianXingShi/OurTab/internal/db"
	"github.com/YeTianXingShi/OurTab/internal/handlers"
	"github.com/YeTianXingShi/OurTab/internal/web"
)

func main() {
	cfg := config.Load()

	store, err := db.Open(cfg.DBPath, cfg.UploadsDir)
	if err != nil {
		log.Fatalf("failed to open database: %v", err)
	}
	defer store.Close()

	jwtSecret, err := store.EnsureJWTSecret(cfg.JWTSecret)
	if err != nil {
		log.Fatalf("failed to initialize jwt secret: %v", err)
	}

	srv := &handlers.Server{
		Store: store,
		Auth:  auth.NewManager(jwtSecret, cfg.CookieSecure),
		Cfg:   cfg,
	}

	httpServer := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           srv.Routes(web.SPAHandler()),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("OurTab server listening on :%s (data dir: %s)", cfg.Port, cfg.DataDir)
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("listen error: %v", err)
		}
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	<-sigCh

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	log.Println("Shutting down OurTab server...")
	if err := httpServer.Shutdown(ctx); err != nil {
		log.Printf("graceful shutdown error: %v", err)
	}
}
