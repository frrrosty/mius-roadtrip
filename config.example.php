<?php
// Diese Datei als config.php kopieren und anpassen. config.php gehört NICHT ins Repo.
return [
    // Name, der in der App und auf dem Home-Bildschirm erscheint
    'app_name' => 'Reiseplaner',
    // Domain, unter der die App läuft, ohne https:// und ohne Pfad, z. B. 'reise.mius.ch'.
    // Achtung: Passkeys sind an diese Domain gebunden. Später nicht mehr ändern!
    'rp_id' => 'localhost',
    // Langer Zufallstext für die allererste Einrichtung (mindestens 12 Zeichen).
    // Nach der Einrichtung wird er nicht mehr gebraucht.
    'setup_key' => 'HIER-EINEN-LANGEN-ZUFALLSTEXT-EINSETZEN',
    // Wer hilft, wenn etwas nicht geht (erscheint in Fehlermeldungen und auf der Anmeldeseite)
    'helfer' => 'deinem Helfer',
    'helfer_telefon' => '',
    // Gemütliches Tagespensum mit dem Van, für Warnungen in der Planung
    'km_pro_tag' => 250,
    // Von hier reist die Partnerin an (für Verbindungsvorschläge)
    'heimat' => 'Zürich HB',
    // Ort für Datenbank und Fotos. Am besten ausserhalb des Webordners.
    'data_dir' => __DIR__ . '/data',
    // Nur für lokale Tests ohne HTTPS auf false setzen
    'cookie_secure' => true,
    // Kurzlinks von Google Maps auflösen, um Koordinaten zu finden
    'link_aufloesen' => true,
];
