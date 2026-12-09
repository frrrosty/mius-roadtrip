<?php
// Nur für Tests: legt Marcel ohne Passkey an und gibt einen Sitzungs-Token aus.
// So lässt sich die App auch in Browsern ohne virtuellen Passkey (WebKit/Safari) testen.
// Aufruf: RP_CONFIG=… php tests/seed.php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') exit;
require __DIR__ . '/../lib/bootstrap.php';
require __DIR__ . '/../lib/auth.php';
$id = uuid();
db()->prepare('INSERT INTO users (id, name, rolle, erstellt) VALUES (?,?,?,?)')->execute([$id, 'Marcel', 'reisender', jetzt()]);
$t = token();
db()->prepare('INSERT INTO sitzungen (hash, user_id, ablauf, erstellt) VALUES (?,?,?,?)')->execute([th($t), $id, time() + 86400, jetzt()]);
echo $t;
