<?php
// Orte, Touren, freie Zeitfenster, Treffen, Eingang, Fotos, Export.
declare(strict_types=1);

const KATEGORIEN = ['schoen', 'historisch', 'natur', 'stadt', 'baden', 'wandern', 'essen', 'stellplatz', 'service', 'sonstiges'];
const ORT_STATUS = ['idee', 'geplant', 'besucht'];
const TREFFEN_STATUS = ['vorgeschlagen', 'bestaetigt', 'erledigt', 'abgesagt'];
const AUSGABEN_KATEGORIEN = ['diesel', 'maut', 'stellplatz', 'essen', 'einkauf', 'faehre', 'service', 'sonstiges'];
const WAEHRUNGEN = ['CHF', 'EUR', 'GBP', 'NOK', 'SEK', 'DKK', 'CZK', 'HUF', 'PLN'];

function a_stand(): void {
    $u = braucht_user();
    $db = db();
    try { sicherung_erstellen(); } catch (Throwable $e) { error_log('Reiseplaner Sicherung: ' . $e->getMessage()); }
    $orte = $db->query('SELECT * FROM orte ORDER BY erstellt DESC')->fetchAll();
    $fotos = $db->query('SELECT id, ort_id FROM fotos WHERE geloescht IS NULL ORDER BY erstellt')->fetchAll();
    $proOrt = [];
    foreach ($fotos as $f) $proOrt[$f['ort_id']][] = $f['id'];
    foreach ($orte as &$o) $o['fotos'] = $proOrt[$o['id']] ?? [];
    unset($o);
    $tagebuch = $db->query('SELECT * FROM tagebuch ORDER BY datum DESC, erstellt DESC')->fetchAll();
    foreach ($tagebuch as &$e) $e['fotos'] = $proOrt[$e['id']] ?? [];
    unset($e);
    $checklisten = $db->query('SELECT * FROM checklisten ORDER BY erstellt')->fetchAll();
    foreach ($checklisten as &$c) $c['punkte'] = json_decode($c['punkte'], true) ?: [];
    unset($c);
    $touren = $db->query('SELECT * FROM touren ORDER BY erstellt')->fetchAll();
    foreach ($touren as &$t) $t['stopps'] = json_decode($t['stopps'], true) ?: [];
    unset($t);
    antwort([
        'ich' => ['id' => $u['id'], 'name' => $u['name'], 'rolle' => $u['rolle']],
        'personen' => $db->query("SELECT id, name, rolle FROM users WHERE aktiv = 1")->fetchAll(),
        'orte' => $orte,
        'touren' => $touren,
        'fenster' => $db->query('SELECT * FROM fenster ORDER BY von')->fetchAll(),
        'treffen' => $db->query('SELECT * FROM treffen ORDER BY von')->fetchAll(),
        'eingang' => $db->query('SELECT * FROM eingang WHERE erledigt IS NULL ORDER BY erstellt DESC')->fetchAll(),
        'gaeste' => $db->query('SELECT * FROM gaeste ORDER BY erstellt DESC')->fetchAll(),
        'ausgaben' => $db->query('SELECT * FROM ausgaben ORDER BY datum DESC, erstellt DESC')->fetchAll(),
        'checklisten' => $checklisten,
        'tagebuch' => $tagebuch,
        'ferien' => require __DIR__ . '/ferien_tg.php',
        'einstellungen' => ['km_pro_tag' => (int)cfg('km_pro_tag'), 'app_name' => cfg('app_name'), 'helfer' => cfg('helfer'), 'helfer_telefon' => cfg('helfer_telefon'), 'heimat' => cfg('heimat')],
        'version' => APP_VERSION,
        'zeit' => jetzt(),
    ]);
}

/** Speichert einen Datensatz (neu oder bestehend). Die ID kommt vom Handy, damit Offline-Einträge nicht doppelt entstehen. */
function a_speichern(): void {
    $u = braucht_user();
    $in = eingabe();
    $art = $in['art'] ?? '';
    $d = is_array($in['daten'] ?? null) ? $in['daten'] : [];
    $id = $d['id'] ?? '';
    if (!ist_uuid($id)) fehler('Ungültige ID.');
    $jetzt = jetzt();

    switch ($art) {
        case 'ort':
            $titel = txt($d['titel'] ?? '', 200);
            if (!$titel) fehler('Bitte einen Namen für den Ort eingeben.');
            $felder = [
                'titel' => $titel,
                'lat' => zahl($d['lat'] ?? null, -90, 90),
                'lng' => zahl($d['lng'] ?? null, -180, 180),
                'kategorie' => in_array($d['kategorie'] ?? '', KATEGORIEN, true) ? $d['kategorie'] : 'sonstiges',
                'notiz' => txt($d['notiz'] ?? '', 5000),
                'status' => in_array($d['status'] ?? '', ORT_STATUS, true) ? $d['status'] : 'idee',
                'link' => link_ok($d['link'] ?? null),
                'quelle' => txt($d['quelle'] ?? '', 200),
            ];
            upsert('orte', $id, $felder, ['erstellt_von' => $u['id']]);
            break;
        case 'tour':
            $titel = txt($d['titel'] ?? '', 200);
            if (!$titel) fehler('Bitte einen Namen für die Tour eingeben.');
            $stopps = [];
            foreach (array_slice(is_array($d['stopps'] ?? null) ? $d['stopps'] : [], 0, 300) as $s) {
                if (!is_array($s) || !ist_uuid($s['ort_id'] ?? null)) continue;
                $stopps[] = [
                    'ort_id' => $s['ort_id'],
                    'datum' => datum($s['datum'] ?? null),
                    'naechte' => (int)max(0, min(60, (int)($s['naechte'] ?? 0))),
                ];
            }
            upsert('touren', $id, ['titel' => $titel, 'notiz' => txt($d['notiz'] ?? '', 5000), 'stopps' => json_encode($stopps)], []);
            break;
        case 'fenster':
            $von = datum($d['von'] ?? null);
            $bis = datum($d['bis'] ?? null);
            if (!$von || !$bis) fehler('Bitte Anfang und Ende wählen.');
            if ($bis < $von) fehler('Das Ende liegt vor dem Anfang.');
            upsert('fenster', $id, ['titel' => txt($d['titel'] ?? '', 120) ?: 'Frei', 'von' => $von, 'bis' => $bis, 'notiz' => txt($d['notiz'] ?? '', 2000)], ['erstellt_von' => $u['id']]);
            break;
        case 'treffen':
            $von = datum($d['von'] ?? null);
            $bis = datum($d['bis'] ?? null) ?: $von;
            if (!$von) fehler('Bitte ein Datum für das Treffen wählen.');
            if ($bis < $von) fehler('Das Ende liegt vor dem Anfang.');
            $titel = txt($d['titel'] ?? '', 200) ?: (txt($d['ort_name'] ?? '', 200) ?: 'Treffen');
            $felder = [
                'titel' => $titel,
                'ort_name' => txt($d['ort_name'] ?? '', 200),
                'lat' => zahl($d['lat'] ?? null, -90, 90),
                'lng' => zahl($d['lng'] ?? null, -180, 180),
                'von' => $von, 'bis' => $bis,
                'anreise' => txt($d['anreise'] ?? '', 2000),
                'notiz' => txt($d['notiz'] ?? '', 5000),
            ];
            $st = db()->prepare('SELECT * FROM treffen WHERE id = ?');
            $st->execute([$id]);
            $vorher = $st->fetch();
            upsert('treffen', $id, $felder, ['status' => 'vorgeschlagen', 'vorgeschlagen_von' => $u['id']]);
            if ($vorher) {
                // Wer Datum oder Ort ändert, schlägt das Treffen neu vor: Bestätigen muss dann die andere Person.
                // Der Server vergleicht selbst, statt sich auf eine Angabe des Handys zu verlassen.
                $anders = $vorher['von'] !== $felder['von'] || $vorher['bis'] !== $felder['bis']
                    || (string)$vorher['lat'] !== (string)$felder['lat'] || (string)$vorher['lng'] !== (string)$felder['lng'];
                if ($anders && in_array($vorher['status'], ['vorgeschlagen', 'bestaetigt'], true)) {
                    db()->prepare("UPDATE treffen SET status = 'vorgeschlagen', vorgeschlagen_von = ?, bestaetigt_von = NULL WHERE id = ?")->execute([$u['id'], $id]);
                }
            }
            break;
        case 'ausgabe':
            $datum = datum($d['datum'] ?? null);
            $betrag = zahl($d['betrag'] ?? null, 0, 1000000);
            if (!$datum) fehler('Bitte ein Datum wählen.');
            if ($betrag === null || $betrag <= 0) fehler('Bitte einen Betrag eingeben.');
            upsert('ausgaben', $id, [
                'datum' => $datum, 'betrag' => round($betrag, 2),
                'waehrung' => in_array($d['waehrung'] ?? '', WAEHRUNGEN, true) ? $d['waehrung'] : 'EUR',
                'kategorie' => in_array($d['kategorie'] ?? '', AUSGABEN_KATEGORIEN, true) ? $d['kategorie'] : 'sonstiges',
                'notiz' => txt($d['notiz'] ?? '', 500),
            ], ['erstellt_von' => $u['id']]);
            break;
        case 'checkliste':
            $titel = txt($d['titel'] ?? '', 120);
            if (!$titel) fehler('Bitte einen Namen für die Liste eingeben.');
            $punkte = [];
            foreach (array_slice(is_array($d['punkte'] ?? null) ? $d['punkte'] : [], 0, 200) as $pkt) {
                if (!is_array($pkt)) continue;
                $text = txt($pkt['text'] ?? '', 200);
                if (!$text) continue;
                $punkte[] = ['text' => $text, 'erledigt' => !empty($pkt['erledigt'])];
            }
            upsert('checklisten', $id, ['titel' => $titel, 'punkte' => json_encode($punkte, JSON_UNESCAPED_UNICODE)], []);
            break;
        case 'tagebuch':
            $datum = datum($d['datum'] ?? null);
            if (!$datum) fehler('Bitte ein Datum wählen.');
            $text = txt($d['text'] ?? '', 20000);
            $titel = txt($d['titel'] ?? '', 200);
            if (!$text && !$titel) fehler('Bitte etwas schreiben.');
            upsert('tagebuch', $id, [
                'datum' => $datum, 'titel' => $titel, 'text' => $text,
                'ort_id' => ist_uuid($d['ort_id'] ?? null) ? $d['ort_id'] : null,
            ], ['erstellt_von' => $u['id']]);
            break;
        default:
            fehler('Unbekannte Art.');
    }
    antwort(['ok' => true, 'zeit' => $jetzt]);
}

/** Fügt ein oder aktualisiert. Gibt true zurück, wenn neu. */
function upsert(string $tabelle, string $id, array $felder, array $nurNeu): bool {
    $db = db();
    $st = $db->prepare("SELECT id FROM $tabelle WHERE id = ?");
    $st->execute([$id]);
    $jetzt = jetzt();
    if ($st->fetch()) {
        $set = implode(', ', array_map(fn($k) => "$k = ?", array_keys($felder)));
        $db->prepare("UPDATE $tabelle SET $set, geaendert = ? WHERE id = ?")->execute([...array_values($felder), $jetzt, $id]);
        return false;
    }
    $alle = $felder + $nurNeu + ['id' => $id, 'erstellt' => $jetzt, 'geaendert' => $jetzt];
    $cols = implode(', ', array_keys($alle));
    $q = implode(', ', array_fill(0, count($alle), '?'));
    $db->prepare("INSERT INTO $tabelle ($cols) VALUES ($q)")->execute(array_values($alle));
    return true;
}

function tabelle_fuer(string $art): string {
    $map = ['ort' => 'orte', 'tour' => 'touren', 'fenster' => 'fenster', 'treffen' => 'treffen', 'foto' => 'fotos', 'gast' => 'gaeste', 'ausgabe' => 'ausgaben', 'checkliste' => 'checklisten', 'tagebuch' => 'tagebuch'];
    if (!isset($map[$art])) fehler('Unbekannte Art.');
    return $map[$art];
}

/** Löschen heisst: in den Papierkorb. Nichts geht endgültig verloren. */
function a_loeschen(): void {
    braucht_user();
    $in = eingabe();
    $t = tabelle_fuer((string)($in['art'] ?? ''));
    if (!ist_uuid($in['id'] ?? null)) fehler('Ungültige ID.');
    db()->prepare("UPDATE $t SET geloescht = ? WHERE id = ? AND geloescht IS NULL")->execute([jetzt(), $in['id']]);
    antwort(['ok' => true]);
}

function a_wiederherstellen(): void {
    braucht_user();
    $in = eingabe();
    $t = tabelle_fuer((string)($in['art'] ?? ''));
    if (!ist_uuid($in['id'] ?? null)) fehler('Ungültige ID.');
    db()->prepare("UPDATE $t SET geloescht = NULL WHERE id = ?")->execute([$in['id']]);
    antwort(['ok' => true]);
}

function a_treffen_status(): void {
    $u = braucht_user();
    $in = eingabe();
    if (!ist_uuid($in['id'] ?? null)) fehler('Ungültige ID.');
    $status = $in['status'] ?? '';
    if (!in_array($status, TREFFEN_STATUS, true)) fehler('Unbekannter Status.');
    $st = db()->prepare('SELECT * FROM treffen WHERE id = ?');
    $st->execute([$in['id']]);
    $t = $st->fetch();
    if (!$t) fehler('Dieses Treffen gibt es nicht.', 404);
    if ($status === 'bestaetigt' && $t['vorgeschlagen_von'] === $u['id'] && $u['rolle'] !== 'admin') {
        fehler('Bestätigen muss die andere Person.', 403);
    }
    db()->prepare('UPDATE treffen SET status = ?, bestaetigt_von = ?, geaendert = ? WHERE id = ?')
        ->execute([$status, $status === 'bestaetigt' ? $u['id'] : $t['bestaetigt_von'], jetzt(), $in['id']]);
    antwort(['ok' => true]);
}

// ---------- Eingang: Ideen vom Handy ----------

function a_eingang_neu(): void {
    // Zwei Wege: aus der App (angemeldet) oder per iOS-Kurzbefehl mit persönlichem Schlüssel.
    $u = aktueller_user();
    $perKurzbefehl = false;
    if (!$u) {
        $u = persoenlicher_schluessel('teilen');
        $perKurzbefehl = true;
    }
    if (!$u) fehler('Der Teilen-Schlüssel stimmt nicht. Bitte in der App unter «Mehr» neu einrichten.', 401);
    $in = eingabe();
    if (!$in && !empty($_GET['text'])) $in = ['text' => $_GET['text']];
    $text = txt($in['text'] ?? ($in['url'] ?? ''), 5000) ?? '';
    $id = ist_uuid($in['id'] ?? null) ? $in['id'] : uuid();
    if ($text === '' && !isset($in['lat'])) fehler('Es wurde nichts mitgeschickt.');

    $link = null;
    if (preg_match('#https?://[^\s<>"]+#i', $text, $m)) $link = rtrim($m[0], '.,;)');
    $titel = trim(preg_replace('#https?://[^\s<>"]+#i', '', $text) ?? '');
    $lat = zahl($in['lat'] ?? null, -90, 90);
    $lng = zahl($in['lng'] ?? null, -180, 180);
    if ($link && $lat === null) {
        $info = karten_link_auswerten($link);
        if ($info) {
            $lat = $info['lat'] ?? null;
            $lng = $info['lng'] ?? null;
            if (!$titel && !empty($info['titel'])) $titel = $info['titel'];
        }
    }
    $titel = txt($titel, 200);
    $st = db()->prepare('SELECT id FROM eingang WHERE id = ?');
    $st->execute([$id]);
    if (!$st->fetch()) {
        db()->prepare('INSERT INTO eingang (id, user_id, text, link, titel, lat, lng, erstellt) VALUES (?,?,?,?,?,?,?,?)')
            ->execute([$id, $u['id'], $text, $link, $titel, $lat, $lng, jetzt()]);
    }
    if ($perKurzbefehl) {
        // Der Kurzbefehl zeigt diese Antwort als Mitteilung an.
        header('Content-Type: text/plain; charset=utf-8');
        echo 'Gespeichert im ' . cfg('app_name') . '. Du findest es im Eingang.';
        exit;
    }
    antwort(['ok' => true, 'id' => $id]);
}

function a_eingang_erledigt(): void {
    braucht_user();
    $in = eingabe();
    if (!ist_uuid($in['id'] ?? null)) fehler('Ungültige ID.');
    db()->prepare('UPDATE eingang SET erledigt = ? WHERE id = ?')->execute([$in['erledigt'] ?? true ? jetzt() : null, $in['id']]);
    antwort(['ok' => true]);
}

/**
 * Liest Koordinaten und Namen aus Links von Google Maps und Apple Karten.
 * Kurzlinks (maps.app.goo.gl) werden aufgelöst, aber nur bei bekannten Kartendiensten (Schutz vor Missbrauch des Servers).
 */
function karten_link_auswerten(string $url, int $tiefe = 0): ?array {
    $p = parse_url($url);
    $host = strtolower($p['host'] ?? '');
    $erlaubt = ['maps.app.goo.gl', 'goo.gl', 'g.co', 'www.google.com', 'google.com', 'maps.google.com', 'www.google.ch', 'google.ch', 'maps.apple.com', 'maps.apple'];
    if (!in_array($host, $erlaubt, true) || ($p['scheme'] ?? '') !== 'https') return null;
    $dec = urldecode($url);
    $titel = null;
    if (preg_match('#/maps/place/([^/@]+)#', $dec, $m)) $titel = str_replace('+', ' ', $m[1]);
    parse_str($p['query'] ?? '', $q);
    if (!$titel && !empty($q['q']) && !preg_match('/^-?\d/', (string)$q['q'])) $titel = (string)$q['q'];
    if (!$titel && !empty($q['name'])) $titel = (string)$q['name'];
    $muster = [
        '/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/',
        '/@(-?\d+\.\d+),(-?\d+\.\d+)/',
        '/[?&](?:ll|q|sll|coordinate|daddr|query|destination)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/',
    ];
    foreach ($muster as $re) {
        if (preg_match($re, $dec, $m)) {
            return ['lat' => (float)$m[1], 'lng' => (float)$m[2], 'titel' => $titel];
        }
    }
    $kurz = in_array($host, ['maps.app.goo.gl', 'goo.gl', 'g.co'], true);
    if ($kurz && $tiefe < 3 && cfg('link_aufloesen') && function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [CURLOPT_NOBODY => true, CURLOPT_FOLLOWLOCATION => false, CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 5, CURLOPT_CONNECTTIMEOUT => 3, CURLOPT_PROTOCOLS => CURLPROTO_HTTPS]);
        curl_exec($ch);
        $ziel = curl_getinfo($ch, CURLINFO_REDIRECT_URL);
        curl_close($ch);
        if ($ziel) return karten_link_auswerten($ziel, $tiefe + 1);
    }
    return $titel ? ['titel' => $titel] : null;
}

// ---------- Fotos ----------

function a_foto_hochladen(): void {
    braucht_user();
    $in = eingabe();
    $id = $in['id'] ?? '';
    $ort = $in['ort_id'] ?? '';
    if (!ist_uuid($id) || !ist_uuid($ort)) fehler('Ungültige ID.');
    foto_speichern($id, $ort, (string)($in['bild'] ?? ''));
    antwort(['ok' => true]);
}

/** Speichert ein Bild verkleinert und ohne Metadaten (kein Standort im Bild). */
function foto_speichern(string $id, string $ort, string $daten): void {
    // Gleiche ID schon vorhanden: Das Handy hat nur nochmals gesendet. Nichts überschreiben.
    $st = db()->prepare('SELECT id FROM fotos WHERE id = ?');
    $st->execute([$id]);
    if ($st->fetch()) return;
    if (!preg_match('#^data:image/(jpeg|png|webp);base64,#', $daten)) fehler('Das ist kein Bild.');
    $bin = base64_decode(substr($daten, strpos($daten, ',') + 1), true);
    if ($bin === false || strlen($bin) > 10 * 1024 * 1024) fehler('Das Bild ist zu gross.');
    // Erst die Masse prüfen: Ein kleines Bild mit riesigen Abmessungen würde beim Entpacken den Speicher sprengen
    $info = @getimagesizefromstring($bin);
    if (!$info || !in_array($info[2], [IMAGETYPE_JPEG, IMAGETYPE_PNG, IMAGETYPE_WEBP], true)) fehler('Das Bild konnte nicht gelesen werden.');
    // Die App verkleinert selbst auf höchstens 1600 Pixel; mehr braucht der Server nicht anzunehmen
    if ($info[0] < 1 || $info[1] < 1 || $info[0] > 2048 || $info[1] > 2048) fehler('Das Bild ist zu gross.');
    $img = @imagecreatefromstring($bin);
    if (!$img) fehler('Das Bild konnte nicht gelesen werden.');
    $w = imagesx($img); $h = imagesy($img);
    $max = 1600;
    if (max($w, $h) > $max) {
        $f = $max / max($w, $h);
        $neu = imagecreatetruecolor((int)round($w * $f), (int)round($h * $f));
        imagecopyresampled($neu, $img, 0, 0, 0, 0, imagesx($neu), imagesy($neu), $w, $h);
        imagedestroy($img);
        $img = $neu;
    }
    $pfad = cfg('data_dir') . "/fotos/$id.jpg";
    imagejpeg($img, $pfad, 82);
    imagedestroy($img);
    $st = db()->prepare('SELECT id FROM fotos WHERE id = ?');
    $st->execute([$id]);
    if (!$st->fetch()) db()->prepare('INSERT INTO fotos (id, ort_id, erstellt) VALUES (?,?,?)')->execute([$id, $ort, jetzt()]);
}

function a_foto(): void {
    braucht_user();
    $id = $_GET['id'] ?? '';
    if (!ist_uuid($id)) fehler('Ungültige ID.', 404);
    $pfad = cfg('data_dir') . "/fotos/$id.jpg";
    if (!is_file($pfad)) fehler('Foto nicht gefunden.', 404);
    header('Content-Type: image/jpeg');
    header('Cache-Control: private, max-age=604800');
    header('Content-Length: ' . filesize($pfad));
    readfile($pfad);
    exit;
}

// ---------- Kalender-Abo (für den iPhone-Kalender) ----------

function ics_text(?string $s): string {
    return str_replace(["\\", ";", ",", "\r\n", "\n", "\r"], ["\\\\", "\\;", "\\,", "\\n", "\\n", "\\n"], (string)$s);
}

function a_kalender(): void {
    $u = persoenlicher_schluessel('kalender');
    if (!$u) { http_response_code(401); echo 'Ungültiger Kalender-Schlüssel'; exit; }
    $rows = db()->query("SELECT * FROM treffen WHERE geloescht IS NULL AND status IN ('vorgeschlagen','bestaetigt','erledigt')")->fetchAll();
    $name = cfg('app_name');
    $out = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//$name//Treffen//DE", "CALSCALE:GREGORIAN", "X-WR-CALNAME:" . ics_text("$name: Treffen"), "REFRESH-INTERVAL;VALUE=DURATION:PT6H"];
    foreach ($rows as $t) {
        $ende = date('Ymd', strtotime(($t['bis'] ?: $t['von']) . ' +1 day'));
        $titel = ($t['status'] === 'vorgeschlagen' ? '(Vorschlag) ' : '') . 'Treffen: ' . $t['titel'];
        $out[] = 'BEGIN:VEVENT';
        $out[] = 'UID:' . $t['id'] . '@reiseplaner';
        $out[] = 'DTSTAMP:' . gmdate('Ymd\THis\Z', strtotime($t['geaendert']));
        $out[] = 'DTSTART;VALUE=DATE:' . str_replace('-', '', $t['von']);
        $out[] = 'DTEND;VALUE=DATE:' . $ende;
        $out[] = 'SUMMARY:' . ics_text($titel);
        if ($t['ort_name']) $out[] = 'LOCATION:' . ics_text($t['ort_name']);
        if ($t['lat'] !== null) $out[] = 'GEO:' . $t['lat'] . ';' . $t['lng'];
        $out[] = 'DESCRIPTION:' . ics_text(trim(($t['anreise'] ? "Anreise: {$t['anreise']}\n" : '') . ($t['notiz'] ?? '')));
        $out[] = 'END:VEVENT';
    }
    $out[] = 'END:VCALENDAR';
    header('Content-Type: text/calendar; charset=utf-8');
    header('Content-Disposition: inline; filename="treffen.ics"');
    // Zeilen auf 75 Zeichen falten (Kalenderstandard)
    echo implode("\r\n", array_map(function ($l) {
        $teile = [];
        while (strlen($l) > 74) { $n = 74; while ($n > 0 && (ord($l[$n]) & 0xC0) === 0x80) $n--; $teile[] = substr($l, 0, $n); $l = ' ' . substr($l, $n); }
        $teile[] = $l;
        return implode("\r\n", $teile);
    }, $out)) . "\r\n";
    exit;
}

// ---------- Sicherung / Export ----------

function a_export(): void {
    braucht_user();
    $art = $_GET['format'] ?? 'json';
    $orte = db()->query('SELECT * FROM orte WHERE geloescht IS NULL ORDER BY titel')->fetchAll();
    $datum = date('Y-m-d');
    if ($art === 'gpx') {
        header('Content-Type: application/gpx+xml; charset=utf-8');
        header("Content-Disposition: attachment; filename=\"orte-$datum.gpx\"");
        $x = fn($s) => htmlspecialchars((string)$s, ENT_XML1 | ENT_QUOTES, 'UTF-8');
        echo '<?xml version="1.0" encoding="UTF-8"?>' . "\n";
        echo '<gpx version="1.1" creator="' . $x(cfg('app_name')) . '" xmlns="http://www.topografix.com/GPX/1/1">' . "\n";
        foreach ($orte as $o) {
            if ($o['lat'] === null) continue;
            echo '<wpt lat="' . (float)$o['lat'] . '" lon="' . (float)$o['lng'] . '"><name>' . $x($o['titel']) . '</name>';
            if ($o['notiz']) echo '<desc>' . $x($o['notiz']) . '</desc>';
            echo '<type>' . $x($o['kategorie']) . '</type></wpt>' . "\n";
        }
        echo "</gpx>\n";
        exit;
    }
    $daten = [
        'app' => cfg('app_name'), 'version' => APP_VERSION, 'exportiert' => jetzt(),
        'orte' => $orte,
        'touren' => db()->query('SELECT * FROM touren WHERE geloescht IS NULL')->fetchAll(),
        'fenster' => db()->query('SELECT * FROM fenster WHERE geloescht IS NULL')->fetchAll(),
        'treffen' => db()->query('SELECT * FROM treffen WHERE geloescht IS NULL')->fetchAll(),
        'ausgaben' => db()->query('SELECT * FROM ausgaben WHERE geloescht IS NULL ORDER BY datum')->fetchAll(),
        'checklisten' => db()->query('SELECT * FROM checklisten WHERE geloescht IS NULL')->fetchAll(),
        'tagebuch' => db()->query('SELECT * FROM tagebuch WHERE geloescht IS NULL ORDER BY datum')->fetchAll(),
        'gaestebuch' => db()->query('SELECT name, nachricht, ort_id, erstellt FROM gaeste WHERE geloescht IS NULL')->fetchAll(),
    ];
    header('Content-Type: application/json; charset=utf-8');
    header("Content-Disposition: attachment; filename=\"reiseplaner-sicherung-$datum.json\"");
    echo json_encode($daten, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
