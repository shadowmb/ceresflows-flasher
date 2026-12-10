package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"github.com/shadowmb/ceresflows-flasher/internal/boards"
	"github.com/shadowmb/ceresflows-flasher/internal/cli"
	"github.com/shadowmb/ceresflows-flasher/internal/ota"
	cfserial "github.com/shadowmb/ceresflows-flasher/internal/serial"
)

// Server wires all REST endpoints, WebSocket streaming, external asset folders, and embedded UI.
type Server struct {
	rootDir  string
	registry *boards.Registry
	cliMgr   *cli.Manager
	monitor  *cfserial.Monitor
	webFS    fs.FS
	onExit   func()

	wsMu     sync.Mutex
	wsConns  map[*websocket.Conn]struct{}
	upgrader websocket.Upgrader
}

// NewServer creates the HTTP/WS handler tree.
func NewServer(rootDir string, reg *boards.Registry, cliMgr *cli.Manager, webFS fs.FS, onExit func()) *Server {
	return &Server{
		rootDir:  rootDir,
		registry: reg,
		cliMgr:   cliMgr,
		monitor:  cfserial.NewMonitor(),
		webFS:    webFS,
		onExit:   onExit,
		wsConns:  make(map[*websocket.Conn]struct{}),
		upgrader: websocket.Upgrader{
			CheckOrigin: func(r *http.Request) bool { return true },
		},
	}
}

// Handler returns the root http.Handler.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("/ws", s.handleWS)
	mux.HandleFunc("/api/bootstrap", s.handleBootstrap)
	mux.HandleFunc("/api/changelog", s.handleChangelog)
	mux.HandleFunc("/api/update-check", s.handleUpdateCheck)
	mux.HandleFunc("/api/status", s.handleStatus)
	mux.HandleFunc("/api/locales", s.handleListLocales)
	mux.HandleFunc("/api/locales/", s.handleGetLocale)

	mux.HandleFunc("/api/boards", s.handleBoards)
	mux.HandleFunc("/api/boards/rescan", s.handleBoardsRescan)
	mux.HandleFunc("/api/boards/", s.handleBoardSubroute)
	mux.HandleFunc("/api/sketch/analyze", s.handleAnalyzeSketch)

	mux.HandleFunc("/api/ports", s.handlePorts)
	mux.HandleFunc("/api/flash", s.handleFlash)
	mux.HandleFunc("/api/compile-export", s.handleCompileExport)
	mux.HandleFunc("/api/exports/", s.handleDownloadExport)
	mux.HandleFunc("/api/flash/cancel", s.handleCancel)

	// Phase 2: Serial Monitor & Presets + LAN OTA
	mux.HandleFunc("/api/presets/commands", s.handleCommandPresets)
	mux.HandleFunc("/api/serial/status", s.handleSerialStatus)
	mux.HandleFunc("/api/serial/connect", s.handleSerialConnect)
	mux.HandleFunc("/api/serial/disconnect", s.handleSerialDisconnect)
	mux.HandleFunc("/api/serial/send", s.handleSerialSend)
	mux.HandleFunc("/api/ota/discover", s.handleOTADiscover)
	mux.HandleFunc("/api/ota/flash", s.handleOTAFlash)
	mux.HandleFunc("/api/ota/firewall-status", s.handleOTAFirewallStatus)
	mux.HandleFunc("/api/ota/allow-firewall", s.handleOTAAllowFirewall)

	// LAN Network Scanner & UDP Inspector
	mux.HandleFunc("/api/network/interfaces", s.handleNetworkInterfaces)
	mux.HandleFunc("/api/network/scan", s.handleNetworkScan)
	mux.HandleFunc("/api/network/command", s.handleNetworkCommand)

	mux.HandleFunc("/api/packages", s.handlePackages)
	mux.HandleFunc("/api/packages/core/install", s.handleCoreInstall)
	mux.HandleFunc("/api/packages/core/uninstall", s.handleCoreUninstall)
	mux.HandleFunc("/api/packages/cache/clear", s.handleClearCache)

	mux.HandleFunc("/api/libraries", s.handleLibraries)
	mux.HandleFunc("/api/libraries/search", s.handleLibrarySearch)
	mux.HandleFunc("/api/libraries/install", s.handleLibraryInstall)
	mux.HandleFunc("/api/libraries/uninstall", s.handleLibraryUninstall)
	mux.HandleFunc("/api/libraries/import-zip", s.handleLibraryImportZip)

	mux.HandleFunc("/api/drivers", s.handleDrivers)
	mux.HandleFunc("/api/drivers/launch", s.handleDriverLaunch)
	mux.HandleFunc("/api/drivers/download", s.handleDriverDownload)
	mux.HandleFunc("/api/drivers/open-folder", s.handleOpenDriversFolder)

	mux.HandleFunc("/api/shutdown", s.handleShutdown)

	// Static serving of external board photos/pinouts: /boards-assets/<id>/<file>
	mux.Handle("/boards-assets/", http.StripPrefix("/boards-assets/", http.FileServer(http.Dir(filepath.Join(s.rootDir, "boards")))))

	// Embedded React SPA
	mux.HandleFunc("/", s.handleSPA)

	return mux
}

func (s *Server) broadcast(ev cli.FlashEvent) {
	data, err := json.Marshal(ev)
	if err != nil {
		return
	}
	s.wsMu.Lock()
	defer s.wsMu.Unlock()
	for c := range s.wsConns {
		if err := c.WriteMessage(websocket.TextMessage, data); err != nil {
			_ = c.Close()
			delete(s.wsConns, c)
		}
	}
}

func (s *Server) handleWS(w http.ResponseWriter, r *http.Request) {
	conn, err := s.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	s.wsMu.Lock()
	s.wsConns[conn] = struct{}{}
	s.wsMu.Unlock()

	defer func() {
		s.wsMu.Lock()
		delete(s.wsConns, conn)
		s.wsMu.Unlock()
		_ = conn.Close()
	}()

	for {
		if _, _, err := conn.ReadMessage(); err != nil {
			break
		}
	}
}

func (s *Server) handleBootstrap(w http.ResponseWriter, r *http.Request) {
	branding := map[string]any{
		"app_name":       "CeresFlows Firmware Flasher",
		"short_name":     "CF Flasher",
		"subtitle_en":    "Zero-IDE microcontroller firmware compiler & flasher",
		"subtitle_bg":    "Компилиране и качване на firmware без Arduino IDE",
		"version":        "1.0.0",
		"default_locale": "bg",
	}
	if raw, err := os.ReadFile(filepath.Join(s.rootDir, "branding.json")); err == nil {
		_ = json.Unmarshal(raw, &branding)
	}
	// Prefer latest version heading from CHANGELOG.md so UI version never drifts
	if ver := latestChangelogVersion(filepath.Join(s.rootDir, "CHANGELOG.md")); ver != "" {
		branding["version"] = ver
	}
	cliOK, cliPath := s.cliMgr.CLIAvailable()
	writeOK(w, map[string]any{
		"branding":      branding,
		"os":            runtime.GOOS,
		"arch":          runtime.GOARCH,
		"cli_available": cliOK,
		"cli_path":      cliPath,
	})
}

func latestChangelogVersion(path string) string {
	raw, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	for _, line := range strings.Split(string(raw), "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "## [") {
			if end := strings.Index(line, "]"); end > 4 {
				return strings.TrimSpace(line[4:end])
			}
		}
	}
	return ""
}

func (s *Server) handleChangelog(w http.ResponseWriter, r *http.Request) {
	raw, err := os.ReadFile(filepath.Join(s.rootDir, "CHANGELOG.md"))
	if err != nil {
		writeOK(w, map[string]string{"markdown": "", "version": ""})
		return
	}
	writeOK(w, map[string]string{
		"markdown": string(raw),
		"version":  latestChangelogVersion(filepath.Join(s.rootDir, "CHANGELOG.md")),
	})
}

func (s *Server) handleUpdateCheck(w http.ResponseWriter, r *http.Request) {
	current := latestChangelogVersion(filepath.Join(s.rootDir, "CHANGELOG.md"))
	client := &http.Client{Timeout: 3 * time.Second}
	req, _ := http.NewRequestWithContext(r.Context(), http.MethodGet, "https://api.github.com/repos/shadowmb/ceresflows-flasher/releases/latest", nil)
	req.Header.Set("User-Agent", "ceresflows-flasher")
	resp, err := client.Do(req)
	if err != nil || resp.StatusCode != http.StatusOK {
		writeOK(w, map[string]any{"current": current, "latest": current, "has_update": false})
		return
	}
	defer resp.Body.Close()
	var rel struct {
		TagName string `json:"tag_name"`
		HTMLURL string `json:"html_url"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&rel); err != nil || rel.TagName == "" {
		writeOK(w, map[string]any{"current": current, "latest": current, "has_update": false})
		return
	}
	latest := strings.TrimPrefix(rel.TagName, "v")
	hasUpdate := isNewerSemver(latest, current)
	writeOK(w, map[string]any{
		"current":     current,
		"latest":      latest,
		"has_update":  hasUpdate,
		"release_url": rel.HTMLURL,
	})
}

func isNewerSemver(latest, current string) bool {
	if latest == "" || current == "" {
		return false
	}
	lp := strings.Split(strings.TrimPrefix(latest, "v"), ".")
	cp := strings.Split(strings.TrimPrefix(current, "v"), ".")
	for i := 0; i < 3; i++ {
		var lv, cv int
		if i < len(lp) {
			for _, ch := range lp[i] {
				if ch < '0' || ch > '9' {
					break
				}
				lv = lv*10 + int(ch-'0')
			}
		}
		if i < len(cp) {
			for _, ch := range cp[i] {
				if ch < '0' || ch > '9' {
					break
				}
				cv = cv*10 + int(ch-'0')
			}
		}
		if lv > cv {
			return true
		}
		if lv < cv {
			return false
		}
	}
	return false
}

func (s *Server) handleCompileExport(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	var req cli.FlashRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if strings.TrimSpace(req.Code) == "" || req.BoardID == "" {
		writeErr(w, http.StatusBadRequest, "code and board_id are required")
		return
	}
	board, ok := s.registry.Get(req.BoardID)
	if !ok {
		writeErr(w, http.StatusNotFound, "board not found: "+req.BoardID)
		return
	}
	go func() {
		_ = s.cliMgr.CompileExportBin(context.Background(), req, board, s.broadcast)
	}()
	writeOK(w, map[string]bool{"started": true})
}

func (s *Server) handleDownloadExport(w http.ResponseWriter, r *http.Request) {
	name := filepath.Base(strings.TrimPrefix(r.URL.Path, "/api/exports/"))
	fullPath := filepath.Join(s.rootDir, "arduino-data", "exports", name)
	if info, err := os.Stat(fullPath); err != nil || info.IsDir() {
		writeErr(w, http.StatusNotFound, "export file not found")
		return
	}
	w.Header().Set("Content-Disposition", "attachment; filename=\""+name+"\"")
	http.ServeFile(w, r, fullPath)
}

func (s *Server) handleDriverDownload(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	var req struct {
		MirrorURL string `json:"mirror_url"`
		Filename  string `json:"filename"`
		SHA256    string `json:"sha256"`
		Launch    bool   `json:"launch"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.MirrorURL == "" || req.Filename == "" {
		writeErr(w, http.StatusBadRequest, "mirror_url and filename required")
		return
	}
	safeName := filepath.Base(req.Filename)
	dstDir := filepath.Join(s.rootDir, "drivers")
	_ = os.MkdirAll(dstDir, 0o755)
	dstPath := filepath.Join(dstDir, safeName)

	client := &http.Client{Timeout: 90 * time.Second}
	resp, err := client.Get(req.MirrorURL)
	if err != nil {
		writeErr(w, http.StatusBadGateway, "download failed: "+err.Error())
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		writeErr(w, http.StatusBadGateway, "mirror returned HTTP "+resp.Status)
		return
	}
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if req.SHA256 != "" {
		sum := sha256.Sum256(data)
		got := hex.EncodeToString(sum[:])
		if !strings.EqualFold(got, strings.TrimSpace(req.SHA256)) {
			writeErr(w, http.StatusBadRequest, "SHA-256 mismatch! Download aborted for safety.")
			return
		}
	}
	if err := os.WriteFile(dstPath, data, 0o644); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if req.Launch && runtime.GOOS == "windows" {
		_ = exec.Command("cmd", "/c", "start", "", dstPath).Start()
	}
	writeOK(w, map[string]any{"downloaded": true, "filename": safeName})
}

func (s *Server) handleStatus(w http.ResponseWriter, r *http.Request) {
	writeOK(w, s.cliMgr.GetStatus())
}

func (s *Server) handleListLocales(w http.ResponseWriter, r *http.Request) {
	type localeMeta struct {
		Code       string `json:"code"`
		Name       string `json:"name"`
		NativeName string `json:"native_name"`
	}
	locales := []localeMeta{}
	entries, err := os.ReadDir(filepath.Join(s.rootDir, "locales"))
	if err == nil {
		for _, e := range entries {
			if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
				continue
			}
			raw, err := os.ReadFile(filepath.Join(s.rootDir, "locales", e.Name()))
			if err != nil {
				continue
			}
			var doc struct {
				Meta localeMeta `json:"_meta"`
			}
			if json.Unmarshal(raw, &doc) == nil {
				code := doc.Meta.Code
				if code == "" {
					code = strings.TrimSuffix(e.Name(), ".json")
				}
				name := doc.Meta.NativeName
				if name == "" {
					name = strings.ToUpper(code)
				}
				locales = append(locales, localeMeta{Code: code, Name: doc.Meta.Name, NativeName: name})
			}
		}
	}
	writeOK(w, locales)
}

func (s *Server) handleGetLocale(w http.ResponseWriter, r *http.Request) {
	code := strings.TrimPrefix(r.URL.Path, "/api/locales/")
	code = filepath.Base(strings.TrimSuffix(code, ".json"))
	raw, err := os.ReadFile(filepath.Join(s.rootDir, "locales", code+".json"))
	if err != nil {
		writeErr(w, http.StatusNotFound, "locale not found")
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(raw)
}

func (s *Server) handleBoards(w http.ResponseWriter, r *http.Request) {
	writeOK(w, s.registry.List())
}

func (s *Server) handleBoardsRescan(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	if err := s.registry.Rescan(); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeOK(w, s.registry.List())
}

func (s *Server) handleBoardSubroute(w http.ResponseWriter, r *http.Request) {
	rest := strings.TrimPrefix(r.URL.Path, "/api/boards/")
	parts := strings.Split(strings.Trim(rest, "/"), "/")
	if len(parts) == 2 && parts[1] == "dossier" {
		lang := r.URL.Query().Get("lang")
		md := s.registry.ReadDossier(parts[0], lang)
		writeOK(w, map[string]string{"markdown": md})
		return
	}
	writeErr(w, http.StatusNotFound, "not found")
}

func (s *Server) handleAnalyzeSketch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	var req struct {
		Code string `json:"code"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	writeOK(w, s.registry.AnalyzeSketch(req.Code))
}

func (s *Server) handlePorts(w http.ResponseWriter, r *http.Request) {
	ports, err := s.cliMgr.ListPorts(r.Context())
	if err != nil {
		writeOK(w, []cli.SerialPort{})
		return
	}
	writeOK(w, ports)
}

func (s *Server) handleFlash(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	var req cli.FlashRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if strings.TrimSpace(req.Code) == "" || req.BoardID == "" || req.Port == "" {
		writeErr(w, http.StatusBadRequest, "code, board_id, and port are required")
		return
	}
	board, ok := s.registry.Get(req.BoardID)
	if !ok {
		writeErr(w, http.StatusNotFound, "board not found: "+req.BoardID)
		return
	}

	// Always release Serial Monitor before USB flashing so we never block our own port
	s.monitor.Disconnect()
	s.broadcastRaw(map[string]any{"type": "serial_status", "connected": false})

	go func() {
		_ = s.cliMgr.CompileAndUpload(context.Background(), req, board, s.broadcast)
	}()
	writeOK(w, map[string]bool{"started": true})
}

func (s *Server) handleCancel(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	writeOK(w, map[string]bool{"cancelled": s.cliMgr.CancelCurrent()})
}

func (s *Server) handlePackages(w http.ResponseWriter, r *http.Request) {
	cores, totalMB, cacheMB := s.cliMgr.ListCoresStatus(r.Context())
	writeOK(w, map[string]any{
		"cores":    cores,
		"total_mb": totalMB,
		"cache_mb": cacheMB,
	})
}

func (s *Server) handleCoreInstall(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	var req struct {
		ID      string `json:"id"`
		Version string `json:"version"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.ID == "" {
		writeErr(w, http.StatusBadRequest, "core id required")
		return
	}
	go func() {
		_ = s.cliMgr.InstallCore(context.Background(), req.ID, req.Version, s.broadcast)
	}()
	writeOK(w, map[string]bool{"started": true})
}

func (s *Server) handleCoreUninstall(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	var req struct {
		ID string `json:"id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.ID == "" {
		writeErr(w, http.StatusBadRequest, "core id required")
		return
	}
	go func() {
		_ = s.cliMgr.UninstallCore(context.Background(), req.ID, s.broadcast)
	}()
	writeOK(w, map[string]bool{"started": true})
}

func (s *Server) handleClearCache(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	if err := s.cliMgr.ClearCache(); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeOK(w, map[string]bool{"cleared": true})
}

func (s *Server) handleLibraries(w http.ResponseWriter, r *http.Request) {
	cat := s.cliMgr.LoadCatalog()
	writeOK(w, map[string]any{
		"installed": s.cliMgr.ListLibraries(r.Context()),
		"catalog":   cat.Libraries,
	})
}

func (s *Server) handleLibrarySearch(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query().Get("q")
	writeOK(w, s.cliMgr.SearchLibraries(r.Context(), q))
}

func (s *Server) handleLibraryInstall(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	var req struct {
		Spec string `json:"spec"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Spec == "" {
		writeErr(w, http.StatusBadRequest, "spec required")
		return
	}
	go func() {
		_ = s.cliMgr.InstallLibrary(context.Background(), req.Spec, s.broadcast)
	}()
	writeOK(w, map[string]bool{"started": true})
}

func (s *Server) handleLibraryUninstall(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	var req struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Name == "" {
		writeErr(w, http.StatusBadRequest, "name required")
		return
	}
	go func() {
		_ = s.cliMgr.UninstallLibrary(context.Background(), req.Name, s.broadcast)
	}()
	writeOK(w, map[string]bool{"started": true})
}

func (s *Server) handleLibraryImportZip(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	if err := r.ParseMultipartForm(32 << 20); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid multipart upload")
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		writeErr(w, http.StatusBadRequest, "file field required")
		return
	}
	defer file.Close()

	tmpZip := filepath.Join(os.TempDir(), filepath.Base(header.Filename))
	out, err := os.Create(tmpZip)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	_, _ = io.Copy(out, file)
	_ = out.Close()

	go func() {
		defer os.Remove(tmpZip)
		_ = s.cliMgr.InstallZipLibrary(context.Background(), tmpZip, s.broadcast)
	}()
	writeOK(w, map[string]bool{"started": true})
}

func (s *Server) handleDrivers(w http.ResponseWriter, r *http.Request) {
	driversDir := filepath.Join(s.rootDir, "drivers")
	raw, err := os.ReadFile(filepath.Join(driversDir, "drivers.json"))
	if err != nil {
		writeOK(w, map[string]any{"drivers": []any{}, "os": runtime.GOOS})
		return
	}
	var doc struct {
		Drivers []struct {
			ID             string   `json:"id"`
			Name           string   `json:"name"`
			Chips          []string `json:"chips"`
			VidPids        []string `json:"vid_pids"`
			OS             string   `json:"os"`
			LocalInstaller string   `json:"local_installer"`
			MirrorURL      string   `json:"mirror_url,omitempty"`
			SHA256         string   `json:"sha256,omitempty"`
			DownloadURL    string   `json:"download_url"`
			NotesEN        string   `json:"notes_en"`
			NotesBG        string   `json:"notes_bg"`
			LocalAvailable bool     `json:"local_available"`
		} `json:"drivers"`
		LinuxHelp map[string]string `json:"linux_help"`
	}
	_ = json.Unmarshal(raw, &doc)
	for i := range doc.Drivers {
		if doc.Drivers[i].LocalInstaller != "" {
			p := filepath.Join(driversDir, filepath.Base(doc.Drivers[i].LocalInstaller))
			if info, err := os.Stat(p); err == nil && !info.IsDir() {
				doc.Drivers[i].LocalAvailable = true
			}
		}
	}
	if doc.Drivers == nil {
		writeOK(w, map[string]any{
			"os":         runtime.GOOS,
			"drivers":    []any{},
			"linux_help": doc.LinuxHelp,
		})
		return
	}
	writeOK(w, map[string]any{
		"os":         runtime.GOOS,
		"drivers":    doc.Drivers,
		"linux_help": doc.LinuxHelp,
	})
}

func (s *Server) handleDriverLaunch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	var req struct {
		Filename string `json:"filename"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Filename == "" {
		writeErr(w, http.StatusBadRequest, "filename required")
		return
	}
	safeName := filepath.Base(req.Filename)
	fullPath := filepath.Join(s.rootDir, "drivers", safeName)
	if info, err := os.Stat(fullPath); err != nil || info.IsDir() {
		writeErr(w, http.StatusNotFound, "local driver installer not found")
		return
	}
	if runtime.GOOS == "windows" {
		_ = exec.Command("cmd", "/c", "start", "", fullPath).Start()
	}
	writeOK(w, map[string]bool{"launched": true})
}

func (s *Server) handleOpenDriversFolder(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	dir, err := filepath.Abs(filepath.Join(s.rootDir, "drivers"))
	if err != nil {
		dir = filepath.Join(s.rootDir, "drivers")
	}
	_ = os.MkdirAll(dir, 0o755)
	if runtime.GOOS == "windows" {
		_ = exec.Command("cmd", "/c", "start", "", dir).Start()
	} else {
		_ = exec.Command("xdg-open", dir).Start()
	}
	writeOK(w, map[string]any{"opened": true, "path": dir})
}

func (s *Server) broadcastRaw(payload any) {
	data, err := json.Marshal(payload)
	if err != nil {
		return
	}
	s.wsMu.Lock()
	defer s.wsMu.Unlock()
	for c := range s.wsConns {
		if err := c.WriteMessage(websocket.TextMessage, data); err != nil {
			_ = c.Close()
			delete(s.wsConns, c)
		}
	}
}

func (s *Server) handleCommandPresets(w http.ResponseWriter, r *http.Request) {
	raw, err := os.ReadFile(filepath.Join(s.rootDir, "presets", "commands.json"))
	if err != nil {
		writeOK(w, []any{})
		return
	}
	var doc struct {
		Commands []any `json:"commands"`
	}
	if json.Unmarshal(raw, &doc) != nil || doc.Commands == nil {
		writeOK(w, []any{})
		return
	}
	writeOK(w, doc.Commands)
}

func (s *Server) handleSerialStatus(w http.ResponseWriter, r *http.Request) {
	writeOK(w, s.monitor.Status())
}

func (s *Server) handleSerialConnect(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	var req struct {
		Port string `json:"port"`
		Baud int    `json:"baud"`
		DTR  bool   `json:"dtr"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Port == "" {
		writeErr(w, http.StatusBadRequest, "port required")
		return
	}
	err := s.monitor.Connect(req.Port, req.Baud, req.DTR,
		func(line string) {
			s.broadcastRaw(map[string]any{"type": "serial_rx", "message": line})
		},
		func(reason string) {
			s.broadcastRaw(map[string]any{"type": "serial_status", "connected": false, "message": reason})
		},
	)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	st := s.monitor.Status()
	s.broadcastRaw(map[string]any{"type": "serial_status", "connected": true, "port": st.Port, "baud": st.Baud})
	writeOK(w, st)
}

func (s *Server) handleSerialDisconnect(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	s.monitor.Disconnect()
	s.broadcastRaw(map[string]any{"type": "serial_status", "connected": false})
	writeOK(w, s.monitor.Status())
}

func (s *Server) handleSerialSend(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	var req struct {
		Line string `json:"line"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || strings.TrimSpace(req.Line) == "" {
		writeErr(w, http.StatusBadRequest, "line required")
		return
	}
	if err := s.monitor.Send(req.Line); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	s.broadcastRaw(map[string]any{"type": "serial_tx", "message": req.Line})
	writeOK(w, map[string]bool{"sent": true})
}

func (s *Server) handleOTADiscover(w http.ResponseWriter, r *http.Request) {
	list, err := ota.DiscoverLAN(r.Context(), 8888, 0)
	if err != nil {
		writeOK(w, []ota.DiscoveredController{})
		return
	}
	writeOK(w, list)
}

func (s *Server) handleOTAFlash(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	var req cli.OTARequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if strings.TrimSpace(req.Code) == "" || req.BoardID == "" || strings.TrimSpace(req.TargetIP) == "" {
		writeErr(w, http.StatusBadRequest, "code, board_id, and target_ip are required")
		return
	}
	if req.UDPPort <= 0 {
		req.UDPPort = 8888
	}
	board, ok := s.registry.Get(req.BoardID)
	if !ok {
		writeErr(w, http.StatusNotFound, "board not found: "+req.BoardID)
		return
	}
	go func() {
		_ = s.cliMgr.CompileAndOTA(context.Background(), req, board, s.broadcast)
	}()
	writeOK(w, map[string]bool{"started": true})
}

func (s *Server) handleOTAFirewallStatus(w http.ResponseWriter, r *http.Request) {
	if runtime.GOOS != "windows" {
		writeOK(w, map[string]any{"allowed": true, "os": runtime.GOOS})
		return
	}
	allowOK := exec.Command("netsh", "advfirewall", "firewall", "show", "rule", "name=CeresFlows Flasher OTA").Run() == nil
	hasBlock := false
	if out, err := exec.Command("netsh", "advfirewall", "firewall", "show", "rule", "name=ceresflows-flasher").Output(); err == nil {
		if strings.Contains(strings.ToLower(string(out)), "block") {
			hasBlock = true
		}
	}
	writeOK(w, map[string]any{"allowed": allowOK && !hasBlock, "os": runtime.GOOS})
}

func (s *Server) handleOTAAllowFirewall(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	if runtime.GOOS != "windows" {
		writeOK(w, map[string]any{"ok": true, "message": "Only needed on Windows"})
		return
	}
	exePath, err := os.Executable()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if resolved, err := filepath.EvalSymlinks(exePath); err == nil {
		exePath = resolved
	}
	// Remove ANY stale/auto-created Windows Block rules for this exe (Block always overrides Allow in Windows Firewall!), then add clean Allow rule.
	ruleArgs := `netsh advfirewall firewall delete rule name=all program="` + exePath + `" >nul 2>&1 & netsh advfirewall firewall delete rule name="CeresFlows Flasher OTA" >nul 2>&1 & netsh advfirewall firewall add rule name="CeresFlows Flasher OTA" dir=in action=allow program="` + exePath + `" enable=yes profile=any`
	psCmd := `Start-Process cmd.exe -Verb RunAs -Wait -ArgumentList '/c','` + strings.ReplaceAll(ruleArgs, "'", "''") + `'`
	cmd := exec.Command("powershell", "-NoProfile", "-Command", psCmd)
	if out, err := cmd.CombinedOutput(); err != nil {
		writeErr(w, http.StatusBadRequest, "Firewall elevation cancelled or failed: "+strings.TrimSpace(string(out)))
		return
	}
	writeOK(w, map[string]any{"ok": true, "program": exePath})
}

func (s *Server) handleNetworkInterfaces(w http.ResponseWriter, r *http.Request) {
	writeOK(w, ota.ListNetworkInterfaces())
}

func (s *Server) handleNetworkScan(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	var req struct {
		StartPort     int    `json:"start_port"`
		EndPort       int    `json:"end_port"`
		BroadcastAddr string `json:"broadcast_addr"`
		DirectIP      string `json:"direct_ip"`
		TimeoutMs     int    `json:"timeout_ms"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	timeout := time.Duration(req.TimeoutMs) * time.Millisecond
	if timeout <= 0 {
		timeout = 2500 * time.Millisecond
	}
	list, err := ota.ScanLAN(r.Context(), ota.ScanOptions{
		StartPort:     req.StartPort,
		EndPort:       req.EndPort,
		BroadcastAddr: req.BroadcastAddr,
		DirectIP:      req.DirectIP,
		Timeout:       timeout,
	})
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeOK(w, list)
}

func (s *Server) handleNetworkCommand(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	var req struct {
		IP        string `json:"ip"`
		Port      int    `json:"port"`
		Payload   string `json:"payload"`
		TimeoutMs int    `json:"timeout_ms"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || strings.TrimSpace(req.IP) == "" || strings.TrimSpace(req.Payload) == "" {
		writeErr(w, http.StatusBadRequest, "ip and payload are required")
		return
	}
	timeout := time.Duration(req.TimeoutMs) * time.Millisecond
	if timeout <= 0 {
		timeout = 3 * time.Second
	}
	res, err := ota.SendUDPCommand(r.Context(), req.IP, req.Port, req.Payload, timeout)
	if err != nil {
		writeErr(w, http.StatusBadGateway, err.Error())
		return
	}
	writeOK(w, res)
}

func (s *Server) handleShutdown(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	s.monitor.Disconnect()
	writeOK(w, map[string]bool{"stopping": true})
	if s.onExit != nil {
		go s.onExit()
	}
}

func (s *Server) handleSPA(w http.ResponseWriter, r *http.Request) {
	if s.webFS == nil {
		http.Error(w, "UI not built yet. Run web build.", http.StatusServiceUnavailable)
		return
	}
	cleanPath := strings.TrimPrefix(filepath.ToSlash(filepath.Clean(r.URL.Path)), "/")
	if cleanPath == "" || cleanPath == "." {
		cleanPath = "index.html"
	}
	if f, err := s.webFS.Open(cleanPath); err == nil {
		_ = f.Close()
		http.FileServer(http.FS(s.webFS)).ServeHTTP(w, r)
		return
	}
	// Fallback to index.html for SPA routes
	data, err := fs.ReadFile(s.webFS, "index.html")
	if err != nil {
		http.Error(w, "index.html not found in embedded UI", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, _ = w.Write(data)
}

func writeOK(w http.ResponseWriter, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"success": true,
		"data":    data,
	})
}

func writeErr(w http.ResponseWriter, status int, msg string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"success": false,
		"error":   msg,
	})
}
