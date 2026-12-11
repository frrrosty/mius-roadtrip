<?php
// Gedruckte Codes für das Geschenk (Stand 9. Dezember 2026).
// Hier stehen NUR die SHA-256-Fingerabdrücke. Die Codes selbst stehen nur auf den gedruckten Karten.
// Neue Karten: neue Codes erzeugen, hier die Fingerabdrücke ersetzen, aufspielen, Karten neu drucken.
declare(strict_types=1);

return [
    // Geschenkkarten: einmal einlösbar, legen beim Einlösen den Zugang an
    'einladungen' => [
        '9e2b7ff850db7d5c37b8328dccd8b317145c8cdc598a3883234ecc4ca9ca828e' => ['name' => 'Marcel', 'rolle' => 'reisender', 'bis' => '2027-03-31'],
        '11d4703c32e44badc5516464520db2007050b0a9cd12a0814665e973d27b07ef' => ['name' => 'Sarah', 'rolle' => 'partnerin', 'bis' => '2027-03-31'],
        // Weiteres Gerät (iPad) für Samuels bestehenden Verwalter-Zugang, kurz gültig
        '88beb8ec98c09bf8ec0ebe8845b7f6190bb77f2c6f091d9c486cb3b9e2d60e68' => ['name' => null, 'rolle' => 'admin', 'bis' => '2026-12-14', 'bestehend' => true],
    ],
    // Tischkarten am Fest: Gäste schenken Reisetipps ohne Anmeldung
    'fest' => [
        'hash' => '3a91ff400ce48fade27d8ebf9382632f01503aa1037093dc758b5de3831969db',
        'titel' => 'Marcel wird 60!',
        'text' => 'Marcel und Sarah sind gern gemeinsam mit dem Büssli unterwegs. Welcher Ort darf auf ihren nächsten Touren nicht fehlen? Dein Tipp kommt direkt in ihre Reise-App.',
        'bis' => '2027-01-10',
    ],
];
