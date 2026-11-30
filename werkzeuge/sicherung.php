<?php
// Tägliche Sicherung der Datenbank. Als Cronjob einrichten, z. B. jede Nacht um 3 Uhr:
//   0 3 * * *  php /pfad/zu/roadtrip/werkzeuge/sicherung.php
// Behält die letzten 30 Sicherungen. Die Fotos liegen als Dateien in data/fotos und gehen nicht verloren,
// sollten aber beim Anbieter mitgesichert werden (Backup des Hostings).
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

require dirname(__DIR__) . '/lib/bootstrap.php';
$ziel = cfg('data_dir') . '/sicherungen';
if (!is_dir($ziel)) mkdir($ziel, 0770, true);
$datei = $ziel . '/reiseplaner-' . date('Y-m-d') . '.sqlite';
if (is_file($datei)) unlink($datei);
db()->exec('VACUUM INTO ' . db()->quote($datei));
$alle = glob("$ziel/reiseplaner-*.sqlite") ?: [];
sort($alle);
foreach (array_slice($alle, 0, max(0, count($alle) - 30)) as $alt) unlink($alt);
echo 'Sicherung: ' . basename($datei) . ' (' . round(filesize($datei) / 1024) . " KB)\n";
