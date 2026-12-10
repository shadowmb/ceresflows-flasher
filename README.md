# CeresFlows Firmware Flasher

A standalone, zero-IDE, portable desktop tool for **Windows x64** and **Linux x64** that compiles, flashes, exports, and tests `.ino` microcontroller firmware — built on an isolated `arduino-cli` engine and an embedded modern web UI.

Designed for **CeresFlows** automation controllers, yet 100% data-driven so any Arduino, ESP32, or ESP8266 project can extend it without recompiling a single line of code.

---

## Why CeresFlows Firmware Flasher?

Installing and configuring Arduino IDE, board manager URLs, exact core versions, partition schemes, USB CDC flags, bootloaders, and pinned libraries is the #1 friction point for non-technical users flashing firmware.

**CeresFlows Firmware Flasher** eliminates that entire setup:
- **Zero Arduino IDE required** — run a single portable executable; it opens a clean UI in your browser.
- **On-demand, offline-ready packages** — board cores (`esp32`, `arduino:renesas_uno`, `esp8266`, `arduino:avr`) are downloaded into a local `arduino-data/` folder only when needed, can be removed anytime to reclaim disk space, and work **100% offline** once downloaded.
- **No conflicts** — completely isolated from any existing Arduino IDE installation on the machine.

---

## Key Features (`v1.4.0`)

### 1. Zero-IDE Compile & Flash (USB + LAN WiFi OTA)
- **3 ways to load code:** File picker, Drag & Drop `.ino` file, or Paste directly from clipboard.
- **Auto-detection:** Inspects `.ino` headers and metadata to auto-select the target board, transport, and baud rate (with mismatch warnings).
- **USB Serial Flashing:** Auto-detects newly plugged USB devices, applies board-specific flags automatically (e.g., `CDCOnBoot=cdc` for native USB ESP32-S3/C6, Windows `MAX_PATH` safeguard for Uno R4, automatic New → Old Bootloader fallback for Arduino Nano without recompiling).
- **LAN WiFi OTA (ESP32 / ESP8266):** Discovers controllers on the local network via UDP `:8888`, starts a temporary one-time-token HTTP server, streams live transfer `%`, and includes a **1-click Windows Firewall helper**.
- **Compile & Save `.bin` / `.hex`:** Compile firmware without a connected board and download the binary for OTA distribution or archiving.
- **Erase Flash & Boot Verification:** Optional full flash wipe (`EraseFlash=all` / `wipe=all`) and 6-second post-flash Serial boot verification.

### 2. LAN Network Scanner & Controller Inspector
- **Multi-Interface Discovery:** Scans UDP port ranges (`8888–8890`) across all or a specific local network interface, plus **Direct IP probing** when broadcast is blocked.
- **Capability Diff:** Compares live firmware `capabilities` against `boards/<id>/board.json` to highlight compiled vs missing commands.
- **Hardware Bus & Pin Diagnostics (Over WiFi UDP):** 1-click `I2C_SCAN` (Hex + Dec), `ONEWIRE_SCAN`, and quick `ANALOG` / `DIGITAL_READ` / `RELAY_SET` / `DIGITAL_WRITE` testing (with optional TTL) plus a live UDP JSON console with RTT latency (`ms`).
- **1-Click WiFi OTA Bridge & Support Snapshot:** Jump directly to WiFi OTA flashing with IP/port/board pre-filled, open the matching Board Dossier, or copy a full JSON diagnostic snapshot.

### 3. Interactive Serial Monitor & Firmware Tester
- Live `TX`/`RX` console with configurable baud rate and optional **DTR Reset**.
- **External Command Presets** (`presets/commands.json`) for 1-click JSON testing (`PING`, `INFO`, `STATUS`, `RESET`, `CLEAR_WIFI`, `ANALOG`).
- **Live Diagnostic Card:** Automatically parses CeresFlows `INFO` and `STATUS` JSON responses into a structured summary (Model, Firmware, WiFi IP, MAC, Mode, Uptime, OTA, Capabilities).
- Automatically releases the COM port whenever a USB flash begins.

### 4. Boards & Dossiers Catalog (11 Controllers)
- Switchable **Cards** and **Table** views.
- Multi-criteria filtering (MCU family, `3.3V`/`5V` logic voltage, `WiFi`/`Modbus`/`I2C`/`SPI`/`OTA` capabilities, minimum Flash) and sorting (Name, Flash, RAM, Clock, Command count).
- Detailed **Board Dossier modal** per controller: photo, electrical specs, pin counts, hardware constraints, supported firmware commands, and localized Markdown notes.

### 5. Package, Library & Driver Managers
- **On-Demand Core Manager:** Live `%` + ETA progress, page-refresh state recovery, disk usage indicator, automatic cleanup of `downloads/packages`, and 1-click uninstall.
- **Library Manager:** Fast index search, pinned auto-installed libraries (`libraries/libraries.json`), local `.zip` import, and 1-click missing `#include` detection.
- **Hybrid USB Driver Helper (`drivers/drivers.json`):** 1-click download from a verified mirror with **SHA-256 verification** (CH340, CH343, CP210x), official manufacturer fallback links, local `drivers/` folder scanner, and Linux `dialout` setup guide.

### 6. Built-in Contextual Help, Localization & Updates
- **Contextual `(i)` Help Tips:** Clickable info popovers next to technical options, fully localized via `locales/*.json`.
- **Dynamic i18n:** Ships with English (`en`, default) and Bulgarian (`bg`); add any language by dropping a JSON file into `locales/`.
- **Version Badge, Changelog & Update Check:** Reads `CHANGELOG.md` live and silently checks GitHub Releases for newer versions (safe when offline).

---

## Architecture & How It's Built

The application is compiled as a **single zero-CGO Go 1.25 binary** that embeds the **React 19 + TypeScript + Vite + Tailwind CSS v4** frontend via `go:embed`. All controller definitions, libraries, drivers, locales, command presets, and branding live in external folders next to the executable so they can be updated without recompiling.

```mermaid
flowchart LR
    User["User Browser (React 19 + Vite + Tailwind)"]
    Go["Go 1.25 Server (0 CGO, go:embed UI)"]
    WS["WebSocket (Live Logs, Progress, Serial)"]
    CLI["Isolated arduino-cli (arduino-data/)"]
    USB["USB Serial Port (Flash & Monitor)"]
    OTA["LAN UDP :8888 + Temp HTTP Server"]
    Ext["External Data Folders (boards/, libraries/, drivers/, locales/, presets/)"]

    User <-->|"HTTP REST + WS"| Go
    Go <--> WS
    Go -->|"os/exec (--config-file)"| CLI
    CLI -->|"Compile / Upload"| USB
    Go <-->|"Serial Monitor / Boot Verify"| USB
    Go -->|"OTA_UPDATE + .bin"| OTA
    Ext -->|"Loaded dynamically at runtime"| Go
```

### Portable Directory Layout

```text
ceresflows-flasher/
├── ceresflows-flasher.exe        # (or ceresflows-flasher on Linux)
├── branding.json                 # App title, subtitle, default locale, repo URL
├── CHANGELOG.md                  # Rendered live in the UI Changelog modal
├── bin/
│   └── arduino-cli.exe           # Bundled isolated arduino-cli (v1.6.0)
├── boards/                       # 1 folder per controller (auto-discovered)
│   └── <board_id>/
│       ├── board.json            # FQBN, specs, VID/PID, build flags, commands
│       ├── dossier.en.md         # English hardware notes & wiring tips
│       ├── dossier.bg.md         # Bulgarian hardware notes & wiring tips
│       └── photo.png             # Controller image
├── libraries/
│   └── libraries.json            # Pinned libraries & auto-install rules
├── drivers/
│   └── drivers.json              # Mirror URLs, SHA-256 hashes & official links
├── locales/
│   ├── en.json                   # English UI strings + contextual (i) help
│   └── bg.json                   # Bulgarian UI strings + contextual (i) help
├── presets/
│   └── commands.json             # Serial Monitor quick-test JSON commands
└── arduino-data/                 # Created on demand (cores, cache, user libs)
```

---

## Supported Controllers (11 / 11)

| Controller | Family | Core Version | Flash / RAM | Status | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Arduino Uno R4 WiFi** | Arduino R4 | `arduino:renesas_uno@1.6.0` | 256 KB / 32 KB | Verified | Native USB-C (`2341:1002`), Windows `MAX_PATH` safe |
| **FireBeetle 2 ESP32-C6** | ESP32 | `esp32:esp32@3.3.13` | 4 MB / 512 KB | Verified | RISC-V, `CDCOnBoot=cdc`, 1.9 MB OTA partition |
| **ESP32-S3 N16R8** | ESP32 | `esp32:esp32@3.3.13` | 16 MB / 512 KB + 8 MB PSRAM | Verified | OPI PSRAM, auto `CDCOnBoot=cdc` on native USB (`303A:1001`) |
| **ESP32 WROOM-32** | ESP32 | `esp32:esp32@3.3.13` | 4 MB / 520 KB | Verified | CP2102/CH340, 1.9 MB OTA partition (`min_spiffs`) |
| **FireBeetle 2 ESP32-E** | ESP32 | `esp32:esp32@3.3.13` | 4 MB / 520 KB | Verified | CH340K/C, LAN WiFi OTA verified end-to-end |
| **ESP8266 NodeMCU v2** | ESP8266 | `esp8266:esp8266@3.1.2` | 4 MB / 80 KB | Verified | `wipe=all` Erase Flash support, WiFi OTA |
| **Arduino Mega 2560** | Arduino AVR | `arduino:avr@1.8.8` | 256 KB / 8 KB | Verified | 54 digital / 16 analog pins, 4× UART, 115200 baud |
| **Arduino Uno R3** | Arduino AVR | `arduino:avr@1.8.8` | 32 KB / 2 KB | Verified | Classic 5V AVR, 9600 baud |
| **Arduino Nano** | Arduino AVR | `arduino:avr@1.8.8` | 32 KB / 2 KB | Verified | Auto New → Old Bootloader fallback without recompiling |
| **LILYGO T-Relay 4** | ESP32 | `esp32:esp32@3.3.13` | 4 MB / 520 KB | Configured | 4× onboard 5V relays, ESP32-WROOM-32 |
| **NORVI IIOT AE04-V** | ESP32 | `esp32:esp32@3.3.13` | 16 MB / 520 KB | Configured | Industrial DIN-rail PLC (RS485, OLED, ADS1115 — auto-installs Adafruit libs) |

---

## Extending Without Recompiling

Every major subsystem is driven by external files — edit or drop files next to the executable and click **Rescan** (or refresh the page):

1. **Add a new controller:** Create `boards/<my_board>/` with `board.json`, `dossier.en.md`, and `photo.png`. Use any existing folder under `boards/` as a template.
2. **Add a new language:** Copy `locales/en.json` to `locales/<code >.json` (e.g., `de.json`), translate the strings (including the `"help"` section for `(i)` popovers), and it appears automatically in the language dropdown.
3. **Add or pin libraries:** Add entries to `libraries/libraries.json`, or drop `.zip` archives into the Library Manager UI.
4. **Add Serial Monitor test commands:** Edit `presets/commands.json` with your own JSON command payloads.
5. **Add or mirror USB drivers:** Edit `drivers/drivers.json` with `mirror_url`, `sha256`, and `official_url`, or place installers directly in `drivers/`.
6. **White-label / Rebrand:** Edit `branding.json` to change the app name, subtitle, default locale, or GitHub repository URL.

---

## Building Locally

### Prerequisites
- **Go 1.25+**
- **Node.js 20+** and **npm**

### Windows x64
```powershell
# Builds frontend + Go binary, bundles arduino-cli v1.6.0, and creates dist/ceresflows-flasher-<ver>-windows-amd64.zip
.\scripts\build.ps1 -Version "1.3.2" -CliVersion "1.6.0"
```

### Linux x64
```bash
# Builds frontend + Go binary, bundles arduino-cli v1.6.0, and creates dist/ceresflows-flasher-<ver>-linux-amd64.tar.gz
./scripts/build.sh 1.3.2 1.6.0
```

### Running Tests
```powershell
go vet ./...
go test ./...
```

### Automated Releases (GitHub Actions)
Pushing a version tag (`v*`, e.g., `git tag v1.3.2 && git push origin v1.3.2`) triggers `.github/workflows/release.yml`, which builds portable archives for both **Windows x64** and **Linux x64** and attaches them to a GitHub Release automatically.

---

## License

MIT — see [LICENSE](LICENSE).
