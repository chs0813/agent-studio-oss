#!/bin/bash
# Regenerate committed platform assets from the approved Studio SVG originals on macOS.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$(dirname "$SCRIPT_DIR")")"
TMP_DIR="$(mktemp -d -t studio-icons)"
cleanup() {
  node -e 'require("node:fs").rmSync(process.argv[1], {recursive: true, force: true})' "$TMP_DIR"
}
trap cleanup EXIT
cd "$PROJECT_DIR"
export ORCA_BACKGROUND_LAUNCH=1
if [ -n "${STUDIO_ICON_ELECTRON:-}" ]; then
  "$STUDIO_ICON_ELECTRON" "$SCRIPT_DIR/generate.mjs" "$TMP_DIR"
else
  pnpm exec electron "$SCRIPT_DIR/generate.mjs" "$TMP_DIR"
fi
iconutil -c icns "$TMP_DIR/Studio.iconset" -o "$PROJECT_DIR/resources/build/icon.icns"
echo 'Generated resources/build/icon.icns; no Xcode or ImageMagick dependency.'
