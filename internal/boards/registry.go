package boards

import (
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
)

// Specs describes hardware capabilities for catalog filtering and board dossiers.
type Specs struct {
	FlashKB      int      `json:"flash_kb"`
	RAMKB        int      `json:"ram_kb"`
	PSRAMKB      int      `json:"psram_kb"`
	ClockMHz     int      `json:"clock_mhz"`
	LogicVoltage string   `json:"logic_voltage"`
	ADCBits      int      `json:"adc_bits"`
	Buses        []string `json:"buses"`
}

// ElectricalSpecs holds optional electrical ratings (mirrors CeresFlows controller templates).
type ElectricalSpecs struct {
	LogicVoltage     string `json:"logic_voltage,omitempty"`
	InputVoltage     string `json:"input_voltage,omitempty"`
	MaxCurrentPerPin string `json:"max_current_per_pin,omitempty"`
	AnalogResolution string `json:"analog_resolution,omitempty"`
	ADCMax           int    `json:"adc_max,omitempty"`
	ADCRange         string `json:"adc_range,omitempty"`
}

// BoardCommand describes a supported firmware command for the board dossier.
type BoardCommand struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Category string `json:"category,omitempty"`
}

// DefaultPins holds optional default I2C / UART (Modbus) GPIO pin numbers synced from CeresFlows templates.
type DefaultPins struct {
	I2CSDA    *int   `json:"i2c_sda,omitempty"`
	I2CSCL    *int   `json:"i2c_scl,omitempty"`
	UARTRX    *int   `json:"uart_rx,omitempty"`
	UARTTX    *int   `json:"uart_tx,omitempty"`
	UARTLabel string `json:"uart_label,omitempty"`
}

// Board represents a single controller loaded from boards/<id>/board.json.
type Board struct {
	ID              string           `json:"id"`
	Name            string           `json:"name"`
	Family          string           `json:"family"`
	Profile         string           `json:"profile,omitempty"`
	Chip            string           `json:"chip"`
	Architecture    string           `json:"architecture"`
	Core            string           `json:"core"`
	CoreVersion     string           `json:"core_version"`
	FQBN            string           `json:"fqbn"`
	FallbackFQBNs   []string         `json:"fallback_fqbns"`
	USBCDCVidPids   []string         `json:"usb_cdc_vid_pids"`
	EraseFlashOpt   string           `json:"erase_flash_opt"`
	BuildProperties []string         `json:"build_properties"`
	Libraries       []string         `json:"libraries"`
	DefaultBaud     int              `json:"default_baud"`
	SupportsOTA     bool             `json:"supports_ota"`
	VidPids         []string         `json:"vid_pids"`
	DetectPatterns  []string         `json:"detect_patterns"`
	Specs           Specs            `json:"specs"`
	DefaultPins     *DefaultPins     `json:"default_pins,omitempty"`
	PinCounts       map[string]int   `json:"pin_counts,omitempty"`
	Electrical      *ElectricalSpecs `json:"electrical_specs,omitempty"`
	Constraints     []string         `json:"constraints,omitempty"`
	Commands        []BoardCommand   `json:"commands,omitempty"`
	Features        []string         `json:"features,omitempty"`
	Tags            []string         `json:"tags"`
	NotesEN         string           `json:"notes_en"`
	NotesBG         string           `json:"notes_bg"`

	// Runtime-populated paths relative to /boards/<id>/
	PhotoURL  string `json:"photo_url,omitempty"`
	PinoutURL string `json:"pinout_url,omitempty"`
	DirPath   string `json:"-"`
}

// SketchAnalysis holds metadata inferred from an .ino source file.
type SketchAnalysis struct {
	DetectedBoardID   string `json:"detected_board_id,omitempty"`
	DetectedBoardName string `json:"detected_board_name,omitempty"`
	Transport         string `json:"transport,omitempty"`
	BaudRate          int    `json:"baud_rate,omitempty"`
	Lines             int    `json:"lines"`
}

// Registry loads and caches board folders dynamically from disk.
type Registry struct {
	rootDir string
	mu      sync.RWMutex
	boards  []Board
	byID    map[string]Board
}

// NewRegistry creates a registry rooted at the boards/ directory and scans it immediately.
func NewRegistry(rootDir string) (*Registry, error) {
	r := &Registry{
		rootDir: rootDir,
		byID:    make(map[string]Board),
	}
	if err := r.Rescan(); err != nil {
		return r, err
	}
	return r, nil
}

// Rescan reloads all board folders from disk without restarting the app.
func (r *Registry) Rescan() error {
	entries, err := os.ReadDir(r.rootDir)
	if err != nil {
		if os.IsNotExist(err) {
			r.mu.Lock()
			r.boards = nil
			r.byID = make(map[string]Board)
			r.mu.Unlock()
			return nil
		}
		return err
	}

	var loaded []Board
	byID := make(map[string]Board)

	for _, entry := range entries {
		if !entry.IsDir() || strings.HasPrefix(entry.Name(), ".") || strings.HasPrefix(entry.Name(), "_") {
			continue
		}
		dirPath := filepath.Join(r.rootDir, entry.Name())
		cfgPath := filepath.Join(dirPath, "board.json")
		raw, err := os.ReadFile(cfgPath)
		if err != nil {
			continue
		}
		var b Board
		if err := json.Unmarshal(raw, &b); err != nil {
			continue
		}
		if b.ID == "" {
			b.ID = entry.Name()
		}
		if b.DefaultBaud == 0 {
			b.DefaultBaud = 115200
		}
		b.DirPath = dirPath
		b.PhotoURL = findMediaURL(dirPath, b.ID, "photo")
		b.PinoutURL = findMediaURL(dirPath, b.ID, "pinout")

		loaded = append(loaded, b)
		byID[b.ID] = b
	}

	sort.Slice(loaded, func(i, j int) bool {
		if loaded[i].Family != loaded[j].Family {
			return loaded[i].Family < loaded[j].Family
		}
		return loaded[i].Name < loaded[j].Name
	})

	r.mu.Lock()
	r.boards = loaded
	r.byID = byID
	r.mu.Unlock()
	return nil
}

func findMediaURL(dirPath, boardID, prefix string) string {
	for _, ext := range []string{".png", ".jpg", ".jpeg", ".webp", ".svg"} {
		candidate := filepath.Join(dirPath, prefix+ext)
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			return "/boards-assets/" + boardID + "/" + prefix + ext
		}
	}
	return ""
}

// List returns a copy of all loaded boards.
func (r *Registry) List() []Board {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]Board, len(r.boards))
	copy(out, r.boards)
	return out
}

// Get returns a board by ID.
func (r *Registry) Get(id string) (Board, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	b, ok := r.byID[id]
	return b, ok
}

// ReadDossier loads dossier.<lang>.md with fallback to dossier.en.md or README.md.
func (r *Registry) ReadDossier(boardID, lang string) string {
	b, ok := r.Get(boardID)
	if !ok {
		return ""
	}
	lang = strings.ToLower(strings.TrimSpace(lang))
	candidates := []string{}
	if lang != "" {
		candidates = append(candidates, "dossier."+lang+".md")
	}
	candidates = append(candidates, "dossier.en.md", "dossier.bg.md", "README.md")
	for _, name := range candidates {
		data, err := os.ReadFile(filepath.Join(b.DirPath, name))
		if err == nil {
			return string(data)
		}
	}
	return ""
}

var (
	reSerialBaud = regexp.MustCompile(`(?m)^\s*#define\s+SERIAL_BAUD\s+(\d+)`)
	reTransport  = regexp.MustCompile(`(?m)^\s*#define\s+(TRANSPORT_WIFI_MQTT|TRANSPORT_WIFI_UDP|TRANSPORT_SERIAL)\b`)
)

// AnalyzeSketch inspects .ino source code to infer board, transport, and baud rate.
func (r *Registry) AnalyzeSketch(code string) SketchAnalysis {
	res := SketchAnalysis{
		Lines: len(strings.Split(strings.ReplaceAll(code, "\r\n", "\n"), "\n")),
	}

	// Inspect first ~120 lines (and full code for includes) for board patterns.
	lowerCode := strings.ToLower(code)
	boards := r.List()
	for _, b := range boards {
		for _, pat := range b.DetectPatterns {
			if pat != "" && strings.Contains(lowerCode, strings.ToLower(pat)) {
				res.DetectedBoardID = b.ID
				res.DetectedBoardName = b.Name
				res.BaudRate = b.DefaultBaud
				break
			}
		}
		if res.DetectedBoardID != "" {
			break
		}
	}

	if m := reSerialBaud.FindStringSubmatch(code); len(m) == 2 {
		if v, err := strconv.Atoi(m[1]); err == nil && v > 0 {
			res.BaudRate = v
		}
	}

	matches := reTransport.FindAllStringSubmatch(code, -1)
	hasMQTT, hasUDP, hasSerial := false, false, false
	for _, m := range matches {
		switch m[1] {
		case "TRANSPORT_WIFI_MQTT":
			hasMQTT = true
		case "TRANSPORT_WIFI_UDP":
			hasUDP = true
		case "TRANSPORT_SERIAL":
			hasSerial = true
		}
	}
	switch {
	case hasMQTT:
		res.Transport = "WiFi MQTT"
	case hasUDP:
		res.Transport = "WiFi UDP"
	case hasSerial:
		res.Transport = "Serial (USB)"
	}

	return res
}

// BuildFQBN constructs the final FQBN for a board given the selected port's VID:PID and EraseFlash flag.
func BuildFQBN(b Board, portVidPid string, eraseFlash bool) string {
	fqbn := strings.TrimSpace(b.FQBN)
	var extraOpts []string

	// Auto-enable CDCOnBoot=cdc for dual-USB boards (e.g. ESP32-S3) when plugged into native USB port.
	if portVidPid != "" && !strings.Contains(fqbn, "CDCOnBoot=") {
		normPort := strings.ToUpper(strings.TrimSpace(portVidPid))
		for _, vp := range b.USBCDCVidPids {
			if strings.EqualFold(normPort, strings.TrimSpace(vp)) {
				extraOpts = append(extraOpts, "CDCOnBoot=cdc")
				break
			}
		}
	}

	if eraseFlash && b.EraseFlashOpt != "" && !strings.Contains(fqbn, b.EraseFlashOpt) {
		extraOpts = append(extraOpts, b.EraseFlashOpt)
	}

	if len(extraOpts) == 0 {
		return fqbn
	}

	sep := ":"
	if strings.Count(fqbn, ":") >= 3 {
		sep = ","
	}
	return fqbn + sep + strings.Join(extraOpts, ",")
}
