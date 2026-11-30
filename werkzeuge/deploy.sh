#!/usr/bin/env bash
# Lädt die App per SSH (rsync) auf den Server. config.php und data/ auf dem Server werden NIE überschrieben.
#
# Einmalig: Datei werkzeuge/deploy.env anlegen (nicht im Repo), zum Beispiel:
#   ZIEL_HOST=roadtrip.mius.ch        # oder der SSH-Host des Anbieters
#   ZIEL_USER=benutzername
#   ZIEL_PFAD=/home/benutzername/roadtrip   # Ordner ÜBER dem Webordner
#   ZIEL_PORT=22
#
# Aufruf:  werkzeuge/deploy.sh          (zeigt zuerst, was sich ändern würde, und fragt nach)
#          werkzeuge/deploy.sh --ja     (ohne Rückfrage)
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f werkzeuge/deploy.env ] || { echo "werkzeuge/deploy.env fehlt (siehe Kopf dieser Datei)."; exit 1; }
# shellcheck disable=SC1091
source werkzeuge/deploy.env
: "${ZIEL_HOST:?}" "${ZIEL_USER:?}" "${ZIEL_PFAD:?}"
ZIEL_PORT="${ZIEL_PORT:-22}"
SSH="ssh -p $ZIEL_PORT -o MACs=hmac-sha2-512"
ZIEL="$ZIEL_USER@$ZIEL_HOST:$ZIEL_PFAD"

php -l lib/bootstrap.php >/dev/null && node --check public/app.js || { echo "Syntaxfehler, Abbruch."; exit 1; }

OPTS=(-rlptz --delete --exclude config.php --exclude 'data/' --exclude 'tests/' --exclude 'werkzeuge/deploy.env' --exclude '.git*' --exclude 'node_modules/')

echo "Ziel: $ZIEL"
echo "Probelauf (nichts wird geändert):"
rsync "${OPTS[@]}" --dry-run --itemize-changes -e "$SSH" ./ "$ZIEL/" | grep -v '^\.' || echo "  (keine Änderungen)"

if [ "${1:-}" != "--ja" ]; then
  read -r -p "Jetzt hochladen? [j/N] " a
  [ "$a" = "j" ] || [ "$a" = "J" ] || { echo "Abgebrochen."; exit 0; }
fi

rsync "${OPTS[@]}" -e "$SSH" ./ "$ZIEL/"
$SSH "$ZIEL_USER@$ZIEL_HOST" "cd '$ZIEL_PFAD' && mkdir -p data && chmod 770 data && php werkzeuge/pruefen.php"
echo "Fertig."
