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
	JWTSecret    string
	CookieSecure string // "auto", "true", "false"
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

	return &Config{
		Port:         port,
		DataDir:      dataDir,
		DBPath:       filepath.Join(dataDir, "ourtab.db"),
		UploadsDir:   filepath.Join(dataDir, "uploads"),
		JWTSecret:    strings.TrimSpace(os.Getenv("JWT_SECRET")),
		CookieSecure: cookieSecure,
	}
}
