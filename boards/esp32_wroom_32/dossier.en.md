# ESP32 WROOM-32 DevKit

- **MCU:** Espressif ESP32 (Xtensa LX6 Dual-Core, 240 MHz, WiFi + BLE)
- **Memory:** 4 MB Flash / 520 KB SRAM
- **Logic Voltage:** 3.3V
- **USB Bridge:** CP2102 (`10C4:EA60`) or CH340 (`1A86:7523`) — install the matching Windows driver if no COM port appears.

## Flashing Notes
- Uses `PartitionScheme=min_spiffs` (1.9 MB APP with full OTA support).
- Most modern boards auto-reset into bootloader mode; older DevKits may require holding the **BOOT** button while `Connecting...` appears.
