# NORVI IIOT-AE04-V (Индустриален ESP32)

- **Микроконтролер:** Espressif ESP32-WROOM-32 (240 MHz, WiFi + BLE)
- **Индустриални входове/изходи:** 24V DC корпус за DIN шина, 4× 0–10V 16-битови аналогови входа (ADS1115), цифрови входове, релейни изходи, вграден OLED дисплей (SSD1306), RS485/Modbus RTU.
- **USB:** CP2102 USB-Serial мост.

## Бележки при флашване
- Нужните Adafruit библиотеки (`Adafruit ADS1X15`, `Adafruit GFX Library`, `Adafruit SSD1306`) се инсталират автоматично при първата компилация.
- Използва `PartitionScheme=min_spiffs` (1.9 MB APP с пълна WiFi OTA поддръжка).
