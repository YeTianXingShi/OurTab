package config

import (
	"os"
	"path/filepath"
	"strings"
)

type Config struct {
	Port         string
	DataDir      string
	DBPath       string
	UploadsDir   string
	LogsDir      string
	BinDir       string
	JWTSecret    string
	CookieSecure string // "auto", "true", "false"
	LogAPIToken  string // empty = remote ops log endpoints disabled
	GitHubRepo   string
}

func Load() *Config {
	port := strings.TrimSpace(os.Getenv("PORT"))
	if port == "" {
		port = "8080"
	}

	dataDir := strings.TrimSpace(os.Getenv("DATA_DIR"))
	if dataDir == "" {
		dataDir = "./data"
	}

	cookieSecure := strings.ToLower(strings.TrimSpace(os.Getenv("COOKIE_SECURE")))
	if cookieSecure == "" {
		cookieSecure = "auto"
	}

	repo := strings.TrimSpace(os.Getenv("GITHUB_REPO"))
	if repo == "" {
		repo = "YeTianXingShi/OurTab"
	}

	return &Config{
		Port:         port,
		DataDir:      dataDir,
		DBPath:       filepath.Join(dataDir, "ourtab.db"),
		UploadsDir:   filepath.Join(dataDir, "uploads"),
		LogsDir:      filepath.Join(dataDir, "logs"),
		BinDir:       filepath.Join(dataDir, "bin"),
		JWTSecret:    strings.TrimSpace(os.Getenv("JWT_SECRET")),
		CookieSecure: cookieSecure,
		LogAPIToken:  strings.TrimSpace(os.Getenv("LOG_API_TOKEN")),
		GitHubRepo:   repo,
	}
}
