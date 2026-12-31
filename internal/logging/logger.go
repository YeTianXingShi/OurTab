package logging

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	MaxFileSizeBytes = 5 * 1024 * 1024 // 5MB per file
	MaxFiles         = 10              // ~50MB total cap
	MaxRetention     = 14 * 24 * time.Hour
	activeFileName   = "ourtab.log"
)

// RollingWriter writes structured JSON log lines to both stdout and size/age-rotated files.
type RollingWriter struct {
	mu         sync.Mutex
	dir        string
	file       *os.File
	curSize    int64
	mirror     io.Writer
	lastPruned time.Time
}

type Logger struct {
	Slog   *slog.Logger
	writer *RollingWriter
	dir    string
}

func New(logsDir string, mirrorStdout bool) (*Logger, error) {
	if err := os.MkdirAll(logsDir, 0o755); err != nil {
		return nil, fmt.Errorf("create logs dir: %w", err)
	}
	var mirror io.Writer
	if mirrorStdout {
		mirror = os.Stdout
	}
	rw := &RollingWriter{
		dir:    logsDir,
		mirror: mirror,
	}
	if err := rw.openActiveLocked(); err != nil {
		return nil, err
	}
	rw.pruneLocked()

	handler := slog.NewJSONHandler(rw, &slog.HandlerOptions{
		Level: slog.LevelInfo,
	})
	return &Logger{
		Slog:   slog.New(handler),
		writer: rw,
		dir:    logsDir,
	}, nil
}

func (l *Logger) Close() error {
	if l == nil || l.writer == nil {
		return nil
	}
	l.writer.mu.Lock()
	defer l.writer.mu.Unlock()
	if l.writer.file != nil {
		err := l.writer.file.Close()
		l.writer.file = nil
		return err
	}
	return nil
}

func (rw *RollingWriter) openActiveLocked() error {
	p := filepath.Join(rw.dir, activeFileName)
	f, err := os.OpenFile(p, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	info, err := f.Stat()
	if err != nil {
		f.Close()
		return err
	}
	rw.file = f
	rw.curSize = info.Size()
	return nil
}

func (rw *RollingWriter) Write(p []byte) (int, error) {
	rw.mu.Lock()
	defer rw.mu.Unlock()

	if rw.mirror != nil {
		_, _ = rw.mirror.Write(p)
	}
	if rw.file == nil {
		if err := rw.openActiveLocked(); err != nil {
			return len(p), nil
		}
	}
	if rw.curSize+int64(len(p)) > MaxFileSizeBytes && rw.curSize > 0 {
		if err := rw.rotateLocked(); err != nil || rw.file == nil {
			return len(p), nil
		}
	} else if time.Since(rw.lastPruned) > 6*time.Hour {
		rw.pruneLocked()
	}
	if rw.file == nil {
		return len(p), nil
	}
	n, err := rw.file.Write(p)
	rw.curSize += int64(n)
	return n, err
}

func (rw *RollingWriter) rotateLocked() error {
	if rw.file != nil {
		_ = rw.file.Close()
		rw.file = nil
	}
	src := filepath.Join(rw.dir, activeFileName)
	ts := time.Now().UTC().Format("20060102-150405.000")
	dst := filepath.Join(rw.dir, fmt.Sprintf("ourtab-%s.log", ts))
	_ = os.Rename(src, dst)
	rw.pruneLocked()
	return rw.openActiveLocked()
}

func (rw *RollingWriter) pruneLocked() {
	rw.lastPruned = time.Now()
	entries, err := os.ReadDir(rw.dir)
	if err != nil {
		return
	}
	cutoff := time.Now().Add(-MaxRetention)
	type logFile struct {
		path    string
		modTime time.Time
	}
	var rotated []logFile
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		name := e.Name()
		if !strings.HasPrefix(name, "ourtab-") || !strings.HasSuffix(name, ".log") {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		full := filepath.Join(rw.dir, name)
		if info.ModTime().Before(cutoff) {
			_ = os.Remove(full)
			continue
		}
		rotated = append(rotated, logFile{path: full, modTime: info.ModTime()})
	}
	// Keep at most MaxFiles-1 rotated files (plus active ourtab.log = MaxFiles total)
	maxRotated := MaxFiles - 1
	if len(rotated) > maxRotated {
		sort.Slice(rotated, func(i, j int) bool {
			return rotated[i].modTime.Before(rotated[j].modTime)
		})
		for _, lf := range rotated[:len(rotated)-maxRotated] {
			_ = os.Remove(lf.path)
		}
	}
}

type QueryOptions struct {
	Lines  int
	Level  string // "info" | "warn" | "error"
	Source string // "http" | "backend" | "frontend" | "updater"
	Since  *time.Time
	Query  string
}

type RawLogLine struct {
	Raw    string
	Parsed map[string]any
}

func (l *Logger) listLogFilesChronological() []string {
	entries, err := os.ReadDir(l.dir)
	if err != nil {
		return nil
	}
	type item struct {
		path    string
		modTime time.Time
		active  bool
	}
	var files []item
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".log") {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		files = append(files, item{
			path:    filepath.Join(l.dir, e.Name()),
			modTime: info.ModTime(),
			active:  e.Name() == activeFileName,
		})
	}
	sort.Slice(files, func(i, j int) bool {
		if files[i].active != files[j].active {
			return !files[i].active
		}
		return files[i].modTime.Before(files[j].modTime)
	})
	out := make([]string, 0, len(files))
	for _, f := range files {
		out = append(out, f.path)
	}
	return out
}

func levelRank(lvl string) int {
	switch strings.ToUpper(strings.TrimSpace(lvl)) {
	case "DEBUG":
		return 0
	case "INFO":
		return 1
	case "WARN", "WARNING":
		return 2
	case "ERROR":
		return 3
	default:
		return 1
	}
}

func (l *Logger) Query(opts QueryOptions) ([]RawLogLine, error) {
	if opts.Lines <= 0 {
		opts.Lines = 200
	}
	if opts.Lines > 2000 {
		opts.Lines = 2000
	}
	minLevel := -1
	if opts.Level != "" {
		minLevel = levelRank(opts.Level)
	}
	sourceFilter := strings.ToLower(strings.TrimSpace(opts.Source))
	queryLower := strings.ToLower(strings.TrimSpace(opts.Query))

	files := l.listLogFilesChronological()
	ring := make([]RawLogLine, 0, opts.Lines)

	for _, p := range files {
		f, err := os.Open(p)
		if err != nil {
			continue
		}
		scanner := bufio.NewScanner(f)
		scanner.Buffer(make([]byte, 0, 64*1024), 512*1024)
		for scanner.Scan() {
			line := strings.TrimSpace(scanner.Text())
			if line == "" {
				continue
			}
			var parsed map[string]any
			if err := json.Unmarshal([]byte(line), &parsed); err != nil {
				continue
			}
			if minLevel >= 0 {
				lvlStr, _ := parsed["level"].(string)
				if levelRank(lvlStr) < minLevel {
					continue
				}
			}
			if sourceFilter != "" {
				srcStr, _ := parsed["source"].(string)
				if strings.ToLower(srcStr) != sourceFilter {
					continue
				}
			}
			if opts.Since != nil {
				tsStr, _ := parsed["time"].(string)
				if ts, err := time.Parse(time.RFC3339Nano, tsStr); err == nil {
					if ts.Before(*opts.Since) {
						continue
					}
				}
			}
			if queryLower != "" && !strings.Contains(strings.ToLower(line), queryLower) {
				continue
			}
			ring = append(ring, RawLogLine{Raw: line, Parsed: parsed})
			if len(ring) > opts.Lines*2 {
				ring = ring[len(ring)-opts.Lines:]
			}
		}
		f.Close()
	}

	if len(ring) > opts.Lines {
		ring = ring[len(ring)-opts.Lines:]
	}
	return ring, nil
}

func (l *Logger) CountRecentErrors(window time.Duration) int {
	since := time.Now().Add(-window)
	lines, err := l.Query(QueryOptions{
		Lines: 2000,
		Level: "error",
		Since: &since,
	})
	if err != nil {
		return 0
	}
	return len(lines)
}

func (l *Logger) TotalBytes() int64 {
	var total int64
	for _, p := range l.listLogFilesChronological() {
		if info, err := os.Stat(p); err == nil {
			total += info.Size()
		}
	}
	return total
}
