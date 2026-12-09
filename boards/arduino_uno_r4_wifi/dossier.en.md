# Arduino Uno R4 WiFi

- **MCU:** Renesas RA4M1 (32-bit ARM Cortex-M4, 48 MHz) + ESP32-S3 WiFi/BLE coprocessor
- **Memory:** 256 KB Flash / 32 KB SRAM
- **Logic Voltage:** 5V (classic Arduino Uno shield compatible)
- **USB:** Native USB-C (`2341:1002`), works out of the box on Windows 10/11 and Linux (`dialout` group)

## Flashing Notes
- Uses `bossac` over USB-C with automatic 1200 bps bootloader reset (no button press needed).
- Built with `-DARDUINOJSON_ENABLE_STD_STREAM=0` to avoid Windows long-path issues with `arm-none-eabi-gcc`.
- Supports Serial, WiFi UDP, and WiFi MQTT transports.
