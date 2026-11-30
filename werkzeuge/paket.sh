#!/usr/bin/env bash
# Baut den Inhalt des Webverzeichnisses, so wie er auf Hostpoint liegt:
# die Dateien aus public/ zuoberst, dazu lib/ und werkzeuge/ (per .htaccess gesperrt).
# Aufruf: bash werkzeuge/paket.sh <zielordner>
set -euo pipefail
cd "$(dirname "$0")/.."
ZIEL="${1:?Zielordner fehlt}"
rm -rf "$ZIEL"
mkdir -p "$ZIEL"
cp -R public/. "$ZIEL/"
cp -R lib werkzeuge "$ZIEL/"
cp config.example.php "$ZIEL/"
rm -f "$ZIEL/werkzeuge/paket.sh"
echo "Paket in $ZIEL: $(find "$ZIEL" -type f | wc -l | tr -d ' ') Dateien"
