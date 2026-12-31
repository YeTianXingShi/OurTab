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

// ParseSemver extracts major, minor, patch integers from strings like "v1.2.3" or "1.2.3-rc1".
func ParseSemver(v string) (major, minor, patch int, ok bool) {
	s := strings.TrimSpace(v)
	s = strings.TrimPrefix(s, "v")
	s = strings.TrimPrefix(s, "V")
	if idx := strings.IndexAny(s, "-+"); idx != -1 {
		s = s[:idx]
	}
	parts := strings.Split(s, ".")
	if len(parts) < 2 || len(parts) > 3 {
		return 0, 0, 0, false
	}
	maj, err1 := strconv.Atoi(parts[0])
	min, err2 := strconv.Atoi(parts[1])
	pat := 0
	var err3 error
	if len(parts) == 3 {
		pat, err3 = strconv.Atoi(parts[2])
	}
	if err1 != nil || err2 != nil || err3 != nil || maj < 0 || min < 0 || pat < 0 {
		return 0, 0, 0, false
	}
	return maj, min, pat, true
}

// CompareSemver returns 1 if a > b, -1 if a < b, 0 if equal or unparseable.
func CompareSemver(a, b string) int {
	aMaj, aMin, aPat, aOk := ParseSemver(a)
	bMaj, bMin, bPat, bOk := ParseSemver(b)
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
	return 0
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
