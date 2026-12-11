<?php
// Gemeinsame Grundlagen: Konfiguration, Datenbank, Hilfsfunktionen.
declare(strict_types=1);

const APP_VERSION = '0.5.10';
date_default_timezone_set('Europe/Zurich');
// Fehler nie an den Browser ausgeben (Serverpfade), nur ins Protokoll
ini_set('display_errors', '0');
ini_set('log_errors', '1');

function cfg(?string $key = null) {
    static $cfg = null;
    if ($cfg === null) {
        $root = dirname(__DIR__);
        $file = getenv('RP_CONFIG') ?: $root . '/config.php';
        if (!is_file($file)) {
            http_response_code(500);
            header('Content-Type: application/json; charset=utf-8');
            echo json_encode(['fehler' => 'Die Datei config.php fehlt. Bitte config.example.php kopieren und anpassen.']);
            exit;
        }
        $cfg = require $file;
        $cfg += [
            'app_name' => 'Reiseplaner',
            'rp_id' => 'localhost',
            'setup_key' => '',
            'helfer' => 'deinem Helfer',
            'helfer_telefon' => '',
            'km_pro_tag' => 250,
            'heimat' => 'Zürich HB',
            'data_dir' => $root . '/data',
            'cookie_secure' => true,
            'link_aufloesen' => true,
        ];
    }
    return $key === null ? $cfg : ($cfg[$key] ?? null);
}

function db(): PDO {
    static $pdo = null;
    if ($pdo) return $pdo;
    $dir = cfg('data_dir');
    if (!is_dir($dir)) mkdir($dir, 0700, true);
    if (!is_dir("$dir/fotos")) mkdir("$dir/fotos", 0770, true);
    if (!is_file("$dir/.htaccess")) file_put_contents("$dir/.htaccess", "Require all denied\n");
    $pdo = new PDO('sqlite:' . $dir . '/reiseplaner.sqlite');
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $pdo->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
    $pdo->exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    schema($pdo);
    migrationen($pdo);
    return $pdo;
}

function schema(PDO $pdo): void {
    $pdo->exec(<<<SQL
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, rolle TEXT NOT NULL,
  erstellt TEXT NOT NULL, aktiv INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS credentials (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  public_key TEXT NOT NULL, zaehler INTEGER NOT NULL DEFAULT 0,
  erstellt TEXT NOT NULL, zuletzt TEXT
);
CREATE TABLE IF NOT EXISTS einladungen (
  hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  ablauf INTEGER NOT NULL, benutzt INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sitzungen (
  hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  ablauf INTEGER NOT NULL, erstellt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS challenges (
  id TEXT PRIMARY KEY, challenge TEXT NOT NULL, zweck TEXT NOT NULL,
  user_id TEXT, ablauf INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS schluessel (
  hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  art TEXT NOT NULL, erstellt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS orte (
  id TEXT PRIMARY KEY, titel TEXT NOT NULL, lat REAL, lng REAL,
  kategorie TEXT, notiz TEXT, status TEXT, link TEXT, quelle TEXT,
  erstellt_von TEXT, erstellt TEXT NOT NULL, geaendert TEXT NOT NULL, geloescht TEXT
);
CREATE TABLE IF NOT EXISTS fotos (
  id TEXT PRIMARY KEY, ort_id TEXT NOT NULL, erstellt TEXT NOT NULL, geloescht TEXT
);
CREATE TABLE IF NOT EXISTS eingang (
  id TEXT PRIMARY KEY, user_id TEXT, text TEXT, link TEXT, titel TEXT,
  lat REAL, lng REAL, erstellt TEXT NOT NULL, erledigt TEXT
);
CREATE TABLE IF NOT EXISTS touren (
  id TEXT PRIMARY KEY, titel TEXT NOT NULL, notiz TEXT, stopps TEXT NOT NULL DEFAULT '[]',
  erstellt TEXT NOT NULL, geaendert TEXT NOT NULL, geloescht TEXT
);
CREATE TABLE IF NOT EXISTS fenster (
  id TEXT PRIMARY KEY, titel TEXT NOT NULL, von TEXT NOT NULL, bis TEXT NOT NULL,
  notiz TEXT, erstellt_von TEXT, erstellt TEXT NOT NULL, geaendert TEXT NOT NULL, geloescht TEXT
);
CREATE TABLE IF NOT EXISTS einstellungen (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS gaeste (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, nachricht TEXT, ort_id TEXT, foto_id TEXT,
  erstellt TEXT NOT NULL, geloescht TEXT
);
CREATE TABLE IF NOT EXISTS fest_log (ip TEXT NOT NULL, zeit INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ausgaben (
  id TEXT PRIMARY KEY, datum TEXT NOT NULL, betrag REAL NOT NULL, waehrung TEXT NOT NULL,
  kategorie TEXT NOT NULL, notiz TEXT, erstellt_von TEXT, erstellt TEXT NOT NULL, geaendert TEXT NOT NULL, geloescht TEXT
);
CREATE TABLE IF NOT EXISTS checklisten (
  id TEXT PRIMARY KEY, titel TEXT NOT NULL, punkte TEXT NOT NULL DEFAULT '[]',
  erstellt TEXT NOT NULL, geaendert TEXT NOT NULL, geloescht TEXT
);
CREATE TABLE IF NOT EXISTS tagebuch (
  id TEXT PRIMARY KEY, datum TEXT NOT NULL, titel TEXT, text TEXT, ort_id TEXT,
  erstellt_von TEXT, erstellt TEXT NOT NULL, geaendert TEXT NOT NULL, geloescht TEXT
);
CREATE TABLE IF NOT EXISTS treffen (
  id TEXT PRIMARY KEY, titel TEXT NOT NULL, ort_name TEXT, lat REAL, lng REAL,
  von TEXT NOT NULL, bis TEXT, anreise TEXT, notiz TEXT, status TEXT NOT NULL,
  vorgeschlagen_von TEXT, bestaetigt_von TEXT, erstellt TEXT NOT NULL, geaendert TEXT NOT NULL, geloescht TEXT
);
SQL);
}

/** Einmalige Anpassungen am Datenbestand, je einmal pro Version. */
function migrationen(PDO $pdo): void {
    $st = $pdo->query("SELECT v FROM einstellungen WHERE k = 'migration'");
    $stand = $st ? (string)$st->fetchColumn() : '';
    if ($stand >= '0.5.0') return;
    // 0.5.0: Vor der Übergabe an Marcel alle Beispieldaten entfernen (eindeutig mit «Beispiel» markiert)
    $pdo->exec("DELETE FROM orte WHERE quelle = 'Beispieldaten'");
    foreach (['touren', 'fenster', 'treffen', 'tagebuch', 'eingang'] as $t) $pdo->exec("DELETE FROM $t WHERE titel LIKE 'Beispiel:%'");
    $pdo->exec("DELETE FROM ausgaben WHERE notiz LIKE 'Beispiel%'");
    $pdo->prepare("INSERT INTO einstellungen (k, v) VALUES ('migration', '0.5.0') ON CONFLICT(k) DO UPDATE SET v = excluded.v")->execute();
}

function jetzt(): string { return gmdate('Y-m-d\TH:i:s\Z'); }

function uuid(): string {
    $b = random_bytes(16);
    $b[6] = chr((ord($b[6]) & 0x0f) | 0x40);
    $b[8] = chr((ord($b[8]) & 0x3f) | 0x80);
    return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4));
}

function ist_uuid($v): bool {
    return is_string($v) && preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/', $v) === 1;
}

function token(): string { return rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '='); }
function th(string $t): string { return hash('sha256', $t); }

function b64u_enc(string $bin): string { return rtrim(strtr(base64_encode($bin), '+/', '-_'), '='); }
function b64u_dec(string $s): string {
    $d = base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4), true);
    if ($d === false) fehler('Ungültige Daten.', 400);
    return $d;
}

function antwort($daten, int $code = 200): never {
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($daten, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function fehler(string $text, int $code = 400): never {
    antwort(['fehler' => $text], $code);
}

function eingabe(int $maxBytes = 12 * 1024 * 1024): array {
    static $in = null;
    if ($in !== null) return $in;
    if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > $maxBytes) fehler('Die Daten sind zu gross.', 413);
    $raw = file_get_contents('php://input') ?: '';
    if (strlen($raw) > $maxBytes) fehler('Die Daten sind zu gross.', 413);
    $ct = $_SERVER['CONTENT_TYPE'] ?? '';
    if (str_contains($ct, 'application/json')) {
        $in = json_decode($raw, true);
        if (!is_array($in)) $in = [];
    } else {
        $in = $_POST;
    }
    return $in;
}

/** Text säubern: Steuerzeichen raus, Länge begrenzen. */
function txt($v, int $max = 2000): ?string {
    if ($v === null) return null;
    if (!is_scalar($v)) return null;
    $s = (string)$v;
    if (!mb_check_encoding($s, 'UTF-8')) $s = mb_convert_encoding($s, 'UTF-8', 'UTF-8');
    $s = str_replace(["\r\n", "\r"], "\n", $s);
    $s = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $s) ?? '';
    $s = trim($s);
    if (mb_strlen($s) > $max) $s = mb_substr($s, 0, $max);
    return $s;
}

function zahl($v, float $min, float $max): ?float {
    if ($v === null || $v === '') return null;
    if (!is_numeric($v)) return null;
    $f = (float)$v;
    return ($f < $min || $f > $max) ? null : $f;
}

function datum($v): ?string {
    if (!is_string($v) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $v)) return null;
    [$y, $m, $d] = array_map('intval', explode('-', $v));
    return checkdate($m, $d, $y) ? $v : null;
}

function link_ok($v): ?string {
    $s = txt($v, 2000);
    if (!$s) return null;
    return preg_match('#^https?://#i', $s) ? $s : null;
}

function einstellung(string $k): ?string {
    $st = db()->prepare('SELECT v FROM einstellungen WHERE k = ?');
    $st->execute([$k]);
    $v = $st->fetchColumn();
    return $v === false ? null : $v;
}

function einstellung_setzen(string $k, ?string $v): void {
    db()->prepare('INSERT INTO einstellungen (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v')->execute([$k, $v]);
}

/**
 * Sicherung der Datenbank: eine Datei pro Tag, die letzten 30 bleiben.
 * Läuft automatisch beim ersten Aufruf des Tages (kein Cronjob nötig) und von Hand mit werkzeuge/sicherung.php.
 */
function sicherung_erstellen(bool $erzwingen = false): ?string {
    $ziel = cfg('data_dir') . '/sicherungen';
    if (!is_dir($ziel)) mkdir($ziel, 0700, true);
    $datei = $ziel . '/reiseplaner-' . date('Y-m-d') . '.sqlite';
    if (is_file($datei)) {
        if (!$erzwingen) return null;
        unlink($datei);
    }
    db()->exec('VACUUM INTO ' . db()->quote($datei));
    $alle = glob("$ziel/reiseplaner-*.sqlite") ?: [];
    sort($alle);
    foreach (array_slice($alle, 0, max(0, count($alle) - 30)) as $alt) unlink($alt);
    return $datei;
}

/** Einfache Mengenbegrenzung pro IP-Adresse (gehasht), z. B. für unangemeldete Anfragen. */
function begrenzen(string $art, int $max, int $sekunden): void {
    db()->exec('CREATE TABLE IF NOT EXISTS anfragen_log (art TEXT NOT NULL, ip TEXT NOT NULL, zeit INTEGER NOT NULL)');
    $ip = hash('sha256', ($_SERVER['REMOTE_ADDR'] ?? '') . '|' . $art);
    db()->prepare('DELETE FROM anfragen_log WHERE zeit < ?')->execute([time() - 86400]);
    $st = db()->prepare('SELECT COUNT(*) FROM anfragen_log WHERE art = ? AND ip = ? AND zeit > ?');
    $st->execute([$art, $ip, time() - $sekunden]);
    if ((int)$st->fetchColumn() >= $max) fehler('Zu viele Versuche. Bitte in ein paar Minuten nochmals.', 429);
    db()->prepare('INSERT INTO anfragen_log (art, ip, zeit) VALUES (?,?,?)')->execute([$art, $ip, time()]);
}
