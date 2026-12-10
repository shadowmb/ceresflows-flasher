package ota

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"sort"
	"strings"
	"sync"
	"time"
)

// NetworkInterface describes an active local IPv4 interface and its subnet broadcast address.
type NetworkInterface struct {
	Name      string `json:"name"`
	Address   string `json:"address"`
	Broadcast string `json:"broadcast"`
}

// ListNetworkInterfaces returns active non-loopback IPv4 interfaces with their subnet broadcast addresses.
func ListNetworkInterfaces() []NetworkInterface {
	out := []NetworkInterface{}
	ifaces, err := net.Interfaces()
	if err != nil {
		return out
	}
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, a := range addrs {
			ipNet, ok := a.(*net.IPNet)
			if !ok {
				continue
			}
			ip4 := ipNet.IP.To4()
			if ip4 == nil || len(ipNet.Mask) != 4 {
				continue
			}
			bcast := make(net.IP, 4)
			for i := 0; i < 4; i++ {
				bcast[i] = ip4[i] | ^ipNet.Mask[i]
			}
			out = append(out, NetworkInterface{
				Name:      iface.Name,
				Address:   ip4.String(),
				Broadcast: bcast.String(),
			})
		}
	}
	return out
}

// DiscoveredController represents a CeresFlows WiFi controller found via UDP discovery or direct INFO probe.
type DiscoveredController struct {
	IP          string   `json:"ip"`
	Port        int      `json:"port"`
	Model       string   `json:"model"`
	Version     string   `json:"version"`
	MAC         string   `json:"mac,omitempty"`
	Mode        string   `json:"mode,omitempty"`
	SupportsOTA bool     `json:"supports_ota"`
	Commands    []string `json:"commands"`
	Features    []string `json:"features"`
	RTTMs       int64    `json:"rtt_ms"`
}

// ScanOptions configures LAN UDP discovery or direct IP probing.
type ScanOptions struct {
	StartPort     int           `json:"start_port"`
	EndPort       int           `json:"end_port"`
	BroadcastAddr string        `json:"broadcast_addr"`
	DirectIP      string        `json:"direct_ip"`
	Timeout       time.Duration `json:"-"`
}

// UDPCommandResult holds the raw and parsed response from a single UDP JSON command.
type UDPCommandResult struct {
	Reply  string         `json:"reply"`
	RTTMs  int64          `json:"rtt_ms"`
	Parsed map[string]any `json:"parsed,omitempty"`
}

func parseControllerReply(raw string, ip string, defaultPort int, rttMs int64) (DiscoveredController, bool) {
	raw = strings.TrimSpace(raw)
	if !strings.HasPrefix(raw, "{") {
		return DiscoveredController{}, false
	}
	var doc struct {
		Model    string   `json:"model"`
		Ver      string   `json:"ver"`
		Version  string   `json:"version"`
		Firmware string   `json:"firmware"`
		MAC      string   `json:"mac"`
		Mode     string   `json:"mode"`
		Port     int      `json:"port"`
		Commands []string `json:"commands"`
		Caps     []string `json:"capabilities"`
		Features []string `json:"features"`
	}
	if err := json.Unmarshal([]byte(raw), &doc); err != nil {
		return DiscoveredController{}, false
	}
	if doc.Model == "" && doc.MAC == "" && len(doc.Caps) == 0 && len(doc.Commands) == 0 {
		return DiscoveredController{}, false
	}
	ver := doc.Firmware
	if ver == "" {
		ver = doc.Ver
	}
	if ver == "" {
		ver = doc.Version
	}
	port := doc.Port
	if port == 0 {
		port = defaultPort
	}
	cmds := doc.Commands
	if len(cmds) == 0 {
		cmds = doc.Caps
	}
	if cmds == nil {
		cmds = []string{}
	}
	feats := doc.Features
	if feats == nil {
		feats = []string{}
	}
	hasOTA := false
	for _, f := range feats {
		if strings.EqualFold(f, "OTA") || strings.EqualFold(f, "OTA_UPDATE") {
			hasOTA = true
			break
		}
	}
	if !hasOTA {
		for _, c := range cmds {
			if strings.EqualFold(c, "OTA_UPDATE") || strings.EqualFold(c, "OTA") {
				hasOTA = true
				break
			}
		}
	}
	if !hasOTA && len(cmds) == 0 && len(feats) == 0 &&
		(strings.Contains(strings.ToUpper(doc.Model), "ESP32") || strings.Contains(strings.ToUpper(doc.Model), "ESP8266")) {
		hasOTA = true
	}
	return DiscoveredController{
		IP:          ip,
		Port:        port,
		Model:       doc.Model,
		Version:     ver,
		MAC:         doc.MAC,
		Mode:        doc.Mode,
		SupportsOTA: hasOTA,
		Commands:    cmds,
		Features:    feats,
		RTTMs:       rttMs,
	}, true
}

func isLikelyVirtualBridge(ip string) bool {
	return strings.HasPrefix(ip, "172.17.") ||
		strings.HasPrefix(ip, "172.18.") ||
		strings.HasPrefix(ip, "172.19.") ||
		strings.HasPrefix(ip, "172.20.") ||
		strings.HasPrefix(ip, "172.21.") ||
		strings.HasPrefix(ip, "172.22.") ||
		strings.HasPrefix(ip, "172.23.") ||
		strings.HasPrefix(ip, "172.24.") ||
		strings.HasPrefix(ip, "172.25.") ||
		strings.HasPrefix(ip, "172.26.") ||
		strings.HasPrefix(ip, "172.27.") ||
		strings.HasPrefix(ip, "172.28.") ||
		strings.HasPrefix(ip, "172.29.") ||
		strings.HasPrefix(ip, "172.30.") ||
		strings.HasPrefix(ip, "172.31.")
}

func preferControllerIP(candIP string, candRTT int64, curIP string, curRTT int64) bool {
	candVirt := isLikelyVirtualBridge(candIP)
	curVirt := isLikelyVirtualBridge(curIP)
	if candVirt != curVirt {
		return !candVirt
	}
	return candRTT < curRTT
}

// DiscoverLAN broadcasts HYDROPONICS_DISCOVERY on a single UDP port (default 8888) and collects replies.
func DiscoverLAN(ctx context.Context, udpPort int, timeout time.Duration) ([]DiscoveredController, error) {
	if udpPort <= 0 {
		udpPort = 8888
	}
	return ScanLAN(ctx, ScanOptions{
		StartPort: udpPort,
		EndPort:   udpPort,
		Timeout:   timeout,
	})
}

// ScanLAN discovers CeresFlows controllers across a UDP port range and broadcast targets, or probes a DirectIP via INFO.
func ScanLAN(ctx context.Context, opts ScanOptions) ([]DiscoveredController, error) {
	if opts.StartPort <= 0 {
		opts.StartPort = 8888
	}
	if opts.EndPort < opts.StartPort {
		opts.EndPort = opts.StartPort
	}
	if opts.EndPort-opts.StartPort > 32 {
		opts.EndPort = opts.StartPort + 32
	}
	if opts.Timeout <= 0 {
		opts.Timeout = 2500 * time.Millisecond
	}

	// Direct IP probe mode (bypasses broadcast blocks across VLANs/routers)
	if ip := strings.TrimSpace(opts.DirectIP); ip != "" {
		res, err := SendUDPCommand(ctx, ip, opts.StartPort, `{"id":2,"cmd":"INFO"}`, opts.Timeout)
		if err != nil {
			return []DiscoveredController{}, err
		}
		ctrl, ok := parseControllerReply(res.Reply, ip, opts.StartPort, res.RTTMs)
		if !ok {
			return []DiscoveredController{}, fmt.Errorf("device at %s:%d replied with unexpected format", ip, opts.StartPort)
		}
		return []DiscoveredController{ctrl}, nil
	}

	conn, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4zero, Port: 0})
	if err != nil {
		return []DiscoveredController{}, err
	}
	defer conn.Close()

	targets := map[string]bool{}
	bcast := strings.TrimSpace(opts.BroadcastAddr)
	if bcast != "" && bcast != "255.255.255.255" {
		targets[bcast] = true
	} else {
		targets["255.255.255.255"] = true
		for _, iface := range ListNetworkInterfaces() {
			if iface.Broadcast != "" && iface.Broadcast != "0.0.0.0" {
				targets[iface.Broadcast] = true
			}
		}
	}

	payload := []byte("HYDROPONICS_DISCOVERY")
	start := time.Now()
	for ipStr := range targets {
		parsedIP := net.ParseIP(ipStr)
		if parsedIP == nil {
			continue
		}
		for p := opts.StartPort; p <= opts.EndPort; p++ {
			dst := &net.UDPAddr{IP: parsedIP, Port: p}
			_, _ = conn.WriteToUDP(payload, dst)
		}
	}

	found := map[string]DiscoveredController{}
	deadline := time.Now().Add(opts.Timeout)
	buf := make([]byte, 8192)

	for time.Now().Before(deadline) {
		if ctx.Err() != nil {
			break
		}
		_ = conn.SetReadDeadline(time.Now().Add(250 * time.Millisecond))
		n, remote, err := conn.ReadFromUDP(buf)
		if err != nil || n == 0 {
			continue
		}
		rtt := time.Since(start).Milliseconds()
		if rtt < 1 {
			rtt = 1
		}
		ctrl, ok := parseControllerReply(string(buf[:n]), remote.IP.String(), remote.Port, rtt)
		if !ok {
			continue
		}
		// Deduplicate by MAC when available (avoids duplicate entries from WSL/Docker/multi-NIC bridges),
		// preferring real LAN subnets (192.168.*, 10.*) and lower RTT.
		key := fmt.Sprintf("%s:%d", ctrl.IP, ctrl.Port)
		if ctrl.MAC != "" {
			key = "mac:" + strings.ToUpper(ctrl.MAC)
			if existing, exists := found[key]; exists {
				if !preferControllerIP(ctrl.IP, ctrl.RTTMs, existing.IP, existing.RTTMs) {
					continue
				}
			}
		}
		found[key] = ctrl
	}

	list := make([]DiscoveredController, 0, len(found))
	for _, c := range found {
		list = append(list, c)
	}
	sort.Slice(list, func(i, j int) bool {
		if list[i].IP != list[j].IP {
			return list[i].IP < list[j].IP
		}
		return list[i].Port < list[j].Port
	})
	return list, nil
}

// SendUDPCommand sends a single command payload to ip:port over UDP and waits for the JSON reply.
func SendUDPCommand(ctx context.Context, ip string, port int, payload string, timeout time.Duration) (UDPCommandResult, error) {
	if strings.TrimSpace(ip) == "" {
		return UDPCommandResult{}, fmt.Errorf("target IP is required")
	}
	if port <= 0 {
		port = 8888
	}
	if timeout <= 0 {
		timeout = 3 * time.Second
	}
	if strings.Contains(strings.ToUpper(payload), "I2C_SCAN") && timeout < 6*time.Second {
		timeout = 6 * time.Second
	}
	if strings.Contains(strings.ToUpper(payload), "MODBUS_SCAN") && timeout < 30*time.Second {
		timeout = 30 * time.Second
	}

	conn, err := net.DialTimeout("udp4", net.JoinHostPort(strings.TrimSpace(ip), fmt.Sprintf("%d", port)), 2*time.Second)
	if err != nil {
		return UDPCommandResult{}, fmt.Errorf("UDP connect failed: %w", err)
	}
	defer conn.Close()

	if dl, ok := ctx.Deadline(); ok && time.Until(dl) < timeout {
		_ = conn.SetDeadline(dl)
	} else {
		_ = conn.SetDeadline(time.Now().Add(timeout))
	}

	start := time.Now()
	if _, err := conn.Write([]byte(strings.TrimSpace(payload))); err != nil {
		return UDPCommandResult{}, fmt.Errorf("UDP send failed: %w", err)
	}

	buf := make([]byte, 8192)
	n, err := conn.Read(buf)
	if err != nil {
		return UDPCommandResult{}, fmt.Errorf("no UDP response from %s:%d (timeout %v)", ip, port, timeout)
	}
	rtt := time.Since(start).Milliseconds()
	if rtt < 1 {
		rtt = 1
	}
	reply := strings.TrimSpace(string(buf[:n]))
	var parsed map[string]any
	if strings.HasPrefix(reply, "{") {
		_ = json.Unmarshal([]byte(reply), &parsed)
	}
	return UDPCommandResult{
		Reply:  reply,
		RTTMs:  rtt,
		Parsed: parsed,
	}, nil
}

// LocalIPForTarget determines which local IPv4 address routes to targetIP.
func LocalIPForTarget(targetIP string) (string, error) {
	conn, err := net.Dial("udp4", net.JoinHostPort(targetIP, "8888"))
	if err != nil {
		return "", err
	}
	defer conn.Close()
	localAddr := conn.LocalAddr().(*net.UDPAddr)
	return localAddr.IP.String(), nil
}

// PushOTA hosts binPath on a temporary one-time-token LAN HTTP endpoint, sends UDP OTA_UPDATE
// to targetIP:udpPort, and streams real byte-transfer progress until the controller finishes pulling the firmware.
func PushOTA(ctx context.Context, targetIP string, udpPort int, binPath string, onProgress func(pct float64, msg string)) error {
	if udpPort <= 0 {
		udpPort = 8888
	}
	info, err := os.Stat(binPath)
	if err != nil {
		return fmt.Errorf("compiled binary not found: %w", err)
	}
	totalBytes := info.Size()
	if totalBytes <= 0 {
		return fmt.Errorf("compiled binary is empty")
	}

	localIP, err := LocalIPForTarget(targetIP)
	if err != nil {
		return fmt.Errorf("cannot determine local LAN IP for %s: %w", targetIP, err)
	}

	tokenBytes := make([]byte, 12)
	_, _ = rand.Read(tokenBytes)
	token := hex.EncodeToString(tokenBytes)
	urlPath := "/ota/" + token + ".bin"

	ln, err := net.Listen("tcp4", "0.0.0.0:0")
	if err != nil {
		return fmt.Errorf("failed to open temporary OTA HTTP listener: %w", err)
	}
	defer ln.Close()
	httpPort := ln.Addr().(*net.TCPAddr).Port
	otaURL := fmt.Sprintf("http://%s:%d%s", localIP, httpPort, urlPath)

	doneCh := make(chan error, 1)
	var once sync.Once
	finish := func(e error) {
		once.Do(func() { doneCh <- e })
	}

	mux := http.NewServeMux()
	mux.HandleFunc(urlPath, func(w http.ResponseWriter, r *http.Request) {
		f, ferr := os.Open(binPath)
		if ferr != nil {
			http.Error(w, "binary missing", http.StatusNotFound)
			finish(ferr)
			return
		}
		defer f.Close()

		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Length", fmt.Sprintf("%d", totalBytes))

		var sent int64
		buf := make([]byte, 16*1024)
		lastPct := -1
		for {
			n, rerr := f.Read(buf)
			if n > 0 {
				wn, werr := w.Write(buf[:n])
				sent += int64(wn)
				if fFlush, ok := w.(http.Flusher); ok {
					fFlush.Flush()
				}
				pct := int(float64(sent) * 100 / float64(totalBytes))
				if pct != lastPct {
					lastPct = pct
					if onProgress != nil {
						onProgress(float64(pct), fmt.Sprintf("Transferring firmware via OTA: %d%% (%d / %d KB)", pct, sent/1024, totalBytes/1024))
					}
				}
				if werr != nil {
					finish(fmt.Errorf("OTA HTTP transfer interrupted: %w", werr))
					return
				}
			}
			if rerr == io.EOF {
				finish(nil)
				return
			}
			if rerr != nil {
				finish(rerr)
				return
			}
		}
	})

	srv := &http.Server{Handler: mux}
	go func() { _ = srv.Serve(ln) }()
	defer func() {
		shutCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutCtx)
	}()

	if onProgress != nil {
		onProgress(0, fmt.Sprintf("Sending OTA_UPDATE command to %s:%d (URL: %s)...", targetIP, udpPort, otaURL))
	}

	// Send UDP OTA_UPDATE trigger
	udpConn, err := net.DialTimeout("udp4", net.JoinHostPort(targetIP, fmt.Sprintf("%d", udpPort)), 3*time.Second)
	if err != nil {
		return fmt.Errorf("failed to connect UDP to %s:%d: %w", targetIP, udpPort, err)
	}
	defer udpConn.Close()

	cmdPayload := fmt.Sprintf(`{"id":9001,"cmd":"OTA_UPDATE","params":{"url":"%s"}}`, otaURL)
	if _, err := udpConn.Write([]byte(cmdPayload)); err != nil {
		return fmt.Errorf("failed to send OTA_UPDATE packet: %w", err)
	}

	// Wait briefly for controller acknowledgement (OTA_STARTING or error),
	// and keep listening in the background in case the controller sends ERR_OTA_FAILED.
	_ = udpConn.SetReadDeadline(time.Now().Add(5 * time.Second))
	ackBuf := make([]byte, 1024)
	if n, err := udpConn.Read(ackBuf); err == nil && n > 0 {
		reply := strings.TrimSpace(string(ackBuf[:n]))
		if onProgress != nil {
			onProgress(2, "Controller reply: "+reply)
		}
		if strings.Contains(reply, `"ok":0`) {
			return fmt.Errorf("controller rejected OTA: %s", reply)
		}
	}

	// Listen for any subsequent UDP error reply (e.g. ERR_OTA_FAILED) while waiting for HTTP download
	go func() {
		_ = udpConn.SetReadDeadline(time.Now().Add(85 * time.Second))
		errBuf := make([]byte, 1024)
		if n, err := udpConn.Read(errBuf); err == nil && n > 0 {
			reply := strings.TrimSpace(string(errBuf[:n]))
			if strings.Contains(reply, `"ok":0`) {
				finish(fmt.Errorf("controller reported OTA failure: %s (check Windows Firewall / LAN reachability)", reply))
			}
		}
	}()

	// Wait for controller to download the .bin file (up to 90s)
	select {
	case <-ctx.Done():
		return fmt.Errorf("OTA cancelled")
	case err := <-doneCh:
		if err != nil {
			return err
		}
		if onProgress != nil {
			onProgress(100, "Firmware delivered to controller. Controller is flashing & rebooting...")
		}
		return nil
	case <-time.After(90 * time.Second):
		return fmt.Errorf("timed out waiting for controller (%s) to download %s — check Windows Firewall / LAN reachability", targetIP, otaURL)
	}
}
