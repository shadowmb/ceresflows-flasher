# ESP32 WROOM-32 DevKit

- **Микроконтролер:** Espressif ESP32 (Xtensa LX6 Dual-Core, 240 MHz, WiFi + BLE)
- **Памет:** 4 MB Flash / 520 KB SRAM
- **Логическо напрежение:** 3.3V
- **USB мост:** CP2102 (`10C4:EA60`) или CH340 (`1A86:7523`) — инсталирайте съответния Windows драйвер, ако не се появява COM порт.

## Бележки при флашване
- Използва `PartitionScheme=min_spiffs` (1.9 MB APP с пълна OTA поддръжка).
- Повечето платки влизат автоматично в bootloader режим; при по-стари платки задръжте за кратко бутона **BOOT**, докато се появи `Connecting...`.
