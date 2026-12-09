# Arduino Mega 2560

- **MCU:** Microchip ATmega2560 (8-bit AVR, 16 MHz)
- **Memory:** 256 KB Flash / 8 KB SRAM
- **Logic Voltage:** 5V
- **Interfaces:** USB Serial (115200 baud), 3 dedicated hardware UARTs (Serial1/2/3 for RS485/Modbus), I2C, SPI.

## Flashing Notes
- Genuine boards (`2341:0042`) work out of the box on Windows 10/11; CH340 clones (`1A86:7523`) require the WCH CH340 driver.
- Serial-only controller (no WiFi / no OTA).
