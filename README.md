# mius-roadtrip

Reise-App für Marcel unter https://roadtrip.mius.ch, Version 0.5.3.

Web-App fürs iPhone: Orte sammeln, Touren planen, Treffen mit der Partnerin nach ihren freien Tagen abmachen. Konzept und Entstehung: Idee «Camper-Reiseplaner» im Repo [frrrosty/mius-WebAppPlanmning](https://github.com/frrrosty/mius-WebAppPlanmning/blob/main/ideen/camper-reiseplaner.md).

## Was der Prototyp kann

- **Anmeldung mit Passkey (Face ID)**: kein Passwort. Zugang nur über einen Einladungslink, den der Verwalter erstellt (14 Tage gültig, einmal benutzbar). Sitzung bleibt ein Jahr bestehen. Verlorenes iPhone: Verwalter sperrt den Schlüssel, die Person wird sofort abgemeldet.
- **Orte merken**: Name, Punkt per eigenem Standort, Suche (OpenStreetMap) oder Tippen auf die Karte, Art (mit grossen Symbol-Kacheln), Stand (Idee, geplant, besucht), Notiz, Link, Fotos. Liste und Karte mit Filter. Knöpfe «Hierhin fahren» (Apple Karten), Google Maps und Stellplätze (Park4Night).
- **Eingang**: Ideen vom Handy teilen, per iOS-Kurzbefehl im Teilen-Menü oder per Knopf «Kopierten Link einfügen». Koordinaten aus Google-Maps- und Apple-Karten-Links werden erkannt (Kurzlinks wie maps.app.goo.gl werden aufgelöst).
- **Touren**: Stopps mit Ankunftsdatum und Nächten, Reihenfolge mit Pfeilen, Karte, geschätzte Kilometer und Fahrtage, Warnung bei zu langen Tagesetappen (Tagespensum einstellbar) oder unmöglichen Daten. Ganze Route in Google Maps öffnen. Treffen erscheinen in der Zeitleiste.
- **Treffen**: Thurgauer Ferien und Feiertage als Vorschläge, «Da habe ich frei» übernimmt sie als Zeitfenster. Pro Zeitfenster zeigt die App, wo der Reisende laut Plan ist, und schlägt gut erreichbare Treffpunkte vor (Flughäfen mit üblichem Direktflug ab Zürich, Bahnknoten). Vorschlagen und Bestätigen durch die andere Person. Warnung, wenn ein Treffpunkt weit weg vom geplanten Standort liegt. Links zu Zug- und Flugverbindungen. Kalender-Abo für den iPhone-Kalender.
- **DAU-sicher**: grosse Knöpfe und Schrift, Rückfragen vor dem Löschen, «Rückgängig», Papierkorb, Warnung vor ungespeicherten Änderungen, verständliche Fehlermeldungen mit Name und Telefon des Helfers.
- **Ohne Internet**: App startet offline, Einträge werden in einer Warteschlange gesammelt und später gesendet (ohne Doppelte). Zuletzt gesehene Kartenausschnitte bleiben erhalten.
- **Sicherung**: alle Daten als JSON, Orte als GPX.
- **Neu in 0.5.0**: Geschenkkarten mit QR-Code für Marcel und seine Frau (legen beim Einlösen den Zugang an, kein Schritt des Verwalters nötig). Feste Tischkarte fürs Fest. Beispieldaten werden einmalig automatisch entfernt. Safari-Test (WebKit) bei jedem Push, Ablauf «Live-Prüfung» für die gedruckten Codes. Übergabe: `UEBERGABE.md`.
- **Neu in 0.4.0**: Startseite «Heute» (wo laut Plan, nächster Halt, nächstes Treffen, offene Bestätigungen, Schnell erfassen). Wetter bei Tour-Stopps der nächsten 16 Tage. Verwalter-Werkzeug «Test und Übergabe»: Beispieldaten anlegen und vor der Übergabe alles zurücksetzen (mit Sicherung). Weiteres Gerät, Gerät entfernen und Zurücksetzen verlangen eine Bestätigung mit Face ID. Testanleitung: `TESTPLAN.md`.
- **Neu in 0.3.0**: Wetter für jeden Ort und jedes Treffen (Open-Meteo, ohne Schlüssel). Stellplätze, Wasser und Entsorgung in 15 km Umkreis aus OpenStreetMap, mit einem Tipp als Ort merken. Ausgaben (Diesel, Maut, Stellplatz …) mit Summen pro Währung und Monat. Checklisten mit Vorlagen für den Marco Polo (Losfahren, Grenze, Wartung, Packliste). Tagebuch mit Text, Ort und Fotos. Länderinfos (Tempo, Maut, Umweltzonen) für 18 Länder. Reise in Zahlen. «Meine Geräte»: iPad oder Windows-PC selbst hinzufügen, verlorenes Gerät überall abmelden. Verwalter kann Zugänge umbenennen und abschalten. Sicherheitsaudit mit Korrekturen, siehe `SICHERHEIT.md`.
- **Fest-QR-Code (neu in 0.2.0)**: Der Verwalter erstellt unter «Mehr › QR-Code fürs Fest» einen Code mit Titel, Text und Ablaufdatum und druckt ihn als A5-Karte. Gäste scannen ihn und schenken ohne Anmeldung einen Lieblingsort (mit Suche auf der Karte), ein paar Worte und auf Wunsch ein Foto. Die Orte landen mit Absender («Tipp von: Tante Rosmarie (Fest zum 60.)») in der Ortsliste, alles zusammen im «Gästebuch vom Fest». Schutz: geheimer Schlüssel im Code, nach dem Ablaufdatum geschlossen, jederzeit sofort schliessbar oder neu erstellbar, Mengenbegrenzung, Einträge löschbar (Papierkorb).

## Aufbau

```
public/          Inhalt des Webordners (auf Hostpoint kommen lib/ und werkzeuge/ dazu, siehe werkzeuge/paket.sh)
  index.html, app.js, style.css, sw.js, manifest.webmanifest, treffpunkte.js, Icons
  api.php        einziger Server-Einstieg
  vendor/leaflet Kartenbibliothek (lokal, kein CDN)
lib/             PHP-Logik (auf dem Server per .htaccess gesperrt)
  webauthn/      lbuchs/WebAuthn 2.2.0 (MIT), unverändert
  ferien_tg.php  Thurgauer Ferien und Feiertage
data/            lokal: SQLite-Datenbank und Fotos (auf dem Server ~/roadtrip-daten, nicht im Repo)
config.php       Einstellungen (nicht im Repo; auf dem Server schreibt sie der Deploy, Vorlage: config.example.php)
tests/e2e.js     Ende-zu-Ende-Test mit Playwright
```

Technik bewusst schlicht und pflegearm: PHP 8 mit SQLite, Vanilla-JavaScript ohne Build-Schritt, keine externen Dienste mit Schlüssel. Läuft auf gewöhnlichem Shared Hosting.

## Lokal starten und testen

```bash
cp config.example.php config.php    # setup_key setzen, cookie_secure => false für http://localhost
php -S localhost:8080 -t public
# Browser: http://localhost:8080 (Passkeys funktionieren auf localhost auch ohne HTTPS)

# Test (Server mit eigener Testkonfiguration und leerem Datenordner starten):
RP_CONFIG=/pfad/zu/test-config.php php -S localhost:8080 -t public
node tests/e2e.js http://localhost:8080
```

Der Test spielt drei Personen mit simuliertem iPhone und virtuellem Passkey durch: Einrichtung, Einladungen, Orte mit Foto, Tour, Teilen per Kurzbefehl, freie Tage, Treffen vorschlagen und bestätigen, Kalender, Papierkorb, Offline, An- und Abmelden, Sicherheitsprüfungen, Export. Seit 0.2.0 kommt das Fest dazu (Gästeseite, Druckkarte, Ablauf, Gästebuch). Stand 2026-12-09: 124 von 124 Prüfungen bestanden (Chrome), dazu 16 von 16 im Safari-Test (WebKit) (inklusive Heute, Wetter, Stellplätze, Ausgaben, Checklisten, Tagebuch, weiteres Gerät mit Face-ID-Bestätigung, Zugänge verwalten, Test und Übergabe, Sicherheitskorrekturen). Die Testkonfiguration braucht `setup_key => 'test-einrichtung-123456'`.

## Aufschalten auf roadtrip.mius.ch (Hostpoint)

Gleiches Muster wie `mius-wissensmanagement` (dort `docs/hosting-hostpoint.md`): kein Terminal nötig, alles im Hostpoint Control Panel und auf github.com. Was auf dem Server passieren muss (Dateien, Konfiguration, Datenordner, Cronjob für die Sicherung), erledigt der Ablauf `.github/workflows/deploy.yml`.

Hostpoint-Konto: `ictschu1` (gleich wie FOTIZIIT, ShutterCall und MIUS). Der Server läuft unter FreeBSD.

```
/home/ictschu1/
├── www/roadtrip.mius.ch/    Webverzeichnis (von Hostpoint vorgegeben): App-Dateien, dazu lib/, werkzeuge/, config.php
│                            (per .htaccess gesperrt; config.php schreibt der Deploy aus den Secrets)
└── roadtrip-daten/          Datenbank, Fotos, Sicherungen: ausserhalb des Webs, der Deploy rührt sie nie an
```

**1. Hostpoint Control Panel**
1. Domain `roadtrip.mius.ch` anlegen. Am vorgeschlagenen Verzeichnis `www/roadtrip.mius.ch` nichts ändern.
2. SSL (Let's Encrypt) aktivieren und PHP 8.3 oder höher wählen.
3. Eigenen Deploy-Schlüssel erzeugen (PowerShell, eine Zeile):
   ```
   ssh-keygen -t ed25519 -C "github-deploy-roadtrip" -f $HOME\.ssh\roadtrip_deploy -N '""'
   ```
   Im Explorer `C:\Users\<du>\.ssh\` öffnen. Den Inhalt von `roadtrip_deploy.pub` (mit dem Editor öffnen) im Control Panel unter SSH-Schlüssel hinzufügen. `roadtrip_deploy` (ohne Endung) ist der private Teil für GitHub.

**2. GitHub, Umgebung `produktion`**

Settings › Environments › New environment `produktion`, unter «Deployment branches and tags» nur `main` zulassen. Dort unter Environment secrets:

| Secret | Inhalt |
|---|---|
| `SSH_HOST` | gleicher Wert wie bei ShutterCall und MIUS, vermutlich `ictschu1.ssh.cloud.hostpoint.ch` |
| `SSH_USER` | `ictschu1` |
| `SSH_PRIVATE_KEY` | Inhalt von `roadtrip_deploy`, ganz, inklusive `-----BEGIN` und `-----END` |
| `SSH_KNOWN_HOSTS` | kommt aus Schritt 3 |
| `SETUP_TOKEN` | zufälliger Code mit mindestens 20 Zeichen aus dem Passwortmanager, für die Erste Einrichtung im Browser |

Variables (nur nötig, wenn der Standard nicht passt): `WEB_ROOT` (Standard `www/roadtrip.mius.ch`), `APP_DOMAIN` (Standard `roadtrip.mius.ch`, nie mehr ändern), `APP_NAME` (Standard `Roadtrip`), `HELFER` (Standard `Samuel`), `HELFER_TELEFON`, `PHP_BIN` (Standard `/usr/bin/php`).

**3. Server-Schlüssel bestätigen**

Actions › Server-Schlüssel › Run workflow. Im Protokoll den Block zwischen den Linien kopieren und als Secret `SSH_KNOWN_HOSTS` speichern.

**4. Erster Deploy**

Actions › Testen und aufspielen › Run workflow. Der Ablauf testet, lädt hoch, schreibt `config.php`, legt `~/roadtrip-daten` an, prüft den Server und ruft am Schluss die App auf.

**5. Im Browser**
1. https://roadtrip.mius.ch öffnen, «Erste Einrichtung» mit eigenem Namen und dem `SETUP_TOKEN`, eigenes Gerät als Schlüssel einrichten.
2. «Mehr › Zugänge verwalten»: Testzugänge zum Ausprobieren anlegen. Die echten Zugänge für Marcel und seine Frau erst nach dem Testen.
3. «Mehr › QR-Code fürs Fest»: Code erstellen, Karte drucken, mit einem fremden Handy testen.

**Nach dem Testen frisch starten:** Im Control Panel (Dateimanager) den Ordner `roadtrip-daten` umbenennen, zum Beispiel in `roadtrip-daten-test`. Beim nächsten Aufruf entsteht eine leere Datenbank, und die Erste Einrichtung erscheint wieder. In den Passwörtern der eigenen Geräte die alten Passkeys für roadtrip.mius.ch löschen.

**Wenn etwas nicht geht:** Umleitungsschleife nach dem ersten Deploy: in `public/.htaccess` die zwei Zeilen unter «Immer HTTPS» entfernen und pushen. «Schlüssel stimmt nicht» beim iOS-Kurzbefehl, obwohl er stimmt: Hostpoint reicht den Authorization-Kopf nicht weiter, dann melden.

## Fahrplan bis zum Fest am 12. Dezember

1. 30. November: roadtrip.mius.ch mit SSH anlegen. Bis etwa 5. Dezember: aufschalten, eigenen Zugang einrichten, auf dem eigenen iPhone durchspielen (Face ID, Orte, Kurzbefehl, Kalender).
2. QR-Code fürs Fest erstellen (Gültig bis z. B. 31. Dezember, damit auch Nachzügler noch schreiben können), Karte drucken und vorher mit einem fremden Handy testen.
3. Ein paar Einträge vorab sammeln (Familie), damit die App bei der Übergabe nicht leer ist.
4. Am Fest: Karten auf die Tische, Gäste schreiben. Die Einladung für den Schwager selbst erst bei der Übergabe einrichten, zusammen mit ihm.
5. Nach dem Fest: Gästeseite schliessen.

## Bekannte Grenzen

- **Thurgauer Schulferien** sind nur für Herbst 2026 bis Ende 2027 eingetragen und stammen aus Drittquellen, nicht aus dem offiziellen Plan (av.tg.ch war aus der Testumgebung nicht erreichbar). In der App steht «bitte prüfen». Vor der Übergabe mit dem offiziellen Plan abgleichen und bis 2031 ergänzen (`lib/ferien_tg.php`).
- **Kilometer sind geschätzt** (Luftlinie × 1,25), keine echte Routenberechnung. Für den Van genügt das zur Planung, die genaue Route liefert Google oder Apple Maps.
- **Treffpunkt-Liste** ist von Hand gepflegt (`public/treffpunkte.js`). «Meist Direktflug ab Zürich» ist eine Faustregel, Flugpläne ändern sich.
- **Kurzbefehl** muss einmal von Hand gebaut werden. Eine fertige iCloud-Kurzbefehl-Datei wäre bequemer, kann aber nur auf einem Apple-Gerät erstellt werden.
- **Fotos** werden verkleinert und ohne Metadaten gespeichert (kein Standort im Bild).
- Noch nicht auf einem echten iPhone getestet. Das ist der nächste Schritt.
