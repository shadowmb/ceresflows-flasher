# ESP32-S3 N16R8 (16MB Flash / 8MB Octal PSRAM)

- **MCU:** Espressif ESP32-S3 (Xtensa LX7 Dual-Core, 240 MHz)
- **Memory:** 16 MB Flash / 512 KB SRAM / 8 MB Octal PSRAM
- **Logic Voltage:** 3.3V
- **Dual USB-C Ports:**
  - **UART port** (CH343/CP2102): recommended for 24/7 Serial stability.
  - **USB port** (Native OTG `303A:1001`): Flasher automatically enables `CDCOnBoot=cdc` when this port is detected.

## Important Hardware Warnings
- **GPIO 26 and GPIO 33–37** are hardwired to Octal Flash & PSRAM. Do NOT connect sensors/relays to them.
- Configured with `FlashSize=16M,PSRAM=opi,PartitionScheme=app3M_fat9M_16MB` (full OTA support).
