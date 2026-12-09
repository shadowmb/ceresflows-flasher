package errormap

import (
	"regexp"
	"strings"
)

// MappedError provides a human-friendly bilingual explanation for common arduino-cli failures.
type MappedError struct {
	Code          string `json:"code"`
	MessageEN     string `json:"message_en"`
	MessageBG     string `json:"message_bg"`
	MissingHeader string `json:"missing_header,omitempty"`
}

var reMissingHeader = regexp.MustCompile(`fatal error:\s*([A-Za-z0-9_./-]+\.h):\s*No such file or directory`)

// Map inspects combined stdout/stderr from arduino-cli and returns a friendly diagnostic if matched.
func Map(rawLog string) *MappedError {
	if m := reMissingHeader.FindStringSubmatch(rawLog); len(m) == 2 {
		hdr := m[1]
		return &MappedError{
			Code:          "MISSING_HEADER",
			MissingHeader: hdr,
			MessageEN:     "Missing library header (" + hdr + "). Install the required library below and try again.",
			MessageBG:     "Липсва заглавен файл от библиотека (" + hdr + "). Инсталирайте нужната библиотека по-долу и опитайте отново.",
		}
	}

	lower := strings.ToLower(rawLog)

	if strings.Contains(lower, "a device attached to the system is not functioning") {
		return &MappedError{
			Code:      "USB_DISCONNECTED",
			MessageEN: "USB connection to the board dropped. Unplug and replug the USB cable (or try another USB port/cable).",
			MessageBG: "USB връзката с платката прекъсна. Извадете и включете отново USB кабела (или сменете USB порта/кабела).",
		}
	}

	if strings.Contains(lower, "access is denied") || strings.Contains(lower, "permission denied") || strings.Contains(lower, "could not open port") {
		return &MappedError{
			Code:      "PORT_BUSY",
			MessageEN: "The serial port is busy (close Arduino IDE / Serial Monitor / CeresFlows) or lacks permissions (Linux: add user to dialout group).",
			MessageBG: "Портът е зает от друга програма (затворете Arduino IDE / Serial Monitor / CeresFlows) или липсват права (Linux: група dialout).",
		}
	}

	if strings.Contains(lower, "wrong boot mode") || strings.Contains(lower, "failed to connect to esp") {
		return &MappedError{
			Code:      "ESP_BOOT_MODE",
			MessageEN: "Could not enter ESP bootloader mode. Hold the BOOT button on the board, tap RESET, release BOOT, and try again.",
			MessageBG: "Платката не влезе в bootloader режим. Задръжте бутона BOOT, натиснете за кратко RESET, пуснете BOOT и опитайте отново.",
		}
	}

	if strings.Contains(lower, "no device found on") {
		return &MappedError{
			Code:      "NO_DEVICE",
			MessageEN: "Board did not respond on this port. Check that your USB cable supports data transfer and the correct board/port is selected.",
			MessageBG: "Платката не отговаря на този порт. Проверете дали USB кабелът е за данни и дали са избрани правилната платка и порт.",
		}
	}

	if strings.Contains(lower, "not in sync") || strings.Contains(lower, "stk500_recv") {
		return &MappedError{
			Code:      "AVR_SYNC",
			MessageEN: "AVR bootloader did not respond. Check the selected port, USB cable, and board type.",
			MessageBG: "AVR bootloader-ът не отговори. Проверете избрания порт, USB кабела и модела на платката.",
		}
	}

	if strings.Contains(lower, "timed out waiting for controller") && strings.Contains(lower, "download") {
		return &MappedError{
			Code:      "OTA_FIREWALL_TIMEOUT",
			MessageEN: "The controller received the OTA command, but could not download the firmware from this PC. This is usually blocked by Windows Firewall — click 'Allow Windows Firewall' below (one-time) and try again.",
			MessageBG: "Контролерът получи OTA командата, но не успя да изтегли файла от компютъра. Най-често това се блокира от Windows Firewall — натиснете бутона „Разреши Windows Firewall“ по-долу (еднократно) и опитайте отново.",
		}
	}

	if strings.Contains(lower, "sketch too big") || strings.Contains(lower, "overflowed by") {
		return &MappedError{
			Code:      "FLASH_OVERFLOW",
			MessageEN: "Compiled firmware is too large for this board's flash partition. Disable unused commands/features when generating the .ino.",
			MessageBG: "Компилираният firmware е твърде голям за флаш паметта на тази платка. Изключете ненужните команди при генериране на .ino.",
		}
	}

	return nil
}
