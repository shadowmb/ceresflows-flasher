package boards

import (
	"path/filepath"
	"testing"
)

func TestRegistryLoadsAll11Boards(t *testing.T) {
	reg, err := NewRegistry(filepath.Join("..", "..", "boards"))
	if err != nil {
		t.Fatalf("NewRegistry failed: %v", err)
	}
	list := reg.List()
	if len(list) != 11 {
		t.Fatalf("expected 11 boards, got %d", len(list))
	}
	for _, b := range list {
		if b.FQBN == "" || b.Core == "" {
			t.Errorf("board %s missing FQBN or Core", b.ID)
		}
		if b.PhotoURL == "" {
			t.Errorf("board %s missing photo", b.ID)
		}
		if reg.ReadDossier(b.ID, "en") == "" || reg.ReadDossier(b.ID, "bg") == "" {
			t.Errorf("board %s missing EN or BG dossier", b.ID)
		}
	}
}

func TestBuildFQBN(t *testing.T) {
	s3 := Board{
		ID:            "esp32_s3_n16r8",
		FQBN:          "esp32:esp32:esp32s3:FlashSize=16M,PSRAM=opi,PartitionScheme=app3M_fat9M_16MB",
		USBCDCVidPids: []string{"303A:1001"},
		EraseFlashOpt: "EraseFlash=all",
	}

	// Native USB port -> appends CDCOnBoot=cdc with comma
	got := BuildFQBN(s3, "303a:1001", false)
	want := "esp32:esp32:esp32s3:FlashSize=16M,PSRAM=opi,PartitionScheme=app3M_fat9M_16MB,CDCOnBoot=cdc"
	if got != want {
		t.Errorf("S3 native USB:\ngot:  %s\nwant: %s", got, want)
	}

	// UART bridge port + EraseFlash -> no CDCOnBoot, appends EraseFlash=all
	got = BuildFQBN(s3, "1A86:55D3", true)
	want = "esp32:esp32:esp32s3:FlashSize=16M,PSRAM=opi,PartitionScheme=app3M_fat9M_16MB,EraseFlash=all"
	if got != want {
		t.Errorf("S3 UART + erase:\ngot:  %s\nwant: %s", got, want)
	}

	// Base 3-part FQBN (esp8266) + EraseFlash -> uses ':' separator
	esp8266 := Board{
		ID:            "esp8266_nodemcu",
		FQBN:          "esp8266:esp8266:nodemcuv2",
		EraseFlashOpt: "wipe=all",
	}
	got = BuildFQBN(esp8266, "10C4:EA60", true)
	want = "esp8266:esp8266:nodemcuv2:wipe=all"
	if got != want {
		t.Errorf("ESP8266 + erase:\ngot:  %s\nwant: %s", got, want)
	}
}

func TestAnalyzeSketch(t *testing.T) {
	reg, err := NewRegistry(filepath.Join("..", "..", "boards"))
	if err != nil {
		t.Fatalf("NewRegistry: %v", err)
	}

	sample := `//  Hydroponics v5.5 — FireBeetle 2 ESP32-C6 UNIFIED v2
#define TRANSPORT_WIFI_MQTT
#define SERIAL_BAUD 115200
#include <ArduinoJson.h>
`
	res := reg.AnalyzeSketch(sample)
	if res.DetectedBoardID != "firebeetle2_esp32_c6" {
		t.Errorf("expected firebeetle2_esp32_c6, got %q", res.DetectedBoardID)
	}
	if res.Transport != "WiFi MQTT" {
		t.Errorf("expected WiFi MQTT, got %q", res.Transport)
	}
	if res.BaudRate != 115200 {
		t.Errorf("expected 115200, got %d", res.BaudRate)
	}
}
