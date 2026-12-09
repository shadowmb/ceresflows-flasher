# Arduino Uno R4 WiFi

- **Микроконтролер:** Renesas RA4M1 (32-bit ARM Cortex-M4, 48 MHz) + ESP32-S3 WiFi/BLE копроцесор
- **Памет:** 256 KB Flash / 32 KB SRAM
- **Логическо напрежение:** 5V (съвместим с класически Arduino Uno шийлдове)
- **USB:** Нативен USB-C (`2341:1002`), работи без допълнителен драйвер под Windows 10/11 и Linux (група `dialout`)

## Бележки при флашване
- Използва `bossac` с автоматичен рестарт през USB-C (не е нужно натискане на бутони).
- Компилира се автоматично с `-DARDUINOJSON_ENABLE_STD_STREAM=0` за защита от Windows `MAX_PATH` грешка.
- Поддържа Serial, WiFi UDP и WiFi MQTT транспорт.
