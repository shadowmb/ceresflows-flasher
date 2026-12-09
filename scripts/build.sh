#!/usr/bin/env bash
set -euo pipefail

VERSION="${1:-1.0.0}"
CLI_VERSION="${2:-1.6.0}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST_DIR="$ROOT/dist/ceresflows-flasher-linux-amd64"
TAR_PATH="$ROOT/dist/ceresflows-flasher-${VERSION}-linux-amd64.tar.gz"

echo "=== [1/4] Building Web UI ==="
(cd "$ROOT/web" && [ -d node_modules ] || npm ci; cd "$ROOT/web" && npm run build)

echo "=== [2/4] Building Go binary (Linux amd64, CGO_ENABLED=0) ==="
rm -rf "$DIST_DIR"
mkdir -p "$DIST_DIR/bin" "$DIST_DIR/drivers"
(cd "$ROOT" && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -ldflags="-s -w" -o "$DIST_DIR/ceresflows-flasher" ./cmd/flasher)

echo "=== [3/4] Copying external assets ==="
cp -r "$ROOT/boards" "$DIST_DIR/boards"
cp -r "$ROOT/libraries" "$DIST_DIR/libraries"
cp -r "$ROOT/drivers" "$DIST_DIR/drivers"
cp -r "$ROOT/locales" "$DIST_DIR/locales"
cp -r "$ROOT/presets" "$DIST_DIR/presets"
cp "$ROOT/branding.json" "$ROOT/CHANGELOG.md" "$ROOT/LICENSE" "$ROOT/README.md" "$DIST_DIR/"

echo "=== [4/4] Bundling arduino-cli v${CLI_VERSION} (Linux 64bit) ==="
CLI_URL="https://github.com/arduino/arduino-cli/releases/download/v${CLI_VERSION}/arduino-cli_${CLI_VERSION}_Linux_64bit.tar.gz"
curl -fsSL "$CLI_URL" | tar -xz -C "$DIST_DIR/bin" arduino-cli
chmod +x "$DIST_DIR/bin/arduino-cli" "$DIST_DIR/ceresflows-flasher"

rm -f "$TAR_PATH"
tar -czf "$TAR_PATH" -C "$ROOT/dist" "ceresflows-flasher-linux-amd64"
echo "DONE! Portable package: $TAR_PATH"
