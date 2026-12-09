# ESP32-S3 N16R8 (16MB Flash / 8MB Octal PSRAM)

- **Микроконтролер:** Espressif ESP32-S3 (Xtensa LX7 Dual-Core, 240 MHz)
- **Памет:** 16 MB Flash / 512 KB SRAM / 8 MB Octal PSRAM
- **Логическо напрежение:** 3.3V
- **Два USB-C порта:**
  - **UART порт** (CH343/CP2102): препоръчителен за 24/7 стабилна Serial работа.
  - **USB порт** (Нативен OTG `303A:1001`): Flasher-ът автоматично добавя `CDCOnBoot=cdc`, когато засече този порт.

## Важни хардуерни предупреждения
- **GPIO 26 и GPIO 33–37** са хардуерно свързани към Octal Flash и PSRAM. НЕ свързвайте сензори/релета към тях!
- Настроен автоматично с `FlashSize=16M,PSRAM=opi,PartitionScheme=app3M_fat9M_16MB` (пълна OTA поддръжка).
