# LILYGO T-Relay 4-Channel (ESP32)

- **Микроконтролер:** Espressif ESP32 (Xtensa LX6 Dual-Core, 240 MHz, WiFi + BLE)
- **Памет:** 4 MB Flash / 520 KB SRAM
- **Вграден хардуер:** 4× вградени 10A релета на **GPIO 21, 19, 18, 5** + LED на **GPIO 25**.
- **Захранване:** 12V–24V DC вход (вграден регулатор).

## Бележки при флашване
- Свържете през LILYGO **T-U2T** USB-към-TTL програматор (CH9102 / CP2102).
- Използва `PartitionScheme=min_spiffs` (1.9 MB APP с пълна WiFi OTA поддръжка).
