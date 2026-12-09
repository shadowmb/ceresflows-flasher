# Arduino Nano

- **Микроконтролер:** Microchip ATmega328P (8-bit AVR, 16 MHz)
- **Памет:** 32 KB Flash / 2 KB SRAM
- **Логическо напрежение:** 5V
- **USB мост:** WCH CH340 (`1A86:7523`) или FTDI FT232 (`0403:6001`).

## Бележки при флашване
- **Не е нужно да гадаете** дали вашият Nano е с New или Old Bootloader: Flasher-ът пробва първо `arduino:avr:nano` и автоматично превключва на `arduino:avr:nano:cpu=atmega328old` без прекомпилация.
- Серийната комуникация е на **9600 baud**.
