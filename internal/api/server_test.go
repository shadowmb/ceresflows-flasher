package api

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"time"

	"github.com/gorilla/websocket"
	"github.com/shadowmb/ceresflows-flasher/internal/boards"
	"github.com/shadowmb/ceresflows-flasher/internal/cli"
)

func newTestServer(t *testing.T) (*Server, *httptest.Server, *[]string, *atomic.Bool) {
	t.Helper()
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "boards"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(root, "drivers"), 0o755); err != nil {
		t.Fatal(err)
	}
	reg, err := boards.NewRegistry(filepath.Join(root, "boards"))
	if err != nil {
		t.Fatal(err)
	}
	cliMgr := cli.NewManager(root)
	webFS := fstest.MapFS{
		"index.html": &fstest.MapFile{Data: []byte("<html><body>ok</body></html>")},
	}
	var exitCalled atomic.Bool
	launched := &[]string{}

	srv := NewServer(root, reg, cliMgr, webFS, func() {
		exitCalled.Store(true)
	})
	srv.launchDriver = func(p string) error {
		*launched = append(*launched, p)
		return nil
	}

	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(ts.Close)
	srv.SetPort(ts.Listener.Addr().(*net.TCPAddr).Port)
	return srv, ts, launched, &exitCalled
}

func assertSecurityHeaders(t *testing.T, resp *http.Response) {
	t.Helper()
	if got := resp.Header.Get("Content-Security-Policy"); got != "frame-ancestors 'none'" {
		t.Fatalf("expected CSP frame-ancestors 'none', got %q", got)
	}
	for k := range resp.Header {
		if strings.HasPrefix(strings.ToLower(k), "access-control-") {
			t.Fatalf("unexpected CORS header %q", k)
		}
	}
}

func startLocalUDPListener(t *testing.T) (*net.UDPConn, int) {
	t.Helper()
	conn, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	return conn, conn.LocalAddr().(*net.UDPAddr).Port
}

func writeDriversJSON(t *testing.T, rootDir string, drivers []driverEntry) {
	t.Helper()
	dir := filepath.Join(rootDir, "drivers")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(driversCatalog{Drivers: drivers})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "drivers.json"), raw, 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestForeignOriginBlockedAndNoSideEffects(t *testing.T) {
	_, ts, launched, exitCalled := newTestServer(t)
	udpConn, udpPort := startLocalUDPListener(t)

	cmdBody := fmt.Sprintf(`{"ip":"127.0.0.1","port":%d,"payload":"{\"id\":1,\"cmd\":\"PING\"}"}`, udpPort)
	cases := []struct {
		path string
		body string
	}{
		{"/api/network/command", cmdBody},
		{"/api/flash", `{"code":"void setup(){}","board_id":"x","port":"COM1"}`},
		{"/api/ota/flash", `{"code":"void setup(){}","board_id":"x","target_ip":"127.0.0.1"}`},
		{"/api/drivers/download", `{"id":"ch340"}`},
		{"/api/shutdown", `{}`},
		{"/x/../api/shutdown", `{}`},
	}

	client := &http.Client{
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}

	for _, tc := range cases {
		t.Run(tc.path, func(t *testing.T) {
			req, err := http.NewRequest(http.MethodPost, ts.URL+tc.path, strings.NewReader(tc.body))
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Origin", "https://evil.example")
			req.Header.Set("Content-Type", "text/plain")
			resp, err := client.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			defer resp.Body.Close()
			assertSecurityHeaders(t, resp)
			if resp.StatusCode != http.StatusForbidden {
				t.Fatalf("expected 403 for %s, got %d", tc.path, resp.StatusCode)
			}
		})
	}

	// Ensure UDP listener received nothing
	_ = udpConn.SetReadDeadline(time.Now().Add(200 * time.Millisecond))
	buf := make([]byte, 256)
	if n, _, err := udpConn.ReadFromUDP(buf); err == nil && n > 0 {
		t.Fatalf("UDP listener unexpectedly received %q", string(buf[:n]))
	}
	if len(*launched) != 0 {
		t.Fatalf("driver launcher unexpectedly called: %v", *launched)
	}
	if exitCalled.Load() {
		t.Fatalf("onExit unexpectedly called")
	}
}

func TestInvalidOriginsAndHostsBlocked(t *testing.T) {
	srv, ts, _, _ := newTestServer(t)
	otherPort := srv.port + 1

	t.Run("missing origin on POST", func(t *testing.T) {
		req, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/shutdown", nil)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		assertSecurityHeaders(t, resp)
		if resp.StatusCode != http.StatusForbidden {
			t.Fatalf("expected 403, got %d", resp.StatusCode)
		}
	})

	t.Run("null origin on POST", func(t *testing.T) {
		req, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/shutdown", nil)
		req.Header.Set("Origin", "null")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		assertSecurityHeaders(t, resp)
		if resp.StatusCode != http.StatusForbidden {
			t.Fatalf("expected 403, got %d", resp.StatusCode)
		}
	})

	t.Run("localhost wrong port on POST", func(t *testing.T) {
		req, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/shutdown", nil)
		req.Header.Set("Origin", fmt.Sprintf("http://localhost:%d", otherPort))
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		assertSecurityHeaders(t, resp)
		if resp.StatusCode != http.StatusForbidden {
			t.Fatalf("expected 403, got %d", resp.StatusCode)
		}
	})

	t.Run("foreign host with matching origin blocked on page and API", func(t *testing.T) {
		for _, p := range []string{"/", "/api/status", "/api/shutdown"} {
			method := http.MethodGet
			if p == "/api/shutdown" {
				method = http.MethodPost
			}
			req, _ := http.NewRequest(method, ts.URL+p, nil)
			req.Host = fmt.Sprintf("attacker.example:%d", srv.port)
			req.Header.Set("Origin", "http://"+req.Host)
			resp, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			_ = resp.Body.Close()
			assertSecurityHeaders(t, resp)
			if resp.StatusCode != http.StatusForbidden {
				t.Fatalf("expected 403 for %s with foreign Host, got %d", p, resp.StatusCode)
			}
		}
	})

	t.Run("GET /api/ota/discover with Sec-Fetch-Site cross-site blocked", func(t *testing.T) {
		req, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/ota/discover", nil)
		req.Header.Set("Sec-Fetch-Site", "cross-site")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		assertSecurityHeaders(t, resp)
		if resp.StatusCode != http.StatusForbidden {
			t.Fatalf("expected 403, got %d", resp.StatusCode)
		}
	})

	t.Run("GET /api/status allowed with same-origin and none Sec-Fetch-Site", func(t *testing.T) {
		for _, sfs := range []string{"", "same-origin", "none"} {
			req, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/status", nil)
			if sfs != "" {
				req.Header.Set("Sec-Fetch-Site", sfs)
			}
			resp, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			_ = resp.Body.Close()
			assertSecurityHeaders(t, resp)
			if resp.StatusCode != http.StatusOK {
				t.Fatalf("expected 200 for Sec-Fetch-Site=%q, got %d", sfs, resp.StatusCode)
			}
		}
	})
}

func TestWebSocketOriginChecks(t *testing.T) {
	srv, ts, _, _ := newTestServer(t)
	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws"

	t.Run("foreign origin refused", func(t *testing.T) {
		h := http.Header{}
		h.Set("Origin", "https://evil.example")
		conn, resp, err := websocket.DefaultDialer.Dial(wsURL, h)
		if err == nil {
			_ = conn.Close()
			t.Fatal("expected WebSocket dial with foreign origin to fail")
		}
		if resp != nil {
			assertSecurityHeaders(t, resp)
			if resp.StatusCode != http.StatusForbidden {
				t.Fatalf("expected 403, got %d", resp.StatusCode)
			}
		}
	})

	t.Run("missing origin refused", func(t *testing.T) {
		conn, resp, err := websocket.DefaultDialer.Dial(wsURL, nil)
		if err == nil {
			_ = conn.Close()
			t.Fatal("expected WebSocket dial without origin to fail")
		}
		if resp != nil {
			assertSecurityHeaders(t, resp)
			if resp.StatusCode != http.StatusForbidden {
				t.Fatalf("expected 403, got %d", resp.StatusCode)
			}
		}
	})

	t.Run("correct 127.0.0.1 origin connects", func(t *testing.T) {
		h := http.Header{}
		h.Set("Origin", ts.URL)
		conn, resp, err := websocket.DefaultDialer.Dial(wsURL, h)
		if err != nil {
			t.Fatalf("expected WebSocket dial to succeed, got %v", err)
		}
		defer conn.Close()
		assertSecurityHeaders(t, resp)
	})

	t.Run("correct localhost origin connects", func(t *testing.T) {
		localhostWS := fmt.Sprintf("ws://localhost:%d/ws", srv.port)
		h := http.Header{}
		h.Set("Origin", fmt.Sprintf("http://localhost:%d", srv.port))
		conn, resp, err := websocket.DefaultDialer.Dial(localhostWS, h)
		if err != nil {
			t.Fatalf("expected localhost WebSocket dial to succeed, got %v", err)
		}
		defer conn.Close()
		assertSecurityHeaders(t, resp)
	})
}

func TestContentTypeAndBodyRules(t *testing.T) {
	srv, ts, _, exitCalled := newTestServer(t)
	udpConn, udpPort := startLocalUDPListener(t)

	t.Run("text/plain JSON rejected with 415", func(t *testing.T) {
		req, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/network/command", strings.NewReader(`{"ip":"127.0.0.1","port":8888,"payload":"PING"}`))
		req.Header.Set("Origin", ts.URL)
		req.Header.Set("Content-Type", "text/plain")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		assertSecurityHeaders(t, resp)
		if resp.StatusCode != http.StatusUnsupportedMediaType {
			t.Fatalf("expected 415, got %d", resp.StatusCode)
		}
	})

	t.Run("unknown body length (ContentLength -1) with text/plain rejected with 415", func(t *testing.T) {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, fmt.Sprintf("http://127.0.0.1:%d/api/network/command", srv.port), io.NopCloser(strings.NewReader(`{}`)))
		req.ContentLength = -1
		req.Header.Set("Origin", ts.URL)
		req.Header.Set("Content-Type", "text/plain")
		srv.Handler().ServeHTTP(rec, req)
		if rec.Code != http.StatusUnsupportedMediaType {
			t.Fatalf("expected 415 for ContentLength -1 with text/plain, got %d", rec.Code)
		}
	})

	t.Run("POST /api/shutdown without body allowed", func(t *testing.T) {
		req, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/shutdown", nil)
		req.Header.Set("Origin", ts.URL)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		assertSecurityHeaders(t, resp)
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("expected 200, got %d", resp.StatusCode)
		}
		time.Sleep(50 * time.Millisecond)
		if !exitCalled.Load() {
			t.Fatal("expected onExit to be called")
		}
	})

	t.Run("POST /api/libraries/import-zip keeps multipart/form-data", func(t *testing.T) {
		var buf bytes.Buffer
		mw := multipart.NewWriter(&buf)
		_ = mw.WriteField("note", "test")
		_ = mw.Close()

		req, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/libraries/import-zip", &buf)
		req.Header.Set("Origin", ts.URL)
		req.Header.Set("Content-Type", mw.FormDataContentType())
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if resp.StatusCode == http.StatusUnsupportedMediaType || resp.StatusCode == http.StatusForbidden {
			t.Fatalf("multipart import-zip should pass middleware, got %d", resp.StatusCode)
		}
	})

	t.Run("correct Origin and application/json delivers UDP command", func(t *testing.T) {
		go func() {
			buf := make([]byte, 1024)
			_ = udpConn.SetReadDeadline(time.Now().Add(2 * time.Second))
			n, addr, err := udpConn.ReadFromUDP(buf)
			if err != nil {
				return
			}
			if strings.Contains(string(buf[:n]), `"cmd":"PING"`) {
				_, _ = udpConn.WriteToUDP([]byte(`{"id":1,"ok":1}`), addr)
			}
		}()

		body := fmt.Sprintf(`{"ip":"127.0.0.1","port":%d,"payload":"{\"id\":1,\"cmd\":\"PING\"}","timeout_ms":1500}`, udpPort)
		req, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/network/command", strings.NewReader(body))
		req.Header.Set("Origin", ts.URL)
		req.Header.Set("Content-Type", "application/json; charset=utf-8")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		assertSecurityHeaders(t, resp)
		if resp.StatusCode != http.StatusOK {
			raw, _ := io.ReadAll(resp.Body)
			t.Fatalf("expected 200, got %d: %s", resp.StatusCode, string(raw))
		}
	})
}

func TestDriversValidationAndVerification(t *testing.T) {
	srv, ts, launched, _ := newTestServer(t)

	goodData := []byte("verified-driver-installer-bytes")
	goodSum := sha256.Sum256(goodData)
	goodHash := hex.EncodeToString(goodSum[:])
	wrongHash := strings.Repeat("0", 64)

	mirror := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write(goodData)
	}))
	defer mirror.Close()

	writeDriversJSON(t, srv.rootDir, []driverEntry{
		{
			ID:             "valid",
			LocalInstaller: "valid.exe",
			MirrorURL:      mirror.URL + "/valid.exe",
			SHA256:         goodHash,
		},
		{
			ID:             "missing_sha",
			LocalInstaller: "missing.exe",
			MirrorURL:      mirror.URL + "/missing.exe",
			SHA256:         "",
		},
		{
			ID:             "wrong_sha",
			LocalInstaller: "wrong.exe",
			MirrorURL:      mirror.URL + "/wrong.exe",
			SHA256:         wrongHash,
		},
	})

	postJSON := func(path, body string) *http.Response {
		t.Helper()
		req, _ := http.NewRequest(http.MethodPost, ts.URL+path, strings.NewReader(body))
		req.Header.Set("Origin", ts.URL)
		req.Header.Set("Content-Type", "application/json")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		return resp
	}

	assertNoFile := func(name string) {
		t.Helper()
		if _, err := os.Stat(filepath.Join(srv.rootDir, "drivers", name)); !os.IsNotExist(err) {
			t.Fatalf("expected %s not to exist", name)
		}
	}

	t.Run("download rejects unknown id", func(t *testing.T) {
		resp := postJSON("/api/drivers/download", `{"id":"unknown"}`)
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusNotFound {
			t.Fatalf("expected 404, got %d", resp.StatusCode)
		}
		if len(*launched) != 0 {
			t.Fatalf("unexpected launch: %v", *launched)
		}
	})

	t.Run("download rejects extra request fields", func(t *testing.T) {
		resp := postJSON("/api/drivers/download", fmt.Sprintf(`{"id":"valid","mirror_url":"%s","filename":"evil.exe","sha256":"","launch":true}`, mirror.URL))
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusBadRequest {
			t.Fatalf("expected 400, got %d", resp.StatusCode)
		}
		assertNoFile("evil.exe")
		assertNoFile("valid.exe")
		if len(*launched) != 0 {
			t.Fatalf("unexpected launch: %v", *launched)
		}
	})

	t.Run("download rejects missing sha256", func(t *testing.T) {
		resp := postJSON("/api/drivers/download", `{"id":"missing_sha"}`)
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusBadRequest {
			t.Fatalf("expected 400, got %d", resp.StatusCode)
		}
		assertNoFile("missing.exe")
		if len(*launched) != 0 {
			t.Fatalf("unexpected launch: %v", *launched)
		}
	})

	t.Run("download rejects wrong sha256", func(t *testing.T) {
		resp := postJSON("/api/drivers/download", `{"id":"wrong_sha"}`)
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusBadRequest {
			t.Fatalf("expected 400, got %d", resp.StatusCode)
		}
		assertNoFile("wrong.exe")
		if len(*launched) != 0 {
			t.Fatalf("unexpected launch: %v", *launched)
		}
	})

	t.Run("download with matching sha256 saves and launches exact file once", func(t *testing.T) {
		*launched = nil
		resp := postJSON("/api/drivers/download", `{"id":"valid"}`)
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			raw, _ := io.ReadAll(resp.Body)
			t.Fatalf("expected 200, got %d: %s", resp.StatusCode, string(raw))
		}
		expectedPath := filepath.Join(srv.rootDir, "drivers", "valid.exe")
		gotBytes, err := os.ReadFile(expectedPath)
		if err != nil {
			t.Fatalf("expected saved file at %s: %v", expectedPath, err)
		}
		if !bytes.Equal(gotBytes, goodData) {
			t.Fatalf("saved bytes mismatch")
		}
		if len(*launched) != 1 || (*launched)[0] != expectedPath {
			t.Fatalf("expected launch [%s] once, got %v", expectedPath, *launched)
		}
	})

	t.Run("launch rejects filename field", func(t *testing.T) {
		*launched = nil
		resp := postJSON("/api/drivers/launch", `{"filename":"valid.exe"}`)
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusBadRequest {
			t.Fatalf("expected 400, got %d", resp.StatusCode)
		}
		if len(*launched) != 0 {
			t.Fatalf("unexpected launch: %v", *launched)
		}
	})

	t.Run("launch rejects existing file with wrong sha256", func(t *testing.T) {
		*launched = nil
		tampered := filepath.Join(srv.rootDir, "drivers", "wrong.exe")
		if err := os.WriteFile(tampered, []byte("tampered"), 0o644); err != nil {
			t.Fatal(err)
		}
		resp := postJSON("/api/drivers/launch", `{"id":"wrong_sha"}`)
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusBadRequest {
			t.Fatalf("expected 400, got %d", resp.StatusCode)
		}
		if len(*launched) != 0 {
			t.Fatalf("unexpected launch: %v", *launched)
		}
	})

	t.Run("launch rejects existing file when sha256 missing in catalog", func(t *testing.T) {
		*launched = nil
		missing := filepath.Join(srv.rootDir, "drivers", "missing.exe")
		if err := os.WriteFile(missing, goodData, 0o644); err != nil {
			t.Fatal(err)
		}
		resp := postJSON("/api/drivers/launch", `{"id":"missing_sha"}`)
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusBadRequest {
			t.Fatalf("expected 400, got %d", resp.StatusCode)
		}
		if len(*launched) != 0 {
			t.Fatalf("unexpected launch: %v", *launched)
		}
	})

	t.Run("launch verifies and starts exact valid file once", func(t *testing.T) {
		*launched = nil
		expectedPath := filepath.Join(srv.rootDir, "drivers", "valid.exe")
		resp := postJSON("/api/drivers/launch", `{"id":"valid"}`)
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			raw, _ := io.ReadAll(resp.Body)
			t.Fatalf("expected 200, got %d: %s", resp.StatusCode, string(raw))
		}
		if len(*launched) != 1 || (*launched)[0] != expectedPath {
			t.Fatalf("expected launch [%s] once, got %v", expectedPath, *launched)
		}
	})
}

func TestZeroPortFailsClosed(t *testing.T) {
	srv := NewServer(t.TempDir(), nil, cli.NewManager(t.TempDir()), nil, nil)
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:8765/", nil)
	srv.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when port is unset, got %d", rec.Code)
	}
}
