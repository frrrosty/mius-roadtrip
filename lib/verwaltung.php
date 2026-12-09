<?php
// Werkzeuge für den Verwalter: Beispieldaten zum Ausprobieren und Zurücksetzen vor der Übergabe.
declare(strict_types=1);

const INHALT_TABELLEN = ['orte', 'fotos', 'eingang', 'touren', 'fenster', 'treffen', 'gaeste', 'ausgaben', 'checklisten', 'tagebuch', 'fest_log'];

/** Legt einen kleinen, erkennbaren Beispiel-Datensatz an: alles mit «Beispiel» im Namen. */
function a_beispieldaten(): void {
    $u = braucht_admin();
    $tag = fn(int $n) => date('Y-m-d', strtotime("+$n days"));
    $orte = [
        ['Beispiel: Pont du Gard', 43.9475, 4.5355, 'historisch', 'Römisches Aquädukt. Früh am Morgen kommen, dann ist es ruhig.'],
        ['Beispiel: Les Baux-de-Provence', 43.7440, 4.7950, 'schoen', 'Felsendorf, Carrières de Lumières anschauen.'],
        ['Beispiel: Gorges du Verdon', 43.7500, 6.3300, 'natur', 'Route des Crêtes nur bei gutem Wetter.'],
        ['Beispiel: Menton', 43.7750, 7.5000, 'stadt', 'Altstadt und Zitronen.'],
        ['Beispiel: Stellplatz Annecy', 45.8990, 6.1290, 'stellplatz', 'Ver- und Entsorgung vorhanden.'],
    ];
    $ids = [];
    db()->beginTransaction();
    foreach ($orte as $o) {
        $id = uuid();
        $ids[] = $id;
        upsert('orte', $id, ['titel' => $o[0], 'lat' => $o[1], 'lng' => $o[2], 'kategorie' => $o[3], 'notiz' => $o[4],
            'status' => 'idee', 'link' => null, 'quelle' => 'Beispieldaten'], ['erstellt_von' => $u['id']]);
    }
    upsert('touren', uuid(), ['titel' => 'Beispiel: Herbst in der Provence', 'notiz' => 'Zum Ausprobieren. Vor der Übergabe zurücksetzen.',
        'stopps' => json_encode([
            ['ort_id' => $ids[4], 'datum' => $tag(10), 'naechte' => 1],
            ['ort_id' => $ids[0], 'datum' => $tag(12), 'naechte' => 2],
            ['ort_id' => $ids[1], 'datum' => $tag(14), 'naechte' => 3],
            ['ort_id' => $ids[2], 'datum' => $tag(17), 'naechte' => 2],
            ['ort_id' => $ids[3], 'datum' => $tag(19), 'naechte' => 4],
        ])], []);
    upsert('fenster', uuid(), ['titel' => 'Beispiel: freie Tage', 'von' => $tag(15), 'bis' => $tag(19), 'notiz' => null], ['erstellt_von' => $u['id']]);
    upsert('treffen', uuid(), ['titel' => 'Beispiel: Treffen in Marseille', 'ort_name' => 'Marseille (Flughafen)', 'lat' => 43.439, 'lng' => 5.221,
        'von' => $tag(15), 'bis' => $tag(18), 'anreise' => 'Flug Zürich–Marseille, Ankunft 14.30 Uhr', 'notiz' => null],
        ['status' => 'vorgeschlagen', 'vorgeschlagen_von' => $u['id']]);
    upsert('ausgaben', uuid(), ['datum' => date('Y-m-d'), 'betrag' => 64.5, 'waehrung' => 'EUR', 'kategorie' => 'diesel', 'notiz' => 'Beispiel'], ['erstellt_von' => $u['id']]);
    upsert('ausgaben', uuid(), ['datum' => date('Y-m-d'), 'betrag' => 40, 'waehrung' => 'CHF', 'kategorie' => 'maut', 'notiz' => 'Beispiel: Vignette'], ['erstellt_von' => $u['id']]);
    upsert('tagebuch', uuid(), ['datum' => date('Y-m-d'), 'titel' => 'Beispiel: Erster Eintrag', 'text' => "So sieht ein Tagebucheintrag aus.\nMit Fotos wird er noch schöner.", 'ort_id' => $ids[1]], ['erstellt_von' => $u['id']]);
    db()->prepare('INSERT INTO eingang (id, user_id, text, link, titel, lat, lng, erstellt) VALUES (?,?,?,?,?,?,?,?)')
        ->execute([uuid(), $u['id'], 'Beispiel: Abbaye de Sénanque https://www.google.com/maps/place/Abbaye/@43.9283,5.1878,17z',
            'https://www.google.com/maps/place/Abbaye/@43.9283,5.1878,17z', 'Beispiel: Abbaye de Sénanque', 43.9283, 5.1878, jetzt()]);
    db()->commit();
    antwort(['ok' => true]);
}

/** Löscht alle Inhalte (und auf Wunsch alle anderen Zugänge). Vorher wird gesichert. */
function a_zuruecksetzen(): void {
    $u = braucht_admin();
    bestaetigung_verlangen($u);
    $in = eingabe();
    if (($in['wort'] ?? '') !== 'ZURÜCKSETZEN') fehler('Bitte zur Sicherheit ZURÜCKSETZEN eintippen.');
    $sicherung = sicherung_erstellen(true);
    $fotos = db()->query('SELECT id FROM fotos')->fetchAll();
    db()->beginTransaction();
    foreach (INHALT_TABELLEN as $t) db()->exec("DELETE FROM $t");
    db()->exec("DELETE FROM einstellungen WHERE k LIKE 'fest_%'");
    // Geschenkkarten wieder einlösbar machen (falls beim Testen schon gescannt)
    if (!empty($in['zugaenge'])) db()->exec("DELETE FROM einstellungen WHERE k LIKE 'geschenk_%'");
    if (!empty($in['zugaenge'])) {
        $andere = db()->prepare('SELECT id FROM users WHERE id != ?');
        $andere->execute([$u['id']]);
        foreach ($andere->fetchAll() as $a) {
            foreach (['credentials', 'sitzungen', 'schluessel', 'einladungen'] as $t) db()->prepare("DELETE FROM $t WHERE user_id = ?")->execute([$a['id']]);
            db()->prepare('DELETE FROM users WHERE id = ?')->execute([$a['id']]);
        }
    }
    db()->commit();
    foreach ($fotos as $f) {
        if (ist_uuid($f['id'])) @unlink(cfg('data_dir') . "/fotos/{$f['id']}.jpg");
    }
    antwort(['ok' => true, 'sicherung' => basename((string)$sicherung)]);
}
