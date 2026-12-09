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
	"strings"
	"sync"
	"time"
)

// DiscoveredController represents a CeresFlows WiFi controller found via UDP discovery.
type DiscoveredController struct {
	IP          string   `json:"ip"`
	Port        int      `json:"port"`
	Model       string   `json:"model"`
	Version     string   `json:"version"`
	MAC         string   `json:"mac,omitempty"`
	SupportsOTA bool     `json:"supports_ota"`
	Commands    []string `json:"commands,omitempty"`
}

// DiscoverLAN broadcasts HYDROPONICS_DISCOVERY on UDP port (default 8888) and collects replies.
func DiscoverLAN(ctx context.Context, udpPort int, timeout time.Duration) ([]DiscoveredController, error) {
	if udpPort <= 0 {
		udpPort = 8888
	}
	if timeout <= 0 {
		timeout = 2500 * time.Millisecond
	}

	conn, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4zero, Port: 0})
	if err != nil {
		return []DiscoveredController{}, err
	}
	defer conn.Close()

	// Send broadcast to 255.255.255.255 and subnet broadcast addresses
	targets := map[string]bool{"255.255.255.255": true}
	if ifaces, err := net.Interfaces(); err == nil {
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
				targets[bcast.String()] = true
			}
		}
	}

	payload := []byte("HYDROPONICS_DISCOVERY")
	for ipStr := range targets {
		dst := &net.UDPAddr{IP: net.ParseIP(ipStr), Port: udpPort}
		_, _ = conn.WriteToUDP(payload, dst)
	}

	found := map[string]DiscoveredController{}
	deadline := time.Now().Add(timeout)
	buf := make([]byte, 4096)

	for time.Now().Before(deadline) {
		if ctx.Err() != nil {
			break
		}
		_ = conn.SetReadDeadline(time.Now().Add(300 * time.Millisecond))
		n, remote, err := conn.ReadFromUDP(buf)
		if err != nil || n == 0 {
			continue
		}
		raw := strings.TrimSpace(string(buf[:n]))
		if !strings.HasPrefix(raw, "{") {
			continue
		}
		var doc struct {
			Model    string   `json:"model"`
			Ver      string   `json:"ver"`
			Version  string   `json:"version"`
			Firmware string   `json:"firmware"`
			MAC      string   `json:"mac"`
			Port     int      `json:"port"`
			Commands []string `json:"commands"`
			Caps     []string `json:"capabilities"`
			Features []string `json:"features"`
		}
		if err := json.Unmarshal([]byte(raw), &doc); err != nil {
			continue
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
			port = udpPort
		}
		cmds := doc.Commands
		if len(cmds) == 0 {
			cmds = doc.Caps
		}
		hasOTA := false
		for _, f := range doc.Features {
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
		// If neither features nor capabilities were listed, allow ESP32/ESP8266 OTA attempt
		if !hasOTA && len(cmds) == 0 && len(doc.Features) == 0 &&
			(strings.Contains(strings.ToUpper(doc.Model), "ESP32") || strings.Contains(strings.ToUpper(doc.Model), "ESP8266")) {
			hasOTA = true
		}

		ip := remote.IP.String()
		found[ip] = DiscoveredController{
			IP:          ip,
			Port:        port,
			Model:       doc.Model,
			Version:     ver,
			MAC:         doc.MAC,
			SupportsOTA: hasOTA,
			Commands:    cmds,
		}
	}

	list := make([]DiscoveredController, 0, len(found))
	for _, c := range found {
		list = append(list, c)
	}
	return list, nil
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
