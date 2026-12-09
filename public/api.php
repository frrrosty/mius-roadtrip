<?php
// Einziger Einstiegspunkt für alle Anfragen der App.
declare(strict_types=1);

// Auf dem Server liegt lib/ im Webordner (gesperrt), bei der Entwicklung daneben
$lib = is_dir(__DIR__ . '/lib') ? __DIR__ . '/lib' : __DIR__ . '/../lib';
require $lib . '/bootstrap.php';
require $lib . '/auth.php';
require $lib . '/geschenk.php';
require $lib . '/daten.php';
require $lib . '/fest.php';
require $lib . '/verwaltung.php';

header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');
header('X-Frame-Options: DENY');

$aktion = (string)($_GET['a'] ?? '');

// Lesende Aktionen (GET). Alles andere verlangt POST.
$get = ['foto' => 'a_foto', 'kalender' => 'a_kalender', 'export' => 'a_export', 'stand' => 'a_stand', 'einrichtung_status' => 'a_einrichtung_status', 'fest_info' => 'a_fest_info'];
$post = [
    'einrichten' => 'a_einrichten',
    'einladung_info' => 'a_einladung_info',
    'registrieren_start' => 'a_registrieren_start',
    'registrieren_ende' => 'a_registrieren_ende',
    'anmelden_start' => 'a_anmelden_start',
    'anmelden_ende' => 'a_anmelden_ende',
    'abmelden' => 'a_abmelden',
    'zugaenge' => 'a_zugaenge',
    'zugang_neu' => 'a_zugang_neu',
    'einladung_neu' => 'a_einladung_neu',
    'schluessel_entfernen' => 'a_schluessel_entfernen',
    'schluessel_erstellen' => 'a_schluessel_erstellen',
    'schluessel_status' => 'a_schluessel_status',
    'speichern' => 'a_speichern',
    'loeschen' => 'a_loeschen',
    'wiederherstellen' => 'a_wiederherstellen',
    'treffen_status' => 'a_treffen_status',
    'eingang_neu' => 'a_eingang_neu',
    'eingang_erledigt' => 'a_eingang_erledigt',
    'foto_hochladen' => 'a_foto_hochladen',
    'fest_eintrag' => 'a_fest_eintrag',
    'einladung_eigen' => 'a_einladung_eigen',
    'bestaetigen_start' => 'a_bestaetigen_start',
    'beispieldaten' => 'a_beispieldaten',
    'zuruecksetzen' => 'a_zuruecksetzen',
    'bestaetigen_ende' => 'a_bestaetigen_ende',
    'meine_geraete' => 'a_meine_geraete',
    'geraet_entfernen' => 'a_geraet_entfernen',
    'ueberall_abmelden' => 'a_ueberall_abmelden',
    'zugang_aendern' => 'a_zugang_aendern',
    'fest_status' => 'a_fest_status',
    'fest_einrichten' => 'a_fest_einrichten',
    'fest_beenden' => 'a_fest_beenden',
];

try {
    $methode = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if ($methode === 'GET' && isset($get[$aktion])) {
        $get[$aktion]();
    } elseif ($methode === 'POST' && isset($post[$aktion])) {
        // Schutz gegen fremde Webseiten (CSRF): Die App schickt immer diesen Kopf mit.
        // Ausnahme: Der Kurzbefehl, der sich mit seinem eigenen Schlüssel ausweist und kein Cookie hat.
        $kurzbefehl = $aktion === 'eingang_neu' && !empty($_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
        if (($_SERVER['HTTP_X_REISEPLANER'] ?? '') !== '1' && !$kurzbefehl) fehler('Ungültige Anfrage.', 403);
        if ($kurzbefehl) unset($_COOKIE[SITZUNG_COOKIE]);
        $post[$aktion]();
    } else {
        fehler('Unbekannte Aktion.', 404);
    }
} catch (Throwable $e) {
    error_log('Reiseplaner: ' . $e->getMessage() . ' in ' . $e->getFile() . ':' . $e->getLine());
    fehler('Da ist etwas schiefgelaufen. Bitte später nochmals versuchen.', 500);
}
