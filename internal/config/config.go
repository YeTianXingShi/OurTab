package config

import (
	"net"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"time"
	_ "time/tzdata"
)

const DefaultTimezone = "Asia/Shanghai"

var (
	defaultLoc     *time.Location
	privateCIDRs   []netip.Prefix
)

func init() {
	loc, err := time.LoadLocation(DefaultTimezone)
	if err != nil {
		loc = time.FixedZone("CST", 8*3600)
	}
	defaultLoc = loc

	for _, raw := range []string{
		"127.0.0.0/8",
		"10.0.0.0/8",
		"172.16.0.0/12",
		"192.168.0.0/16",
		"100.64.0.0/10",
		"169.254.0.0/16",
		"::1/128",
		"fc00::/7",
		"fe80::/10",
	} {
		if p, err := netip.ParsePrefix(raw); err == nil {
			privateCIDRs = append(privateCIDRs, p)
		}
	}
}

func DefaultLocation() *time.Location {
	return defaultLoc
}

func LoadLocation(tzName string) (string, *time.Location) {
	tzName = strings.TrimSpace(tzName)
	if tzName != "" {
		if loc, err := time.LoadLocation(tzName); err == nil {
			return tzName, loc
		}
	}
	return DefaultTimezone, defaultLoc
}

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
	AppTimezone  string
	Location     *time.Location
	TrustedProxy string // "private" (default), "none", "all", or comma-separated IPs/CIDRs

	trustedMode  string
	trustedCIDRs []netip.Prefix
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

	tzEnv := strings.TrimSpace(os.Getenv("APP_TIMEZONE"))
	if tzEnv == "" {
		tzEnv = strings.TrimSpace(os.Getenv("TZ"))
	}
	tzName, loc := LoadLocation(tzEnv)

	trustedProxy := strings.TrimSpace(os.Getenv("TRUSTED_PROXY"))
	if trustedProxy == "" {
		trustedProxy = "private"
	}

	cfg := &Config{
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
		AppTimezone:  tzName,
		Location:     loc,
		TrustedProxy: trustedProxy,
	}
	cfg.trustedMode, cfg.trustedCIDRs = parseTrustedProxy(trustedProxy)
	return cfg
}

func parseTrustedProxy(raw string) (string, []netip.Prefix) {
	v := strings.ToLower(strings.TrimSpace(raw))
	switch v {
	case "", "private":
		return "private", nil
	case "none", "false", "off":
		return "none", nil
	case "all", "*", "any":
		return "all", nil
	}
	var cidrs []netip.Prefix
	for _, part := range strings.Split(raw, ",") {
		p := strings.TrimSpace(part)
		if p == "" {
			continue
		}
		if prefix, err := netip.ParsePrefix(p); err == nil {
			cidrs = append(cidrs, prefix)
			continue
		}
		if addr, err := netip.ParseAddr(p); err == nil {
			addr = addr.Unmap()
			cidrs = append(cidrs, netip.PrefixFrom(addr, addr.BitLen()))
		}
	}
	return "cidr", cidrs
}

// Now returns the current time in the configured business timezone (default Asia/Shanghai).
func (c *Config) Now() time.Time {
	if c != nil && c.Location != nil {
		return time.Now().In(c.Location)
	}
	if c != nil && c.AppTimezone != "" {
		_, loc := LoadLocation(c.AppTimezone)
		return time.Now().In(loc)
	}
	return time.Now().In(defaultLoc)
}

// TZLocation returns the active business *time.Location.
func (c *Config) TZLocation() *time.Location {
	if c != nil && c.Location != nil {
		return c.Location
	}
	if c != nil && c.AppTimezone != "" {
		_, loc := LoadLocation(c.AppTimezone)
		return loc
	}
	return defaultLoc
}

// IsTrustedProxy reports whether remoteAddr belongs to a trusted reverse proxy.
func (c *Config) IsTrustedProxy(remoteAddr string) bool {
	mode := "private"
	var cidrs []netip.Prefix
	if c != nil {
		if c.trustedMode != "" {
			mode = c.trustedMode
			cidrs = c.trustedCIDRs
		} else {
			mode, cidrs = parseTrustedProxy(c.TrustedProxy)
		}
	}
	switch mode {
	case "none":
		return false
	case "all":
		return true
	}

	host := strings.TrimSpace(remoteAddr)
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	addr, err := netip.ParseAddr(host)
	if err != nil {
		return false
	}
	addr = addr.Unmap()

	list := privateCIDRs
	if mode == "cidr" {
		list = cidrs
	}
	for _, p := range list {
		if p.Contains(addr) {
			return true
		}
	}
	return false
}
