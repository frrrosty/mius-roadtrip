#!/usr/bin/env bash
# Erstellt eine config.php mit zufälligem Einrichtungsschlüssel. Auf dem Server im App-Ordner ausführen:
#   bash werkzeuge/neue-config.sh roadtrip.mius.ch "Samuel" "079 …"
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f config.php ] && { echo "config.php gibt es schon. Nichts geändert."; exit 1; }
DOMAIN="${1:?Domain fehlt, z. B. roadtrip.mius.ch}"
HELFER="${2:-deinem Helfer}"
TEL="${3:-}"
KEY="$(php -r 'echo bin2hex(random_bytes(16));')"
sed -e "s|'rp_id' => 'localhost'|'rp_id' => '$DOMAIN'|" \
    -e "s|'HIER-EINEN-LANGEN-ZUFALLSTEXT-EINSETZEN'|'$KEY'|" \
    -e "s|'helfer' => 'deinem Helfer'|'helfer' => '$HELFER'|" \
    -e "s|'helfer_telefon' => ''|'helfer_telefon' => '$TEL'|" \
    config.example.php > config.php
chmod 640 config.php
echo "config.php erstellt. Einrichtungsschlüssel (für die erste Einrichtung im Browser):"
echo "  $KEY"
