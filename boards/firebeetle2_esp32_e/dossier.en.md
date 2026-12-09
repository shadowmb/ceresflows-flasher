# FireBeetle 2 ESP32-E

- **MCU:** Espressif ESP32-WROOM-32E (Xtensa LX6 Dual-Core, 240 MHz, WiFi + BLE)
- **Memory:** 4 MB Flash / 520 KB SRAM
- **Logic Voltage:** 3.3V (onboard LiPo charger, low deep-sleep current)
- **USB Bridge:** WCH CH340K/C (`1A86:7522` / `1A86:7523`).

## Flashing Notes
- Uses `PartitionScheme=min_spiffs` (1.9 MB APP with full OTA support).
- Auto-reset works out of the box (no BOOT button press required).
