<?php
// Thurgauer Schulferien und Feiertage als Vorschläge.
// WICHTIG: Die Schulferien stammen aus Drittquellen (Ferienkalender, Berufsschulen) und sind NICHT
// mit dem offiziellen Ferienplan des Amts für Volksschule abgeglichen. Schulgemeinden können abweichen.
// Offizielle Quelle: https://av.tg.ch (Ferientermine für die Thurgauer Volksschulen)
// In der App erscheinen sie darum als «bitte prüfen», und sie werden erst zu freien Tagen,
// wenn die Partnerin sie bestätigt.
declare(strict_types=1);

$schulferien = [
    ['titel' => 'Herbstferien 2026', 'von' => '2026-10-05', 'bis' => '2026-10-18'],
    ['titel' => 'Weihnachtsferien 2026/27', 'von' => '2026-12-21', 'bis' => '2027-01-03'],
    ['titel' => 'Sportferien 2027', 'von' => '2027-01-31', 'bis' => '2027-02-07'],
    ['titel' => 'Frühlingsferien 2027', 'von' => '2027-03-26', 'bis' => '2027-04-11'],
    ['titel' => 'Auffahrt bis Pfingsten 2027', 'von' => '2027-05-06', 'bis' => '2027-05-17'],
    ['titel' => 'Sommerferien 2027', 'von' => '2027-07-12', 'bis' => '2027-08-15'],
    ['titel' => 'Herbstferien 2027', 'von' => '2027-10-11', 'bis' => '2027-10-24'],
    ['titel' => 'Weihnachtsferien 2027/28', 'von' => '2027-12-20', 'bis' => '2028-01-02'],
];

if (!function_exists('ostern')) { function ostern(int $j): int {
    $a = $j % 19; $b = intdiv($j, 100); $c = $j % 100; $d = intdiv($b, 4); $e = $b % 4;
    $f = intdiv($b + 8, 25); $g = intdiv($b - $f + 1, 3); $h = (19 * $a + $b - $d - $g + 15) % 30;
    $i = intdiv($c, 4); $k = $c % 4; $l = (32 + 2 * $e + 2 * $i - $h - $k) % 7; $m = intdiv($a + 11 * $h + 22 * $l, 451);
    $monat = intdiv($h + $l - 7 * $m + 114, 31); $tag = (($h + $l - 7 * $m + 114) % 31) + 1;
    return mktime(12, 0, 0, $monat, $tag, $j);
} }

$feiertage = [];
$jahr = (int)date('Y');
for ($j = $jahr; $j <= $jahr + 6; $j++) {
    $o = ostern($j);
    $tag = fn(int $ts) => date('Y-m-d', $ts);
    foreach ([
        ['Neujahr', "$j-01-01"], ['Berchtoldstag', "$j-01-02"],
        ['Karfreitag bis Ostermontag', $tag($o - 2 * 86400), $tag($o + 86400)],
        ['Tag der Arbeit', "$j-05-01"],
        ['Auffahrt (mit Brücke)', $tag($o + 39 * 86400), $tag($o + 42 * 86400)],
        ['Pfingsten', $tag($o + 48 * 86400), $tag($o + 50 * 86400)],
        ['Bundesfeier', "$j-08-01"],
        ['Weihnachten', "$j-12-24", "$j-12-26"],
    ] as $f) {
        $feiertage[] = ['titel' => $f[0] . " $j", 'von' => $f[1], 'bis' => $f[2] ?? $f[1], 'art' => 'feiertag'];
    }
}

return [
    'hinweis' => 'Vorschläge aus dem Thurgauer Ferienplan. Bitte mit dem Plan der eigenen Schulgemeinde oder des Arbeitgebers vergleichen.',
    'eintraege' => array_merge(array_map(fn($s) => $s + ['art' => 'schulferien'], $schulferien), $feiertage),
];
