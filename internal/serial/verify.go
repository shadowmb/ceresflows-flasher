package serial

import (
	"bufio"
	"context"
	"encoding/json"
	"regexp"
	"strings"
	"time"

	bugserial "go.bug.st/serial"
)

// BootResult summarizes what the controller printed over Serial right after flashing.
type BootResult struct {
	Verified bool     `json:"verified"`
	Ready    bool     `json:"ready"`
	Model    string   `json:"model,omitempty"`
	Version  string   `json:"version,omitempty"`
	WiFiIP   string   `json:"wifi_ip,omitempty"`
	UDPPort  string   `json:"udp_port,omitempty"`
	Lines    []string `json:"lines,omitempty"`
	Error    string   `json:"error,omitempty"`
}

var (
	reWiFiIP  = regexp.MustCompile(`(?i)\[WiFi\].*(?:IP|Assigned IP):\s*([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+)`)
	reUDPPort = regexp.MustCompile(`(?i)\[UDP\]\s*Listening on:\s*(\d+)`)
	reJSON    = regexp.MustCompile(`\{[^{}]*"(?:msg|type)"\s*:\s*"READY"[^{}]*\}`)
)

// VerifyBoot waits briefly for the board to reboot, then listens on portName for duration
// and parses CeresFlows READY / WiFi IP / UDP lines.
func VerifyBoot(ctx context.Context, portName string, baud int, nativeUSB bool, duration time.Duration) BootResult {
	res := BootResult{}
	if baud <= 0 {
		baud = 115200
	}
	if duration <= 0 {
		duration = 6 * time.Second
	}

	// Give the controller time to reboot (native USB CDC re-enumerates slightly slower on Windows).
	bootDelay := 2 * time.Second
	if nativeUSB {
		bootDelay = 3 * time.Second
	}
	select {
	case <-ctx.Done():
		res.Error = "cancelled"
		return res
	case <-time.After(bootDelay):
	}

	port, err := bugserial.Open(portName, &bugserial.Mode{
		BaudRate: baud,
		DataBits: 8,
		Parity:   bugserial.NoParity,
		StopBits: bugserial.OneStopBit,
	})
	if err != nil {
		res.Error = err.Error()
		return res
	}
	defer port.Close()

	// For native USB / AVR / R4, assert DTR so CDC streams; for CP2102/CH340 ESP boards, keep DTR/RTS low to avoid resetting into bootloader.
	_ = port.SetDTR(nativeUSB)
	_ = port.SetRTS(false)
	_ = port.SetReadTimeout(400 * time.Millisecond)

	deadline := time.Now().Add(duration)
	reader := bufio.NewReader(port)

	for time.Now().Before(deadline) {
		if ctx.Err() != nil {
			break
		}
		line, err := reader.ReadString('\n')
		if len(line) > 0 {
			clean := strings.TrimSpace(line)
			if clean != "" {
				res.Lines = append(res.Lines, clean)
				parseLine(clean, &res)
			}
		}
		if err != nil {
			continue
		}
	}

	if res.Ready || res.WiFiIP != "" || res.UDPPort != "" || len(res.Lines) > 0 {
		res.Verified = true
	}
	return res
}

func parseLine(line string, res *BootResult) {
	if m := reJSON.FindString(line); m != "" {
		var payload struct {
			Model string `json:"model"`
			Ver   string `json:"ver"`
		}
		if err := json.Unmarshal([]byte(m), &payload); err == nil {
			res.Ready = true
			if payload.Model != "" {
				res.Model = payload.Model
			}
			if payload.Ver != "" {
				res.Version = payload.Ver
			}
		}
	}
	if m := reWiFiIP.FindStringSubmatch(line); len(m) == 2 {
		res.WiFiIP = m[1]
	}
	if m := reUDPPort.FindStringSubmatch(line); len(m) == 2 {
		res.UDPPort = m[1]
	}
}
