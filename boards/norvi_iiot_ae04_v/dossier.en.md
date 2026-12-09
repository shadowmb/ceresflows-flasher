# NORVI IIOT-AE04-V (Industrial ESP32)

- **MCU:** Espressif ESP32-WROOM-32 (240 MHz, WiFi + BLE)
- **Industrial I/O:** 24V DC DIN-rail enclosure, 4× 0–10V 16-bit analog inputs (ADS1115), digital inputs, relay outputs, onboard OLED display (SSD1306), RS485/Modbus RTU.
- **USB:** CP2102 USB-Serial bridge.

## Flashing Notes
- Required Adafruit libraries (`Adafruit ADS1X15`, `Adafruit GFX Library`, `Adafruit SSD1306`) are installed automatically on first compile.
- Uses `PartitionScheme=min_spiffs` (1.9 MB APP with full WiFi OTA support).
