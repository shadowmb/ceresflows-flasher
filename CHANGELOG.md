# Changelog

All notable changes to **CeresFlows Firmware Flasher** are documented in this file.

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
