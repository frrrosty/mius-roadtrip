<?php
// Prüft, ob der Server alles hat, was die App braucht. Aufruf auf dem Server: php werkzeuge/pruefen.php
// Achtung: Die PHP-Version auf der Kommandozeile kann bei Shared Hosting von der des Webservers abweichen.
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

$root = dirname(__DIR__);
$ok = true;
$zeile = function (bool $b, string $text) use (&$ok) { echo ($b ? '  OK      ' : '  FEHLT   ') . $text . "\n"; if (!$b) $ok = false; };

echo "Reiseplaner: Server-Prüfung\n";
$zeile(version_compare(PHP_VERSION, '8.1', '>='), 'PHP 8.1 oder neuer (hier ' . PHP_VERSION . ')');
foreach (['pdo_sqlite', 'openssl', 'gd', 'mbstring', 'json'] as $e) $zeile(extension_loaded($e), "Erweiterung $e");
$zeile(extension_loaded('curl'), 'Erweiterung curl (nur für Google-Maps-Kurzlinks, optional)');
$zeile(is_file("$root/config.php"), 'config.php vorhanden');
if (is_file("$root/config.php")) {
    $c = require "$root/config.php";
    $zeile(($c['rp_id'] ?? '') !== 'localhost', "rp_id gesetzt ({$c['rp_id']})");
    $zeile(strlen((string)($c['setup_key'] ?? '')) >= 20 && !str_contains((string)$c['setup_key'], 'HIER'), 'setup_key ist ein langer Zufallstext');
    $zeile(($c['cookie_secure'] ?? true) === true, 'cookie_secure ist true (HTTPS)');
    $dir = $c['data_dir'] ?? "$root/data";
    if (!is_dir($dir)) @mkdir($dir, 0770, true);
    $zeile(is_dir($dir) && is_writable($dir), "Datenordner beschreibbar ($dir)");
    $web = realpath(is_dir("$root/public") ? "$root/public" : $root) ?: '';
    $zeile(!str_starts_with(realpath($dir) ?: $dir, $web), 'Datenordner liegt ausserhalb des Webordners');
}
echo $ok ? "\nAlles bereit.\n" : "\nBitte die markierten Punkte beheben.\n";
exit($ok ? 0 : 1);
