# CeresFlows Firmware Flasher

A lightweight, beginner-friendly, zero-IDE desktop tool for **Windows x64** and **Linux x64** that compiles and flashes `.ino` microcontroller firmware using an isolated `arduino-cli` backend and a modern embedded web UI.

## Key Features

- **Zero Arduino IDE Required:** Load `.ino` files via file picker, Drag & Drop, or Paste from clipboard.
- **100% Data-Driven & Extensible (No Recompile):**
  - `boards/<id>/` — drop a folder with `board.json`, `dossier.en.md` / `dossier.bg.md`, and `photo.png` to add any new controller.
  - `libraries/libraries.json` + local `libraries/` folder — manage pinned libraries, import `.zip` libraries, or auto-install missing `#include` headers in 1 click.
  - `drivers/drivers.json` — hybrid local/online Windows USB-Serial drivers (CH340, CH343, CP210x) + Linux `dialout` guide.
  - `locales/*.json` — drop a new JSON locale file to add any language automatically.
  - `branding.json` — customize app title, subtitle, and links without touching Go code.
- **On-Demand Portable Packages:** Board cores (`esp32`, `arduino:renesas_uno`, `esp8266`, `arduino:avr`) live externally in `arduino-data/` so users download only what they need, remove cores anytime to free disk space, and work 100% offline once downloaded.
- **Smart Hardware Safeguards:**
  - Auto-detects board & transport from `.ino` code (warns on mismatch).
  - Auto-selects newly plugged USB serial ports.
  - Automatic `CDCOnBoot=cdc` for native USB ESP32-S3 / ESP32-C6.
  - Automatic New → Old Bootloader fallback for Arduino Nano (without recompiling).
  - Optional **Erase Flash** (`EraseFlash=all` / `wipe=all`) and **6-second Serial boot verification**.

## Verified Controllers (9 / 9 Physically Tested)

| Controller | Core | Notes |
| :--- | :--- | :--- |
| Arduino Uno R4 WiFi | `arduino:renesas_uno@1.6.0` | Native USB-C (`2341:1002`), Windows MAX_PATH safe |
| FireBeetle 2 ESP32-C6 | `esp32:esp32@3.3.13` | RISC-V, `CDCOnBoot=cdc`, 1.9MB OTA partition |
| ESP32-S3 N16R8 | `esp32:esp32@3.3.13` | 16MB Flash, OPI PSRAM, auto `CDCOnBoot=cdc` on native USB |
| ESP32 WROOM-32 | `esp32:esp32@3.3.13` | 1.9MB OTA partition (`min_spiffs`) |
| FireBeetle 2 ESP32-E | `esp32:esp32@3.3.13` | CH340K/C, 1.9MB OTA partition |
| ESP8266 NodeMCU v2 | `esp8266:esp8266@3.1.2` | `wipe=all` Erase Flash support |
| Arduino Mega 2560 | `arduino:avr@1.8.8` | 115200 baud |
| Arduino Uno R3 | `arduino:avr@1.8.8` | 9600 baud |
| Arduino Nano | `arduino:avr@1.8.8` | Auto New/Old Bootloader fallback, 9600 baud |

## Building Locally

```powershell
# Windows x64 portable package (~25 MB with arduino-cli bundled)
.\scripts\build.ps1
```

```bash
# Linux x64 portable package
./scripts/build.sh
```

## License

MIT — see [LICENSE](LICENSE).
