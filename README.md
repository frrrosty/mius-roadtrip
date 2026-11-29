# Camper-Reiseplaner (Prototyp 0.2.0)

Web-App fürs iPhone: Orte sammeln, Touren planen, Treffen mit der Partnerin nach ihren freien Tagen abmachen. Konzept: [`ideen/camper-reiseplaner.md`](../../ideen/camper-reiseplaner.md).

## Was der Prototyp kann

- **Anmeldung mit Passkey (Face ID)**: kein Passwort. Zugang nur über einen Einladungslink, den der Verwalter erstellt (14 Tage gültig, einmal benutzbar). Sitzung bleibt ein Jahr bestehen. Verlorenes iPhone: Verwalter sperrt den Schlüssel, die Person wird sofort abgemeldet.
- **Orte merken**: Name, Punkt per eigenem Standort, Suche (OpenStreetMap) oder Tippen auf die Karte, Art (mit grossen Symbol-Kacheln), Stand (Idee, geplant, besucht), Notiz, Link, Fotos. Liste und Karte mit Filter. Knöpfe «Hierhin fahren» (Apple Karten), Google Maps und Stellplätze (Park4Night).
- **Eingang**: Ideen vom Handy teilen, per iOS-Kurzbefehl im Teilen-Menü oder per Knopf «Kopierten Link einfügen». Koordinaten aus Google-Maps- und Apple-Karten-Links werden erkannt (Kurzlinks wie maps.app.goo.gl werden aufgelöst).
- **Touren**: Stopps mit Ankunftsdatum und Nächten, Reihenfolge mit Pfeilen, Karte, geschätzte Kilometer und Fahrtage, Warnung bei zu langen Tagesetappen (Tagespensum einstellbar) oder unmöglichen Daten. Ganze Route in Google Maps öffnen. Treffen erscheinen in der Zeitleiste.
- **Treffen**: Thurgauer Ferien und Feiertage als Vorschläge, «Da habe ich frei» übernimmt sie als Zeitfenster. Pro Zeitfenster zeigt die App, wo der Reisende laut Plan ist, und schlägt gut erreichbare Treffpunkte vor (Flughäfen mit üblichem Direktflug ab Zürich, Bahnknoten). Vorschlagen und Bestätigen durch die andere Person. Warnung, wenn ein Treffpunkt weit weg vom geplanten Standort liegt. Links zu Zug- und Flugverbindungen. Kalender-Abo für den iPhone-Kalender.
- **DAU-sicher**: grosse Knöpfe und Schrift, Rückfragen vor dem Löschen, «Rückgängig», Papierkorb, Warnung vor ungespeicherten Änderungen, verständliche Fehlermeldungen mit Name und Telefon des Helfers.
- **Ohne Internet**: App startet offline, Einträge werden in einer Warteschlange gesammelt und später gesendet (ohne Doppelte). Zuletzt gesehene Kartenausschnitte bleiben erhalten.
- **Sicherung**: alle Daten als JSON, Orte als GPX.
- **Fest-QR-Code (neu in 0.2.0)**: Der Verwalter erstellt unter «Mehr › QR-Code fürs Fest» einen Code mit Titel, Text und Ablaufdatum und druckt ihn als A5-Karte. Gäste scannen ihn und schenken ohne Anmeldung einen Lieblingsort (mit Suche auf der Karte), ein paar Worte und auf Wunsch ein Foto. Die Orte landen mit Absender («Tipp von: Tante Rosmarie (Fest zum 60.)») in der Ortsliste, alles zusammen im «Gästebuch vom Fest». Schutz: geheimer Schlüssel im Code, nach dem Ablaufdatum geschlossen, jederzeit sofort schliessbar oder neu erstellbar, Mengenbegrenzung, Einträge löschbar (Papierkorb).

## Aufbau

```
public/          Webordner (Document Root)
  index.html, app.js, style.css, sw.js, manifest.webmanifest, treffpunkte.js, Icons
  api.php        einziger Server-Einstieg
  vendor/leaflet Kartenbibliothek (lokal, kein CDN)
lib/             PHP-Logik, ausserhalb des Webordners
  webauthn/      lbuchs/WebAuthn 2.2.0 (MIT), unverändert
  ferien_tg.php  Thurgauer Ferien und Feiertage
data/            SQLite-Datenbank und Fotos (wird automatisch angelegt, nicht im Repo)
config.php       Einstellungen (nicht im Repo, Vorlage: config.example.php)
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

Der Test spielt drei Personen mit simuliertem iPhone und virtuellem Passkey durch: Einrichtung, Einladungen, Orte mit Foto, Tour, Teilen per Kurzbefehl, freie Tage, Treffen vorschlagen und bestätigen, Kalender, Papierkorb, Offline, An- und Abmelden, Sicherheitsprüfungen, Export. Seit 0.2.0 kommt das Fest dazu (Gästeseite, Druckkarte, Ablauf, Gästebuch). Stand 2026-11-29: 69 von 69 Prüfungen bestanden. Die Testkonfiguration braucht `setup_key => 'test-einrichtung-123456'`.

## Aufschalten (z. B. reise.mius.ch)

1. Subdomain mit HTTPS einrichten. Document Root auf `public/` setzen, `lib/`, `data/` und `config.php` liegen eine Ebene darüber.
2. `config.php` anlegen: `rp_id` = Domain (z. B. `reise.mius.ch`), langer `setup_key`, `helfer` und `helfer_telefon`. **`rp_id` später nie ändern**, sonst sind alle Passkeys ungültig.
3. Seite öffnen, «Erste Einrichtung» mit Name und `setup_key`, eigenes iPhone als Schlüssel einrichten.
4. Unter «Mehr › Zugänge verwalten» Zugänge für Schwager (Reisender) und Partnerin erstellen und Einladungslinks schicken.
5. Bei der Übergabe gemeinsam: App zum Home-Bildschirm hinzufügen, Kurzbefehl einrichten (Anleitung in der App unter «Mehr › Teilen vom iPhone einrichten»), Kalender abonnieren.

Hinweis: Die `.htaccess` erzwingt HTTPS. Falls der Hoster HTTPS über einen Proxy macht und es eine Umleitungsschleife gibt, die zwei HTTPS-Zeilen entfernen.

## Fahrplan bis zum Fest am 12. Dezember

1. Bis etwa 5. Dezember: Subdomain aufschalten, eigenen Zugang einrichten, auf dem eigenen iPhone durchspielen (Face ID, Orte, Kurzbefehl, Kalender).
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
