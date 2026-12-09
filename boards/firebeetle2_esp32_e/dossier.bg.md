# FireBeetle 2 ESP32-E

- **Микроконтролер:** Espressif ESP32-WROOM-32E (Xtensa LX6 Dual-Core, 240 MHz, WiFi + BLE)
- **Памет:** 4 MB Flash / 520 KB SRAM
- **Логическо напрежение:** 3.3V (вградено LiPo зарядно, ниска консумация в Deep Sleep)
- **USB мост:** WCH CH340K/C (`1A86:7522` / `1A86:7523`).

## Бележки при флашване
- Използва `PartitionScheme=min_spiffs` (1.9 MB APP с пълна OTA поддръжка).
- Влиза автоматично в режим за качване (не е нужно натискане на BOOT бутон).
