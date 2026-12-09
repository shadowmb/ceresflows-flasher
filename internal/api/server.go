package api

import (
	"context"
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

	"github.com/gorilla/websocket"
	"github.com/shadowmb/ceresflows-flasher/internal/boards"
	"github.com/shadowmb/ceresflows-flasher/internal/cli"
)

// Server wires all REST endpoints, WebSocket streaming, external asset folders, and embedded UI.
type Server struct {
	rootDir  string
	registry *boards.Registry
	cliMgr   *cli.Manager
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
	mux.HandleFunc("/api/status", s.handleStatus)
	mux.HandleFunc("/api/locales", s.handleListLocales)
	mux.HandleFunc("/api/locales/", s.handleGetLocale)

	mux.HandleFunc("/api/boards", s.handleBoards)
	mux.HandleFunc("/api/boards/rescan", s.handleBoardsRescan)
	mux.HandleFunc("/api/boards/", s.handleBoardSubroute)
	mux.HandleFunc("/api/sketch/analyze", s.handleAnalyzeSketch)

	mux.HandleFunc("/api/ports", s.handlePorts)
	mux.HandleFunc("/api/flash", s.handleFlash)
	mux.HandleFunc("/api/flash/cancel", s.handleCancel)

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
	cliOK, cliPath := s.cliMgr.CLIAvailable()
	writeOK(w, map[string]any{
		"branding":      branding,
		"os":            runtime.GOOS,
		"arch":          runtime.GOARCH,
		"cli_available": cliOK,
		"cli_path":      cliPath,
	})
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
	dir := filepath.Join(s.rootDir, "drivers")
	_ = os.MkdirAll(dir, 0o755)
	if runtime.GOOS == "windows" {
		_ = exec.Command("explorer", dir).Start()
	} else {
		_ = exec.Command("xdg-open", dir).Start()
	}
	writeOK(w, map[string]bool{"opened": true})
}

func (s *Server) handleShutdown(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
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
