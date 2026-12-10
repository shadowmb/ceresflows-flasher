package ota

import (
	"context"
	"encoding/json"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestPushOTAServesBinaryOnUDPTrigger(t *testing.T) {
	// Create a fake firmware .bin
	tmpBin := filepath.Join(t.TempDir(), "test.ino.bin")
	content := strings.Repeat("CERESFLOWS_OTA_TEST_BIN_", 512)
	if err := os.WriteFile(tmpBin, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}

	// Start a fake controller UDP listener on localhost
	udpLn, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.ParseIP("127.0.0.1"), Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer udpLn.Close()
	udpPort := udpLn.LocalAddr().(*net.UDPAddr).Port

	go func() {
		buf := make([]byte, 2048)
		n, remote, err := udpLn.ReadFromUDP(buf)
		if err != nil {
			return
		}
		var req struct {
			Params struct {
				URL string `json:"url"`
			} `json:"params"`
		}
		if json.Unmarshal(buf[:n], &req) != nil || req.Params.URL == "" {
			return
		}
		_, _ = udpLn.WriteToUDP([]byte(`{"ok":1,"msg":"OTA_STARTING","id":9001}`), remote)
		// Pull the binary just like ESP32 HTTPUpdate does
		resp, err := (&net.Dialer{Timeout: 2 * time.Second}).Dial("tcp", strings.TrimPrefix(strings.Split(req.Params.URL, "/ota/")[0], "http://"))
		if err != nil {
			return
		}
		defer resp.Close()
		path := "/ota/" + strings.Split(req.Params.URL, "/ota/")[1]
		_, _ = resp.Write([]byte("GET " + path + " HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"))
		sink := make([]byte, 4096)
		for {
			if _, rerr := resp.Read(sink); rerr != nil {
				break
			}
		}
	}()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var saw100 bool
	err = PushOTA(ctx, "127.0.0.1", udpPort, tmpBin, func(pct float64, _ string) {
		if pct >= 100 {
			saw100 = true
		}
	})
	if err != nil {
		t.Fatalf("PushOTA failed: %v", err)
	}
	if !saw100 {
		t.Errorf("expected 100%% progress callback")
	}
}

func TestScanLANDirectIPAndSendUDPCommand(t *testing.T) {
	udpLn, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.ParseIP("127.0.0.1"), Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer udpLn.Close()
	port := udpLn.LocalAddr().(*net.UDPAddr).Port

	go func() {
		buf := make([]byte, 2048)
		for {
			n, remote, err := udpLn.ReadFromUDP(buf)
			if err != nil {
				return
			}
			msg := string(buf[:n])
			if strings.Contains(msg, `"INFO"`) {
				reply := `{"ok":1,"id":2,"model":"FireBeetle 2 ESP32-E","firmware":"1.2.87","mac":"3C:8A:1F:B0:9C:CC","mode":"always_on","capabilities":["PING","INFO","STATUS","I2C_SCAN"],"features":["OTA"]}`
				_, _ = udpLn.WriteToUDP([]byte(reply), remote)
			} else if strings.Contains(msg, `"PING"`) {
				_, _ = udpLn.WriteToUDP([]byte(`{"ok":1,"id":1}`), remote)
			}
		}
	}()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	list, err := ScanLAN(ctx, ScanOptions{DirectIP: "127.0.0.1", StartPort: port, Timeout: 2 * time.Second})
	if err != nil {
		t.Fatalf("ScanLAN DirectIP failed: %v", err)
	}
	if len(list) != 1 {
		t.Fatalf("expected 1 controller, got %d", len(list))
	}
	if list[0].Model != "FireBeetle 2 ESP32-E" || !list[0].SupportsOTA || len(list[0].Commands) != 4 {
		t.Errorf("unexpected controller metadata: %+v", list[0])
	}

	res, err := SendUDPCommand(ctx, "127.0.0.1", port, `{"id":1,"cmd":"PING"}`, 2*time.Second)
	if err != nil {
		t.Fatalf("SendUDPCommand failed: %v", err)
	}
	if res.Parsed["ok"] != float64(1) {
		t.Errorf("expected ok=1, got %v", res.Parsed)
	}
}
