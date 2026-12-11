<?php
// Anmeldung mit Passkeys (WebAuthn), Einladungen und Sitzungen.
declare(strict_types=1);

require_once __DIR__ . '/webauthn/WebAuthn.php';

use lbuchs\WebAuthn\WebAuthn;

// Mit HTTPS als __Host-Cookie: Andere Subdomains von mius.ch können es dann nicht unterschieben.
define('SITZUNG_COOKIE', cfg('cookie_secure') ? '__Host-rp_sitzung' : 'rp_sitzung');
const SITZUNG_TAGE = 365;

function webauthn(): WebAuthn {
    return new WebAuthn(cfg('app_name'), cfg('rp_id'), ['none', 'packed', 'apple'], true);
}

function aktueller_user(): ?array {
    static $user = false;
    if ($user !== false) return $user;
    $user = null;
    $t = $_COOKIE[SITZUNG_COOKIE] ?? '';
    if (!is_string($t) || strlen($t) < 20) return null;
    $st = db()->prepare('SELECT s.ablauf, u.* FROM sitzungen s JOIN users u ON u.id = s.user_id WHERE s.hash = ? AND u.aktiv = 1');
    $st->execute([th($t)]);
    $row = $st->fetch();
    if (!$row || $row['ablauf'] < time()) return null;
    // Sitzung verlängern, damit er sich unterwegs nicht neu anmelden muss
    if ($row['ablauf'] - time() < (SITZUNG_TAGE - 30) * 86400) {
        $neu = time() + SITZUNG_TAGE * 86400;
        db()->prepare('UPDATE sitzungen SET ablauf = ? WHERE hash = ?')->execute([$neu, th($t)]);
        setze_cookie($t, $neu);
    }
    unset($row['ablauf']);
    $user = $row;
    return $user;
}

function setze_cookie(string $wert, int $ablauf): void {
    setcookie(SITZUNG_COOKIE, $wert, [
        'expires' => $ablauf, 'path' => '/', 'secure' => (bool)cfg('cookie_secure'),
        'httponly' => true, 'samesite' => 'Lax',
    ]);
}

function sitzung_starten(string $userId): void {
    db()->prepare('DELETE FROM sitzungen WHERE ablauf < ?')->execute([time()]);
    $t = token();
    $ablauf = time() + SITZUNG_TAGE * 86400;
    db()->prepare('INSERT INTO sitzungen (hash, user_id, ablauf, erstellt) VALUES (?,?,?,?)')
        ->execute([th($t), $userId, $ablauf, jetzt()]);
    setze_cookie($t, $ablauf);
}

function braucht_user(): array {
    $u = aktueller_user();
    if (!$u) fehler('Bitte zuerst anmelden.', 401);
    return $u;
}

function braucht_admin(): array {
    $u = braucht_user();
    if ($u['rolle'] !== 'admin') fehler('Das darf nur der Verwalter.', 403);
    return $u;
}

function challenge_speichern(string $bin, string $zweck, ?string $userId): string {
    db()->prepare('DELETE FROM challenges WHERE ablauf < ?')->execute([time()]);
    // Obergrenze: unangemeldete Anfragen können die Tabelle sonst beliebig füllen
    if ((int)db()->query('SELECT COUNT(*) FROM challenges')->fetchColumn() > 500) {
        db()->exec('DELETE FROM challenges WHERE id IN (SELECT id FROM challenges ORDER BY ablauf LIMIT 250)');
    }
    $id = uuid();
    db()->prepare('INSERT INTO challenges (id, challenge, zweck, user_id, ablauf) VALUES (?,?,?,?,?)')
        ->execute([$id, bin2hex($bin), $zweck, $userId, time() + 300]);
    return $id;
}

function challenge_holen(string $id, string $zweck): array {
    if (!ist_uuid($id)) fehler('Der Vorgang ist abgelaufen. Bitte nochmals versuchen.', 400);
    $st = db()->prepare('SELECT * FROM challenges WHERE id = ? AND zweck = ?');
    $st->execute([$id, $zweck]);
    $row = $st->fetch();
    db()->prepare('DELETE FROM challenges WHERE id = ?')->execute([$id]);
    if (!$row || $row['ablauf'] < time()) fehler('Der Vorgang ist abgelaufen. Bitte nochmals versuchen.', 400);
    return $row;
}

function einladung_erstellen(string $userId): string {
    // Pro Person gilt immer nur der neueste Link. Ein verschickter, nicht benutzter Link wird so mit einem neuen ungültig.
    db()->prepare('DELETE FROM einladungen WHERE user_id = ? AND benutzt = 0')->execute([$userId]);
    db()->prepare('DELETE FROM einladungen WHERE ablauf < ?')->execute([time() - 30 * 86400]);
    $t = token();
    db()->prepare('INSERT INTO einladungen (hash, user_id, ablauf) VALUES (?,?,?)')
        ->execute([th($t), $userId, time() + 14 * 86400]);
    return $t;
}

function einladung_pruefen(string $t): array {
    $st = db()->prepare('SELECT e.*, u.name, u.rolle FROM einladungen e JOIN users u ON u.id = e.user_id WHERE e.hash = ? AND u.aktiv = 1');
    $st->execute([th($t)]);
    $row = $st->fetch();
    if (!$row || $row['benutzt'] || $row['ablauf'] < time()) {
        fehler('Dieser Einladungslink gilt nicht mehr. Bitte bei ' . cfg('helfer') . ' einen neuen Link verlangen.', 410);
    }
    return $row;
}

// ---------- Aktionen ----------

function a_einrichtung_status(): void {
    $n = (int)db()->query('SELECT COUNT(*) FROM users')->fetchColumn();
    antwort(['eingerichtet' => $n > 0, 'app_name' => cfg('app_name'), 'helfer' => cfg('helfer'), 'helfer_telefon' => cfg('helfer_telefon')]);
}

function a_einrichten(): void {
    $in = eingabe();
    $n = (int)db()->query('SELECT COUNT(*) FROM users')->fetchColumn();
    if ($n > 0) fehler('Die App ist schon eingerichtet.', 409);
    $key = (string)($in['schluessel'] ?? '');
    if (!cfg('setup_key') || strlen(cfg('setup_key')) < 12 || !hash_equals((string)cfg('setup_key'), $key)) {
        sleep(2);
        fehler('Der Einrichtungsschlüssel stimmt nicht.', 403);
    }
    $name = txt($in['name'] ?? '', 60);
    if (!$name) fehler('Bitte einen Namen eingeben.');
    $id = uuid();
    db()->prepare('INSERT INTO users (id, name, rolle, erstellt) VALUES (?,?,?,?)')->execute([$id, $name, 'admin', jetzt()]);
    antwort(['einladung' => einladung_erstellen($id)]);
}

/** Findet eine Einladung: zuerst die vom Verwalter erstellten, dann die gedruckten Geschenkkarten. */
function einladung_laden(string $t): array {
    $st = db()->prepare('SELECT e.*, u.name, u.rolle FROM einladungen e JOIN users u ON u.id = e.user_id WHERE e.hash = ? AND u.aktiv = 1');
    $st->execute([th($t)]);
    $row = $st->fetch();
    if ($row) {
        if ($row['benutzt'] || $row['ablauf'] < time()) einladung_pruefen($t); // gibt die passende Meldung aus
        return ['art' => 'link', 'hash' => $row['hash'], 'user_id' => $row['user_id'], 'name' => $row['name'], 'name_frage' => false];
    }
    $g = geschenk_finden($t);
    if ($g) {
        $st = db()->prepare('SELECT name FROM users WHERE id = ?');
        $st->execute([$g['user_id']]);
        $name = $st->fetchColumn() ?: $g['name'];
        return ['art' => 'geschenk', 'geschenk' => $g, 'hash' => $g['hash'], 'user_id' => $g['user_id'], 'name' => $name, 'name_frage' => !$name];
    }
    return einladung_pruefen($t); // unbekannt: freundliche Meldung
}

function a_einladung_info(): void {
    begrenzen('einladung', 60, 600);
    $e = einladung_laden((string)(eingabe()['einladung'] ?? ''));
    $rolle = $e['art'] === 'geschenk' ? $e['geschenk']['rolle'] : null;
    antwort(['name' => $e['name'], 'name_frage' => $e['name_frage'], 'geschenk' => $e['art'] === 'geschenk', 'rolle' => $rolle]);
}

function a_registrieren_start(): void {
    begrenzen('registrieren', 30, 600);
    $in = eingabe();
    $e = einladung_laden((string)($in['einladung'] ?? ''));
    $name = $e['name'] ?: (txt($in['name'] ?? '', 60) ?: 'Gast');
    $st = db()->prepare('SELECT id FROM credentials WHERE user_id = ?');
    $st->execute([$e['user_id']]);
    $vorhanden = array_map(fn($r) => b64u_dec($r['id']), $st->fetchAll());
    $wa = webauthn();
    $args = $wa->getCreateArgs(
        hex2bin(str_replace('-', '', $e['user_id'])), $name, $name,
        120, 'required', 'required', null, $vorhanden
    );
    $cid = challenge_speichern($wa->getChallenge()->getBinaryString(), 'reg', $e['user_id']);
    antwort(['challenge_id' => $cid, 'optionen' => $args]);
}

function a_registrieren_ende(): void {
    $in = eingabe();
    $e = einladung_laden((string)($in['einladung'] ?? ''));
    $name = $e['name'];
    if ($e['name_frage']) {
        $name = txt($in['name'] ?? '', 60);
        if (!$name) fehler('Bitte gib deinen Namen ein.');
    }
    $ch = challenge_holen((string)($in['challenge_id'] ?? ''), 'reg');
    if ($ch['user_id'] !== $e['user_id']) fehler('Ungültiger Vorgang.', 400);
    try {
        $data = webauthn()->processCreate(
            b64u_dec((string)($in['clientDataJSON'] ?? '')),
            b64u_dec((string)($in['attestationObject'] ?? '')),
            hex2bin($ch['challenge']), true, true, false
        );
    } catch (Throwable $ex) {
        fehler('Das Einrichten hat nicht geklappt. Bitte nochmals versuchen.', 400);
    }
    origin_pruefen((string)($in['clientDataJSON'] ?? ''));
    // Einladung atomar verbrauchen: Zwei gleichzeitige Anfragen ergeben nicht zwei Schlüssel
    db()->beginTransaction();
    if ($e['art'] === 'geschenk') {
        geschenk_einloesen($e['geschenk'], $name);
    } else {
        $st = db()->prepare('UPDATE einladungen SET benutzt = 1 WHERE hash = ? AND benutzt = 0');
        $st->execute([$e['hash']]);
        if ($st->rowCount() !== 1) { db()->rollBack(); fehler('Dieser Einladungslink wurde schon benutzt.', 410); }
    }
    db()->prepare('INSERT INTO credentials (id, user_id, public_key, zaehler, erstellt) VALUES (?,?,?,?,?)')
        ->execute([b64u_enc($data->credentialId), $e['user_id'], $data->credentialPublicKey, (int)$data->signatureCounter, jetzt()]);
    db()->commit();
    sitzung_starten($e['user_id']);
    antwort(['ok' => true]);
}

function a_anmelden_start(): void {
    begrenzen('anmelden', 60, 600);
    $wa = webauthn();
    $args = $wa->getGetArgs([], 120, true, true, true, true, true, 'required');
    $cid = challenge_speichern($wa->getChallenge()->getBinaryString(), 'login', null);
    antwort(['challenge_id' => $cid, 'optionen' => $args]);
}

/** Prüft eine Passkey-Antwort (Anmeldung oder Bestätigung) und gibt die gespeicherten Schlüsseldaten zurück. */
function passkey_pruefen(array $in, string $zweck): array {
    $ch = challenge_holen((string)($in['challenge_id'] ?? ''), $zweck);
    $credId = (string)($in['id'] ?? '');
    if (!preg_match('/^[A-Za-z0-9_-]{16,700}$/', $credId)) fehler('Anmeldung fehlgeschlagen.', 401);
    $st = db()->prepare('SELECT c.*, u.aktiv FROM credentials c JOIN users u ON u.id = c.user_id WHERE c.id = ?');
    $st->execute([$credId]);
    $cred = $st->fetch();
    if (!$cred || !$cred['aktiv']) fehler('Dieser Schlüssel ist nicht (mehr) bekannt. Bitte bei ' . cfg('helfer') . ' melden.', 401);
    $wa = webauthn();
    try {
        $wa->processGet(
            b64u_dec((string)($in['clientDataJSON'] ?? '')),
            b64u_dec((string)($in['authenticatorData'] ?? '')),
            b64u_dec((string)($in['signature'] ?? '')),
            $cred['public_key'], hex2bin($ch['challenge']), (int)$cred['zaehler'], true
        );
    } catch (Throwable $e) {
        fehler('Das hat nicht geklappt. Bitte nochmals versuchen.', 401);
    }
    origin_pruefen((string)($in['clientDataJSON'] ?? ''));
    $zaehler = $wa->getSignatureCounter() ?? 0;
    db()->prepare('UPDATE credentials SET zaehler = ?, zuletzt = ? WHERE id = ?')->execute([(int)$zaehler, jetzt(), $credId]);
    return $cred;
}

function a_anmelden_ende(): void {
    $cred = passkey_pruefen(eingabe(), 'login');
    sitzung_starten($cred['user_id']);
    antwort(['ok' => true]);
}

// ---------- Bestätigung mit Face ID vor heiklen Aktionen ----------
// Wer kurz ein entsperrtes Handy in der Hand hat, soll damit kein eigenes Gerät dauerhaft hinzufügen können.

function a_bestaetigen_start(): void {
    $u = braucht_user();
    $st = db()->prepare('SELECT id FROM credentials WHERE user_id = ?');
    $st->execute([$u['id']]);
    $ids = array_map(fn($r) => b64u_dec($r['id']), $st->fetchAll());
    $wa = webauthn();
    $args = $wa->getGetArgs($ids, 120, true, true, true, true, true, 'required');
    $cid = challenge_speichern($wa->getChallenge()->getBinaryString(), 'stepup', $u['id']);
    antwort(['challenge_id' => $cid, 'optionen' => $args]);
}

function a_bestaetigen_ende(): void {
    $u = braucht_user();
    $cred = passkey_pruefen(eingabe(), 'stepup');
    if ($cred['user_id'] !== $u['id']) fehler('Das ist nicht dein Schlüssel.', 403);
    // Einmal-Marke, fünf Minuten gültig, an diese Person gebunden
    $t = token();
    challenge_speichern(th($t), 'bestaetigt', $u['id']);
    antwort(['bestaetigung' => $t]);
}

function bestaetigung_verlangen(array $u): void {
    $t = (string)(eingabe()['bestaetigung'] ?? '');
    if ($t === '') fehler('Bitte zuerst mit Face ID bestätigen.', 403);
    $st = db()->prepare("SELECT id FROM challenges WHERE zweck = 'bestaetigt' AND user_id = ? AND challenge = ? AND ablauf >= ?");
    $st->execute([$u['id'], bin2hex(th($t)), time()]);
    $id = $st->fetchColumn();
    if (!$id) fehler('Die Bestätigung ist abgelaufen. Bitte nochmals bestätigen.', 403);
    db()->prepare('DELETE FROM challenges WHERE id = ?')->execute([$id]);
}

function a_abmelden(): void {
    $t = $_COOKIE[SITZUNG_COOKIE] ?? '';
    if (is_string($t) && $t !== '') db()->prepare('DELETE FROM sitzungen WHERE hash = ?')->execute([th($t)]);
    setze_cookie('', time() - 3600);
    antwort(['ok' => true]);
}

// ---------- Verwaltung (nur Admin) ----------

function a_zugaenge(): void {
    braucht_admin();
    $users = db()->query('SELECT id, name, rolle, aktiv, erstellt FROM users ORDER BY aktiv DESC, erstellt')->fetchAll();
    foreach ($users as &$u) {
        $st = db()->prepare('SELECT id, erstellt, zuletzt FROM credentials WHERE user_id = ?');
        $st->execute([$u['id']]);
        $u['schluessel'] = array_map(fn($c) => ['id' => substr($c['id'], 0, 10), 'voll' => $c['id'], 'erstellt' => $c['erstellt'], 'zuletzt' => $c['zuletzt']], $st->fetchAll());
    }
    antwort(['zugaenge' => $users]);
}

function a_zugang_neu(): void {
    braucht_admin();
    $in = eingabe();
    $name = txt($in['name'] ?? '', 60);
    $rolle = in_array($in['rolle'] ?? '', ['reisender', 'partnerin', 'admin'], true) ? $in['rolle'] : 'reisender';
    if (!$name) fehler('Bitte einen Namen eingeben.');
    $id = uuid();
    db()->prepare('INSERT INTO users (id, name, rolle, erstellt) VALUES (?,?,?,?)')->execute([$id, $name, $rolle, jetzt()]);
    antwort(['id' => $id, 'einladung' => einladung_erstellen($id)]);
}

function a_einladung_neu(): void {
    braucht_admin();
    $id = (string)(eingabe()['user_id'] ?? '');
    $st = db()->prepare('SELECT id FROM users WHERE id = ?');
    $st->execute([$id]);
    if (!$st->fetch()) fehler('Unbekannter Zugang.', 404);
    antwort(['einladung' => einladung_erstellen($id)]);
}

function a_schluessel_entfernen(): void {
    $admin = braucht_admin();
    $id = (string)(eingabe()['id'] ?? '');
    $st = db()->prepare('SELECT user_id FROM credentials WHERE id = ?');
    $st->execute([$id]);
    $c = $st->fetch();
    if (!$c) fehler('Unbekannter Schlüssel.', 404);
    if ($c['user_id'] === $admin['id']) {
        $st = db()->prepare('SELECT COUNT(*) FROM credentials WHERE user_id = ?');
        $st->execute([$admin['id']]);
        if ((int)$st->fetchColumn() <= 1) fehler('Das ist dein einziger Schlüssel. Ohne ihn kämst du nicht mehr hinein.', 409);
    }
    db()->prepare('DELETE FROM credentials WHERE id = ?')->execute([$id]);
    if ($c['user_id'] !== $admin['id']) {
        // Alle Sitzungen dieser Person beenden, damit ein verlorenes Handy keinen Zugriff mehr hat
        db()->prepare('DELETE FROM sitzungen WHERE user_id = ?')->execute([$c['user_id']]);
        // Auch Kurzbefehl und Kalender-Abo: Ein verlorenes Gerät soll gar nichts mehr lesen können
        db()->prepare('DELETE FROM schluessel WHERE user_id = ?')->execute([$c['user_id']]);
    }
    antwort(['ok' => true]);
}

// ---------- Persönliche Schlüssel für Kurzbefehl und Kalender ----------

function persoenlicher_schluessel(string $art): ?array {
    $t = '';
    $h = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if (preg_match('/^Bearer\s+(\S+)$/i', $h, $m)) $t = $m[1];
    // In der Adresse nur für das Kalender-Abo (dort geht es nicht anders); Adressen landen in Protokollen
    if ($t === '' && $art === 'kalender' && isset($_GET['t']) && is_string($_GET['t'])) $t = $_GET['t'];
    if ($t === '' || strlen($t) < 20) return null;
    $st = db()->prepare('SELECT u.* FROM schluessel s JOIN users u ON u.id = s.user_id WHERE s.hash = ? AND s.art = ? AND u.aktiv = 1');
    $st->execute([th($t), $art]);
    return $st->fetch() ?: null;
}

function a_schluessel_erstellen(): void {
    $u = braucht_user();
    $art = eingabe()['art'] ?? '';
    if (!in_array($art, ['teilen', 'kalender'], true)) fehler('Unbekannte Art.');
    db()->prepare('DELETE FROM schluessel WHERE user_id = ? AND art = ?')->execute([$u['id'], $art]);
    $t = token();
    db()->prepare('INSERT INTO schluessel (hash, user_id, art, erstellt) VALUES (?,?,?,?)')->execute([th($t), $u['id'], $art, jetzt()]);
    antwort(['schluessel' => $t]);
}

function a_schluessel_status(): void {
    $u = braucht_user();
    $st = db()->prepare('SELECT art, erstellt FROM schluessel WHERE user_id = ?');
    $st->execute([$u['id']]);
    $out = [];
    foreach ($st->fetchAll() as $r) $out[$r['art']] = $r['erstellt'];
    antwort(['schluessel' => $out]);
}

// ---------- Eigene Geräte und Zugänge ----------

/** Link für ein weiteres eigenes Gerät, z. B. den Windows-PC neben dem iPhone. */
function a_einladung_eigen(): void {
    $u = braucht_user();
    bestaetigung_verlangen($u);
    antwort(['einladung' => einladung_erstellen($u['id'])]);
}

function a_meine_geraete(): void {
    $u = braucht_user();
    $st = db()->prepare('SELECT id, erstellt, zuletzt FROM credentials WHERE user_id = ? ORDER BY erstellt');
    $st->execute([$u['id']]);
    antwort(['geraete' => array_map(fn($c) => ['id' => $c['id'], 'erstellt' => $c['erstellt'], 'zuletzt' => $c['zuletzt']], $st->fetchAll())]);
}

function a_geraet_entfernen(): void {
    $u = braucht_user();
    bestaetigung_verlangen($u);
    $id = (string)(eingabe()['id'] ?? '');
    $st = db()->prepare('SELECT COUNT(*) FROM credentials WHERE user_id = ?');
    $st->execute([$u['id']]);
    if ((int)$st->fetchColumn() <= 1) fehler('Das ist dein einziger Schlüssel. Ohne ihn kämst du nicht mehr hinein.', 409);
    $st = db()->prepare('DELETE FROM credentials WHERE id = ? AND user_id = ?');
    $st->execute([$id, $u['id']]);
    if (!$st->rowCount()) fehler('Unbekannter Schlüssel.', 404);
    andere_zugriffe_beenden($u['id']);
    antwort(['ok' => true]);
}

/** Alle Sitzungen beenden, z. B. nach dem Verlust eines Geräts. Die aktuelle bleibt bestehen. */
function a_ueberall_abmelden(): void {
    $u = braucht_user();
    andere_zugriffe_beenden($u['id']);
    antwort(['ok' => true]);
}

/** Beendet alle anderen Sitzungen dieser Person und macht Kurzbefehl und Kalender-Abo ungültig. */
function andere_zugriffe_beenden(string $userId): void {
    $t = (string)($_COOKIE[SITZUNG_COOKIE] ?? '');
    db()->prepare('DELETE FROM sitzungen WHERE user_id = ? AND hash != ?')->execute([$userId, th($t)]);
    db()->prepare('DELETE FROM schluessel WHERE user_id = ?')->execute([$userId]);
}

function a_zugang_aendern(): void {
    $admin = braucht_admin();
    $in = eingabe();
    $id = (string)($in['id'] ?? '');
    $st = db()->prepare('SELECT * FROM users WHERE id = ?');
    $st->execute([$id]);
    $ziel = $st->fetch();
    if (!$ziel) fehler('Unbekannter Zugang.', 404);
    $name = txt($in['name'] ?? $ziel['name'], 60) ?: $ziel['name'];
    $rolle = in_array($in['rolle'] ?? '', ['reisender', 'partnerin', 'admin'], true) ? $in['rolle'] : $ziel['rolle'];
    $aktiv = array_key_exists('aktiv', $in) ? (int)!empty($in['aktiv']) : (int)$ziel['aktiv'];
    if ($id === $admin['id'] && (!$aktiv || $rolle !== 'admin')) fehler('Den eigenen Verwalter-Zugang kannst du nicht abschalten.', 409);
    db()->prepare('UPDATE users SET name = ?, rolle = ?, aktiv = ? WHERE id = ?')->execute([$name, $rolle, $aktiv, $id]);
    if (!$aktiv) {
        // Abgeschaltet heisst: sofort draussen, auch Kurzbefehl und Kalender-Abo
        foreach (['sitzungen', 'schluessel', 'einladungen'] as $t) db()->prepare("DELETE FROM $t WHERE user_id = ?")->execute([$id]);
    }
    antwort(['ok' => true]);
}

/** Zusätzlich zur Bibliothek: Die Anfrage muss genau von unserer Adresse kommen, nicht von einer Subdomain. */
function origin_pruefen(string $clientDataB64): void {
    $cd = json_decode(b64u_dec($clientDataB64), true);
    $origin = is_array($cd) ? (string)($cd['origin'] ?? '') : '';
    $rp = (string)cfg('rp_id');
    $ok = $rp === 'localhost' ? (bool)preg_match('#^https?://localhost(:\d+)?$#', $origin) : $origin === "https://$rp";
    if (!$ok) fehler('Anmeldung von einer fremden Adresse abgelehnt.', 400);
}
