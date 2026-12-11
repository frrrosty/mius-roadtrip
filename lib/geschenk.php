<?php
// Geschenkkarten: Ein gedruckter QR-Code legt beim Einlösen den Zugang an und richtet Face ID ein.
// So braucht es vor der Übergabe keinen Schritt des Verwalters.
declare(strict_types=1);

function geschenk_daten(): array {
    static $d = null;
    if ($d === null) {
        $datei = cfg('geschenk_datei') ?: __DIR__ . '/geschenk_daten.php';
        $d = is_file($datei) ? require $datei : [];
        $d += ['einladungen' => [], 'fest' => null];
    }
    return $d;
}

/** Gibt die Geschenk-Einladung zu einem Code zurück oder null. Wirft einen Fehler, wenn sie schon benutzt oder abgelaufen ist. */
function geschenk_finden(string $token): ?array {
    if (strlen($token) < 20) return null;
    $hash = th($token);
    $e = geschenk_daten()['einladungen'][$hash] ?? null;
    if (!$e) return null;
    if (einstellung("geschenk_benutzt_$hash")) {
        fehler('Diese Geschenkkarte ist schon eingelöst. Melde dich in der App mit Face ID an, oder frag ' . cfg('helfer') . '.', 410);
    }
    if (date('Y-m-d') > $e['bis']) fehler('Diese Geschenkkarte ist abgelaufen. Bitte bei ' . cfg('helfer') . ' melden.', 410);
    return $e + ['hash' => $hash, 'user_id' => geschenk_user_id($hash, $e)];
}

/** Feste Benutzer-ID pro Karte. Gibt es schon einen passenden Zugang ohne Schlüssel (vom Verwalter angelegt), wird dieser übernommen. */
function geschenk_user_id(string $hash, array $e): string {
    $id = einstellung("geschenk_user_$hash");
    if ($id) return $id;
    if (!empty($e['bestehend'])) {
        // Code für ein weiteres Gerät: an den ältesten aktiven Zugang dieser Rolle binden (der Verwalter), auch wenn er schon Schlüssel hat
        $st = db()->prepare('SELECT id FROM users WHERE rolle = ? AND aktiv = 1 ORDER BY erstellt LIMIT 1');
        $st->execute([$e['rolle']]);
        $id = $st->fetchColumn() ?: null;
        if (!$id) fehler('Es gibt noch keinen Zugang, dem dieses Gerät zugeordnet werden kann.', 410);
        einstellung_setzen("geschenk_user_$hash", $id);
        return $id;
    }
    if ($e['name']) {
        $st = db()->prepare('SELECT u.id FROM users u WHERE u.name = ? AND u.rolle = ? AND u.aktiv = 1
            AND NOT EXISTS (SELECT 1 FROM credentials c WHERE c.user_id = u.id) ORDER BY u.erstellt LIMIT 1');
        $st->execute([$e['name'], $e['rolle']]);
        $id = $st->fetchColumn() ?: null;
    }
    $id = $id ?: uuid();
    einstellung_setzen("geschenk_user_$hash", $id);
    return $id;
}

/** Löst die Karte ein: Zugang anlegen (falls nötig), atomar als benutzt markieren. */
function geschenk_einloesen(array $g, string $name): void {
    $st = db()->prepare('INSERT OR IGNORE INTO einstellungen (k, v) VALUES (?, ?)');
    $st->execute(["geschenk_benutzt_{$g['hash']}", jetzt()]);
    if ($st->rowCount() !== 1) fehler('Diese Geschenkkarte ist schon eingelöst.', 410);
    $st = db()->prepare('SELECT id FROM users WHERE id = ?');
    $st->execute([$g['user_id']]);
    if (!$st->fetch()) {
        db()->prepare('INSERT INTO users (id, name, rolle, erstellt) VALUES (?,?,?,?)')->execute([$g['user_id'], $name, $g['rolle'], jetzt()]);
    }
}

/** Feste Fest-Karte aus den Geschenkdaten (zusätzlich zu einem Code, den der Verwalter in der App erstellt). */
function fest_fix(string $k): ?array {
    $f = geschenk_daten()['fest'] ?? null;
    if (!$f || strlen($k) < 20 || !hash_equals($f['hash'], th($k))) return null;
    return $f;
}
