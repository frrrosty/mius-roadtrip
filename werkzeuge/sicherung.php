<?php
// Sicherung der Datenbank von Hand: php werkzeuge/sicherung.php
// Die App sichert ohnehin automatisch einmal täglich (beim ersten Aufruf des Tages) und behält die letzten 30. Die Fotos liegen als Dateien in data/fotos und gehen nicht verloren,
// sollten aber beim Anbieter mitgesichert werden (Backup des Hostings).
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

require dirname(__DIR__) . '/lib/bootstrap.php';
$datei = sicherung_erstellen(true);
echo 'Sicherung: ' . basename($datei) . ' (' . round(filesize($datei) / 1024) . " KB)\n";
