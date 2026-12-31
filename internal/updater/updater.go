package updater

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/YeTianXingShi/OurTab/internal/logging"
	"github.com/YeTianXingShi/OurTab/internal/version"
)

const (
	ExitCodeHotUpdate = 42
	cacheTTL          = 6 * time.Hour
	maxBinarySize     = 100 << 20 // 100MB safety cap
	maxChecksumsSize  = 1 << 20   // 1MB
)

type Status struct {
	CurrentVersion  string `json:"currentVersion"`
	CurrentCommit   string `json:"currentCommit"`
	BuildTime       string `json:"buildTime"`
	Arch            string `json:"arch"`
	LatestVersion   string `json:"latestVersion"`
	ReleaseName     string `json:"releaseName"`
	ReleaseNotes    string `json:"releaseNotes"`
	ReleaseURL      string `json:"releaseUrl"`
	PublishedAt     string `json:"publishedAt"`
	CheckedAt       string `json:"checkedAt"`
	UpdateAvailable bool   `json:"updateAvailable"`
	CanApply        bool   `json:"canApply"`
	HotUpdateReady  bool   `json:"hotUpdateReady"`
	Updating        bool   `json:"updating"`
	Message         string `json:"message,omitempty"`
}

type githubAsset struct {
	Name               string `json:"name"`
	BrowserDownloadURL string `json:"browser_download_url"`
	Size               int64  `json:"size"`
}

type githubRelease struct {
	TagName     string        `json:"tag_name"`
	Name        string        `json:"name"`
	Body        string        `json:"body"`
	HTMLURL     string        `json:"html_url"`
	PublishedAt string        `json:"published_at"`
	Draft       bool          `json:"draft"`
	Prerelease  bool          `json:"prerelease"`
	Assets      []githubAsset `json:"assets"`
}

type Manager struct {
	repo           string
	binDir         string
	apiBaseURL     string // overridable in tests
	githubToken    string
	httpClient     *http.Client
	downloadClient *http.Client
	logger         *logging.Logger
	onRestart      func()
	hotUpdateReady bool

	mu           sync.Mutex
	cachedStatus *Status
	cachedAt     time.Time
	cachedBinURL string
	cachedSumURL string
	cachedAsset  string
	updating     atomic.Bool
}

func New(repo, binDir string, logger *logging.Logger, onRestart func()) *Manager {
	// Container launcher sets OURTAB_LAUNCHER=1 so we know hot-update restart loop is active.
	launcherActive := os.Getenv("OURTAB_LAUNCHER") == "1"
	return &Manager{
		repo:           repo,
		binDir:         binDir,
		apiBaseURL:     "https://api.github.com",
		githubToken:    strings.TrimSpace(os.Getenv("GITHUB_TOKEN")),
		httpClient:     &http.Client{Timeout: 20 * time.Second},
		downloadClient: &http.Client{Timeout: 5 * time.Minute},
		logger:         logger,
		onRestart:      onRestart,
		hotUpdateReady: launcherActive,
	}
}

func (m *Manager) applyGitHubHeaders(req *http.Request) {
	req.Header.Set("User-Agent", "OurTab/"+version.Version)
	if m.githubToken != "" {
		req.Header.Set("Authorization", "Bearer "+m.githubToken)
	}
}

// SetAPIBaseURLForTest overrides the GitHub API endpoint (used in unit tests).
func (m *Manager) SetAPIBaseURLForTest(base string) {
	m.apiBaseURL = strings.TrimRight(base, "/")
}

// SetHotUpdateReadyForTest overrides launcher detection in tests.
func (m *Manager) SetHotUpdateReadyForTest(ready bool) {
	m.hotUpdateReady = ready
}

func expectedAssetName() string {
	return fmt.Sprintf("ourtab-%s-%s", runtime.GOOS, runtime.GOARCH)
}

func (m *Manager) baseStatus() Status {
	return Status{
		CurrentVersion: version.Version,
		CurrentCommit:  version.Commit,
		BuildTime:      version.BuildTime,
		Arch:           runtime.GOOS + "/" + runtime.GOARCH,
		HotUpdateReady: m.hotUpdateReady,
		Updating:       m.updating.Load(),
	}
}

func (m *Manager) Check(ctx context.Context, force bool) (*Status, error) {
	m.mu.Lock()
	if !force && m.cachedStatus != nil && time.Since(m.cachedAt) < cacheTTL {
		cp := *m.cachedStatus
		cp.Updating = m.updating.Load()
		m.mu.Unlock()
		return &cp, nil
	}
	m.mu.Unlock()

	checkCtx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()

	url := fmt.Sprintf("%s/repos/%s/releases/latest", m.apiBaseURL, m.repo)
	req, err := http.NewRequestWithContext(checkCtx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	m.applyGitHubHeaders(req)

	resp, err := m.httpClient.Do(req)
	if err != nil {
		if m.logger != nil {
			m.logger.Slog.Warn("check update request failed", "source", "updater", "error", err.Error())
		}
		return nil, fmt.Errorf("连接 GitHub Releases 失败：%w", err)
	}
	defer resp.Body.Close()

	nowStr := time.Now().UTC().Format(time.RFC3339)

	if resp.StatusCode == http.StatusNotFound {
		st := m.baseStatus()
		st.CheckedAt = nowStr
		st.Message = "当前仓库尚未发布正式 Release 版本"
		m.mu.Lock()
		m.cachedStatus = &st
		m.cachedAt = time.Now()
		m.cachedBinURL = ""
		m.cachedSumURL = ""
		m.mu.Unlock()
		return &st, nil
	}

	if resp.StatusCode != http.StatusOK {
		if m.logger != nil {
			m.logger.Slog.Warn("check update unexpected status", "source", "updater", "status", resp.StatusCode)
		}
		return nil, fmt.Errorf("GitHub API 返回状态码 %d", resp.StatusCode)
	}

	var rel githubRelease
	if err := json.NewDecoder(io.LimitReader(resp.Body, 2<<20)).Decode(&rel); err != nil {
		return nil, fmt.Errorf("解析 Release 数据失败：%w", err)
	}

	assetName := expectedAssetName()
	var binURL, sumURL string
	for _, a := range rel.Assets {
		switch a.Name {
		case assetName:
			binURL = a.BrowserDownloadURL
		case "checksums.txt":
			sumURL = a.BrowserDownloadURL
		}
	}

	updateAvail := !rel.Draft && !rel.Prerelease && version.IsNewer(rel.TagName, version.Version)
	var extraMsg string

	// Fallback for non-semver dev builds: if the running commit matches the release tag's commit SHA,
	// do not falsely prompt to update to the exact same code.
	if updateAvail {
		if _, _, _, hasSemver := version.ParseSemver(version.Version); !hasSemver {
			curCommit := strings.ToLower(strings.TrimSpace(version.Commit))
			if len(curCommit) >= 7 && curCommit != "none" && curCommit != "unknown" {
				if tagSHA, err := m.fetchTagCommitSHA(checkCtx, rel.TagName); err == nil && tagSHA != "" {
					if strings.HasPrefix(strings.ToLower(tagSHA), curCommit) || strings.HasPrefix(curCommit, strings.ToLower(tagSHA)) {
						updateAvail = false
						extraMsg = fmt.Sprintf("当前运行版本已与 %s 提交一致", rel.TagName)
					}
				}
			}
		}
	}

	canApply := updateAvail && binURL != "" && sumURL != ""

	st := m.baseStatus()
	st.LatestVersion = rel.TagName
	st.ReleaseName = rel.Name
	st.ReleaseNotes = rel.Body
	st.ReleaseURL = rel.HTMLURL
	st.PublishedAt = rel.PublishedAt
	st.CheckedAt = nowStr
	st.UpdateAvailable = updateAvail
	st.CanApply = canApply
	if extraMsg != "" {
		st.Message = extraMsg
	} else if updateAvail && !canApply {
		st.Message = fmt.Sprintf("检测到新版本 %s，但该 Release 尚未包含 %s 构建产物或校验文件", rel.TagName, assetName)
	}

	m.mu.Lock()
	m.cachedStatus = &st
	m.cachedAt = time.Now()
	m.cachedBinURL = binURL
	m.cachedSumURL = sumURL
	m.cachedAsset = assetName
	m.mu.Unlock()

	if m.logger != nil {
		m.logger.Slog.Info("checked github release",
			"source", "updater",
			"current", st.CurrentVersion,
			"latest", st.LatestVersion,
			"update_available", st.UpdateAvailable,
			"can_apply", st.CanApply,
		)
	}
	return &st, nil
}

func (m *Manager) Apply(ctx context.Context) (string, error) {
	if !m.hotUpdateReady {
		return "", errors.New("当前运行环境未通过容器热更新启动器启动，请通过 Docker 容器部署后使用一键更新")
	}
	if !m.updating.CompareAndSwap(false, true) {
		return "", errors.New("正在更新中，请勿重复点击")
	}

	keepLocked := false
	defer func() {
		if !keepLocked {
			m.updating.Store(false)
		}
	}()

	st, err := m.Check(ctx, true)
	if err != nil {
		return "", err
	}
	if !st.UpdateAvailable {
		return "", errors.New("当前已经是最新版本，无需更新")
	}
	if !st.CanApply {
		return "", fmt.Errorf("版本 %s 缺少当前架构 (%s) 的更新文件或 SHA-256 校验文件", st.LatestVersion, st.Arch)
	}

	m.mu.Lock()
	binURL := m.cachedBinURL
	sumURL := m.cachedSumURL
	assetName := m.cachedAsset
	m.mu.Unlock()

	if m.logger != nil {
		m.logger.Slog.Info("starting binary hot-update",
			"source", "updater",
			"from", version.Version,
			"to", st.LatestVersion,
			"asset", assetName,
		)
	}

	// 1. Download and parse checksums.txt
	expectedHash, err := m.fetchExpectedChecksum(ctx, sumURL, assetName)
	if err != nil {
		if m.logger != nil {
			m.logger.Slog.Error("fetch checksums failed", "source", "updater", "error", err.Error())
		}
		return "", err
	}

	// 2. Ensure /data/bin exists
	if err := os.MkdirAll(m.binDir, 0o755); err != nil {
		return "", fmt.Errorf("创建更新目录失败：%w", err)
	}

	// 3. Download binary to temp file while hashing SHA-256
	tmpPath := filepath.Join(m.binDir, ".ourtab.tmp")
	_ = os.Remove(tmpPath)
	actualHash, err := m.downloadAndHash(ctx, binURL, tmpPath)
	if err != nil {
		_ = os.Remove(tmpPath)
		if m.logger != nil {
			m.logger.Slog.Error("download release binary failed", "source", "updater", "error", err.Error())
		}
		return "", err
	}

	if !strings.EqualFold(actualHash, expectedHash) {
		_ = os.Remove(tmpPath)
		if m.logger != nil {
			m.logger.Slog.Error("sha256 mismatch on downloaded binary",
				"source", "updater",
				"expected", expectedHash,
				"actual", actualHash,
			)
		}
		return "", errors.New("下载文件 SHA-256 校验不匹配，已中止更新")
	}

	if err := os.Chmod(tmpPath, 0o755); err != nil {
		_ = os.Remove(tmpPath)
		return "", fmt.Errorf("设置可执行权限失败：%w", err)
	}

	// 4. Sanity-check that the downloaded binary executes cleanly on this arch
	verifyCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	out, err := exec.CommandContext(verifyCtx, tmpPath, "--version").CombinedOutput()
	if err != nil {
		_ = os.Remove(tmpPath)
		if m.logger != nil {
			m.logger.Slog.Error("new binary sanity check failed", "source", "updater", "error", err.Error(), "output", string(out))
		}
		return "", errors.New("新版本程序自检失败，已中止更新")
	}

	// 5. Backup current hot binary (if any) atomically and swap
	targetPath := filepath.Join(m.binDir, "ourtab")
	prevPath := filepath.Join(m.binDir, "ourtab.prev")
	markerPath := filepath.Join(m.binDir, ".just_updated")

	if _, statErr := os.Stat(targetPath); statErr == nil {
		prevTmp := filepath.Join(m.binDir, ".ourtab.prev.tmp")
		if err := copyFile(targetPath, prevTmp); err != nil {
			_ = os.Remove(prevTmp)
			_ = os.Remove(tmpPath)
			return "", fmt.Errorf("备份当前运行版本失败，已中止更新：%w", err)
		}
		if err := os.Chmod(prevTmp, 0o755); err != nil {
			_ = os.Remove(prevTmp)
			_ = os.Remove(tmpPath)
			return "", fmt.Errorf("设置备份权限失败，已中止更新：%w", err)
		}
		if err := os.Rename(prevTmp, prevPath); err != nil {
			_ = os.Remove(prevTmp)
			_ = os.Remove(tmpPath)
			return "", fmt.Errorf("保存回滚备份失败，已中止更新：%w", err)
		}
	}

	if err := os.WriteFile(markerPath, []byte(st.LatestVersion), 0o644); err != nil {
		_ = os.Remove(tmpPath)
		return "", fmt.Errorf("写入更新状态标记失败：%w", err)
	}

	if err := os.Rename(tmpPath, targetPath); err != nil {
		_ = os.Remove(tmpPath)
		_ = os.Remove(markerPath)
		return "", fmt.Errorf("替换新版本程序失败：%w", err)
	}

	if m.logger != nil {
		m.logger.Slog.Info("binary hot-update staged, triggering restart",
			"source", "updater",
			"target_version", st.LatestVersion,
			"sha256", actualHash,
		)
	}

	keepLocked = true
	if m.onRestart != nil {
		go func() {
			time.Sleep(350 * time.Millisecond)
			m.onRestart()
		}()
	}

	return st.LatestVersion, nil
}

func (m *Manager) fetchExpectedChecksum(ctx context.Context, sumURL, assetName string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, sumURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "OurTab/"+version.Version)
	resp, err := m.httpClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("下载校验文件失败：%w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("下载校验文件返回状态码 %d", resp.StatusCode)
	}

	scanner := bufio.NewScanner(io.LimitReader(resp.Body, maxChecksumsSize))
	for scanner.Scan() {
		fields := strings.Fields(scanner.Text())
		if len(fields) >= 2 {
			hash := strings.TrimSpace(fields[0])
			name := strings.TrimPrefix(strings.TrimSpace(fields[1]), "*")
			if name == assetName || filepath.Base(name) == assetName {
				if len(hash) == 64 {
					return strings.ToLower(hash), nil
				}
			}
		}
	}
	return "", fmt.Errorf("checksums.txt 中未找到 %s 的 SHA-256 校验值", assetName)
}

func (m *Manager) downloadAndHash(ctx context.Context, url, dstPath string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "OurTab/"+version.Version)
	client := m.downloadClient
	if client == nil {
		client = m.httpClient
	}
	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("下载新版本二进制失败：%w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("下载新版本返回状态码 %d", resp.StatusCode)
	}

	f, err := os.OpenFile(dstPath, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o755)
	if err != nil {
		return "", err
	}
	defer f.Close()

	hasher := sha256.New()
	limited := io.LimitReader(resp.Body, maxBinarySize+1)
	written, err := io.Copy(io.MultiWriter(f, hasher), limited)
	if err != nil {
		return "", fmt.Errorf("写入下载文件失败：%w", err)
	}
	if written == 0 || written > maxBinarySize {
		return "", errors.New("下载文件大小异常")
	}
	if err := f.Sync(); err != nil {
		return "", err
	}
	return hex.EncodeToString(hasher.Sum(nil)), nil
}

func (m *Manager) fetchTagCommitSHA(ctx context.Context, tagName string) (string, error) {
	reqCtx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	url := fmt.Sprintf("%s/repos/%s/commits/%s", m.apiBaseURL, m.repo, tagName)
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, url, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Accept", "application/vnd.github.sha")
	m.applyGitHubHeaders(req)

	resp, err := m.httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("status %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 128))
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(body)), nil
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o755)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	if err := out.Sync(); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}
