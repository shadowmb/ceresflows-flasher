package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"syscall"
	"time"

	"github.com/shadowmb/ceresflows-flasher/cmd/flasher/webdist"
	"github.com/shadowmb/ceresflows-flasher/internal/api"
	"github.com/shadowmb/ceresflows-flasher/internal/boards"
	"github.com/shadowmb/ceresflows-flasher/internal/cli"
)

func main() {
	portFlag := flag.Int("port", 0, "Local HTTP port (0 = pick free port automatically)")
	noBrowser := flag.Bool("no-browser", false, "Do not open the browser automatically")
	rootFlag := flag.String("root", "", "Base directory for boards/, libraries/, drivers/, locales/, arduino-data/ (default: executable dir or cwd)")
	flag.Parse()

	rootDir := resolveRootDir(*rootFlag)
	log.Printf("CeresFlows Firmware Flasher starting (root: %s)", rootDir)

	reg, err := boards.NewRegistry(filepath.Join(rootDir, "boards"))
	if err != nil {
		log.Printf("Warning: scanning boards/: %v", err)
	}
	log.Printf("Loaded %d controller dossiers from boards/", len(reg.List()))

	cliMgr := cli.NewManager(rootDir)
	if ok, p := cliMgr.CLIAvailable(); ok {
		log.Printf("Using arduino-cli: %s", p)
	} else {
		log.Printf("Warning: arduino-cli not found in bin/ or PATH")
	}

	addr := fmt.Sprintf("127.0.0.1:%d", *portFlag)
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		log.Fatalf("Failed to bind %s: %v", addr, err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	url := fmt.Sprintf("http://%s", ln.Addr().String())

	shutdownCh := make(chan struct{}, 1)
	triggerExit := func() {
		select {
		case shutdownCh <- struct{}{}:
		default:
		}
	}

	srv := api.NewServer(rootDir, reg, cliMgr, webdist.FS(), triggerExit)
	srv.SetPort(port)
	httpSrv := &http.Server{Handler: srv.Handler()}

	go func() {
		log.Printf("UI available at %s", url)
		if err := httpSrv.Serve(ln); err != nil && err != http.ErrServerClosed {
			log.Fatalf("HTTP server error: %v", err)
		}
	}()

	if !*noBrowser {
		openBrowser(url)
	}

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)

	select {
	case <-sigCh:
		log.Println("Received interrupt signal, shutting down...")
	case <-shutdownCh:
		log.Println("Shutdown requested from UI, exiting...")
		time.Sleep(250 * time.Millisecond)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_ = httpSrv.Shutdown(ctx)
}

func resolveRootDir(flagVal string) string {
	if flagVal != "" {
		if abs, err := filepath.Abs(flagVal); err == nil {
			return abs
		}
		return flagVal
	}
	// Prefer executable directory if it contains boards/ (portable release mode)
	if exe, err := os.Executable(); err == nil {
		exeDir := filepath.Dir(exe)
		if info, err := os.Stat(filepath.Join(exeDir, "boards")); err == nil && info.IsDir() {
			return exeDir
		}
	}
	// Fallback to working directory (dev mode: go run ./cmd/flasher)
	if cwd, err := os.Getwd(); err == nil {
		return cwd
	}
	return "."
}

func openBrowser(url string) {
	switch runtime.GOOS {
	case "windows":
		_ = exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
	case "darwin":
		_ = exec.Command("open", url).Start()
	default:
		_ = exec.Command("xdg-open", url).Start()
	}
}
