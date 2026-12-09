# Arduino Nano

- **MCU:** Microchip ATmega328P (8-bit AVR, 16 MHz)
- **Memory:** 32 KB Flash / 2 KB SRAM
- **Logic Voltage:** 5V
- **USB Bridge:** WCH CH340 (`1A86:7523`) or FTDI FT232 (`0403:6001`).

## Flashing Notes
- You do **not** need to guess whether your Nano has the New or Old Bootloader: the Flasher automatically tries `arduino:avr:nano` first and falls back to `arduino:avr:nano:cpu=atmega328old` if upload fails to sync.
- Serial communication runs at **9600 baud**.
