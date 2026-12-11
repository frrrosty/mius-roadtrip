<?php
// Fest-Zugang: Gäste scannen am Geburtstagsfest einen QR-Code und hinterlassen
// ohne Anmeldung einen Reisetipp, eine Widmung und auf Wunsch ein Foto.
// Schutz: geheimer Schlüssel im QR-Code, nur bis zu einem Ablaufdatum gültig, Mengenbegrenzung.
declare(strict_types=1);

const FEST_KATEGORIEN = ['schoen', 'historisch', 'natur', 'stadt', 'baden', 'wandern', 'essen', 'sonstiges'];

function fest_pruefen(string $k): array {
    // Gedruckte Tischkarte (fest in den Geschenkdaten) gilt unabhängig vom Code in der App
    $fix = fest_fix($k);
    if ($fix) {
        if (date('Y-m-d') > $fix['bis']) fehler('Das Fest ist vorbei. Danke fürs Mitmachen!', 410);
        return ['titel' => $fix['titel'], 'bis' => $fix['bis'], 'text' => $fix['text']];
    }
    $token = einstellung('fest_token');
    $bis = einstellung('fest_bis');
    if (!$token || strlen($k) < 20 || !hash_equals($token, $k)) fehler('Dieser QR-Code ist nicht (mehr) gültig.', 410);
    if ($bis && date('Y-m-d') > $bis) fehler('Das Fest ist vorbei. Danke fürs Mitmachen!', 410);
    return ['titel' => einstellung('fest_titel') ?: 'Reisetipps', 'bis' => $bis, 'text' => einstellung('fest_text') ?: ''];
}

function a_fest_info(): void {
    begrenzen('fest_info', 120, 600);
    $k = $_GET['k'] ?? '';
    antwort(fest_pruefen(is_string($k) ? $k : ''));
}

function a_fest_eintrag(): void {
    // Kleinere Obergrenze als in der App: Die Gästeseite verkleinert Fotos vorher auf 1600 Pixel
    $in = eingabe(3 * 1024 * 1024);
    fest_pruefen(is_string($in['k'] ?? null) ? $in['k'] : '');
    // Jeder Versuch zählt, auch fehlgeschlagene, und zwar vor der teuren Bildverarbeitung
    // Grosszügig: Am Fest teilen sich viele Gäste dasselbe WLAN oder dieselbe Adresse des Mobilfunkanbieters
    begrenzen('fest_eintrag', 150, 600);
    // Mengenbegrenzung: am Fest teilen sich viele Gäste dasselbe WLAN, darum grosszügig
    $ip = hash('sha256', ($_SERVER['REMOTE_ADDR'] ?? '') . 'fest');
    db()->prepare('DELETE FROM fest_log WHERE zeit < ?')->execute([time() - 3600]);
    $st = db()->prepare('SELECT COUNT(*) FROM fest_log WHERE ip = ?');
    $st->execute([$ip]);
    if ((int)$st->fetchColumn() >= 400) fehler('Gerade sind sehr viele Einträge gekommen. Bitte in ein paar Minuten nochmals.', 429);
    if ((int)db()->query('SELECT COUNT(*) FROM gaeste')->fetchColumn() >= 1000) fehler('Das Gästebuch ist voll.', 429);

    $id = $in['id'] ?? '';
    if (!ist_uuid($id)) fehler('Ungültige Anfrage.');
    $st = db()->prepare('SELECT id FROM gaeste WHERE id = ?');
    $st->execute([$id]);
    if ($st->fetch()) antwort(['ok' => true]); // doppelt abgeschickt

    $name = txt($in['name'] ?? '', 80);
    $nachricht = txt($in['nachricht'] ?? '', 2000);
    $ortTitel = txt($in['ort'] ?? '', 200);
    if (!$name) fehler('Bitte deinen Namen eingeben.');
    if (!$nachricht && !$ortTitel) fehler('Bitte einen Tipp oder ein paar Worte schreiben.');

    db()->beginTransaction();
    $ortId = null;
    if ($ortTitel) {
        $ortId = uuid();
        $kat = in_array($in['kategorie'] ?? '', FEST_KATEGORIEN, true) ? $in['kategorie'] : 'schoen';
        upsert('orte', $ortId, [
            'titel' => $ortTitel,
            'lat' => zahl($in['lat'] ?? null, -90, 90),
            'lng' => zahl($in['lng'] ?? null, -180, 180),
            'kategorie' => $kat, 'notiz' => $nachricht, 'status' => 'idee',
            'link' => null, 'quelle' => "$name (Fest zum 60.)",
        ], ['erstellt_von' => null]);
    }
    $fotoId = null;
    if (!empty($in['bild'])) {
        $fotoId = uuid();
        foto_speichern($fotoId, $ortId ?? $id, (string)$in['bild']);
    }
    db()->prepare('INSERT INTO gaeste (id, name, nachricht, ort_id, foto_id, erstellt) VALUES (?,?,?,?,?,?)')
        ->execute([$id, $name, $nachricht, $ortId, $fotoId, jetzt()]);
    db()->prepare('INSERT INTO fest_log (ip, zeit) VALUES (?, ?)')->execute([$ip, time()]);
    db()->commit();
    antwort(['ok' => true]);
}

function a_fest_status(): void {
    braucht_admin();
    antwort(['token' => einstellung('fest_token'), 'titel' => einstellung('fest_titel'), 'text' => einstellung('fest_text'), 'bis' => einstellung('fest_bis')]);
}

function a_fest_einrichten(): void {
    braucht_admin();
    $in = eingabe();
    $titel = txt($in['titel'] ?? '', 120);
    $bis = datum($in['bis'] ?? null);
    if (!$titel) fehler('Bitte einen Titel eingeben.');
    if (!$bis) fehler('Bitte ein Ablaufdatum wählen.');
    if (!empty($in['neu']) || !einstellung('fest_token')) einstellung_setzen('fest_token', token());
    einstellung_setzen('fest_titel', $titel);
    einstellung_setzen('fest_text', txt($in['text'] ?? '', 500));
    einstellung_setzen('fest_bis', $bis);
    a_fest_status();
}

function a_fest_beenden(): void {
    braucht_admin();
    einstellung_setzen('fest_token', null);
    antwort(['ok' => true]);
}
