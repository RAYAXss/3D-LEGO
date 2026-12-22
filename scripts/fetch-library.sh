#!/usr/bin/env bash
# Récupère la bibliothèque LDraw + les modèles (≈ 350 Mo) dans vendor/ (non versionné).
set -euo pipefail
cd "$(dirname "$0")/.."
DIR="${LDRAW_DIR:-vendor/ldraw-parts-library}"
[ -d "$DIR/complete" ] || git clone --depth 1 https://github.com/gkjohnson/ldraw-parts-library "$DIR"
