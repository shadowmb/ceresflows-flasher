package serial

import (
	"bufio"
	"fmt"
	"strings"
	"sync"
	"time"

	bugserial "go.bug.st/serial"
)

// MonitorStatus describes the current state of the interactive Serial Monitor.
type MonitorStatus struct {
	Connected bool   `json:"connected"`
	Port      string `json:"port,omitempty"`
	Baud      int    `json:"baud,omitempty"`
}

// Monitor manages a single live serial port session streamed over WebSocket.
type Monitor struct {
	mu      sync.Mutex
	port    bugserial.Port
	portStr string
	baud    int
	stopCh  chan struct{}
}

// NewMonitor creates an idle Serial Monitor.
func NewMonitor() *Monitor {
	return &Monitor{}
}

// Status returns whether the monitor is currently connected.
func (m *Monitor) Status() MonitorStatus {
	m.mu.Lock()
	defer m.mu.Unlock()
	return MonitorStatus{
		Connected: m.port != nil,
		Port:      m.portStr,
		Baud:      m.baud,
	}
}

// Connect opens portName at baud and streams incoming lines to onLine until Disconnect is called.
func (m *Monitor) Connect(portName string, baud int, dtr bool, onLine func(string), onClosed func(string)) error {
	m.Disconnect()

	if baud <= 0 {
		baud = 115200
	}
	p, err := bugserial.Open(portName, &bugserial.Mode{
		BaudRate: baud,
		DataBits: 8,
		Parity:   bugserial.NoParity,
		StopBits: bugserial.OneStopBit,
	})
	if err != nil {
		return err
	}
	_ = p.SetDTR(dtr)
	_ = p.SetRTS(false)
	_ = p.SetReadTimeout(250 * time.Millisecond)

	stopCh := make(chan struct{})
	m.mu.Lock()
	m.port = p
	m.portStr = portName
	m.baud = baud
	m.stopCh = stopCh
	m.mu.Unlock()

	go func() {
		reader := bufio.NewReader(p)
		for {
			select {
			case <-stopCh:
				return
			default:
			}
			line, err := reader.ReadString('\n')
			if len(line) > 0 {
				clean := strings.TrimRight(line, "\r\n")
				if clean != "" && onLine != nil {
					onLine(clean)
				}
			}
			if err != nil {
				// ReadTimeout returns empty err or timeout; check if stopCh closed
				select {
				case <-stopCh:
					return
				default:
				}
				if strings.Contains(strings.ToLower(err.Error()), "closed") ||
					strings.Contains(strings.ToLower(err.Error()), "not functioning") ||
					strings.Contains(strings.ToLower(err.Error()), "eof") {
					m.Disconnect()
					if onClosed != nil {
						onClosed(err.Error())
					}
					return
				}
			}
		}
	}()

	return nil
}

// Send writes a newline-terminated line to the open serial port.
func (m *Monitor) Send(line string) error {
	m.mu.Lock()
	p := m.port
	m.mu.Unlock()
	if p == nil {
		return fmt.Errorf("serial monitor is not connected")
	}
	payload := strings.TrimRight(line, "\r\n") + "\n"
	_, err := p.Write([]byte(payload))
	return err
}

// Disconnect closes the active serial port if open (safe to call repeatedly).
func (m *Monitor) Disconnect() {
	m.mu.Lock()
	p := m.port
	stopCh := m.stopCh
	m.port = nil
	m.portStr = ""
	m.baud = 0
	m.stopCh = nil
	m.mu.Unlock()

	if stopCh != nil {
		close(stopCh)
	}
	if p != nil {
		_ = p.Close()
	}
}
