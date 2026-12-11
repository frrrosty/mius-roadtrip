<?php
// Gedruckte Codes für das Geschenk (Stand 9. Dezember 2026).
// Hier stehen NUR die SHA-256-Fingerabdrücke. Die Codes selbst stehen nur auf den gedruckten Karten.
// Neue Karten: neue Codes erzeugen, hier die Fingerabdrücke ersetzen, aufspielen, Karten neu drucken.
declare(strict_types=1);

return [
    // Geschenkkarten: einmal einlösbar, legen beim Einlösen den Zugang an
    'einladungen' => [
        '9e2b7ff850db7d5c37b8328dccd8b317145c8cdc598a3883234ecc4ca9ca828e' => ['name' => 'Marcel', 'rolle' => 'reisender', 'bis' => '2027-03-31'],
        // Name fehlt mit Absicht: Seine Frau gibt ihn beim Einrichten selbst ein
        '11d4703c32e44badc5516464520db2007050b0a9cd12a0814665e973d27b07ef' => ['name' => null, 'rolle' => 'partnerin', 'bis' => '2027-03-31'],
    ],
    // Tischkarten am Fest: Gäste schenken Reisetipps ohne Anmeldung
    'fest' => [
        'hash' => '3a91ff400ce48fade27d8ebf9382632f01503aa1037093dc758b5de3831969db',
        'titel' => 'Marcel wird 60!',
        'text' => 'Mit dem Marco Polo stehen gemeinsame Touren an, in den nächsten Jahren und irgendwann vielleicht die ganz grosse Reise. Welcher Ort darf auf keinen Fall fehlen? Dein Tipp kommt direkt in die Reise-App.',
        'bis' => '2027-01-10',
    ],
];
