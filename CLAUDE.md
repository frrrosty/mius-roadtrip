# Hinweise für Claude

Roadtrip: Reise-App für Marcel (Camper-Reise mit dem Marco Polo), Geschenk zum 60. Läuft unter https://roadtrip.mius.ch (Hostpoint). Konzept und Entstehung: Idee «Camper-Reiseplaner» im Repo `frrrosty/mius-WebAppPlanmning`.

## Grundsätze

- Kommunikation, Oberfläche, Kommentare und Commits auf Deutsch in Schweizer Rechtschreibung (immer «ss», nie «ß»).
- Marcel ist nicht technikaffin: grosse Knöpfe, klare Sätze, Rückfrage vor dem Löschen, nichts geht verloren (Papierkorb, Offline-Warteschlange). Neue Funktionen nur, wenn sie im Gebrauch fehlen, nicht auf Vorrat.
- Pflegearm bleiben: PHP 8 und SQLite, Vanilla-JavaScript ohne Build-Schritt, Bibliotheken lokal unter `public/vendor/` (kein CDN). Keine Dienste, die einen Schlüssel oder ein Abo brauchen.
- Texte aus Datenbank oder Eingaben nie als HTML einsetzen. Im Frontend immer über `h()` (setzt Text), im Backend über `txt()`, `zahl()`, `datum()` prüfen.

## Aufbau

- `public/` ist der Webordner (Document Root). `lib/`, `werkzeuge/`, `config.php` und `data/` liegen darüber und sind nicht öffentlich.
- `config.php` und `data/` gibt es nur auf dem Server. Nie einchecken, nie überschreiben.
- `rp_id` in der Server-Konfiguration nie ändern: Daran hängen alle Passkeys.

## Ablauf

- Hauptzweig ist `main`. Claude-Sitzungen arbeiten auf einem eigenen `ccr-…`-Zweig und fragen am Ende, ob nach `main` übernommen werden soll (Fast-forward, vorher `main` holen, nie mit Gewalt überschreiben).
- Jeder Push auf `main` startet `.github/workflows/deploy.yml`: zuerst der Ende-zu-Ende-Test, nur wenn er besteht, wird aufgespielt. Ein Push auf `main` ist also eine Veröffentlichung für Marcel.
- Vor jedem Commit lokal testen: Server mit Testkonfiguration starten und `node tests/e2e.js` (siehe README). Neue Funktionen bekommen Prüfungen im Test.
- Bei Änderungen an `app.js`, `style.css` oder anderen App-Dateien die Version in `lib/bootstrap.php` (`APP_VERSION`) und in `public/sw.js` (`VERSION`) erhöhen, sonst sieht Marcel die Änderung erst verspätet.
