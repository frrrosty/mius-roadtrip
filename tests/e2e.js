// Ende-zu-Ende-Test: drei Personen mit simuliertem iPhone und simulierter Face ID (virtueller Passkey).
// Start: Server laufen lassen (siehe README), dann: node tests/e2e.js [http://localhost:8080]
'use strict';
const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASIS = process.argv[2] || 'http://localhost:8080';
const AUSGABE = path.join(__dirname, 'ergebnisse');
fs.mkdirSync(AUSGABE, { recursive: true });

let schritte = 0, fehler = 0;
function pruefe(bedingung, text) {
  schritte++;
  if (bedingung) console.log(`  ✓ ${text}`);
  else { fehler++; console.log(`  ✗ ${text}`); }
}

// Ortssuche (Nominatim) im Test simulieren
const SUCHE = {
  'pont du gard': [43.9475, 4.5355, 'Pont du Gard'],
  'les baux': [43.7440, 4.7950, 'Les Baux-de-Provence'],
  'gorges du verdon': [43.7500, 6.3300, 'Gorges du Verdon'],
  'menton': [43.7750, 7.5000, 'Menton'],
  'xss': [44.0, 5.0, 'Test'],
};

async function person(browser, name) {
  const context = await browser.newContext({ ...devices['iPhone 13'], locale: 'de-CH', timezoneId: 'Europe/Zurich', permissions: ['geolocation', 'clipboard-read', 'clipboard-write'], geolocation: { latitude: 43.95, longitude: 4.81 } });
  await context.route('https://tile.openstreetmap.org/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: fs.readFileSync(path.join(__dirname, '..', 'public', 'icon-180.png')) }));
  await context.route('https://nominatim.openstreetmap.org/**', (r) => {
    const q = new URL(r.request().url()).searchParams.get('q').toLowerCase();
    const k = Object.keys(SUCHE).find((x) => q.includes(x));
    const body = k ? [{ lat: String(SUCHE[k][0]), lon: String(SUCHE[k][1]), name: SUCHE[k][2], display_name: `${SUCHE[k][2]}, Frankreich` }] : [];
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  // Ortssuche beim Tippen (Photon): findet auch Teile und kleine Tippfehler (hier vereinfacht: die ersten 6 Buchstaben)
  await context.route('https://photon.komoot.io/**', (r) => {
    const q = new URL(r.request().url()).searchParams.get('q').toLowerCase();
    const k = Object.keys(SUCHE).find((x) => q.includes(x) || q.startsWith(x.slice(0, 6)));
    const features = k ? [{ geometry: { coordinates: [SUCHE[k][1], SUCHE[k][0]] }, properties: { name: SUCHE[k][2], state: 'Provence', country: 'Frankreich' } }] : [];
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ features }) });
  });
  // Wetter (Open-Meteo) und OpenStreetMap-Suche (Overpass) im Test simulieren
  await context.route('https://api.open-meteo.com/**', (r) => {
    const tage = [...Array(16)].map((_, i) => { const d = new Date(); d.setDate(d.getDate() + i); return d.toISOString().slice(0, 10); });
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ daily: { time: tage, weather_code: tage.map((_, i) => [0, 2, 61, 3, 95][i % 5]), temperature_2m_max: tage.map(() => 21.4), temperature_2m_min: tage.map(() => 9.6), precipitation_sum: tage.map((_, i) => (i % 5 === 2 ? 4.2 : 0)) } }) });
  });
  await context.route('https://overpass-api.de/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ elements: [
    { type: 'node', lat: 43.95, lon: 4.54, tags: { tourism: 'caravan_site', name: 'Aire du Pont' } },
    { type: 'way', center: { lat: 43.96, lon: 4.56 }, tags: { amenity: 'sanitary_dump_station' } },
    { type: 'node', lat: 43.9, lon: 4.5, tags: { shop: 'bakery', name: 'Ignorieren' } },
  ] }) }));
  const page = await context.newPage();
  page.fehlerListe = [];
  page.on('pageerror', (e) => page.fehlerListe.push(e.message + ' @ ' + (e.stack || '').split('\n').slice(1, 6).join(' / ') + ' [' + page.url() + ']'));
  page.on('dialog', (d) => { page.fehlerListe.push('Unerwarteter Dialog: ' + d.message()); d.dismiss(); });
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  page.name = name;
  page.context_ = context;
  return page;
}

const foto = async (page, name) => page.screenshot({ path: path.join(AUSGABE, `${name}.png`) });
const knopf = (page, text) => page.getByRole('button', { name: text, exact: false }).first();
async function jaSagen(page, text) { await page.locator('.modal-box .knopf').filter({ hasText: text }).first().click(); }
async function tab(page, name) { await page.locator(`.tab[data-tab="${name}"]`).click(); await page.waitForTimeout(150); }
async function warteSync(page) { await page.waitForFunction(() => !(JSON.parse(localStorage.getItem('reiseplaner.warteschlange') || '[]').length), null, { timeout: 10000 }); }

async function ortMerken(page, titel, suche, kategorie) {
  await tab(page, 'orte');
  await page.locator('a.schwebend').click();
  await page.fill('#ort-titel', titel);
  await page.fill('input[aria-label="Ort suchen"]', suche);
  await knopf(page, 'Suchen').click();
  await page.locator('.liste.kompakt .zeile').first().click();
  await page.locator(`.kachel[data-kat="${kategorie}"]`).click();
  await page.click('#ort-speichern');
  await page.waitForSelector('.etikett');
}

(async () => {
  const browser = await chromium.launch();
  try {
    // ---------- 1. Einrichtung durch den Verwalter ----------
    console.log('1. Einrichtung');
    const admin = await person(browser, 'Samuel');
    await admin.goto(BASIS);
    await admin.waitForSelector('text=Erste Einrichtung');
    await admin.fill('#einr-name', 'Samuel');
    await admin.fill('#einr-schluessel', 'falsch-falsch-falsch');
    await knopf(admin, 'Einrichten').click();
    await admin.waitForSelector('text=stimmt nicht', { timeout: 8000 });
    pruefe(true, 'Falscher Einrichtungsschlüssel wird abgelehnt');
    await admin.fill('#einr-schluessel', 'test-einrichtung-123456');
    await knopf(admin, 'Einrichten').click();
    await admin.waitForSelector('text=Hallo Samuel!');
    await knopf(admin, 'iPhone als Schlüssel einrichten').click();
    await admin.waitForSelector('text=Dein iPhone ist eingerichtet');
    pruefe(true, 'Verwalter hat Passkey eingerichtet und ist angemeldet');

    // ---------- 2. Zugänge erstellen ----------
    console.log('2. Zugänge');
    await admin.goto(`${BASIS}/#/zugaenge`);
    await admin.waitForSelector('#z-name');
    await admin.fill('#z-name', 'Marcel');
    await admin.selectOption('#z-rolle', 'reisender');
    await knopf(admin, 'Zugang erstellen').click();
    const linkMarcel = await admin.locator('#einladung-link').textContent();
    await admin.fill('#z-name', 'Partnerin');
    await admin.selectOption('#z-rolle', 'partnerin');
    await knopf(admin, 'Zugang erstellen').click();
    await admin.waitForFunction((alt) => document.querySelector('#einladung-link')?.textContent !== alt, linkMarcel);
    const linkPartnerin = await admin.locator('#einladung-link').textContent();
    pruefe(/#einladung=/.test(linkMarcel) && /#einladung=/.test(linkPartnerin) && linkMarcel !== linkPartnerin, 'Zwei Einladungslinks erstellt');
    await foto(admin, '01-zugaenge');

    // ---------- 3. Marcel richtet sein iPhone ein ----------
    console.log('3. Marcel: Einladung und Orte');
    const marcel = await person(browser, 'Marcel');
    await marcel.goto(linkMarcel);
    await marcel.waitForSelector('text=Hallo Marcel!');
    await foto(marcel, '02-einladung');
    await knopf(marcel, 'iPhone als Schlüssel einrichten').click();
    await marcel.waitForSelector('text=Dein iPhone ist eingerichtet');
    await foto(marcel, '03-willkommen');
    pruefe(true, 'Marcel ist mit Face ID (virtuell) eingerichtet');

    const fremd = await person(browser, 'Fremd');
    await fremd.goto(linkMarcel);
    await fremd.waitForSelector('text=Link abgelaufen');
    pruefe(true, 'Einladungslink funktioniert nur einmal');
    await fremd.context_.close();

    await marcel.click('text=Los geht’s');
    await marcel.waitForSelector('text=Für heute ist kein Halt geplant');
    pruefe(await marcel.locator('.tab[data-tab="heute"].aktiv').count() === 1, 'Nach der Einrichtung öffnet sich «Heute»');
    await tab(marcel, 'orte');
    await marcel.waitForSelector('text=Noch keine Orte gemerkt');
    await ortMerken(marcel, 'Pont du Gard', 'Pont du Gard', 'historisch');
    pruefe(await marcel.locator('h1', { hasText: 'Pont du Gard' }).count() === 1, 'Ort «Pont du Gard» gemerkt');
    // Foto hinzufügen
    await marcel.click('text=✎ Bearbeiten');
    await marcel.setInputFiles('#foto-input', path.join(__dirname, '..', 'public', 'icon-512.png'));
    await marcel.waitForSelector('.fotos img[alt="Neues Foto"]');
    await marcel.click('#ort-speichern');
    await warteSync(marcel);
    await marcel.reload();
    await marcel.waitForSelector('.fotos img');
    const fotoOk = await marcel.locator('.fotos img').first().evaluate((img) => img.complete && img.naturalWidth > 0);
    pruefe(fotoOk, 'Foto hochgeladen und vom Server geladen');
    await foto(marcel, '04-ort-detail');

    await ortMerken(marcel, 'Les Baux', 'Les Baux', 'schoen');
    await ortMerken(marcel, 'Gorges du Verdon', 'Gorges du Verdon', 'natur');
    await ortMerken(marcel, 'Menton', 'Menton', 'stadt');
    // Ort per eigenem Standort
    await tab(marcel, 'orte');
    await marcel.locator('a.schwebend').click();
    await marcel.fill('#ort-titel', 'Stellplatz am Fluss');
    await knopf(marcel, 'Mein Standort').click();
    await marcel.waitForSelector('text=Punkt auf der Karte gesetzt');
    await marcel.locator('.kachel[data-kat="stellplatz"]').click();
    await marcel.click('#ort-speichern');
    await marcel.waitForSelector('.etikett');
    pruefe(true, 'Ort mit aktuellem Standort gemerkt');
    // Ort von Hand auf der Karte setzen: mit Rückfrage
    await tab(marcel, 'orte');
    await marcel.locator('a.schwebend').click();
    await marcel.fill('#ort-titel', 'Pin von Hand');
    await marcel.locator('#karte-form').click({ position: { x: 120, y: 120 } });
    await marcel.waitForSelector('.pin-frage');
    pruefe((await marcel.locator('#ort-koord').textContent()).includes('Noch kein Punkt'), 'Tippen auf die Karte setzt den Punkt nicht ungefragt');
    await marcel.locator('.pin-ja').click();
    await marcel.waitForSelector('text=Punkt auf der Karte gesetzt');
    await marcel.click('#ort-speichern');
    await marcel.waitForSelector('.etikett');
    pruefe(true, 'Punkt nach Bestätigung gesetzt und Ort gemerkt');

    // Schutz vor eingeschleustem Code
    await tab(marcel, 'orte');
    await marcel.locator('a.schwebend').click();
    await marcel.fill('#ort-titel', '<img src=x onerror="document.title=\'GEHACKT\'">');
    await marcel.click('#ort-speichern');
    await marcel.waitForSelector('.etikett');
    await tab(marcel, 'orte');
    pruefe((await marcel.title()) !== 'GEHACKT' && await marcel.locator('text=<img src=x').count() > 0, 'HTML im Namen wird als Text angezeigt, nicht ausgeführt');
    await foto(marcel, '05-orte-liste');
    await marcel.locator('.segment button', { hasText: 'Karte' }).click();
    await marcel.waitForSelector('.marker');
    pruefe(await marcel.locator('.marker').count() >= 5, 'Kartenansicht zeigt die Orte');
    await foto(marcel, '06-orte-karte');
    await marcel.locator('.segment button', { hasText: 'Liste' }).click();

    // ---------- 4. Tour planen ----------
    console.log('4. Tour');
    await tab(marcel, 'touren');
    await knopf(marcel, 'Neue Tour').click();
    await marcel.waitForSelector('.titel-eingabe');
    await marcel.fill('.titel-eingabe', 'Herbst in der Provence');
    await marcel.locator('.titel-eingabe').press('Tab');
    for (const name of ['Pont du Gard', 'Les Baux', 'Gorges du Verdon', 'Menton']) {
      await knopf(marcel, 'Ort hinzufügen').click();
      await marcel.locator('.modal .zeile', { hasText: name }).click();
      await marcel.waitForTimeout(100);
    }
    const daten = [['2027-10-07', 3], ['2027-10-10', 3], ['2027-10-13', 2], ['2027-10-15', 7]];
    for (let i = 0; i < daten.length; i++) {
      await marcel.locator('.stopp').nth(i).locator('input[type=date]').fill(daten[i][0]);
      await marcel.locator('.stopp').nth(i).locator('input[type=date]').dispatchEvent('change');
      await marcel.locator('.stopp').nth(i).locator('input[type=number]').fill(String(daten[i][1]));
      await marcel.locator('.stopp').nth(i).locator('input[type=number]').dispatchEvent('change');
    }
    pruefe(await marcel.locator('.stopp').count() === 4, 'Tour mit 4 Stopps');
    pruefe(await marcel.locator('text=ca.').count() >= 3, 'Etappen zeigen geschätzte Kilometer');
    pruefe(await marcel.locator('.etappe.warn').count() === 0, 'Keine Warnung bei gemütlichen Etappen');
    await marcel.locator('.stopp').nth(1).locator('input[type=date]').fill('2027-10-06');
    await marcel.locator('.stopp').nth(1).locator('input[type=date]').dispatchEvent('change');
    pruefe(await marcel.locator('.etappe.warn').count() >= 1, 'Warnung bei Datum vor dem vorherigen Stopp');
    await marcel.locator('.stopp').nth(1).locator('input[type=date]').fill('2027-10-10');
    await marcel.locator('.stopp').nth(1).locator('input[type=date]').dispatchEvent('change');
    // Reihenfolge ändern und zurück
    await marcel.locator('.stopp').nth(1).getByRole('button', { name: 'Nach oben' }).click();
    pruefe(await marcel.waitForFunction(() => document.querySelector('.stopp-name')?.textContent.includes('Les Baux'), null, { timeout: 5000 }).then(() => true, () => false), 'Stopps lassen sich verschieben');
    await marcel.waitForTimeout(100);
    await marcel.locator('.stopp').nth(1).getByRole('button', { name: 'Nach oben' }).click();
    await warteSync(marcel);
    await foto(marcel, '07-tour');

    // ---------- 5. Teilen vom iPhone (Kurzbefehl) ----------
    console.log('5. Teilen per Kurzbefehl');
    await marcel.goto(`${BASIS}/#/teilen`);
    await knopf(marcel, 'Neuen Teilen-Schlüssel erstellen').click();
    const schluessel = (await marcel.locator('#teilen-schluessel').textContent()).trim();
    await foto(marcel, '08-teilen-einrichten');
    // So schickt der iOS-Kurzbefehl einen geteilten Google-Maps-Link: ohne Cookie, mit Schlüssel
    const r1 = await fetch(`${BASIS}/api.php?a=eingang_neu`, { method: 'POST', headers: { Authorization: schluessel, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Abbaye de Sénanque https://www.google.com/maps/place/Abbaye+Notre-Dame+de+S%C3%A9nanque/@43.9283,5.1878,17z' }) });
    const t1 = await r1.text();
    pruefe(r1.ok && t1.includes('Gespeichert'), `Kurzbefehl wird angenommen («${t1}»)`);
    const r2 = await fetch(`${BASIS}/api.php?a=eingang_neu`, { method: 'POST', headers: { Authorization: 'Bearer falsch-falsch-falsch-falsch', 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'x' }) });
    pruefe(r2.status === 401, 'Falscher Teilen-Schlüssel wird abgelehnt');
    const r3 = await fetch(`${BASIS}/api.php?a=eingang_neu`, { method: 'POST', headers: { Authorization: schluessel, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'https://www.instagram.com/p/beispiel/' }) });
    pruefe(r3.ok, 'Auch Links ohne Ortsangabe landen im Eingang');
    // Kopierter Link über den Knopf in der App
    await marcel.evaluate(() => navigator.clipboard.writeText('https://maps.apple.com/?ll=43.8367,4.3601&q=N%C3%AEmes%20Ar%C3%A8nes'));
    await tab(marcel, 'eingang');
    await knopf(marcel, 'Kopierten Link einfügen').click();
    await marcel.waitForSelector('.toast:has-text("Eingang")');
    const toast = await marcel.locator('.toast').textContent();
    pruefe(toast.includes('Im Eingang abgelegt'), `Kopierter Link eingefügt («${toast}»)`);
    await warteSync(marcel);
    await marcel.reload();
    await marcel.waitForSelector('.eingang-eintrag');
    pruefe(await marcel.locator('.eingang-eintrag').count() === 3, 'Eingang zeigt 3 Einträge');
    pruefe(await marcel.locator('#badge-eingang').textContent() === '3', 'Zähler am Eingang zeigt 3');
    const erkannt = await marcel.locator('.eingang-eintrag', { hasText: 'Ort erkannt' }).count();
    pruefe(erkannt === 2, `Koordinaten aus Google- und Apple-Links erkannt (${erkannt} von 2)`);
    await foto(marcel, '09-eingang');
    await marcel.locator('.eingang-eintrag', { hasText: 'Sénanque' }).getByText('Als Ort merken').click();
    await marcel.waitForSelector('#ort-titel');
    pruefe((await marcel.inputValue('#ort-titel')).includes('Sénanque') && await marcel.locator('text=Punkt auf der Karte gesetzt').count() === 1, 'Formular mit Name und Punkt vorausgefüllt');
    await marcel.click('#ort-speichern');
    await marcel.waitForSelector('.etikett');
    await tab(marcel, 'eingang');
    pruefe(await marcel.locator('.eingang-eintrag').count() === 2, 'Übernommener Eintrag verschwindet aus dem Eingang');

    // ---------- 6. Partnerin: freie Tage und Treffen ----------
    console.log('6. Partnerin: Ferien und Treffen');
    const partnerin = await person(browser, 'Partnerin');
    await partnerin.goto(linkPartnerin);
    await knopf(partnerin, 'iPhone als Schlüssel einrichten').click();
    await partnerin.waitForSelector('text=Dein iPhone ist eingerichtet');
    await partnerin.goto(`${BASIS}/#/treffen`);
    await partnerin.waitForSelector('details.ferien');
    await partnerin.locator('details.ferien summary').click();
    await partnerin.locator('.ferien-zeile', { hasText: 'Herbstferien 2027' }).getByText('Da habe ich frei').click();
    await partnerin.waitForSelector('.fenster');
    const fensterText = await partnerin.locator('.fenster').first().textContent();
    pruefe(fensterText.includes('Herbstferien 2027') && fensterText.includes('Les Baux'), 'Zeitfenster zeigt, wo Marcel laut Plan ist (Les Baux)');
    await foto(partnerin, '10-treffen-ferien');
    await partnerin.locator('.fenster').first().getByText('Treffen planen').click();
    await partnerin.waitForSelector('.vorschlaege .zeile');
    const vorschlaege = await partnerin.locator('.vorschlaege .zeile').allTextContents();
    pruefe(vorschlaege[0].includes('Marseille'), `Nächster gut erreichbarer Treffpunkt ist Marseille (${vorschlaege.slice(0, 3).map((v) => v.split('ca.')[0]).join(', ')})`);
    await foto(partnerin, '11-treffen-vorschlaege');
    await partnerin.locator('.vorschlaege .zeile').first().click();
    await partnerin.fill('#t-anreise', 'Flug Zürich–Marseille, Ankunft 14.30 Uhr');
    await partnerin.click('#t-speichern');
    await partnerin.waitForSelector('.status-band');
    pruefe((await partnerin.locator('.status-band').textContent()).includes('Vorgeschlagen'), 'Treffen ist vorgeschlagen');
    pruefe(await partnerin.locator('text=Passt, bestätigen').count() === 0, 'Wer vorschlägt, kann nicht selbst bestätigen');
    await warteSync(partnerin);
    const treffenId = partnerin.url().split('/').pop();
    const selbst = await partnerin.evaluate(async (id) => (await fetch('api.php?a=treffen_status', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Reiseplaner': '1' }, body: JSON.stringify({ id, status: 'bestaetigt' }) })).status, treffenId);
    pruefe(selbst === 403, 'Server verhindert Selbstbestätigung');
    await foto(partnerin, '12-treffen-vorgeschlagen');

    // Ein zweites Treffen weit weg: soll eine Warnung auslösen
    await partnerin.goto(`${BASIS}/#/treffen-neu?von=2027-10-08&bis=2027-10-09`);
    await partnerin.waitForSelector('.vorschlaege');
    await knopf(partnerin, 'Eigenen Ort wählen').click();
    await partnerin.locator('.modal .zeile', { hasText: 'Menton' }).click();
    await partnerin.click('#t-speichern');
    await partnerin.waitForSelector('.status-band');
    pruefe(await partnerin.locator('.hinweisbox.warn').count() === 1, 'Warnung: Treffpunkt liegt weit weg von Marcels geplantem Standort');

    // ---------- 7. Marcel bestätigt ----------
    console.log('7. Marcel bestätigt');
    await marcel.goto(`${BASIS}/#/treffen`);
    await marcel.reload();
    await marcel.waitForSelector('text=warten auf deine Bestätigung');
    await foto(marcel, '13-treffen-marcel');
    await marcel.locator('.hinweisbox.wichtig a', { hasText: 'Marseille' }).click();
    await knopf(marcel, 'Passt, bestätigen').click();
    await marcel.waitForSelector('.status-bestaetigt');
    await warteSync(marcel);
    await partnerin.reload();
    await partnerin.goto(`${BASIS}/#/treffen-detail/${treffenId}`);
    await partnerin.waitForSelector('.status-band');
    pruefe((await partnerin.locator('.status-band').textContent()).includes('Bestätigt von Marcel'), 'Partnerin sieht: von Marcel bestätigt');
    await foto(partnerin, '14-treffen-bestaetigt');
    await marcel.goto(`${BASIS}/#/tour/` + (await marcel.evaluate(() => JSON.parse(localStorage.getItem('reiseplaner.stand')).touren[0].id)));
    await marcel.waitForSelector('.treffen-zeile');
    pruefe(await marcel.locator('.treffen-zeile').count() >= 1, 'Treffen erscheinen in der Zeitleiste der Tour');
    await foto(marcel, '15-tour-mit-treffen');

    // ---------- 8. Kalender-Abo ----------
    console.log('8. Kalender');
    await marcel.goto(`${BASIS}/#/kalender`);
    await knopf(marcel, 'Kalender-Adresse erstellen').click();
    const kalUrl = (await marcel.locator('.code').textContent()).trim();
    const ics = await (await fetch(kalUrl)).text();
    pruefe(ics.includes('BEGIN:VCALENDAR') && ics.includes('Treffen: Marseille') && ics.includes('DTSTART;VALUE=DATE:20271011'), 'Kalender-Abo liefert die Treffen');
    pruefe((await fetch(kalUrl.replace(/t=.*/, 't=falsch-falsch-falsch-falsch'))).status === 401, 'Kalender ohne gültigen Schlüssel gesperrt');

    // ---------- 9. Löschen, Rückgängig, Papierkorb ----------
    console.log('9. Löschen und Papierkorb');
    await tab(marcel, 'orte');
    await marcel.locator('.zeile', { hasText: 'Stellplatz am Fluss' }).click();
    await knopf(marcel, 'Löschen').click();
    await jaSagen(marcel, 'Löschen');
    await marcel.waitForSelector('.toast');
    await marcel.locator('.toast-knopf').click();
    await marcel.waitForTimeout(200);
    pruefe(await marcel.locator('.zeile', { hasText: 'Stellplatz am Fluss' }).count() === 1, 'Rückgängig holt den Ort sofort zurück');
    await marcel.locator('.zeile', { hasText: 'Stellplatz am Fluss' }).click();
    await knopf(marcel, 'Löschen').click();
    await jaSagen(marcel, 'Löschen');
    await marcel.goto(`${BASIS}/#/papierkorb`);
    await marcel.locator('.zeile', { hasText: 'Stellplatz am Fluss' }).getByText('Zurückholen').click();
    await tab(marcel, 'orte');
    pruefe(await marcel.locator('.zeile', { hasText: 'Stellplatz am Fluss' }).count() === 1, 'Papierkorb stellt wieder her');

    // ---------- 10. Ohne Internet ----------
    console.log('10. Offline');
    await warteSync(marcel);
    await marcel.context_.setOffline(true);
    await marcel.evaluate(() => window.dispatchEvent(new Event('offline')));
    await marcel.locator('a.schwebend').click();
    await marcel.fill('#ort-titel', 'Offline entdeckt');
    await knopf(marcel, 'Mein Standort').click();
    await marcel.waitForSelector('text=Punkt auf der Karte gesetzt');
    await marcel.click('#ort-speichern');
    await marcel.waitForSelector('.etikett');
    const statusText = await marcel.locator('#status').textContent();
    pruefe(statusText.includes('wartet'), `Statusleiste meldet: «${statusText}»`);
    await foto(marcel, '16-offline');
    await marcel.context_.setOffline(false);
    await marcel.evaluate(() => window.dispatchEvent(new Event('online')));
    await warteSync(marcel);
    const anzahl = await marcel.evaluate(async () => (await (await fetch('api.php?a=stand')).json()).orte.filter((o) => o.titel === 'Offline entdeckt').length);
    pruefe(anzahl === 1, 'Offline erfasster Ort kommt genau einmal beim Server an');

    // ---------- 11. Abmelden und wieder anmelden ----------
    console.log('11. An- und Abmelden');
    await tab(marcel, 'mehr');
    await knopf(marcel, 'Abmelden').click();
    await jaSagen(marcel, 'Abmelden');
    await marcel.waitForSelector('text=Mit Face ID anmelden');
    await foto(marcel, '17-anmeldung');
    await knopf(marcel, 'Mit Face ID anmelden').click();
    await marcel.waitForSelector('.tabs');
    pruefe(true, 'Wieder angemeldet mit Face ID (virtuell)');

    // ---------- 12. Sicherheit ----------
    console.log('12. Sicherheit');
    const ohneKopf = await marcel.evaluate(async () => (await fetch('api.php?a=speichern', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status);
    pruefe(ohneKopf === 403, 'Anfrage ohne App-Kopf (fremde Webseite) wird abgelehnt');
    const fotoId = await marcel.evaluate(() => JSON.parse(localStorage.getItem('reiseplaner.stand')).orte.find((o) => o.fotos?.length).fotos[0]);
    pruefe((await fetch(`${BASIS}/api.php?a=foto&id=${fotoId}`)).status === 401, 'Fotos sind ohne Anmeldung nicht abrufbar');
    pruefe((await fetch(`${BASIS}/api.php?a=foto&id=../../etc/passwd`)).status !== 200, 'Pfad-Tricks bei Fotos laufen ins Leere');
    pruefe((await fetch(`${BASIS}/api.php?a=stand`)).status === 401, 'Daten nur für Angemeldete');
    const nichtAdmin = await marcel.evaluate(async () => (await fetch('api.php?a=zugaenge', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Reiseplaner': '1' }, body: '{}' })).status);
    pruefe(nichtAdmin === 403, 'Zugänge verwalten nur für den Verwalter');
    const wiederEinrichten = await (await fetch(`${BASIS}/api.php?a=einrichten`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Reiseplaner': '1' }, body: JSON.stringify({ name: 'x', schluessel: 'test-einrichtung-123456' }) })).status;
    pruefe(wiederEinrichten === 409, 'Einrichtung lässt sich nicht wiederholen');

    // Verlorenes iPhone: Verwalter sperrt Partnerins Schlüssel, ihre Sitzung endet sofort
    await admin.goto(`${BASIS}/#/zugaenge`);
    await admin.reload();
    await admin.locator('.zugang', { hasText: 'Partnerin' }).getByText('Sperren').click();
    await jaSagen(admin, 'Sperren');
    await admin.waitForSelector('.toast');
    await partnerin.reload();
    await partnerin.waitForSelector('text=Mit Face ID anmelden');
    pruefe(true, 'Gesperrter Zugang wird abgemeldet');
    await knopf(partnerin, 'Mit Face ID anmelden').click();
    await partnerin.waitForSelector('text=nicht (mehr) bekannt');
    pruefe(true, 'Gesperrter Schlüssel kann sich nicht mehr anmelden');

    // ---------- 13. Export ----------
    console.log('13. Sicherung');
    const exp = await marcel.evaluate(async () => { const r = await fetch('api.php?a=export&format=gpx'); return [r.status, await r.text()]; });
    pruefe(exp[0] === 200 && exp[1].includes('<wpt') && exp[1].includes('Pont du Gard'), 'GPX-Export enthält die Orte');
    const json = await marcel.evaluate(async () => (await (await fetch('api.php?a=export&format=json')).json()).orte.length);
    pruefe(json >= 7, `Sicherung als JSON mit ${json} Orten`);

    // ---------- 14. Fest: QR-Code und Gästeseite ----------
    console.log('14. Fest');
    await admin.goto(`${BASIS}/#/fest`);
    await admin.reload();
    await admin.waitForSelector('#fest-titel');
    pruefe((await admin.inputValue('#fest-titel')) === 'Marcel wird 60!', 'Titel ist mit dem Namen des Reisenden vorausgefüllt');
    await knopf(admin, 'QR-Code erstellen').click();
    await admin.waitForSelector('#fest-qr');
    const festUrl = (await admin.locator('.code').textContent()).trim();
    pruefe(/fest\.html\?k=/.test(festUrl), 'QR-Code und Link zur Gästeseite erstellt');
    pruefe(await admin.locator('#fest-qr').evaluate((i) => i.naturalWidth > 100), 'QR-Code-Bild ist sichtbar');
    await foto(admin, '18-fest-qr');
    await admin.evaluate(() => window.druckVorbereiten());
    await admin.pdf({ path: path.join(AUSGABE, 'fest-karte.pdf'), preferCSSPageSize: true, printBackground: true });
    await admin.evaluate(() => document.getElementById('druck')?.remove());
    const seiten = (fs.readFileSync(path.join(AUSGABE, 'fest-karte.pdf'), 'latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
    pruefe(seiten === 1, `Druckkarte passt auf eine A5-Seite (${seiten} Seite)`);

    const gast = await person(browser, 'Gast');
    await gast.goto(festUrl);
    await gast.waitForSelector('#g-name');
    pruefe((await gast.locator('h1').textContent()) === 'Marcel wird 60!', 'Gästeseite zeigt den Titel');
    await foto(gast, '19-fest-gast');
    await gast.click('#g-senden');
    pruefe((await gast.locator('.meldung').textContent()).includes('Namen'), 'Ohne Namen kommt ein freundlicher Hinweis');
    await gast.fill('#g-name', 'Tante Rosmarie');
    await gast.locator('#g-ort').pressSequentially('Gorges du Verdn', { delay: 20 });
    await gast.waitForSelector('.vorschlag', { timeout: 5000 });
    pruefe(true, 'Beim Tippen erscheinen Vorschläge, auch mit Tippfehler');
    await gast.locator('.vorschlag').first().click();
    await gast.waitForSelector('.ortsuche-karte:not([hidden]) .leaflet-container, .ortsuche-karte.leaflet-container:not([hidden])');
    pruefe((await gast.inputValue('#g-ort')) === 'Gorges du Verdon' && (await gast.locator('.ortsuche-status').textContent()).includes('✓'), 'Gewählter Ort erscheint auf einer kleinen Karte');
    await foto(gast, '19b-fest-ortsuche');
    // Tippen auf die Karte versetzt den Pin nicht sofort, sondern fragt nach
    const pinVorher = await gast.evaluate(() => document.querySelector('.ortsuche-karte .leaflet-marker-icon').style.transform);
    await gast.locator('.ortsuche-karte').click({ position: { x: 60, y: 60 } });
    await gast.waitForSelector('.pin-frage');
    await gast.locator('.pin-nein').click();
    const pinNachAbbruch = await gast.evaluate(() => document.querySelector('.ortsuche-karte .leaflet-marker-icon').style.transform);
    pruefe(pinVorher === pinNachAbbruch && await gast.locator('.pin-frage').count() === 0, 'Tippen auf die Karte fragt nach, «Abbrechen» lässt den Pin stehen');
    await gast.locator('.ortsuche-karte').click({ position: { x: 60, y: 60 } });
    await gast.locator('.pin-ja').click();
    await gast.waitForSelector('.ortsuche-status:has-text("Pin genau gesetzt")');
    const pinNeu = await gast.evaluate(() => document.querySelector('.ortsuche-karte .leaflet-marker-icon').style.transform);
    pruefe(pinNeu !== pinVorher && await gast.locator('text=Zurück zum Suchergebnis').isVisible(), 'Nach «Ja, hierher» sitzt der Pin dort, Zurücksetzen wird angeboten');
    await foto(gast, '19c-fest-pin');
    await gast.locator('text=Zurück zum Suchergebnis').click();
    pruefe(await gast.evaluate(() => document.querySelector('.ortsuche-karte .leaflet-marker-icon').style.transform) === pinVorher, 'Zurücksetzen bringt den Pin zum Suchergebnis');
    await gast.locator('.kachel[data-kat="natur"]').click();
    await gast.fill('#g-nachricht', 'Unbedingt mit dem Kanu fahren! Alles Gute zum 60.');
    await gast.setInputFiles('#g-foto', path.join(__dirname, '..', 'public', 'icon-512.png'));
    await gast.waitForSelector('.fotos img');
    await gast.click('#g-senden');
    await gast.waitForSelector('text=Danke, Tante Rosmarie!');
    pruefe(true, 'Gast hat Tipp mit Ort, Text und Foto geschenkt');
    await foto(gast, '20-fest-danke');
    await knopf(gast, 'Noch einen Tipp schenken').click();
    pruefe((await gast.inputValue('#g-name')) === 'Tante Rosmarie', 'Name bleibt für den nächsten Tipp gespeichert');
    await gast.fill('#g-nachricht', 'Gute Fahrt und viele schöne Begegnungen!');
    await gast.click('#g-senden');
    await gast.waitForSelector('text=Deine Worte sind angekommen');
    pruefe(true, 'Auch nur ein Gruss ohne Ort geht');

    const falsch = await person(browser, 'Falsch');
    await falsch.goto(`${BASIS}/fest.html?k=erfunden-erfunden-erfunden`);
    await falsch.waitForSelector('text=nicht (mehr) gültig');
    pruefe(true, 'Erfundener Code wird abgelehnt');
    const ohneSchluessel = await (await fetch(`${BASIS}/api.php?a=fest_eintrag`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Reiseplaner': '1' }, body: JSON.stringify({ id: '11111111-1111-4111-8111-111111111111', name: 'Spam', nachricht: 'x' }) })).status;
    pruefe(ohneSchluessel === 410, 'Einträge ohne gültigen Code werden abgelehnt');

    // Fest vorbei: Ablaufdatum in der Vergangenheit
    await admin.fill('#fest-bis', '2020-01-01');
    await knopf(admin, 'Änderungen speichern').click();
    await admin.waitForSelector('.toast');
    await gast.goto(festUrl); await gast.reload();
    await gast.waitForSelector('text=Das Fest ist vorbei');
    pruefe(true, 'Nach dem Ablaufdatum ist die Gästeseite zu');

    await marcel.reload();
    await marcel.goto(`${BASIS}/#/orte`);
    await marcel.waitForSelector('.fest-banner');
    pruefe((await marcel.locator('.fest-banner').textContent()).includes('2 Tipps'), 'Marcel sieht den Hinweis auf 2 Fest-Einträge');
    await foto(marcel, '21-orte-fest-banner');
    await marcel.click('.fest-banner');
    await marcel.waitForSelector('.gast-eintrag');
    pruefe(await marcel.locator('.gast-eintrag').count() === 2, 'Gästebuch zeigt beide Einträge');
    pruefe(await marcel.waitForFunction(() => { const i = document.querySelector('.gast-foto'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 10000 }).then(() => true, () => false), 'Foto des Gasts wird angezeigt');
    await foto(marcel, '22-gaestebuch');
    await marcel.locator('.gast-eintrag a.knopf').first().click();
    await marcel.waitForSelector('text=Tipp von: Tante Rosmarie (Fest zum 60.)');
    pruefe(true, 'Ort vom Fest ist in Marcels Orten, mit Absender');

    // ---------- 15. Wetter und Stellplätze in der Nähe ----------
    console.log('15. Wetter und Stellplätze');
    await marcel.goto(`${BASIS}/#/orte`);
    await marcel.locator('.zeile', { hasText: 'Pont du Gard' }).click();
    await marcel.waitForSelector('.wetter-tag', { timeout: 10000 });
    pruefe(await marcel.locator('.wetter-tag').count() === 5, 'Ort zeigt das Wetter der nächsten 5 Tage');
    await knopf(marcel, 'Stellplätze und Entsorgung in der Nähe').click();
    await marcel.waitForSelector('.osm-zeile', { timeout: 10000 });
    pruefe(await marcel.locator('.osm-zeile').count() === 2, 'Stellplätze und Entsorgung aus OpenStreetMap gefunden');
    await foto(marcel, '23-ort-wetter-naehe');
    await marcel.locator('.osm-zeile', { hasText: 'Aire du Pont' }).getByRole('button', { name: /merken/ }).click();
    await warteSync(marcel);
    const osmOrt = await marcel.evaluate(async () => (await (await fetch('api.php?a=stand')).json()).orte.find((o) => o.titel === 'Aire du Pont'));
    pruefe(osmOrt && osmOrt.kategorie === 'stellplatz' && osmOrt.quelle === 'OpenStreetMap', 'Stellplatz aus der Nähe direkt gemerkt');

    // ---------- 16. Ausgaben ----------
    console.log('16. Ausgaben');
    await marcel.goto(`${BASIS}/#/ausgabe-neu`);
    await marcel.waitForSelector('#a-betrag');
    await marcel.fill('#a-betrag', 'viel');
    await marcel.click('#a-speichern');
    pruefe((await marcel.locator('.meldung').textContent()).includes('Betrag'), 'Ungültiger Betrag wird freundlich abgelehnt');
    await marcel.fill('#a-betrag', '64,50');
    await marcel.selectOption('#a-waehrung', 'EUR');
    await marcel.locator('.kachel[data-kat="diesel"]').click();
    await marcel.fill('#a-notiz', 'Tankstelle Montélimar');
    await marcel.click('#a-speichern');
    await marcel.waitForSelector('text=Total');
    await marcel.goto(`${BASIS}/#/ausgabe-neu`);
    await marcel.waitForSelector('#a-betrag');
    await marcel.fill('#a-betrag', '40');
    await marcel.selectOption('#a-waehrung', 'CHF');
    await marcel.locator('.kachel[data-kat="maut"]').click();
    await marcel.click('#a-speichern');
    await marcel.waitForSelector('text=Total');
    const total = await marcel.locator('.hinweisbox').first().textContent();
    pruefe(total.includes('64.50 EUR') && total.includes('40.00 CHF'), `Ausgaben pro Währung zusammengezählt («${total.slice(0, 60)}»)`);
    await foto(marcel, '24-ausgaben');
    await warteSync(marcel);
    const ausgabenServer = await marcel.evaluate(async () => (await (await fetch('api.php?a=stand')).json()).ausgaben.length);
    pruefe(ausgabenServer === 2, 'Ausgaben sind beim Server angekommen');

    // ---------- 17. Checklisten ----------
    console.log('17. Checklisten');
    await marcel.goto(`${BASIS}/#/checklisten`);
    await knopf(marcel, 'Vorlagen fürs Büssli hinzufügen').click();
    await marcel.waitForFunction(() => document.querySelectorAll('.liste .zeile').length === 4);
    pruefe(true, 'Vier Vorlagen angelegt');
    await marcel.locator('.zeile', { hasText: 'Losfahren vom Stellplatz' }).click();
    await marcel.waitForSelector('.punkt-zeile');
    const anzahlPunkte = await marcel.locator('.punkt-zeile').count();
    await marcel.locator('.punkt-zeile input[type=checkbox]').nth(0).check();
    await marcel.waitForFunction(() => document.querySelectorAll('.punkt-zeile.erledigt').length === 1);
    await marcel.locator('.punkt-zeile input[type=checkbox]').nth(1).check();
    await marcel.waitForFunction(() => document.querySelectorAll('.punkt-zeile.erledigt').length === 2);
    await marcel.fill('#cl-neu', 'Velos am Träger gesichert');
    await knopf(marcel, 'Hinzufügen').click();
    await marcel.waitForFunction((n) => document.querySelectorAll('.punkt-zeile').length === n + 1, anzahlPunkte);
    pruefe((await marcel.locator('.inhalt > p.klein').first().textContent()).includes(`2 von ${anzahlPunkte + 1}`), 'Abhaken und eigene Punkte ergänzen');
    await foto(marcel, '25-checkliste');
    await knopf(marcel, 'Neu beginnen').click();
    await jaSagen(marcel, 'Neu beginnen');
    await marcel.waitForFunction(() => document.querySelectorAll('.punkt-zeile.erledigt').length === 0);
    await warteSync(marcel);
    await marcel.reload();
    await marcel.waitForSelector('.punkt-zeile');
    pruefe(await marcel.locator('.punkt-zeile').count() === anzahlPunkte + 1 && await marcel.locator('.punkt-zeile.erledigt').count() === 0, 'Liste neu begonnen und gespeichert');

    // ---------- 18. Tagebuch ----------
    console.log('18. Tagebuch');
    await marcel.goto(`${BASIS}/#/tagebuch-neu`);
    await marcel.waitForSelector('#tb-text');
    await marcel.click('#tb-speichern');
    pruefe((await marcel.locator('.meldung').textContent()).includes('schreiben'), 'Leerer Eintrag wird nicht gespeichert');
    await marcel.fill('#tb-titel', 'Erster Abend in Les Baux');
    await marcel.fill('#tb-text', 'Sonnenuntergang über den Felsen.\nDanach Pastis auf dem Platz.');
    await knopf(marcel, 'Ort wählen').click();
    await marcel.locator('.modal .zeile', { hasText: 'Les Baux' }).click();
    await marcel.setInputFiles('#tb-foto', path.join(__dirname, '..', 'public', 'icon-512.png'));
    await marcel.waitForSelector('.fotos img[alt="Neues Foto"]');
    await marcel.click('#tb-speichern');
    await marcel.waitForSelector('.tagebuch-text');
    await warteSync(marcel);
    await marcel.reload();
    await marcel.waitForSelector('.tagebuch-text');
    pruefe((await marcel.locator('.tagebuch-text').textContent()).includes('Pastis') && await marcel.locator('a.knopf', { hasText: 'Les Baux' }).count() === 1, 'Tagebucheintrag mit Ort gespeichert');
    pruefe(await marcel.waitForFunction(() => { const i = document.querySelector('.fotos img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 10000 }).then(() => true, () => false), 'Foto im Tagebuch vom Server geladen');
    await foto(marcel, '26-tagebuch');

    // ---------- 19. Länderinfos und Zahlen ----------
    console.log('19. Länderinfos und Zahlen');
    await marcel.goto(`${BASIS}/#/laender`);
    await marcel.waitForSelector('details.land');
    pruefe(await marcel.locator('details.land').count() >= 15, 'Länderinfos für mindestens 15 Länder');
    await marcel.locator('details.land summary', { hasText: 'Frankreich' }).click();
    pruefe(await marcel.locator('details.land[open]', { hasText: 'Crit' }).count() === 1, 'Frankreich nennt die Crit\'Air-Vignette');
    await foto(marcel, '27-laender');
    await marcel.goto(`${BASIS}/#/statistik`);
    await marcel.waitForSelector('.kennzahl');
    pruefe(await marcel.locator('.kennzahl').count() === 8, 'Reise in Zahlen zeigt 8 Kennzahlen');

    // ---------- 20. Weiteres Gerät (z. B. Windows-PC) ----------
    console.log('20. Weiteres Gerät');
    await marcel.goto(`${BASIS}/#/geraete`);
    await marcel.waitForSelector('#geraet-neu');
    pruefe(await marcel.locator('.liste .zeile').count() === 1, 'Ein Schlüssel vorhanden');
    pruefe(await marcel.getByRole('button', { name: 'Entfernen' }).count() === 0, 'Einziger Schlüssel lässt sich nicht entfernen');
    await marcel.click('#geraet-neu');
    await marcel.waitForSelector('#geraet-link');
    const linkPc = (await marcel.locator('#geraet-link').textContent()).trim();
    await foto(marcel, '28-geraete');
    const pc = await person(browser, 'Marcel-PC');
    await pc.goto(linkPc);
    await pc.waitForSelector('text=Hallo Marcel!');
    await knopf(pc, 'iPhone als Schlüssel einrichten').click();
    await pc.waitForSelector('text=Dein iPhone ist eingerichtet');
    const pcIch = await pc.evaluate(async () => (await (await fetch('api.php?a=stand')).json()).ich.name);
    pruefe(pcIch === 'Marcel', 'Zweites Gerät meldet sich als Marcel an');
    await marcel.reload();
    await marcel.waitForSelector('#geraet-neu');
    pruefe(await marcel.locator('.liste .zeile').count() === 2, 'Jetzt zwei Schlüssel, beide sichtbar');
    await pc.goto(`${BASIS}/#/geraete`);
    await pc.reload();
    await pc.waitForSelector('#geraet-neu');
    await knopf(pc, 'Auf allen anderen Geräten abmelden').click();
    await jaSagen(pc, 'Überall sonst abmelden');
    await pc.waitForSelector('.toast');
    await marcel.reload();
    await marcel.waitForSelector('text=Mit Face ID anmelden');
    pruefe(true, 'Überall sonst abmelden wirkt auf das iPhone');
    await knopf(marcel, 'Mit Face ID anmelden').click();
    await marcel.waitForSelector('.tabs');
    pruefe(true, 'iPhone meldet sich wieder an');

    // ---------- 21. Zugänge verwalten ----------
    console.log('21. Zugänge verwalten');
    await admin.goto(`${BASIS}/#/zugaenge`);
    await admin.reload();
    await admin.waitForSelector('.zugang');
    await admin.locator('.zugang', { hasText: 'Samuel' }).getByText('Sperren').click();
    await jaSagen(admin, 'Sperren');
    await admin.waitForSelector('.toast');
    pruefe((await admin.locator('.toast').textContent()).includes('einziger Schlüssel'), 'Verwalter kann sich nicht selbst aussperren');
    await admin.locator('.zugang', { hasText: 'Partnerin' }).getByRole('button', { name: 'Umbenennen' }).click();
    await admin.locator('.modal input').fill('Brigitte');
    await knopf(admin, 'Übernehmen').click();
    await admin.waitForSelector('.zugang:has-text("Brigitte")');
    pruefe(true, 'Zugang umbenannt');
    await admin.locator('.zugang', { hasText: 'Brigitte' }).getByRole('button', { name: 'Abschalten' }).click();
    await jaSagen(admin, 'Abschalten');
    await admin.waitForSelector('.zugang:has-text("Abgeschaltet")');
    const personen = await marcel.evaluate(async () => (await (await fetch('api.php?a=stand')).json()).personen.map((p) => p.name));
    pruefe(!personen.includes('Brigitte'), 'Abgeschalteter Zugang verschwindet aus der App');
    await foto(admin, '29-zugaenge-verwalten');
    const ohneRecht = await marcel.evaluate(async () => (await fetch('api.php?a=zugang_aendern', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Reiseplaner': '1' }, body: '{}' })).status);
    pruefe(ohneRecht === 403, 'Nur der Verwalter darf Zugänge ändern');

    // ---------- 22. Härtung ----------
    console.log('22. Härtung');
    const bombe = await marcel.evaluate(async () => {
      // PNG-Kopf mit 30000 x 30000 Pixeln: klein, aber würde beim Entpacken den Speicher sprengen
      const b = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x75, 0x30, 0, 0, 0x75, 0x30, 8, 2, 0, 0, 0, 0, 0, 0, 0]);
      const bild = 'data:image/png;base64,' + btoa(String.fromCharCode(...b));
      const r = await fetch('api.php?a=foto_hochladen', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Reiseplaner': '1' }, body: JSON.stringify({ id: crypto.randomUUID(), ort_id: crypto.randomUUID(), bild }) });
      return [r.status, (await r.json()).fehler];
    });
    pruefe(bombe[0] === 400 && /zu gross|nicht gelesen/.test(bombe[1]), `Riesenbild wird vor dem Entpacken abgelehnt («${bombe[1]}»)`);

    // Verlorenes Gerät: Nach «überall sonst abmelden» (Abschnitt 20) gelten Kurzbefehl und Kalender-Abo nicht mehr
    const alterKurzbefehl = await fetch(`${BASIS}/api.php?a=eingang_neu`, { method: 'POST', headers: { Authorization: schluessel, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'nach Verlust' }) });
    pruefe(alterKurzbefehl.status === 401, 'Kurzbefehl-Schlüssel nach «überall abmelden» ungültig');
    pruefe((await fetch(kalUrl)).status === 401, 'Kalender-Abo nach «überall abmelden» ungültig');
    const teilenPerAdresse = await fetch(`${BASIS}/api.php?a=eingang_neu&t=irgendwas-irgendwas-irgendwas`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Reiseplaner': '1' }, body: JSON.stringify({ text: 'x' }) });
    pruefe(teilenPerAdresse.status === 401, 'Teilen-Schlüssel wird nicht aus der Adresse gelesen');
    // Treffen: Wer Datum oder Ort ändert, wird zum Vorschlagenden und kann nicht selbst bestätigen
    const umgehen = await marcel.evaluate(async () => {
      const post = (a, d) => fetch('api.php?a=' + a, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Reiseplaner': '1' }, body: JSON.stringify(d) });
      const st = await (await fetch('api.php?a=stand')).json();
      const t = st.treffen.find((x) => x.status === 'bestaetigt');
      await post('speichern', { art: 'treffen', daten: { ...t, von: '2027-10-12', bis: '2027-10-20' } });
      const nachher = (await (await fetch('api.php?a=stand')).json()).treffen.find((x) => x.id === t.id);
      const selbst = (await post('treffen_status', { id: t.id, status: 'bestaetigt' })).status;
      return [nachher.status, nachher.vorgeschlagen_von === st.ich.id, selbst];
    });
    pruefe(umgehen[0] === 'vorgeschlagen' && umgehen[1] && umgehen[2] === 403, 'Geändertes Treffen muss die andere Person neu bestätigen');
    const komisch = await fetch(`${BASIS}/api.php?a=fest_info&k[]=x`);
    pruefe(komisch.status === 410 && (await komisch.text()).startsWith('{'), 'Seltsame Eingaben ergeben eine saubere Antwort ohne Fehlertext');
    const fotoDoppelt = await marcel.evaluate(async () => {
      const st = await (await fetch('api.php?a=stand')).json();
      const o = st.orte.find((x) => x.fotos.length);
      const c = document.createElement('canvas'); c.width = 10; c.height = 10;
      const r = await fetch('api.php?a=foto_hochladen', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Reiseplaner': '1' }, body: JSON.stringify({ id: o.fotos[0], ort_id: o.id, bild: c.toDataURL('image/jpeg') }) });
      const bild = await fetch('api.php?a=foto&id=' + o.fotos[0], { cache: 'no-store' });
      return [r.status, (await bild.blob()).size];
    });
    pruefe(fotoDoppelt[0] === 200 && fotoDoppelt[1] > 2000, 'Bestehende Fotos lassen sich nicht überschreiben');

    // ---------- 23. Heute ----------
    console.log('23. Heute');
    await marcel.goto(`${BASIS}/#/heute`);
    await marcel.reload();
    await marcel.waitForSelector('.heute-karte');
    const heuteText = await marcel.locator('.inhalt').textContent();
    pruefe(heuteText.includes('Nächster Halt: Pont du Gard') && heuteText.includes('Schnell erfassen'), '«Heute» zeigt den nächsten Halt und Schnellzugriffe');
    const ohneBestaetigung = await marcel.evaluate(async () => (await fetch('api.php?a=einladung_eigen', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Reiseplaner': '1' }, body: '{}' })).status);
    pruefe(ohneBestaetigung === 403, 'Weiteres Gerät nur nach Bestätigung mit Face ID');

    // ---------- 24. Test und Übergabe ----------
    console.log('24. Test und Übergabe');
    await admin.goto(`${BASIS}/#/test-uebergabe`);
    await admin.reload();
    await admin.waitForSelector('#beispiel-laden');
    await admin.click('#beispiel-laden');
    await jaSagen(admin, 'Anlegen');
    await admin.waitForSelector('.heute-karte');
    const heuteAdmin = await admin.locator('.inhalt').textContent();
    pruefe(heuteAdmin.includes('Nächster Halt: Beispiel: Stellplatz Annecy'), 'Beispieldaten angelegt, «Heute» zeigt den Beispiel-Halt');
    await foto(admin, '30-heute');
    const beispielTour = await admin.evaluate(() => JSON.parse(localStorage.getItem('reiseplaner.stand')).touren.find((t) => t.titel.startsWith('Beispiel')).id);
    await admin.goto(`${BASIS}/#/tour/${beispielTour}`);
    await admin.waitForFunction(() => [...document.querySelectorAll('.stopp-wetter')].some((e) => e.textContent.includes('°')), null, { timeout: 10000 });
    pruefe(true, 'Tour zeigt das Wetter bei Stopps der nächsten Tage');
    await foto(admin, '31-tour-wetter');
    await admin.goto(`${BASIS}/#/test-uebergabe`);
    await admin.waitForSelector('#reset-los');
    await admin.fill('#reset-wort', 'zurück');
    await admin.click('#reset-los');
    pruefe((await admin.locator('.meldung').textContent()).includes('ZURÜCKSETZEN'), 'Zurücksetzen nur mit dem Kontrollwort');
    const ohneFaceId = await admin.evaluate(async () => (await fetch('api.php?a=zuruecksetzen', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Reiseplaner': '1' }, body: JSON.stringify({ wort: 'ZURÜCKSETZEN' }) })).status);
    pruefe(ohneFaceId === 403, 'Zurücksetzen nur nach Bestätigung mit Face ID');
    await foto(admin, '32-test-uebergabe');
    await admin.fill('#reset-wort', 'ZURÜCKSETZEN');
    await admin.click('#reset-los');
    await jaSagen(admin, 'Ja, zurücksetzen');
    await admin.waitForSelector('.toast:has-text("Zurückgesetzt")', { timeout: 15000 });
    const nachReset = await admin.evaluate(async () => { const st = await (await fetch('api.php?a=stand')).json(); return [st.orte.length, st.touren.length, st.tagebuch.length, st.ausgaben.length, st.gaeste.length, st.personen.map((p) => p.name)]; });
    pruefe(nachReset.slice(0, 5).every((n) => n === 0), 'Alle Inhalte gelöscht');
    pruefe(nachReset[5].length === 1 && nachReset[5][0] === 'Samuel', 'Nur der eigene Zugang bleibt');
    await marcel.reload();
    await marcel.waitForSelector('text=Mit Face ID anmelden');
    await knopf(marcel, 'Mit Face ID anmelden').click();
    await marcel.waitForSelector('text=nicht (mehr) bekannt');
    pruefe(true, 'Testzugänge können sich nach dem Zurücksetzen nicht mehr anmelden');
    const sicherungen = require('fs').readdirSync(process.env.RP_DATEN ? process.env.RP_DATEN + '/sicherungen' : '.').length;
    pruefe(!process.env.RP_DATEN || sicherungen >= 1, 'Vor dem Zurücksetzen wurde gesichert');

    // ---------- 25. Geschenkkarten und feste Tischkarte ----------
    console.log('25. Geschenkkarten');
    const beschenkt = await person(browser, 'Marcel (Geschenk)');
    await beschenkt.goto(`${BASIS}/#einladung=test-geschenk-marcel-0000000000000000`);
    await beschenkt.waitForSelector('text=Hallo Marcel!');
    pruefe(await beschenkt.locator('text=Alles Gute zum 60.').count() === 1, 'Geschenkkarte begrüsst Marcel');
    await foto(beschenkt, '33-geschenk-marcel');
    await knopf(beschenkt, 'iPhone als Schlüssel einrichten').click();
    await beschenkt.waitForSelector('text=Dein iPhone ist eingerichtet');
    const ichGeschenk = await beschenkt.evaluate(async () => (await (await fetch('api.php?a=stand')).json()).ich);
    pruefe(ichGeschenk.name === 'Marcel' && ichGeschenk.rolle === 'reisender', 'Geschenkkarte legt den Zugang «Marcel» an und meldet an');
    const nochmal = await person(browser, 'Nochmals');
    await nochmal.goto(`${BASIS}/#einladung=test-geschenk-marcel-0000000000000000`);
    await nochmal.waitForSelector('text=schon eingelöst');
    pruefe(true, 'Geschenkkarte lässt sich nur einmal einlösen');
    await nochmal.goto(`${BASIS}/#einladung=test-geschenk-abgelaufen-00000000000`);
    await nochmal.reload();
    await nochmal.waitForSelector('text=abgelaufen');
    pruefe(true, 'Abgelaufene Geschenkkarte wird freundlich abgelehnt');
    const frau = await person(browser, 'Partnerin (Geschenk)');
    await frau.goto(`${BASIS}/#einladung=test-geschenk-partnerin-000000000000`);
    await frau.waitForSelector('text=Herzlich willkommen!');
    await knopf(frau, 'iPhone als Schlüssel einrichten').click();
    pruefe((await frau.locator('.meldung').textContent()).includes('Vornamen'), 'Ohne Namen kommt ein Hinweis');
    await frau.fill('#einl-name', 'Brigitte');
    await frau.waitForTimeout(900);
    await foto(frau, '34-geschenk-partnerin');
    await knopf(frau, 'iPhone als Schlüssel einrichten').click();
    await frau.waitForSelector('text=Dein iPhone ist eingerichtet');
    const ichFrau = await frau.evaluate(async () => (await (await fetch('api.php?a=stand')).json()).ich);
    pruefe(ichFrau.name === 'Brigitte' && ichFrau.rolle === 'partnerin', 'Karte für seine Frau fragt den Namen und legt den Zugang an');
    const tischGast = await person(browser, 'Tischgast');
    await tischGast.goto(`${BASIS}/fest.html?k=test-fest-tischkarte-000000000000000`);
    await tischGast.waitForSelector('#g-name');
    pruefe((await tischGast.locator('h1').textContent()) === 'Test-Fest', 'Feste Tischkarte funktioniert ohne Code aus der App');
    await tischGast.fill('#g-name', 'Onkel Hans');
    await tischGast.fill('#g-ort', 'Lago Maggiore');
    await tischGast.fill('#g-nachricht', 'Gute Fahrt!');
    await tischGast.click('#g-senden');
    await tischGast.waitForSelector('text=Danke, Onkel Hans!');
    await beschenkt.goto(`${BASIS}/#/orte`);
    await beschenkt.reload();
    await beschenkt.waitForSelector('.fest-banner');
    pruefe((await beschenkt.locator('.fest-banner').textContent()).includes('1 Tipp'), 'Marcel sieht den Tipp vom Fest');

    // Code für ein weiteres Gerät des Verwalters: gleicher Zugang, kein zweites Konto
    const ipad = await person(browser, 'Samuel iPad');
    await ipad.goto(`${BASIS}/#einladung=test-geraet-verwalter-0000000000000`);
    await ipad.waitForSelector('text=weiteren Schlüssel für deinen Verwalter-Zugang');
    await knopf(ipad, 'iPhone als Schlüssel einrichten').click();
    await ipad.waitForSelector('text=Dein iPhone ist eingerichtet');
    const ichIpad = await ipad.evaluate(async () => (await (await fetch('api.php?a=stand')).json()).ich);
    const adminIch = await admin.evaluate(async () => (await (await fetch('api.php?a=stand')).json()).ich);
    pruefe(ichIpad.id === adminIch.id && ichIpad.rolle === 'admin', 'Gerätecode verbindet das iPad mit dem bestehenden Verwalter-Zugang');

    for (const p of [admin, marcel, partnerin, gast, pc, beschenkt, frau, tischGast, ipad]) pruefe(p.fehlerListe.length === 0, `Keine JavaScript-Fehler bei ${p.name}${p.fehlerListe.length ? ': ' + p.fehlerListe.join(' | ') : ''}`);
  } catch (e) {
    fehler++;
    console.log('ABBRUCH:', e.message);
  } finally {
    await browser.close();
  }
  console.log(`\n${schritte - (fehler - 0)} von ${schritte} Prüfungen bestanden${fehler ? `, ${fehler} Fehler` : ''}.`);
  process.exit(fehler ? 1 : 0);
})();
