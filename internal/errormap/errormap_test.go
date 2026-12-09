package errormap

import "testing"

func TestMapErrors(t *testing.T) {
	cases := []struct {
		name       string
		log        string
		wantCode   string
		wantHeader string
	}{
		{
			name:       "missing library header",
			log:        "sketch.ino:12:10: fatal error: Adafruit_ADS1X15.h: No such file or directory",
			wantCode:   "MISSING_HEADER",
			wantHeader: "Adafruit_ADS1X15.h",
		},
		{
			name:     "windows usb drop",
			log:      "PermissionError(13, 'A device attached to the system is not functioning.', None, 31)",
			wantCode: "USB_DISCONNECTED",
		},
		{
			name:     "port busy",
			log:      "cannot open port COM5: Access is denied.",
			wantCode: "PORT_BUSY",
		},
		{
			name:     "esp boot mode",
			log:      "A fatal error occurred: Failed to connect to ESP32: Wrong boot mode detected",
			wantCode: "ESP_BOOT_MODE",
		},
		{
			name:     "avr not in sync",
			log:      "avrdude: stk500_recv(): programmer is not responding\nWarning: attempt 10 of 10: not in sync: resp=0x00",
			wantCode: "AVR_SYNC",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := Map(tc.log)
			if got == nil {
				t.Fatalf("expected %s, got nil", tc.wantCode)
			}
			if got.Code != tc.wantCode {
				t.Errorf("code=%q, want %q", got.Code, tc.wantCode)
			}
			if tc.wantHeader != "" && got.MissingHeader != tc.wantHeader {
				t.Errorf("header=%q, want %q", got.MissingHeader, tc.wantHeader)
			}
		})
	}
}
