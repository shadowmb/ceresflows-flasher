# Changelog

All notable changes to **CeresFlows Firmware Flasher** are documented in this file.

## [1.4.3] - 25-12-2026
### Security
- The Flasher now accepts requests only from its own page. Driver installers are downloaded only from the built-in list and are always checked before they start. Please update.

## [1.4.2] - 10-12-2026
### Added
- **Default Bus Pins (`default_pins`) from CeresFlows Templates:** Added default I2C (`SDA`/`SCL`) and UART/RS485 (`RX`/`TX`, label) GPIO mappings to `boards/<id>/board.json` for all supported controllers.
- **Auto-Fill Bus Scanner Pins & Dossier Display:** Selecting a controller in `Network (LAN)` automatically populates its default I2C and Modbus RTU RX/TX pins; default bus pins are also shown in the Board Dossier.
- **`FC01 (Coils / Relays)` Probe Option** added to `MODBUS_SCAN`.

### Fixed
- **`MODBUS_SCAN` Backward Compatibility:** Switched the baud parameter key to `"baud"` (matching CeresFlows backend `controller_controller.go`) so both older and current firmware builds respond reliably.

## [1.4.1] - 10-12-2026
### Added
- **Modbus RTU Bus Scanner (`MODBUS_SCAN`):** Added RS485/UART Modbus scanner (RX/TX pins, baud rate, Slave ID range `1–247`, `FC03`/`FC04` probe) to the LAN Controller Inspector with automatic extended UDP timeout.

### Fixed
- **Controller Uptime Formatting:** Converted `STATUS.up` from milliseconds (`millis()`) to seconds in both the LAN Inspector and Serial Monitor diagnostic card.
- **Update Check Comparison:** Replaced string inequality with semantic version comparison (`isNewerSemver`) so older GitHub Releases never show as available updates.
- **LAN Discovery MAC Deduplication:** Deduplicated multi-NIC / WSL / Docker bridge replies by MAC address, preferring real LAN subnets and lowest RTT.
- **Missing UI Translation Keys & Header Bar:** Fixed `Refresh`, `Copy Log`, `Copied`, and `Clear` button labels in Network Scanner and removed the horizontal scrollbar under the top navigation bar.

## [1.4.0] - 10-12-2026
### Added
- **LAN Network Scanner & Controller Inspector Tab (`Network (LAN)`):**
  - Multi-interface UDP discovery across a configurable port range (`8888–8890`) with local network interface/broadcast selector and Direct IP probing (`INFO`) for routed/VLAN setups.
  - **Compiled vs Missing Capability Diff:** Compares each controller's live `INFO` capabilities against its hardware definition in `boards/<id>/board.json`.
  - **Live Hardware Bus Scanners & Quick Pin/Relay Tester:** 1-click `I2C_SCAN` (Hex + Dec addresses), `ONEWIRE_SCAN` (ROM addresses), and quick `ANALOG` / `DIGITAL_READ` / `RELAY_SET` / `DIGITAL_WRITE` (with optional safety TTL) over WiFi UDP.
  - **Live UDP Command Console:** Presets from `presets/commands.json` (auto-disabled when missing from firmware), custom JSON input, RTT latency (`ms`), and 1-click **Copy Diagnostic Snapshot**.
  - **1-Click WiFi OTA Bridge:** Jump straight from any discovered LAN controller to the Flasher tab with board, IP, and UDP port pre-populated.

## [1.3.2] - 10-12-2026
### Added
- **Contextual `(i)` Help Popovers:** Added a reusable `<InfoTip />` component across 10 key technical options (Upload Mode, Board Package, Windows Firewall OTA, Erase Flash, Serial Boot Verify, Export `.bin`/`.hex`, DTR Reset, Quick Test Commands, Build Cache, and Custom Libraries). All help descriptions live in `locales/*.json` (`"help"` section) so new languages automatically translate them.
- **Comprehensive GitHub `README.md`:** Documented the full `v1.3.2` feature set, Mermaid architecture diagram, portable directory layout, 11-controller support table, data-driven extensibility guide (no-recompile), and local/CI build instructions.

## [1.3.1] - 10-12-2026
### Changed
- Header navigation compacted onto a single balanced row (`max-w-7xl`).
- No controller is pre-selected on startup — shows a clean placeholder until the user selects a board or loads an `.ino` file.
- Wired verified CeresFlows driver mirror URLs and SHA-256 hashes in `drivers/drivers.json`.

## [1.3.0] - 10-12-2026
### Added
- **11 / 11 CeresFlows controllers:** Added `lilygo_t_relay_4` and `norvi_iiot_ae04_v` (with auto-installed Adafruit libraries) to `boards/`.
- **Compile & Save `.bin` / `.hex`:** Compile sketches without a connected controller and download the binary directly for OTA distribution or archiving.
- **Silent GitHub Release Update Check:** Displays a subtle update badge next to the version when a newer GitHub release is available (no errors when offline).
- **Serial Monitor Live Diagnostic Card:** Automatically parses CeresFlows `INFO` and `STATUS` JSON replies into a clean visual summary (Model, Firmware, WiFi IP, MAC, Mode, Uptime, OTA, Capabilities).
- **Driver Mirror Support (`mirror_url` + `sha256`):** `drivers/drivers.json` now supports 1-click download, SHA-256 verification, and launch from a CeresFlows mirror alongside official manufacturer links.

## [1.2.0] - 10-12-2026
### Added
- **Table & Cards view toggle** in Boards & Dossiers (persisted in browser).
- **Multi-criteria filters & sorting** in Boards & Dossiers: filter by family, logic voltage (`3.3V` / `5V`), bus/capability (`WiFi`, `Modbus`, `I2C`, `SPI`, `OTA`), and minimum Flash; sort by Name, Flash, RAM, Clock, or Command count.

### Changed
- Default UI language is now **English (`en`)**.
- All modals (Board Dossier, Package Manager, Drivers & Help, Changelog) no longer close when clicking outside the dialog.

### Fixed
- Library Manager search now uses `--omit-releases-details` (fast JSON) and ranks exact/prefix name matches first (e.g. `ArduinoJson` on `Json`).
- Fixed "Open drivers/ folder" on Windows using `cmd /c start` so Explorer opens in the foreground.
- Fixed language switching caching (`Cache-Control: no-store` on `/api/locales/`).

## [1.1.3] - 10-12-2026
### Added
- Dynamic version badge in the top bar with a clickable Changelog viewer (`CHANGELOG.md`).
- 1-click Windows Firewall OTA rule helper (`Allow OTA in Windows Firewall`) that clears stale auto-created Windows Block rules and persists status across page refreshes.
- Automatic detection of `OTA` inside controller `features` array and `firmware` version field during LAN UDP discovery.

### Fixed
- `build.ps1` now preserves local `arduino-data/` during rebuilds and excludes it from release `.zip` archives.
- `presets/commands.json` `ANALOG` command updated to CeresFlows Protocol v2 `args` array format.

## [1.1.0] - 09-12-2026
### Added
- **Serial Monitor & Firmware Tester** tab with live `TX`/`RX` console, baud/DTR controls, external `presets/commands.json`, and automatic port release before USB flashing.
- **LAN WiFi OTA Upload** for ESP32 and ESP8266 controllers with UDP `HYDROPONICS_DISCOVERY` scanner, temporary one-time-token HTTP server, and live transfer percentage.

## [1.0.0] - 09-12-2026
### Added
- Initial standalone Go (0 CGO) + React/Vite/Tailwind release for Windows x64 and Linux x64.
- 9 physically verified controller dossiers in external `boards/<id>/` folders with search/filters, pin counts, electrical specs, constraints, and supported firmware commands.
- On-demand external Package Manager (`arduino-data/`) with live `%`/ETA progress, page-refresh state recovery, automatic `downloads/packages` cleanup, library search, and `.zip` import.
- Smart hardware safeguards: `.ino` auto-detection, auto-selection of newly plugged USB ports, ESP32-S3 dynamic `CDCOnBoot=cdc`, Uno R4 Windows `MAX_PATH` fix, Arduino Nano automatic Old Bootloader fallback, Erase Flash, and 6-second Serial boot verification.
- Dynamic external localization (`locales/en.json`, `locales/bg.json`), `branding.json`, and hybrid Windows/Linux USB drivers helper (`drivers/drivers.json`).
