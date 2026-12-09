# Arduino Uno R3

- **MCU:** Microchip ATmega328P (8-bit AVR, 16 MHz)
- **Memory:** 32 KB Flash / 2 KB SRAM
- **Logic Voltage:** 5V
- **Interfaces:** USB Serial (9600 baud), I2C, SPI.

## Flashing Notes
- Genuine boards (`2341:0043`) need no extra driver on Windows 10/11; CH340 clones (`1A86:7523`) require the WCH CH340 driver.
- Serial-only controller (2 KB SRAM — keep firmware commands minimal).
