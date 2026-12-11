# Hinweise für Claude

Roadtrip: Reise-App für Marcel (Camper-Reise mit dem Marco Polo), Geschenk zum 60. Läuft unter https://roadtrip.mius.ch (Hostpoint). Konzept und Entstehung: Idee «Camper-Reiseplaner» im Repo `frrrosty/mius-WebAppPlanmning`.

## Grundsätze

- Kommunikation, Oberfläche, Kommentare und Commits auf Deutsch in Schweizer Rechtschreibung (immer «ss», nie «ß»).
- Marcel ist nicht technikaffin: grosse Knöpfe, klare Sätze, Rückfrage vor dem Löschen, nichts geht verloren (Papierkorb, Offline-Warteschlange). Neue Funktionen nur, wenn sie im Gebrauch fehlen, nicht auf Vorrat.
- Pflegearm bleiben: PHP 8 und SQLite, Vanilla-JavaScript ohne Build-Schritt, Bibliotheken lokal unter `public/vendor/` (kein CDN). Keine Dienste, die einen Schlüssel oder ein Abo brauchen.
- Sicherheitsbefunde und ihr Stand stehen in `SICHERHEIT.md`. Neue Befunde dort nachführen.
- Externe Dienste nur ohne Schlüssel und nur, wenn in der CSP (`public/.htaccess`, `connect-src`) und in `SICHERHEIT.md` eingetragen.
- Texte aus Datenbank oder Eingaben nie als HTML einsetzen. Im Frontend immer über `h()` (setzt Text), im Backend über `txt()`, `zahl()`, `datum()` prüfen.

## Aufbau

- Auf Hostpoint ist das Webverzeichnis fest `~/www/roadtrip.mius.ch/`. Dorthin kommen der Inhalt von `public/` sowie `lib/` und `werkzeuge/` (gebaut von `werkzeuge/paket.sh`, gesperrt per `.htaccess`). Die Daten liegen in `~/roadtrip-daten/`, ausserhalb des Webs.
- `config.php` schreibt der Deploy aus den Secrets der Umgebung `produktion`. Die Daten auf dem Server fasst der Deploy nie an. Nie Zugangsdaten oder Schlüssel einchecken.
- Hosting-Muster wie in `frrrosty/mius-wissensmanagement` (`docs/hosting-hostpoint.md`): Konto `ictschu1`, Server unter FreeBSD, SSH mit `-o MACs=hmac-sha2-512`, eigener Deploy-Schlüssel pro Projekt, Secrets nur in der Umgebung `produktion` (nur `main`).
- `APP_DOMAIN` (wird zu `rp_id`) nie ändern: Daran hängen alle Passkeys.

## Ablauf

- Hauptzweig ist `main`. Claude-Sitzungen arbeiten auf einem eigenen `ccr-…`-Zweig und fragen am Ende, ob nach `main` übernommen werden soll (Fast-forward, vorher `main` holen, nie mit Gewalt überschreiben).
- Jeder Push auf `main` startet `.github/workflows/deploy.yml`: zuerst der Ende-zu-Ende-Test, nur wenn er besteht, wird aufgespielt. Ein Push auf `main` ist also eine Veröffentlichung für Marcel.
- Vor jedem Commit lokal testen: Server mit Testkonfiguration starten und `node tests/e2e.js` (siehe README). Neue Funktionen bekommen Prüfungen im Test.
- Bei Änderungen an `app.js`, `style.css` oder anderen App-Dateien die Version in `lib/bootstrap.php` (`APP_VERSION`), in `public/sw.js` (`VERSION`) und in den `?v=`-Angaben in `public/index.html` und `public/fest.html` erhöhen, sonst sehen Marcel und die Gäste die Änderung erst verspätet.
