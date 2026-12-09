# FireBeetle 2 ESP32-C6

- **MCU:** Espressif ESP32-C6 (RISC-V single-core, 160 MHz, WiFi 6 + BLE 5.0)
- **Memory:** 4 MB Flash / 512 KB SRAM
- **Logic Voltage:** 3.3V (onboard LiPo charger + battery monitoring on GPIO0)
- **USB:** Native USB-C Serial/JTAG (`303A:1001`) — no external Windows driver required.

## Flashing Notes
- Compiled with `CDCOnBoot=cdc` (mandatory so Serial works over USB-C) and `PartitionScheme=min_spiffs` (1.9 MB APP with full OTA support).
- Use **Erase Flash** when switching WiFi SSID/password on a previously flashed board so old EEPROM credentials are cleared.
