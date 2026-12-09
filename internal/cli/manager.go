package cli

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/shadowmb/ceresflows-flasher/internal/boards"
	"github.com/shadowmb/ceresflows-flasher/internal/errormap"
	"github.com/shadowmb/ceresflows-flasher/internal/ota"
	cfserial "github.com/shadowmb/ceresflows-flasher/internal/serial"
	"gopkg.in/yaml.v3"
)

// CoreCatalogItem comes from libraries/libraries.json.
type CoreCatalogItem struct {
	ID               string `json:"id"`
	Version          string `json:"version"`
	Name             string `json:"name"`
	IndexURL         string `json:"index_url"`
	ApproxDownloadMB int    `json:"approx_download_mb"`
	ApproxDiskMB     int    `json:"approx_disk_mb"`
	DescriptionEN    string `json:"description_en"`
	DescriptionBG    string `json:"description_bg"`
}

// LibraryCatalogItem comes from libraries/libraries.json.
type LibraryCatalogItem struct {
	Name          string `json:"name"`
	Version       string `json:"version"`
	AutoInstall   bool   `json:"auto_install"`
	DescriptionEN string `json:"description_en"`
	DescriptionBG string `json:"description_bg"`
}

// LibrariesCatalog is the root of libraries/libraries.json.
type LibrariesCatalog struct {
	ArduinoCLIVersion string               `json:"arduino_cli_version"`
	Cores             []CoreCatalogItem    `json:"cores"`
	Libraries         []LibraryCatalogItem `json:"libraries"`
}

// CoreStatus merges catalog metadata with live installation and disk usage.
type CoreStatus struct {
	CoreCatalogItem
	Installed        bool    `json:"installed"`
	InstalledVersion string  `json:"installed_version,omitempty"`
	DiskMB           float64 `json:"disk_mb"`
}

// InstalledLibrary represents a library installed in arduino-data/user/libraries or local libraries/.
type InstalledLibrary struct {
	Name        string `json:"name"`
	Version     string `json:"version"`
	Location    string `json:"location"` // "managed" or "local"
	Description string `json:"description,omitempty"`
}

// SearchLibraryResult represents a candidate from arduino-cli lib search.
type SearchLibraryResult struct {
	Name          string `json:"name"`
	LatestVersion string `json:"latest_version"`
	Author        string `json:"author,omitempty"`
	Sentence      string `json:"sentence,omitempty"`
}

// SerialPort represents a detected USB serial port.
type SerialPort struct {
	Address        string   `json:"address"`
	Label          string   `json:"label"`
	Protocol       string   `json:"protocol"`
	VID            string   `json:"vid,omitempty"`
	PID            string   `json:"pid,omitempty"`
	VidPid         string   `json:"vid_pid,omitempty"`
	Manufacturer   string   `json:"manufacturer,omitempty"`
	Product        string   `json:"product,omitempty"`
	MatchingBoards []string `json:"matching_boards,omitempty"`
}

// FlashRequest is sent by the UI to compile and upload a sketch.
type FlashRequest struct {
	Code       string `json:"code"`
	Filename   string `json:"filename"`
	BoardID    string `json:"board_id"`
	Port       string `json:"port"`
	PortVidPid string `json:"port_vid_pid"`
	EraseFlash bool   `json:"erase_flash"`
	VerifyBoot bool   `json:"verify_boot"`
}

// FlashEvent is streamed over WebSocket during compile/upload/package operations.
type FlashEvent struct {
	Type          string                `json:"type"` // "stage", "log", "done", "error", "pkg_log", "pkg_progress", "pkg_done", "pkg_error"
	Stage         string                `json:"stage,omitempty"`
	Message       string                `json:"message,omitempty"`
	Percent       float64               `json:"percent,omitempty"`
	ETA           string                `json:"eta,omitempty"`
	StatusLine    string                `json:"status_line,omitempty"`
	FlashUsage    string                `json:"flash_usage,omitempty"`
	RAMUsage      string                `json:"ram_usage,omitempty"`
	FQBN          string                `json:"fqbn,omitempty"`
	ExportFile    string                `json:"export_file,omitempty"`
	DownloadURL   string                `json:"download_url,omitempty"`
	UsedFallback  bool                  `json:"used_fallback,omitempty"`
	Boot          *cfserial.BootResult  `json:"boot,omitempty"`
	MappedError   *errormap.MappedError `json:"mapped_error,omitempty"`
	SuggestedLibs []SearchLibraryResult `json:"suggested_libs,omitempty"`
	DurationSec   float64               `json:"duration_sec,omitempty"`
}

// OperationStatus is returned by GET /api/status so a page refresh resumes live progress cleanly.
type OperationStatus struct {
	Active     bool     `json:"active"`
	Kind       string   `json:"kind,omitempty"` // "pkg" or "flash"
	Stage      string   `json:"stage,omitempty"`
	Percent    float64  `json:"percent,omitempty"`
	ETA        string   `json:"eta,omitempty"`
	StatusLine string   `json:"status_line,omitempty"`
	Logs       []string `json:"logs"`
}

// Manager wraps all interactions with the isolated arduino-cli binary.
type Manager struct {
	rootDir   string
	dataDir   string
	cacheDir  string
	workDir   string
	localLibs string
	cfgPath   string
	cliPath   string

	opMu     sync.Mutex
	opCancel context.CancelFunc
	opActive bool
	status   OperationStatus
}

// NewManager initializes paths and ensures arduino-cli.yaml exists.
func NewManager(rootDir string) *Manager {
	dataDir := filepath.Join(rootDir, "arduino-data")
	cacheDir := filepath.Join(dataDir, "cache")
	workDir := filepath.Join(dataDir, "work")
	localLibs := filepath.Join(rootDir, "libraries")

	m := &Manager{
		rootDir:   rootDir,
		dataDir:   dataDir,
		cacheDir:  cacheDir,
		workDir:   workDir,
		localLibs: localLibs,
		cfgPath:   filepath.Join(dataDir, "arduino-cli.yaml"),
		cliPath:   findCLI(rootDir),
	}
	_ = m.EnsureConfig()
	return m
}

func findCLI(rootDir string) string {
	name := "arduino-cli"
	if runtime.GOOS == "windows" {
		name = "arduino-cli.exe"
	}
	localBin := filepath.Join(rootDir, "bin", name)
	if info, err := os.Stat(localBin); err == nil && !info.IsDir() {
		return localBin
	}
	if p, err := exec.LookPath(name); err == nil {
		return p
	}
	return ""
}

// CLIAvailable reports whether arduino-cli binary is present.
func (m *Manager) CLIAvailable() (bool, string) {
	if m.cliPath == "" {
		m.cliPath = findCLI(m.rootDir)
	}
	return m.cliPath != "", m.cliPath
}

// LoadCatalog reads libraries/libraries.json from disk dynamically.
func (m *Manager) LoadCatalog() LibrariesCatalog {
	var cat LibrariesCatalog
	raw, err := os.ReadFile(filepath.Join(m.localLibs, "libraries.json"))
	if err == nil {
		_ = json.Unmarshal(raw, &cat)
	}
	return cat
}

// EnsureConfig writes/updates the isolated arduino-data/arduino-cli.yaml with all board manager URLs from libraries.json.
func (m *Manager) EnsureConfig() error {
	for _, d := range []string{
		m.dataDir,
		filepath.Join(m.dataDir, "downloads"),
		filepath.Join(m.dataDir, "user"),
		m.cacheDir,
		m.workDir,
	} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			return err
		}
	}

	cat := m.LoadCatalog()
	urlSet := map[string]bool{}
	var urls []string
	for _, c := range cat.Cores {
		u := strings.TrimSpace(c.IndexURL)
		if u != "" && !urlSet[u] {
			urlSet[u] = true
			urls = append(urls, u)
		}
	}

	cfg := map[string]any{
		"board_manager": map[string]any{
			"additional_urls": urls,
		},
		"directories": map[string]any{
			"data":      filepath.ToSlash(m.dataDir),
			"downloads": filepath.ToSlash(filepath.Join(m.dataDir, "downloads")),
			"user":      filepath.ToSlash(filepath.Join(m.dataDir, "user")),
		},
		"build_cache": map[string]any{
			"path": filepath.ToSlash(m.cacheDir),
		},
		"network": map[string]any{
			"connection_timeout": "600s",
		},
	}

	out, err := yaml.Marshal(cfg)
	if err != nil {
		return err
	}
	return os.WriteFile(m.cfgPath, out, 0o644)
}

func (m *Manager) baseArgs(extra ...string) []string {
	args := []string{"--config-file", m.cfgPath, "--no-color"}
	return append(args, extra...)
}

// CancelCurrent cancels any active compile/upload/install operation.
func (m *Manager) CancelCurrent() bool {
	m.opMu.Lock()
	defer m.opMu.Unlock()
	if m.opCancel != nil {
		m.opCancel()
		return true
	}
	return false
}

func (m *Manager) beginOp(parent context.Context, kind string) (context.Context, func(), error) {
	m.opMu.Lock()
	defer m.opMu.Unlock()
	if m.opActive {
		return nil, nil, fmt.Errorf("another operation is already running")
	}
	ctx, cancel := context.WithCancel(parent)
	m.opActive = true
	m.opCancel = cancel
	m.status = OperationStatus{
		Active: true,
		Kind:   kind,
		Logs:   []string{},
	}
	done := func() {
		cancel()
		m.opMu.Lock()
		m.opActive = false
		m.opCancel = nil
		m.status.Active = false
		m.opMu.Unlock()
	}
	return ctx, done, nil
}

// GetStatus returns a snapshot of the current background operation so UI refresh resumes seamlessly.
func (m *Manager) GetStatus() OperationStatus {
	m.opMu.Lock()
	defer m.opMu.Unlock()
	cp := m.status
	cp.Logs = append([]string{}, m.status.Logs...)
	return cp
}

var (
	reProgressPct = regexp.MustCompile(`(\d+(?:\.\d+)?)%`)
	reProgressETA = regexp.MustCompile(`\b(\d{2}m\d{2}s)\b`)
)

func (m *Manager) recordAndEmit(ev FlashEvent, emit func(FlashEvent)) {
	m.opMu.Lock()
	if ev.Stage != "" {
		m.status.Stage = ev.Stage
	}
	if ev.Percent > 0 {
		m.status.Percent = ev.Percent
	}
	if ev.ETA != "" {
		m.status.ETA = ev.ETA
	}
	if ev.StatusLine != "" {
		m.status.StatusLine = ev.StatusLine
	}
	if ev.Message != "" && ev.Type != "pkg_progress" {
		m.status.Logs = append(m.status.Logs, ev.Message)
		if len(m.status.Logs) > 200 {
			m.status.Logs = m.status.Logs[len(m.status.Logs)-200:]
		}
	}
	m.opMu.Unlock()
	if emit != nil {
		emit(ev)
	}
}

func (m *Manager) emitPkgLine(line string, emit func(FlashEvent)) {
	trimmed := strings.TrimSpace(line)
	if trimmed == "" {
		return
	}
	if mp := reProgressPct.FindStringSubmatch(trimmed); len(mp) == 2 {
		var pct float64
		_, _ = fmt.Sscanf(mp[1], "%f", &pct)
		eta := ""
		if me := reProgressETA.FindStringSubmatch(trimmed); len(me) == 2 {
			eta = me[1]
		}
		m.recordAndEmit(FlashEvent{
			Type:       "pkg_progress",
			Percent:    pct,
			ETA:        eta,
			StatusLine: trimmed,
		}, emit)
		return
	}
	m.recordAndEmit(FlashEvent{Type: "pkg_log", Message: trimmed, StatusLine: trimmed}, emit)
}

// ListPorts calls arduino-cli board list --format json.
func (m *Manager) ListPorts(ctx context.Context) ([]SerialPort, error) {
	ok, _ := m.CLIAvailable()
	if !ok {
		return []SerialPort{}, nil
	}
	cmd := exec.CommandContext(ctx, m.cliPath, m.baseArgs("board", "list", "--format", "json")...)
	out, err := cmd.Output()
	if err != nil {
		return []SerialPort{}, err
	}

	var parsed struct {
		DetectedPorts []struct {
			MatchingBoards []struct {
				Name     string `json:"name"`
				FQBN     string `json:"fqbn"`
				IsHidden bool   `json:"is_hidden"`
			} `json:"matching_boards"`
			Port struct {
				Address    string            `json:"address"`
				Label      string            `json:"label"`
				Protocol   string            `json:"protocol"`
				Properties map[string]string `json:"properties"`
			} `json:"port"`
		} `json:"detected_ports"`
	}
	if err := json.Unmarshal(out, &parsed); err != nil {
		return []SerialPort{}, err
	}

	ports := []SerialPort{}
	for _, dp := range parsed.DetectedPorts {
		if dp.Port.Protocol != "serial" && dp.Port.Protocol != "" {
			continue
		}
		vid := strings.TrimPrefix(strings.ToUpper(dp.Port.Properties["vid"]), "0X")
		pid := strings.TrimPrefix(strings.ToUpper(dp.Port.Properties["pid"]), "0X")
		vidPid := ""
		if vid != "" && pid != "" {
			vidPid = vid + ":" + pid
		}
		var matches []string
		for _, mb := range dp.MatchingBoards {
			if !mb.IsHidden && mb.Name != "" {
				matches = append(matches, mb.Name)
			}
		}
		ports = append(ports, SerialPort{
			Address:        dp.Port.Address,
			Label:          dp.Port.Label,
			Protocol:       dp.Port.Protocol,
			VID:            vid,
			PID:            pid,
			VidPid:         vidPid,
			Manufacturer:   dp.Port.Properties["manufacturer"],
			Product:        dp.Port.Properties["product"],
			MatchingBoards: matches,
		})
	}
	return ports, nil
}

// ListCoresStatus returns catalog cores merged with live installed status and disk sizes.
func (m *Manager) ListCoresStatus(ctx context.Context) ([]CoreStatus, float64, float64) {
	cat := m.LoadCatalog()
	installedMap := map[string]string{}

	if ok, _ := m.CLIAvailable(); ok {
		cmd := exec.CommandContext(ctx, m.cliPath, m.baseArgs("core", "list", "--format", "json")...)
		if out, err := cmd.Output(); err == nil {
			var parsed struct {
				Platforms []struct {
					ID        string `json:"id"`
					Installed string `json:"installed_version"`
				} `json:"platforms"`
			}
			if json.Unmarshal(out, &parsed) == nil {
				for _, p := range parsed.Platforms {
					installedMap[p.ID] = p.Installed
				}
			}
		}
	}

	result := []CoreStatus{}
	for _, c := range cat.Cores {
		st := CoreStatus{CoreCatalogItem: c}
		if ver, ok := installedMap[c.ID]; ok {
			st.Installed = true
			st.InstalledVersion = ver
			st.DiskMB = m.estimateCoreDiskMB(c.ID)
		}
		result = append(result, st)
	}

	totalMB := dirSizeMB(m.dataDir)
	cacheMB := dirSizeMB(m.cacheDir)
	return result, totalMB, cacheMB
}

func (m *Manager) estimateCoreDiskMB(coreID string) float64 {
	parts := strings.Split(coreID, ":")
	if len(parts) != 2 {
		return 0
	}
	pkg, arch := parts[0], parts[1]
	pkgDir := filepath.Join(m.dataDir, "packages", pkg)
	if pkg == "esp32" || pkg == "esp8266" {
		return dirSizeMB(pkgDir)
	}
	// For arduino:*, separate renesas_uno vs avr toolchains
	hwDir := filepath.Join(pkgDir, "hardware", arch)
	sz := dirSizeMB(hwDir)
	if arch == "renesas_uno" {
		sz += dirSizeMB(filepath.Join(pkgDir, "tools", "arm-none-eabi-gcc"))
		sz += dirSizeMB(filepath.Join(pkgDir, "tools", "bossac"))
		sz += dirSizeMB(filepath.Join(pkgDir, "tools", "dfu-util"))
		sz += dirSizeMB(filepath.Join(pkgDir, "tools", "openocd"))
	} else if arch == "avr" {
		sz += dirSizeMB(filepath.Join(pkgDir, "tools", "avr-gcc"))
		sz += dirSizeMB(filepath.Join(pkgDir, "tools", "avrdude"))
	}
	return round1(sz)
}

// InstallCore installs a core (pinned version if specified) + auto-install libraries, then cleans downloads/packages.
func (m *Manager) InstallCore(parent context.Context, coreID string, version string, emit func(FlashEvent)) error {
	ok, _ := m.CLIAvailable()
	if !ok {
		return fmt.Errorf("arduino-cli binary not found in bin/")
	}
	ctx, done, err := m.beginOp(parent, "pkg")
	if err != nil {
		return err
	}
	defer done()

	_ = m.EnsureConfig()

	spec := coreID
	if version != "" {
		spec = coreID + "@" + version
	}

	m.recordAndEmit(FlashEvent{Type: "pkg_log", Message: "Updating board package index...", StatusLine: "Updating board package index..."}, emit)
	if _, err := m.runStreaming(ctx, m.baseArgs("core", "update-index"), func(line string) {
		m.emitPkgLine(line, emit)
	}); err != nil {
		m.recordAndEmit(FlashEvent{Type: "pkg_error", Message: err.Error()}, emit)
		return err
	}

	m.recordAndEmit(FlashEvent{Type: "pkg_log", Message: "Installing core " + spec + " (this may take a few minutes)...", StatusLine: "Installing " + spec + "..."}, emit)
	if _, err := m.runStreaming(ctx, m.baseArgs("core", "install", spec), func(line string) {
		m.emitPkgLine(line, emit)
	}); err != nil {
		m.recordAndEmit(FlashEvent{Type: "pkg_error", Message: err.Error()}, emit)
		return err
	}

	// Auto-install small default libraries from libraries.json
	cat := m.LoadCatalog()
	var libSpecs []string
	for _, lib := range cat.Libraries {
		if lib.AutoInstall {
			if lib.Version != "" {
				libSpecs = append(libSpecs, lib.Name+"@"+lib.Version)
			} else {
				libSpecs = append(libSpecs, lib.Name)
			}
		}
	}
	if len(libSpecs) > 0 {
		m.recordAndEmit(FlashEvent{Type: "pkg_log", Message: "Installing base libraries: " + strings.Join(libSpecs, ", "), StatusLine: "Installing base libraries..."}, emit)
		args := append([]string{"lib", "install"}, libSpecs...)
		_, _ = m.runStreaming(ctx, m.baseArgs(args...), func(line string) {
			m.emitPkgLine(line, emit)
		})
	}

	// Clean downloaded archives to immediately reclaim 1-2.5 GB of disk space
	dlPkgs := filepath.Join(m.dataDir, "downloads", "packages")
	if err := os.RemoveAll(dlPkgs); err == nil {
		m.recordAndEmit(FlashEvent{Type: "pkg_log", Message: "Cleaned temporary installer archives (downloads/packages)."}, emit)
	}

	m.recordAndEmit(FlashEvent{Type: "pkg_done", Message: "Installed " + spec, Percent: 100}, emit)
	return nil
}

// UninstallCore removes a core from arduino-data/ to free disk space.
func (m *Manager) UninstallCore(parent context.Context, coreID string, emit func(FlashEvent)) error {
	ok, _ := m.CLIAvailable()
	if !ok {
		return fmt.Errorf("arduino-cli binary not found in bin/")
	}
	ctx, done, err := m.beginOp(parent, "pkg")
	if err != nil {
		return err
	}
	defer done()

	m.recordAndEmit(FlashEvent{Type: "pkg_log", Message: "Removing core " + coreID + "...", StatusLine: "Removing " + coreID + "..."}, emit)
	if _, err := m.runStreaming(ctx, m.baseArgs("core", "uninstall", coreID), func(line string) {
		m.emitPkgLine(line, emit)
	}); err != nil {
		m.recordAndEmit(FlashEvent{Type: "pkg_error", Message: err.Error()}, emit)
		return err
	}

	// Also clean empty vendor folder if esp32/esp8266 was removed
	parts := strings.Split(coreID, ":")
	if len(parts) == 2 && (parts[0] == "esp32" || parts[0] == "esp8266") {
		_ = os.RemoveAll(filepath.Join(m.dataDir, "packages", parts[0]))
	}
	_ = os.RemoveAll(filepath.Join(m.dataDir, "downloads", "packages"))
	m.recordAndEmit(FlashEvent{Type: "pkg_done", Message: "Removed " + coreID}, emit)
	return nil
}

// ListLibraries returns both arduino-cli managed libraries and local custom folders inside libraries/.
func (m *Manager) ListLibraries(ctx context.Context) []InstalledLibrary {
	outList := []InstalledLibrary{}

	if ok, _ := m.CLIAvailable(); ok {
		cmd := exec.CommandContext(ctx, m.cliPath, m.baseArgs("lib", "list", "--format", "json")...)
		if out, err := cmd.Output(); err == nil {
			var parsed struct {
				InstalledLibraries []struct {
					Library struct {
						Name     string `json:"name"`
						Version  string `json:"version"`
						Sentence string `json:"sentence"`
					} `json:"library"`
				} `json:"installed_libraries"`
			}
			if json.Unmarshal(out, &parsed) == nil {
				for _, item := range parsed.InstalledLibraries {
					outList = append(outList, InstalledLibrary{
						Name:        item.Library.Name,
						Version:     item.Library.Version,
						Location:    "managed",
						Description: item.Library.Sentence,
					})
				}
			}
		}
	}

	// Also list custom library folders dropped directly into local libraries/
	if entries, err := os.ReadDir(m.localLibs); err == nil {
		for _, e := range entries {
			if e.IsDir() && !strings.HasPrefix(e.Name(), ".") {
				outList = append(outList, InstalledLibrary{
					Name:     e.Name(),
					Version:  "local",
					Location: "local",
				})
			}
		}
	}
	return outList
}

// SearchLibraries searches Arduino Library Manager for a keyword or header name.
func (m *Manager) SearchLibraries(ctx context.Context, query string) []SearchLibraryResult {
	ok, _ := m.CLIAvailable()
	if !ok || strings.TrimSpace(query) == "" {
		return []SearchLibraryResult{}
	}
	// Ensure library index exists on fresh installations before searching
	if _, err := os.Stat(filepath.Join(m.dataDir, "library_index.json")); os.IsNotExist(err) {
		_ = exec.CommandContext(ctx, m.cliPath, m.baseArgs("lib", "update-index")...).Run()
	}
	// Strip .h if searching from a missing header error
	cleanQ := strings.TrimSuffix(filepath.Base(strings.TrimSpace(query)), ".h")
	cmd := exec.CommandContext(ctx, m.cliPath, m.baseArgs("lib", "search", cleanQ, "--omit-releases-details", "--format", "json")...)
	out, err := cmd.Output()
	if err != nil {
		return []SearchLibraryResult{}
	}
	var parsed struct {
		Libraries []struct {
			Name   string `json:"name"`
			Latest struct {
				Version  string `json:"version"`
				Author   string `json:"author"`
				Sentence string `json:"sentence"`
			} `json:"latest"`
		} `json:"libraries"`
	}
	if err := json.Unmarshal(out, &parsed); err != nil {
		return []SearchLibraryResult{}
	}
	lowerQ := strings.ToLower(cleanQ)
	var exact, prefix, substr, other []SearchLibraryResult
	for _, l := range parsed.Libraries {
		item := SearchLibraryResult{
			Name:          l.Name,
			LatestVersion: l.Latest.Version,
			Author:        l.Latest.Author,
			Sentence:      l.Latest.Sentence,
		}
		ln := strings.ToLower(l.Name)
		switch {
		case ln == lowerQ:
			exact = append(exact, item)
		case strings.HasPrefix(ln, lowerQ):
			prefix = append(prefix, item)
		case strings.Contains(ln, lowerQ):
			substr = append(substr, item)
		default:
			other = append(other, item)
		}
	}
	res := make([]SearchLibraryResult, 0, 20)
	for _, bucket := range [][]SearchLibraryResult{exact, prefix, substr, other} {
		for _, item := range bucket {
			res = append(res, item)
			if len(res) >= 20 {
				return res
			}
		}
	}
	return res
}

// InstallLibrary installs a library from Arduino Library Manager (e.g. "ArduinoJson@6.21.5" or "DHT sensor library").
func (m *Manager) InstallLibrary(parent context.Context, spec string, emit func(FlashEvent)) error {
	ok, _ := m.CLIAvailable()
	if !ok {
		return fmt.Errorf("arduino-cli binary not found in bin/")
	}
	ctx, done, err := m.beginOp(parent, "pkg")
	if err != nil {
		return err
	}
	defer done()

	m.recordAndEmit(FlashEvent{Type: "pkg_log", Message: "Installing library " + spec + "...", StatusLine: "Installing " + spec + "..."}, emit)
	if _, err := m.runStreaming(ctx, m.baseArgs("lib", "install", spec), func(line string) {
		m.emitPkgLine(line, emit)
	}); err != nil {
		m.recordAndEmit(FlashEvent{Type: "pkg_error", Message: err.Error()}, emit)
		return err
	}
	m.recordAndEmit(FlashEvent{Type: "pkg_done", Message: "Installed library " + spec}, emit)
	return nil
}

// InstallZipLibrary installs a custom .zip library using arduino-cli --zip-path.
func (m *Manager) InstallZipLibrary(parent context.Context, zipPath string, emit func(FlashEvent)) error {
	ok, _ := m.CLIAvailable()
	if !ok {
		return fmt.Errorf("arduino-cli binary not found in bin/")
	}
	ctx, done, err := m.beginOp(parent, "pkg")
	if err != nil {
		return err
	}
	defer done()

	m.recordAndEmit(FlashEvent{Type: "pkg_log", Message: "Importing ZIP library..."}, emit)
	// Enable unsafe library install in config flag or env var for --zip-path
	args := m.baseArgs("lib", "install", "--zip-path", zipPath)
	cmd := exec.CommandContext(ctx, m.cliPath, args...)
	cmd.Env = append(os.Environ(), "ARDUINO_LIBRARY_ENABLE_UNSAFE_INSTALL=true")
	out, err := cmd.CombinedOutput()
	if len(out) > 0 {
		m.recordAndEmit(FlashEvent{Type: "pkg_log", Message: strings.TrimSpace(string(out))}, emit)
	}
	if err != nil {
		m.recordAndEmit(FlashEvent{Type: "pkg_error", Message: err.Error()}, emit)
		return err
	}
	m.recordAndEmit(FlashEvent{Type: "pkg_done", Message: "Imported ZIP library"}, emit)
	return nil
}

// UninstallLibrary removes a managed library.
func (m *Manager) UninstallLibrary(parent context.Context, name string, emit func(FlashEvent)) error {
	ok, _ := m.CLIAvailable()
	if !ok {
		return fmt.Errorf("arduino-cli binary not found in bin/")
	}
	ctx, done, err := m.beginOp(parent, "pkg")
	if err != nil {
		return err
	}
	defer done()

	if _, err := m.runStreaming(ctx, m.baseArgs("lib", "uninstall", name), func(line string) {
		m.emitPkgLine(line, emit)
	}); err != nil {
		m.recordAndEmit(FlashEvent{Type: "pkg_error", Message: err.Error()}, emit)
		return err
	}
	m.recordAndEmit(FlashEvent{Type: "pkg_done", Message: "Removed library " + name}, emit)
	return nil
}

// ClearCache deletes arduino-data/cache/ and work/.
func (m *Manager) ClearCache() error {
	_ = os.RemoveAll(m.cacheDir)
	_ = os.RemoveAll(m.workDir)
	return os.MkdirAll(m.cacheDir, 0o755)
}

var (
	reFlashUsage = regexp.MustCompile(`Sketch uses\s+[^\r\n]+`)
	reRAMUsage   = regexp.MustCompile(`Global variables use\s+[^\r\n]+`)
)

// CompileAndUpload executes the full 4-stage pipeline: prepare -> compile -> upload (with fallback) -> 6s serial boot verify.
func (m *Manager) CompileAndUpload(parent context.Context, req FlashRequest, board boards.Board, emit func(FlashEvent)) error {
	ok, _ := m.CLIAvailable()
	if !ok {
		err := fmt.Errorf("arduino-cli binary not found in bin/")
		emit(FlashEvent{Type: "error", Message: err.Error()})
		return err
	}
	ctx, done, err := m.beginOp(parent, "flash")
	if err != nil {
		emit(FlashEvent{Type: "error", Message: err.Error()})
		return err
	}
	defer done()

	origEmit := emit
	emit = func(ev FlashEvent) {
		m.recordAndEmit(ev, origEmit)
	}

	start := time.Now()

	// Stage 1: Prepare valid sketch folder (<name>/<name>.ino) + Smart FQBN
	emit(FlashEvent{Type: "stage", Stage: "prepare", Message: "Preparing sketch and board options..."})
	sketchName := "cf_sketch_" + board.ID
	sketchDir := filepath.Join(m.workDir, sketchName)
	if err := os.MkdirAll(sketchDir, 0o755); err != nil {
		emit(FlashEvent{Type: "error", Message: err.Error()})
		return err
	}
	sketchFile := filepath.Join(sketchDir, sketchName+".ino")
	if err := os.WriteFile(sketchFile, []byte(req.Code), 0o644); err != nil {
		emit(FlashEvent{Type: "error", Message: err.Error()})
		return err
	}

	fqbn := boards.BuildFQBN(board, req.PortVidPid, req.EraseFlash)
	emit(FlashEvent{Type: "log", Message: "Target FQBN: " + fqbn})

	// Ensure board-specific libraries are installed if missing
	if len(board.Libraries) > 0 {
		installed := m.ListLibraries(ctx)
		have := map[string]bool{}
		for _, l := range installed {
			have[strings.ToLower(l.Name)] = true
		}
		var missing []string
		for _, libSpec := range board.Libraries {
			libName := strings.Split(libSpec, "@")[0]
			if !have[strings.ToLower(libName)] {
				missing = append(missing, libSpec)
			}
		}
		if len(missing) > 0 {
			emit(FlashEvent{Type: "log", Message: "Installing required board libraries: " + strings.Join(missing, ", ")})
			args := append([]string{"lib", "install"}, missing...)
			_, _ = m.runStreaming(ctx, m.baseArgs(args...), func(line string) {
				emit(FlashEvent{Type: "log", Message: line})
			})
		}
	}

	// Stage 2: Compile
	emit(FlashEvent{Type: "stage", Stage: "compile", Message: "Compiling firmware..."})
	compileArgs := []string{"compile", "--fqbn", fqbn}
	for _, prop := range board.BuildProperties {
		if strings.TrimSpace(prop) != "" {
			compileArgs = append(compileArgs, "--build-property", prop)
		}
	}
	if m.hasLocalLibFolders() {
		compileArgs = append(compileArgs, "--libraries", m.localLibs)
	}
	compileArgs = append(compileArgs, sketchDir)

	compileOut, err := m.runStreaming(ctx, m.baseArgs(compileArgs...), func(line string) {
		emit(FlashEvent{Type: "log", Message: line})
	})
	if err != nil {
		mapped := errormap.Map(compileOut)
		var suggested []SearchLibraryResult
		if mapped != nil && mapped.MissingHeader != "" {
			suggested = m.SearchLibraries(ctx, mapped.MissingHeader)
		}
		emit(FlashEvent{
			Type:          "error",
			Stage:         "compile",
			Message:       "Compilation failed",
			MappedError:   mapped,
			SuggestedLibs: suggested,
			DurationSec:   round1(time.Since(start).Seconds()),
		})
		return err
	}

	flashUsage := reFlashUsage.FindString(compileOut)
	ramUsage := reRAMUsage.FindString(compileOut)

	// Stage 3: Upload (with automatic fallback FQBNs, e.g. Arduino Nano Old Bootloader)
	emit(FlashEvent{Type: "stage", Stage: "upload", Message: "Uploading firmware to " + req.Port + "..."})
	uploadOut, err := m.runStreaming(ctx, m.baseArgs("upload", "-p", req.Port, "--fqbn", fqbn, sketchDir), func(line string) {
		emit(FlashEvent{Type: "log", Message: line})
	})
	usedFallback := false
	if err != nil && len(board.FallbackFQBNs) > 0 {
		for _, fb := range board.FallbackFQBNs {
			emit(FlashEvent{Type: "log", Message: "Upload failed — automatically retrying with fallback: " + fb})
			fbOut, fbErr := m.runStreaming(ctx, m.baseArgs("upload", "-p", req.Port, "--fqbn", fb, sketchDir), func(line string) {
				emit(FlashEvent{Type: "log", Message: line})
			})
			uploadOut += "\n" + fbOut
			if fbErr == nil {
				err = nil
				usedFallback = true
				fqbn = fb
				break
			}
			err = fbErr
		}
	}

	if err != nil {
		emit(FlashEvent{
			Type:        "error",
			Stage:       "upload",
			Message:     "Upload failed",
			MappedError: errormap.Map(uploadOut),
			DurationSec: round1(time.Since(start).Seconds()),
		})
		return err
	}

	// Stage 4: Optional 6-second Serial boot verification
	var bootRes *cfserial.BootResult
	if req.VerifyBoot {
		emit(FlashEvent{Type: "stage", Stage: "verify", Message: "Verifying controller boot over Serial (6s)..."})
		baud := board.DefaultBaud
		// Override baud if sketch defines SERIAL_BAUD
		if mBaud := regexp.MustCompile(`(?m)^\s*#define\s+SERIAL_BAUD\s+(\d+)`).FindStringSubmatch(req.Code); len(mBaud) == 2 {
			var parsed int
			if _, serr := fmt.Sscanf(mBaud[1], "%d", &parsed); serr == nil && parsed > 0 {
				baud = parsed
			}
		}
		nativeUSB := strings.HasPrefix(strings.ToUpper(req.PortVidPid), "303A:") ||
			strings.HasPrefix(strings.ToUpper(req.PortVidPid), "2341:") ||
			board.Architecture == "avr"
		br := cfserial.VerifyBoot(ctx, req.Port, baud, nativeUSB, 6*time.Second)
		bootRes = &br
		for _, l := range br.Lines {
			emit(FlashEvent{Type: "log", Message: "[SERIAL] " + l})
		}
	}

	emit(FlashEvent{
		Type:         "done",
		Stage:        "done",
		Message:      "Firmware uploaded successfully",
		FQBN:         fqbn,
		UsedFallback: usedFallback,
		FlashUsage:   flashUsage,
		RAMUsage:     ramUsage,
		Boot:         bootRes,
		DurationSec:  round1(time.Since(start).Seconds()),
	})
	return nil
}

// OTARequest is sent by the UI to compile and push firmware over LAN HTTP-Pull OTA.
type OTARequest struct {
	Code     string `json:"code"`
	Filename string `json:"filename"`
	BoardID  string `json:"board_id"`
	TargetIP string `json:"target_ip"`
	UDPPort  int    `json:"udp_port"`
}

// CompileAndOTA compiles the sketch to a .bin file and delivers it over LAN OTA to targetIP:udpPort.
func (m *Manager) CompileAndOTA(parent context.Context, req OTARequest, board boards.Board, emit func(FlashEvent)) error {
	ok, _ := m.CLIAvailable()
	if !ok {
		err := fmt.Errorf("arduino-cli binary not found in bin/")
		emit(FlashEvent{Type: "error", Message: err.Error()})
		return err
	}
	if !board.SupportsOTA {
		err := fmt.Errorf("board %s does not support LAN OTA", board.Name)
		emit(FlashEvent{Type: "error", Message: err.Error()})
		return err
	}
	ctx, done, err := m.beginOp(parent, "flash")
	if err != nil {
		emit(FlashEvent{Type: "error", Message: err.Error()})
		return err
	}
	defer done()

	origEmit := emit
	emit = func(ev FlashEvent) {
		m.recordAndEmit(ev, origEmit)
	}

	start := time.Now()
	emit(FlashEvent{Type: "stage", Stage: "prepare", Message: "Preparing sketch for LAN OTA..."})

	sketchName := "cf_ota_" + board.ID
	sketchDir := filepath.Join(m.workDir, sketchName)
	outDir := filepath.Join(m.workDir, sketchName+"_out")
	_ = os.RemoveAll(outDir)
	if err := os.MkdirAll(sketchDir, 0o755); err != nil {
		emit(FlashEvent{Type: "error", Message: err.Error()})
		return err
	}
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		emit(FlashEvent{Type: "error", Message: err.Error()})
		return err
	}
	sketchFile := filepath.Join(sketchDir, sketchName+".ino")
	if err := os.WriteFile(sketchFile, []byte(req.Code), 0o644); err != nil {
		emit(FlashEvent{Type: "error", Message: err.Error()})
		return err
	}

	fqbn := boards.BuildFQBN(board, "", false)
	emit(FlashEvent{Type: "log", Message: "Target FQBN (OTA): " + fqbn})

	emit(FlashEvent{Type: "stage", Stage: "compile", Message: "Compiling firmware binary (.bin)..."})
	compileArgs := []string{"compile", "--fqbn", fqbn, "--output-dir", outDir}
	for _, prop := range board.BuildProperties {
		if strings.TrimSpace(prop) != "" {
			compileArgs = append(compileArgs, "--build-property", prop)
		}
	}
	if m.hasLocalLibFolders() {
		compileArgs = append(compileArgs, "--libraries", m.localLibs)
	}
	compileArgs = append(compileArgs, sketchDir)

	compileOut, err := m.runStreaming(ctx, m.baseArgs(compileArgs...), func(line string) {
		emit(FlashEvent{Type: "log", Message: line})
	})
	if err != nil {
		mapped := errormap.Map(compileOut)
		var suggested []SearchLibraryResult
		if mapped != nil && mapped.MissingHeader != "" {
			suggested = m.SearchLibraries(ctx, mapped.MissingHeader)
		}
		emit(FlashEvent{
			Type:          "error",
			Stage:         "compile",
			Message:       "Compilation failed",
			MappedError:   mapped,
			SuggestedLibs: suggested,
			DurationSec:   round1(time.Since(start).Seconds()),
		})
		return err
	}

	flashUsage := reFlashUsage.FindString(compileOut)
	ramUsage := reRAMUsage.FindString(compileOut)

	binPath := filepath.Join(outDir, sketchName+".ino.bin")
	if _, err := os.Stat(binPath); err != nil {
		emit(FlashEvent{Type: "error", Stage: "compile", Message: "Compiled .ino.bin not found in output directory"})
		return err
	}

	emit(FlashEvent{Type: "stage", Stage: "upload", Message: fmt.Sprintf("Pushing OTA to %s:%d...", req.TargetIP, req.UDPPort)})
	err = ota.PushOTA(ctx, req.TargetIP, req.UDPPort, binPath, func(pct float64, msg string) {
		emit(FlashEvent{Type: "log", Message: msg, Percent: pct, StatusLine: msg})
	})
	if err != nil {
		emit(FlashEvent{
			Type:        "error",
			Stage:       "upload",
			Message:     err.Error(),
			MappedError: errormap.Map(err.Error()),
			DurationSec: round1(time.Since(start).Seconds()),
		})
		return err
	}

	emit(FlashEvent{
		Type:        "done",
		Stage:       "done",
		Message:     "OTA update delivered successfully! Controller is rebooting.",
		FQBN:        fqbn,
		FlashUsage:  flashUsage,
		RAMUsage:    ramUsage,
		DurationSec: round1(time.Since(start).Seconds()),
	})
	return nil
}

// CompileExportBin compiles the sketch without uploading and saves the output .bin/.hex in arduino-data/exports/.
func (m *Manager) CompileExportBin(parent context.Context, req FlashRequest, board boards.Board, emit func(FlashEvent)) error {
	ok, _ := m.CLIAvailable()
	if !ok {
		err := fmt.Errorf("arduino-cli binary not found in bin/")
		emit(FlashEvent{Type: "error", Message: err.Error()})
		return err
	}
	ctx, done, err := m.beginOp(parent, "flash")
	if err != nil {
		emit(FlashEvent{Type: "error", Message: err.Error()})
		return err
	}
	defer done()

	origEmit := emit
	emit = func(ev FlashEvent) {
		m.recordAndEmit(ev, origEmit)
	}

	start := time.Now()
	emit(FlashEvent{Type: "stage", Stage: "prepare", Message: "Preparing sketch for binary export..."})

	sketchName := "cf_export_" + board.ID
	sketchDir := filepath.Join(m.workDir, sketchName)
	outDir := filepath.Join(m.workDir, sketchName+"_out")
	exportsDir := filepath.Join(m.dataDir, "exports")
	_ = os.RemoveAll(outDir)
	for _, d := range []string{sketchDir, outDir, exportsDir} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			emit(FlashEvent{Type: "error", Message: err.Error()})
			return err
		}
	}
	if err := os.WriteFile(filepath.Join(sketchDir, sketchName+".ino"), []byte(req.Code), 0o644); err != nil {
		emit(FlashEvent{Type: "error", Message: err.Error()})
		return err
	}

	fqbn := boards.BuildFQBN(board, req.PortVidPid, false)
	emit(FlashEvent{Type: "log", Message: "Target FQBN (Export): " + fqbn})

	emit(FlashEvent{Type: "stage", Stage: "compile", Message: "Compiling binary..."})
	compileArgs := []string{"compile", "--fqbn", fqbn, "--output-dir", outDir}
	for _, prop := range board.BuildProperties {
		if strings.TrimSpace(prop) != "" {
			compileArgs = append(compileArgs, "--build-property", prop)
		}
	}
	if m.hasLocalLibFolders() {
		compileArgs = append(compileArgs, "--libraries", m.localLibs)
	}
	compileArgs = append(compileArgs, sketchDir)

	compileOut, err := m.runStreaming(ctx, m.baseArgs(compileArgs...), func(line string) {
		emit(FlashEvent{Type: "log", Message: line})
	})
	if err != nil {
		mapped := errormap.Map(compileOut)
		var suggested []SearchLibraryResult
		if mapped != nil && mapped.MissingHeader != "" {
			suggested = m.SearchLibraries(ctx, mapped.MissingHeader)
		}
		emit(FlashEvent{
			Type:          "error",
			Stage:         "compile",
			Message:       "Compilation failed",
			MappedError:   mapped,
			SuggestedLibs: suggested,
			DurationSec:   round1(time.Since(start).Seconds()),
		})
		return err
	}

	// Pick .ino.bin (ESP32/ESP8266/R4) or .ino.hex (AVR)
	var srcPath, ext string
	for _, cand := range []struct{ file, ext string }{
		{sketchName + ".ino.bin", ".bin"},
		{sketchName + ".ino.hex", ".hex"},
	} {
		p := filepath.Join(outDir, cand.file)
		if info, serr := os.Stat(p); serr == nil && !info.IsDir() {
			srcPath = p
			ext = cand.ext
			break
		}
	}
	if srcPath == "" {
		err := fmt.Errorf("compiled binary (.bin/.hex) not found")
		emit(FlashEvent{Type: "error", Stage: "compile", Message: err.Error()})
		return err
	}

	exportName := fmt.Sprintf("%s_%s%s", board.ID, time.Now().Format("20060102_150405"), ext)
	dstPath := filepath.Join(exportsDir, exportName)
	data, err := os.ReadFile(srcPath)
	if err != nil {
		emit(FlashEvent{Type: "error", Message: err.Error()})
		return err
	}
	if err := os.WriteFile(dstPath, data, 0o644); err != nil {
		emit(FlashEvent{Type: "error", Message: err.Error()})
		return err
	}

	emit(FlashEvent{
		Type:        "done",
		Stage:       "done",
		Message:     "Compiled binary ready: " + exportName,
		FQBN:        fqbn,
		ExportFile:  exportName,
		DownloadURL: "/api/exports/" + exportName,
		FlashUsage:  reFlashUsage.FindString(compileOut),
		RAMUsage:    reRAMUsage.FindString(compileOut),
		DurationSec: round1(time.Since(start).Seconds()),
	})
	return nil
}

func (m *Manager) hasLocalLibFolders() bool {
	entries, err := os.ReadDir(m.localLibs)
	if err != nil {
		return false
	}
	for _, e := range entries {
		if e.IsDir() && !strings.HasPrefix(e.Name(), ".") {
			return true
		}
	}
	return false
}

func (m *Manager) runStreaming(ctx context.Context, args []string, onLine func(string)) (string, error) {
	cmd := exec.CommandContext(ctx, m.cliPath, args...)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return "", err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return "", err
	}
	if err := cmd.Start(); err != nil {
		return "", err
	}

	var buf bytes.Buffer
	var mu sync.Mutex
	readPipe := func(r io.Reader) {
		sc := bufio.NewScanner(r)
		sc.Buffer(make([]byte, 0, 64*1024), 1024*1024)
		sc.Split(scanLinesOrCR)
		for sc.Scan() {
			line := strings.TrimSpace(sc.Text())
			if line == "" {
				continue
			}
			mu.Lock()
			buf.WriteString(line)
			buf.WriteByte('\n')
			mu.Unlock()
			if onLine != nil {
				onLine(line)
			}
		}
	}

	var wg sync.WaitGroup
	wg.Add(2)
	go func() { defer wg.Done(); readPipe(stdout) }()
	go func() { defer wg.Done(); readPipe(stderr) }()
	wg.Wait()

	err = cmd.Wait()
	return buf.String(), err
}

func scanLinesOrCR(data []byte, atEOF bool) (advance int, token []byte, err error) {
	if atEOF && len(data) == 0 {
		return 0, nil, nil
	}
	for i, b := range data {
		if b == '\n' {
			return i + 1, data[:i], nil
		}
		if b == '\r' {
			if i+1 < len(data) && data[i+1] == '\n' {
				return i + 2, data[:i], nil
			}
			return i + 1, data[:i], nil
		}
	}
	if atEOF {
		return len(data), data, nil
	}
	return 0, nil, nil
}

func dirSizeMB(path string) float64 {
	var total int64
	_ = filepath.WalkDir(path, func(_ string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		if info, ierr := d.Info(); ierr == nil {
			total += info.Size()
		}
		return nil
	})
	return round1(float64(total) / (1024 * 1024))
}

func round1(v float64) float64 {
	return float64(int(v*10+0.5)) / 10
}
