# LILYGO T-Relay 4-Channel (ESP32)

- **MCU:** Espressif ESP32 (Xtensa LX6 Dual-Core, 240 MHz, WiFi + BLE)
- **Memory:** 4 MB Flash / 520 KB SRAM
- **Integrated Hardware:** 4× onboard 10A relays on **GPIO 21, 19, 18, 5** + status LED on **GPIO 25**.
- **Power:** 12V–24V DC input (onboard step-down regulator).

## Flashing Notes
- Connect via the LILYGO **T-U2T** USB-to-TTL programmer (CH9102 / CP2102).
- Uses `PartitionScheme=min_spiffs` (1.9 MB APP with full WiFi OTA support).
