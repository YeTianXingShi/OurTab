package version

import (
	"strconv"
	"strings"
)

// Injected via -ldflags at build time.
var (
	Version   = "dev"
	Commit    = "none"
	BuildTime = "unknown"
)

// parseSemverFull extracts major, minor, patch, and optional pre-release tag (ignoring +build metadata).
func parseSemverFull(v string) (major, minor, patch int, prerelease string, ok bool) {
	s := strings.TrimSpace(v)
	s = strings.TrimPrefix(s, "v")
	s = strings.TrimPrefix(s, "V")
	if idx := strings.IndexByte(s, '+'); idx != -1 {
		s = s[:idx]
	}
	if idx := strings.IndexByte(s, '-'); idx != -1 {
		prerelease = s[idx+1:]
		s = s[:idx]
	}
	parts := strings.Split(s, ".")
	if len(parts) < 2 || len(parts) > 3 {
		return 0, 0, 0, "", false
	}
	maj, err1 := strconv.Atoi(parts[0])
	min, err2 := strconv.Atoi(parts[1])
	pat := 0
	var err3 error
	if len(parts) == 3 {
		pat, err3 = strconv.Atoi(parts[2])
	}
	if err1 != nil || err2 != nil || err3 != nil || maj < 0 || min < 0 || pat < 0 {
		return 0, 0, 0, "", false
	}
	return maj, min, pat, prerelease, true
}

// ParseSemver extracts major, minor, patch integers from strings like "v1.2.3" or "1.2.3-rc1".
func ParseSemver(v string) (major, minor, patch int, ok bool) {
	maj, min, pat, _, valid := parseSemverFull(v)
	return maj, min, pat, valid
}

// CompareSemver returns 1 if a > b, -1 if a < b, 0 if equal or unparseable.
func CompareSemver(a, b string) int {
	aMaj, aMin, aPat, aPre, aOk := parseSemverFull(a)
	bMaj, bMin, bPat, bPre, bOk := parseSemverFull(b)
	if !aOk || !bOk {
		return 0
	}
	if aMaj != bMaj {
		if aMaj > bMaj {
			return 1
		}
		return -1
	}
	if aMin != bMin {
		if aMin > bMin {
			return 1
		}
		return -1
	}
	if aPat != bPat {
		if aPat > bPat {
			return 1
		}
		return -1
	}
	// Release without pre-release tag is strictly newer than a pre-release of the same version.
	if aPre == bPre {
		return 0
	}
	if aPre == "" {
		return 1
	}
	if bPre == "" {
		return -1
	}
	if aPre > bPre {
		return 1
	}
	return -1
}

// IsNewer returns true when latest is a valid semver release newer than current.
func IsNewer(latest, current string) bool {
	if _, _, _, ok := ParseSemver(latest); !ok {
		return false
	}
	if _, _, _, ok := ParseSemver(current); !ok {
		// Dev builds consider any valid semver release newer.
		return true
	}
	return CompareSemver(latest, current) > 0
}
