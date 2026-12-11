# Sicherheit

## Audit vom 5. Dezember 2026 (Version 0.3.0)

Unabhängige Durchsicht des ganzen Codes (Backend, Frontend, `.htaccess`, Deploy-Ablauf), nur lesend, mit einzelnen lokalen Versuchen. Kein Befund mit Schweregrad «hoch». Die Befunde und was daraus wurde:

| Nr. | Schweregrad | Befund | Stand |
|---|---|---|---|
| M1 | mittel | Nach dem Sperren eines Passkeys oder «überall abmelden» blieben Kurzbefehl-Schlüssel und Kalender-Abo gültig. Ein verlorenes Gerät hätte weiter Treffen (Aufenthaltsorte) lesen können. | Behoben: Sperren, Gerät entfernen und «überall abmelden» beenden auch alle anderen Sitzungen, Kurzbefehl und Kalender-Abo. Test vorhanden. |
| M2 | mittel | Gästeseite: Fotos mit riesigen Abmessungen hätten ohne Anmeldung viel Speicher belegt, Fehlversuche wurden nicht gezählt. | Behoben: höchstens 2048 Pixel pro Seite, Masse werden vor dem Entpacken geprüft, jeder Versuch zählt (40 pro 10 Minuten und IP), Anfrage höchstens 3 MB. Test vorhanden. |
| N1 | niedrig | Ein neues Gerät liess sich mit einer bestehenden Sitzung ohne erneute Face-ID-Bestätigung hinzufügen. | Behoben in 0.4.0: Weiteres Gerät hinzufügen, Gerät entfernen und «Test und Übergabe › Zurücksetzen» verlangen eine frische Bestätigung mit dem eigenen Passkey (Einmal-Marke, 5 Minuten gültig). Tests vorhanden. |
| N2 | niedrig | Eine Einladung liess sich durch zwei gleichzeitige Anfragen zweimal einlösen. | Behoben: Einladung wird in einer Transaktion verbraucht. |
| N3 | niedrig | Ein einzelnes Wagenrücklauf-Zeichen konnte im Kalender-Abo eine zusätzliche Zeile erzeugen. | Behoben: wird bei jeder Eingabe und im Kalender entfernt. |
| N4 | niedrig | Unangemeldete Anfragen konnten die Anmelde-Challenges verdrängen. | Behoben: Begrenzung pro IP für Anmelden, Registrieren, Einladung und Gästeseite. |
| N5 | niedrig | «Die andere Person muss bestätigen» hing an einer Angabe des Handys. | Behoben: Der Server vergleicht Datum und Ort selbst. Test vorhanden. |
| N6 | niedrig | Teilen-Schlüssel wurde auch aus der Adresse gelesen (landet in Protokollen). | Behoben: Nur noch im Kopf `Authorization`. Das Kalender-Abo braucht die Adresse weiterhin. |
| N7 | niedrig | Wartende Offline-Änderungen hätten nach einem Kontowechsel auf demselben Gerät unter fremdem Namen gesendet werden können. Fotos blieben ein Jahr im Browser-Cache. | Behoben: Warteschlange gehört einer Person. Fotos noch 7 Tage im Cache. Die lokale Kopie der Daten bleibt bewusst (offline nutzbar). |
| N8 | niedrig | `display_errors` war nicht abgeschaltet. | Behoben: abgeschaltet, Eingaben auf Typ geprüft. Test vorhanden. |
| H1 | Hinweis | Die WebAuthn-Bibliothek akzeptiert auch Subdomains als Herkunft. | Behoben: zusätzliche genaue Prüfung der Herkunft. |
| H2 | Hinweis | Sitzungs-Cookie ohne `__Host-`-Präfix. | Behoben (nur mit HTTPS). Einmalig müssen sich alle neu anmelden. |
| H3 | Hinweis | Auflösen von Google-Maps-Kurzlinks (SSRF). | Gut eingegrenzt, rund 20 Umgehungsversuche erfolglos. Keine Änderung. |
| H4 | Hinweis | Temporärdateien von rsync (`.config.php.XXXX`) waren nicht gesperrt. `api.php` bevorzugte einen `lib/`-Ordner ausserhalb. | Behoben: versteckte Dateien gesperrt, `lib/` im Webordner zuerst. Der Deploy prüft `.htaccess` mit. |
| H5 | Hinweis | Telefonnummer des Helfers stand im Protokoll von GitHub Actions. | Behoben. Auf der Anmeldeseite bleibt sie bewusst sichtbar. |
| H5 | Hinweis | Papierkorb wird nie geleert, Sicherungen enthalten Gelöschtes 30 Tage. | Offen, bewusst («nichts geht verloren»). Bei einem Löschwunsch eines Gasts von Hand löschen. |
| H6 | Hinweis | Actions per Tag statt per Commit-Hash gepinnt. | Offen, geringes Risiko. |
| H7 | Hinweis | Fotos liessen sich mit bekannter ID überschreiben. | Behoben: bestehende Fotos werden nie überschrieben. Test vorhanden. |
| H8 | Hinweis | Ortsstatus im Karten-HTML. | Behoben: nur bekannte Werte. |

Bestätigt ohne Befund: Berechtigungen jeder Aktion, CSRF-Schutz, SQL-Injection, Pfad-Traversal, XSS (alle Texte über `h()`), Sitzungs- und Token-Handling, Service Worker (cacht keine Daten), Deploy-Ablauf (Secrets nur in `produktion`, keine Einschleusung über Variablen).

## Nachtrag 0.4.0 (7. Dezember 2026)

- Neu: Verwalter-Werkzeug «Test und Übergabe». Zurücksetzen löscht alle Inhalte und auf Wunsch alle anderen Zugänge. Schutz: nur Verwalter, Kontrollwort, Bestätigung mit Face ID, vorher automatische Sicherung.
- Neu: «Heute»-Ansicht, Wetter bei Tour-Stopps. Keine neuen externen Dienste.

## Nachtrag 0.5.0 (9. Dezember 2026): Geschenkkarten und feste Tischkarte

- Gedruckte Geschenkkarten (Marcel, seine Frau) legen beim Einlösen den Zugang an und richten den Passkey ein. Einmal einlösbar (atomar über einen eindeutigen Eintrag), Ablauf 31. März 2027, Begrenzung pro IP wie bei normalen Einladungen.
- Die feste Tischkarte fürs Fest gilt bis 10. Januar 2027, mit denselben Grenzen wie die Gästeseite.
- Im Repo stehen nur SHA-256-Fingerabdrücke der Codes (`lib/geschenk_daten.php`). Die Codes selbst (je 256 Bit) stehen nur auf den gedruckten Karten.
- Risiko: Wer eine Geschenkkarte vor Marcel scannt, erhält dessen Zugang. Karten darum bis zur Übergabe im Umschlag lassen. Falls doch: Als Verwalter unter «Zugänge» abschalten, neue Karten erzeugen (neue Fingerabdrücke eintragen, aufspielen).
- Prüfung ohne Einlösen: Ablauf «Live-Prüfung» auf GitHub.

## Daten, die die App nach aussen gibt

- Kartenkacheln: OpenStreetMap (Ausschnitt und IP).
- Ortssuche: Photon von Komoot (Vorschläge beim Tippen, Suchbegriff und IP), bei ausdrücklicher Suche als Rückfall Nominatim.
- Wetter: Open-Meteo (Koordinaten des Orts, gerundet).
- Stellplätze in der Nähe: Overpass/OpenStreetMap (Koordinaten des Orts).
- Keine Konten, keine Schlüssel, keine Werbe- oder Statistikdienste. Fotos werden ohne Metadaten (kein Standort) gespeichert.

## Beim nächsten Audit prüfen

- Ob die Gästeseite nach dem Fest geschlossen wurde (Ablaufdatum).
