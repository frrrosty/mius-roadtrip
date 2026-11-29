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
    await admin.fill('#z-name', 'Bruno');
    await admin.selectOption('#z-rolle', 'reisender');
    await knopf(admin, 'Zugang erstellen').click();
    const linkBruno = await admin.locator('#einladung-link').textContent();
    await admin.fill('#z-name', 'Vreni');
    await admin.selectOption('#z-rolle', 'partnerin');
    await knopf(admin, 'Zugang erstellen').click();
    await admin.waitForFunction((alt) => document.querySelector('#einladung-link')?.textContent !== alt, linkBruno);
    const linkVreni = await admin.locator('#einladung-link').textContent();
    pruefe(/#einladung=/.test(linkBruno) && /#einladung=/.test(linkVreni) && linkBruno !== linkVreni, 'Zwei Einladungslinks erstellt');
    await foto(admin, '01-zugaenge');

    // ---------- 3. Bruno richtet sein iPhone ein ----------
    console.log('3. Bruno: Einladung und Orte');
    const bruno = await person(browser, 'Bruno');
    await bruno.goto(linkBruno);
    await bruno.waitForSelector('text=Hallo Bruno!');
    await foto(bruno, '02-einladung');
    await knopf(bruno, 'iPhone als Schlüssel einrichten').click();
    await bruno.waitForSelector('text=Dein iPhone ist eingerichtet');
    await foto(bruno, '03-willkommen');
    pruefe(true, 'Bruno ist mit Face ID (virtuell) eingerichtet');

    const fremd = await person(browser, 'Fremd');
    await fremd.goto(linkBruno);
    await fremd.waitForSelector('text=Link abgelaufen');
    pruefe(true, 'Einladungslink funktioniert nur einmal');
    await fremd.context_.close();

    await bruno.click('text=Los geht’s');
    await bruno.waitForSelector('text=Noch keine Orte gemerkt');
    await ortMerken(bruno, 'Pont du Gard', 'Pont du Gard', 'historisch');
    pruefe(await bruno.locator('h1', { hasText: 'Pont du Gard' }).count() === 1, 'Ort «Pont du Gard» gemerkt');
    // Foto hinzufügen
    await bruno.click('text=✎ Bearbeiten');
    await bruno.setInputFiles('#foto-input', path.join(__dirname, '..', 'public', 'icon-512.png'));
    await bruno.waitForSelector('.fotos img[alt="Neues Foto"]');
    await bruno.click('#ort-speichern');
    await warteSync(bruno);
    await bruno.reload();
    await bruno.waitForSelector('.fotos img');
    const fotoOk = await bruno.locator('.fotos img').first().evaluate((img) => img.complete && img.naturalWidth > 0);
    pruefe(fotoOk, 'Foto hochgeladen und vom Server geladen');
    await foto(bruno, '04-ort-detail');

    await ortMerken(bruno, 'Les Baux', 'Les Baux', 'schoen');
    await ortMerken(bruno, 'Gorges du Verdon', 'Gorges du Verdon', 'natur');
    await ortMerken(bruno, 'Menton', 'Menton', 'stadt');
    // Ort per eigenem Standort
    await tab(bruno, 'orte');
    await bruno.locator('a.schwebend').click();
    await bruno.fill('#ort-titel', 'Stellplatz am Fluss');
    await knopf(bruno, 'Mein Standort').click();
    await bruno.waitForSelector('text=Punkt auf der Karte gesetzt');
    await bruno.locator('.kachel[data-kat="stellplatz"]').click();
    await bruno.click('#ort-speichern');
    await bruno.waitForSelector('.etikett');
    pruefe(true, 'Ort mit aktuellem Standort gemerkt');

    // Schutz vor eingeschleustem Code
    await tab(bruno, 'orte');
    await bruno.locator('a.schwebend').click();
    await bruno.fill('#ort-titel', '<img src=x onerror="document.title=\'GEHACKT\'">');
    await bruno.click('#ort-speichern');
    await bruno.waitForSelector('.etikett');
    await tab(bruno, 'orte');
    pruefe((await bruno.title()) !== 'GEHACKT' && await bruno.locator('text=<img src=x').count() > 0, 'HTML im Namen wird als Text angezeigt, nicht ausgeführt');
    await foto(bruno, '05-orte-liste');
    await bruno.locator('.segment button', { hasText: 'Karte' }).click();
    await bruno.waitForSelector('.marker');
    pruefe(await bruno.locator('.marker').count() >= 5, 'Kartenansicht zeigt die Orte');
    await foto(bruno, '06-orte-karte');
    await bruno.locator('.segment button', { hasText: 'Liste' }).click();

    // ---------- 4. Tour planen ----------
    console.log('4. Tour');
    await tab(bruno, 'touren');
    await knopf(bruno, 'Neue Tour').click();
    await bruno.waitForSelector('.titel-eingabe');
    await bruno.fill('.titel-eingabe', 'Herbst in der Provence');
    await bruno.locator('.titel-eingabe').press('Tab');
    for (const name of ['Pont du Gard', 'Les Baux', 'Gorges du Verdon', 'Menton']) {
      await knopf(bruno, 'Ort hinzufügen').click();
      await bruno.locator('.modal .zeile', { hasText: name }).click();
      await bruno.waitForTimeout(100);
    }
    const daten = [['2027-10-07', 3], ['2027-10-10', 3], ['2027-10-13', 2], ['2027-10-15', 7]];
    for (let i = 0; i < daten.length; i++) {
      await bruno.locator('.stopp').nth(i).locator('input[type=date]').fill(daten[i][0]);
      await bruno.locator('.stopp').nth(i).locator('input[type=date]').dispatchEvent('change');
      await bruno.locator('.stopp').nth(i).locator('input[type=number]').fill(String(daten[i][1]));
      await bruno.locator('.stopp').nth(i).locator('input[type=number]').dispatchEvent('change');
    }
    pruefe(await bruno.locator('.stopp').count() === 4, 'Tour mit 4 Stopps');
    pruefe(await bruno.locator('text=ca.').count() >= 3, 'Etappen zeigen geschätzte Kilometer');
    pruefe(await bruno.locator('.etappe.warn').count() === 0, 'Keine Warnung bei gemütlichen Etappen');
    await bruno.locator('.stopp').nth(1).locator('input[type=date]').fill('2027-10-06');
    await bruno.locator('.stopp').nth(1).locator('input[type=date]').dispatchEvent('change');
    pruefe(await bruno.locator('.etappe.warn').count() >= 1, 'Warnung bei Datum vor dem vorherigen Stopp');
    await bruno.locator('.stopp').nth(1).locator('input[type=date]').fill('2027-10-10');
    await bruno.locator('.stopp').nth(1).locator('input[type=date]').dispatchEvent('change');
    // Reihenfolge ändern und zurück
    await bruno.locator('.stopp').nth(1).getByRole('button', { name: 'Nach oben' }).click();
    pruefe((await bruno.locator('.stopp-name').first().textContent()).includes('Les Baux'), 'Stopps lassen sich verschieben');
    await bruno.locator('.stopp').nth(1).getByRole('button', { name: 'Nach oben' }).click();
    await warteSync(bruno);
    await foto(bruno, '07-tour');

    // ---------- 5. Teilen vom iPhone (Kurzbefehl) ----------
    console.log('5. Teilen per Kurzbefehl');
    await bruno.goto(`${BASIS}/#/teilen`);
    await knopf(bruno, 'Neuen Teilen-Schlüssel erstellen').click();
    const schluessel = (await bruno.locator('#teilen-schluessel').textContent()).trim();
    await foto(bruno, '08-teilen-einrichten');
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
    await bruno.evaluate(() => navigator.clipboard.writeText('https://maps.apple.com/?ll=43.8367,4.3601&q=N%C3%AEmes%20Ar%C3%A8nes'));
    await tab(bruno, 'eingang');
    await knopf(bruno, 'Kopierten Link einfügen').click();
    await bruno.waitForSelector('.toast:has-text("Eingang")');
    const toast = await bruno.locator('.toast').textContent();
    pruefe(toast.includes('Im Eingang abgelegt'), `Kopierter Link eingefügt («${toast}»)`);
    await warteSync(bruno);
    await bruno.reload();
    await bruno.waitForSelector('.eingang-eintrag');
    pruefe(await bruno.locator('.eingang-eintrag').count() === 3, 'Eingang zeigt 3 Einträge');
    pruefe(await bruno.locator('#badge-eingang').textContent() === '3', 'Zähler am Eingang zeigt 3');
    const erkannt = await bruno.locator('.eingang-eintrag', { hasText: 'Ort erkannt' }).count();
    pruefe(erkannt === 2, `Koordinaten aus Google- und Apple-Links erkannt (${erkannt} von 2)`);
    await foto(bruno, '09-eingang');
    await bruno.locator('.eingang-eintrag', { hasText: 'Sénanque' }).getByText('Als Ort merken').click();
    await bruno.waitForSelector('#ort-titel');
    pruefe((await bruno.inputValue('#ort-titel')).includes('Sénanque') && await bruno.locator('text=Punkt auf der Karte gesetzt').count() === 1, 'Formular mit Name und Punkt vorausgefüllt');
    await bruno.click('#ort-speichern');
    await bruno.waitForSelector('.etikett');
    await tab(bruno, 'eingang');
    pruefe(await bruno.locator('.eingang-eintrag').count() === 2, 'Übernommener Eintrag verschwindet aus dem Eingang');

    // ---------- 6. Vreni: freie Tage und Treffen ----------
    console.log('6. Vreni: Ferien und Treffen');
    const vreni = await person(browser, 'Vreni');
    await vreni.goto(linkVreni);
    await knopf(vreni, 'iPhone als Schlüssel einrichten').click();
    await vreni.waitForSelector('text=Dein iPhone ist eingerichtet');
    await vreni.goto(`${BASIS}/#/treffen`);
    await vreni.waitForSelector('details.ferien');
    await vreni.locator('details.ferien summary').click();
    await vreni.locator('.ferien-zeile', { hasText: 'Herbstferien 2027' }).getByText('Da habe ich frei').click();
    await vreni.waitForSelector('.fenster');
    const fensterText = await vreni.locator('.fenster').first().textContent();
    pruefe(fensterText.includes('Herbstferien 2027') && fensterText.includes('Les Baux'), 'Zeitfenster zeigt, wo Bruno laut Plan ist (Les Baux)');
    await foto(vreni, '10-treffen-ferien');
    await vreni.locator('.fenster').first().getByText('Treffen planen').click();
    await vreni.waitForSelector('.vorschlaege .zeile');
    const vorschlaege = await vreni.locator('.vorschlaege .zeile').allTextContents();
    pruefe(vorschlaege[0].includes('Marseille'), `Nächster gut erreichbarer Treffpunkt ist Marseille (${vorschlaege.slice(0, 3).map((v) => v.split('ca.')[0]).join(', ')})`);
    await foto(vreni, '11-treffen-vorschlaege');
    await vreni.locator('.vorschlaege .zeile').first().click();
    await vreni.fill('#t-anreise', 'Flug Zürich–Marseille, Ankunft 14.30 Uhr');
    await vreni.click('#t-speichern');
    await vreni.waitForSelector('.status-band');
    pruefe((await vreni.locator('.status-band').textContent()).includes('Vorgeschlagen'), 'Treffen ist vorgeschlagen');
    pruefe(await vreni.locator('text=Passt, bestätigen').count() === 0, 'Wer vorschlägt, kann nicht selbst bestätigen');
    await warteSync(vreni);
    const treffenId = vreni.url().split('/').pop();
    const selbst = await vreni.evaluate(async (id) => (await fetch('api.php?a=treffen_status', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Reiseplaner': '1' }, body: JSON.stringify({ id, status: 'bestaetigt' }) })).status, treffenId);
    pruefe(selbst === 403, 'Server verhindert Selbstbestätigung');
    await foto(vreni, '12-treffen-vorgeschlagen');

    // Ein zweites Treffen weit weg: soll eine Warnung auslösen
    await vreni.goto(`${BASIS}/#/treffen-neu?von=2027-10-08&bis=2027-10-09`);
    await vreni.waitForSelector('.vorschlaege');
    await knopf(vreni, 'Eigenen Ort wählen').click();
    await vreni.locator('.modal .zeile', { hasText: 'Menton' }).click();
    await vreni.click('#t-speichern');
    await vreni.waitForSelector('.status-band');
    pruefe(await vreni.locator('.hinweisbox.warn').count() === 1, 'Warnung: Treffpunkt liegt weit weg von Brunos geplantem Standort');

    // ---------- 7. Bruno bestätigt ----------
    console.log('7. Bruno bestätigt');
    await bruno.goto(`${BASIS}/#/treffen`);
    await bruno.reload();
    await bruno.waitForSelector('text=warten auf deine Bestätigung');
    await foto(bruno, '13-treffen-bruno');
    await bruno.locator('.hinweisbox.wichtig a', { hasText: 'Marseille' }).click();
    await knopf(bruno, 'Passt, bestätigen').click();
    await bruno.waitForSelector('.status-bestaetigt');
    await warteSync(bruno);
    await vreni.reload();
    await vreni.goto(`${BASIS}/#/treffen-detail/${treffenId}`);
    await vreni.waitForSelector('.status-band');
    pruefe((await vreni.locator('.status-band').textContent()).includes('Bestätigt von Bruno'), 'Vreni sieht: von Bruno bestätigt');
    await foto(vreni, '14-treffen-bestaetigt');
    await bruno.goto(`${BASIS}/#/tour/` + (await bruno.evaluate(() => JSON.parse(localStorage.getItem('reiseplaner.stand')).touren[0].id)));
    await bruno.waitForSelector('.treffen-zeile');
    pruefe(await bruno.locator('.treffen-zeile').count() >= 1, 'Treffen erscheinen in der Zeitleiste der Tour');
    await foto(bruno, '15-tour-mit-treffen');

    // ---------- 8. Kalender-Abo ----------
    console.log('8. Kalender');
    await bruno.goto(`${BASIS}/#/kalender`);
    await knopf(bruno, 'Kalender-Adresse erstellen').click();
    const kalUrl = (await bruno.locator('.code').textContent()).trim();
    const ics = await (await fetch(kalUrl)).text();
    pruefe(ics.includes('BEGIN:VCALENDAR') && ics.includes('Treffen: Marseille') && ics.includes('DTSTART;VALUE=DATE:20271011'), 'Kalender-Abo liefert die Treffen');
    pruefe((await fetch(kalUrl.replace(/t=.*/, 't=falsch-falsch-falsch-falsch'))).status === 401, 'Kalender ohne gültigen Schlüssel gesperrt');

    // ---------- 9. Löschen, Rückgängig, Papierkorb ----------
    console.log('9. Löschen und Papierkorb');
    await tab(bruno, 'orte');
    await bruno.locator('.zeile', { hasText: 'Stellplatz am Fluss' }).click();
    await knopf(bruno, 'Löschen').click();
    await jaSagen(bruno, 'Löschen');
    await bruno.waitForSelector('.toast');
    await bruno.locator('.toast-knopf').click();
    await bruno.waitForTimeout(200);
    pruefe(await bruno.locator('.zeile', { hasText: 'Stellplatz am Fluss' }).count() === 1, 'Rückgängig holt den Ort sofort zurück');
    await bruno.locator('.zeile', { hasText: 'Stellplatz am Fluss' }).click();
    await knopf(bruno, 'Löschen').click();
    await jaSagen(bruno, 'Löschen');
    await bruno.goto(`${BASIS}/#/papierkorb`);
    await bruno.locator('.zeile', { hasText: 'Stellplatz am Fluss' }).getByText('Zurückholen').click();
    await tab(bruno, 'orte');
    pruefe(await bruno.locator('.zeile', { hasText: 'Stellplatz am Fluss' }).count() === 1, 'Papierkorb stellt wieder her');

    // ---------- 10. Ohne Internet ----------
    console.log('10. Offline');
    await warteSync(bruno);
    await bruno.context_.setOffline(true);
    await bruno.evaluate(() => window.dispatchEvent(new Event('offline')));
    await bruno.locator('a.schwebend').click();
    await bruno.fill('#ort-titel', 'Offline entdeckt');
    await knopf(bruno, 'Mein Standort').click();
    await bruno.waitForSelector('text=Punkt auf der Karte gesetzt');
    await bruno.click('#ort-speichern');
    await bruno.waitForSelector('.etikett');
    const statusText = await bruno.locator('#status').textContent();
    pruefe(statusText.includes('wartet'), `Statusleiste meldet: «${statusText}»`);
    await foto(bruno, '16-offline');
    await bruno.context_.setOffline(false);
    await bruno.evaluate(() => window.dispatchEvent(new Event('online')));
    await warteSync(bruno);
    const anzahl = await bruno.evaluate(async () => (await (await fetch('api.php?a=stand')).json()).orte.filter((o) => o.titel === 'Offline entdeckt').length);
    pruefe(anzahl === 1, 'Offline erfasster Ort kommt genau einmal beim Server an');

    // ---------- 11. Abmelden und wieder anmelden ----------
    console.log('11. An- und Abmelden');
    await tab(bruno, 'mehr');
    await knopf(bruno, 'Abmelden').click();
    await jaSagen(bruno, 'Abmelden');
    await bruno.waitForSelector('text=Mit Face ID anmelden');
    await foto(bruno, '17-anmeldung');
    await knopf(bruno, 'Mit Face ID anmelden').click();
    await bruno.waitForSelector('.tabs');
    pruefe(true, 'Wieder angemeldet mit Face ID (virtuell)');

    // ---------- 12. Sicherheit ----------
    console.log('12. Sicherheit');
    const ohneKopf = await bruno.evaluate(async () => (await fetch('api.php?a=speichern', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status);
    pruefe(ohneKopf === 403, 'Anfrage ohne App-Kopf (fremde Webseite) wird abgelehnt');
    const fotoId = await bruno.evaluate(() => JSON.parse(localStorage.getItem('reiseplaner.stand')).orte.find((o) => o.fotos?.length).fotos[0]);
    pruefe((await fetch(`${BASIS}/api.php?a=foto&id=${fotoId}`)).status === 401, 'Fotos sind ohne Anmeldung nicht abrufbar');
    pruefe((await fetch(`${BASIS}/api.php?a=foto&id=../../etc/passwd`)).status !== 200, 'Pfad-Tricks bei Fotos laufen ins Leere');
    pruefe((await fetch(`${BASIS}/api.php?a=stand`)).status === 401, 'Daten nur für Angemeldete');
    const nichtAdmin = await bruno.evaluate(async () => (await fetch('api.php?a=zugaenge', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Reiseplaner': '1' }, body: '{}' })).status);
    pruefe(nichtAdmin === 403, 'Zugänge verwalten nur für den Verwalter');
    const wiederEinrichten = await (await fetch(`${BASIS}/api.php?a=einrichten`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Reiseplaner': '1' }, body: JSON.stringify({ name: 'x', schluessel: 'test-einrichtung-123456' }) })).status;
    pruefe(wiederEinrichten === 409, 'Einrichtung lässt sich nicht wiederholen');

    // Verlorenes iPhone: Verwalter sperrt Vrenis Schlüssel, ihre Sitzung endet sofort
    await admin.goto(`${BASIS}/#/zugaenge`);
    await admin.reload();
    await admin.locator('.zugang', { hasText: 'Vreni' }).getByText('Sperren').click();
    await jaSagen(admin, 'Sperren');
    await admin.waitForSelector('.toast');
    await vreni.reload();
    await vreni.waitForSelector('text=Mit Face ID anmelden');
    pruefe(true, 'Gesperrter Zugang wird abgemeldet');
    await knopf(vreni, 'Mit Face ID anmelden').click();
    await vreni.waitForSelector('text=nicht (mehr) bekannt');
    pruefe(true, 'Gesperrter Schlüssel kann sich nicht mehr anmelden');

    // ---------- 13. Export ----------
    console.log('13. Sicherung');
    const exp = await bruno.evaluate(async () => { const r = await fetch('api.php?a=export&format=gpx'); return [r.status, await r.text()]; });
    pruefe(exp[0] === 200 && exp[1].includes('<wpt') && exp[1].includes('Pont du Gard'), 'GPX-Export enthält die Orte');
    const json = await bruno.evaluate(async () => (await (await fetch('api.php?a=export&format=json')).json()).orte.length);
    pruefe(json >= 7, `Sicherung als JSON mit ${json} Orten`);

    // ---------- 14. Fest: QR-Code und Gästeseite ----------
    console.log('14. Fest');
    await admin.goto(`${BASIS}/#/fest`);
    await admin.reload();
    await admin.waitForSelector('#fest-titel');
    pruefe((await admin.inputValue('#fest-titel')) === 'Bruno wird 60!', 'Titel ist mit dem Namen des Reisenden vorausgefüllt');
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
    pruefe((await gast.locator('h1').textContent()) === 'Bruno wird 60!', 'Gästeseite zeigt den Titel');
    await foto(gast, '19-fest-gast');
    await gast.click('#g-senden');
    pruefe((await gast.locator('.meldung').textContent()).includes('Namen'), 'Ohne Namen kommt ein freundlicher Hinweis');
    await gast.fill('#g-name', 'Tante Rosmarie');
    await gast.fill('#g-ort', 'Gorges du Verdon');
    await knopf(gast, 'Auf der Karte finden').click();
    await gast.locator('.liste .zeile').first().click();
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

    await bruno.reload();
    await bruno.goto(`${BASIS}/#/orte`);
    await bruno.waitForSelector('.fest-banner');
    pruefe((await bruno.locator('.fest-banner').textContent()).includes('2 Tipps'), 'Bruno sieht den Hinweis auf 2 Fest-Einträge');
    await foto(bruno, '21-orte-fest-banner');
    await bruno.click('.fest-banner');
    await bruno.waitForSelector('.gast-eintrag');
    pruefe(await bruno.locator('.gast-eintrag').count() === 2, 'Gästebuch zeigt beide Einträge');
    pruefe(await bruno.locator('.gast-foto').evaluate((i) => i.complete && i.naturalWidth > 0), 'Foto des Gasts wird angezeigt');
    await foto(bruno, '22-gaestebuch');
    await bruno.locator('.gast-eintrag a.knopf').first().click();
    await bruno.waitForSelector('text=Tipp von: Tante Rosmarie (Fest zum 60.)');
    pruefe(true, 'Ort vom Fest ist in Brunos Orten, mit Absender');

    for (const p of [admin, bruno, vreni, gast]) pruefe(p.fehlerListe.length === 0, `Keine JavaScript-Fehler bei ${p.name}${p.fehlerListe.length ? ': ' + p.fehlerListe.join(' | ') : ''}`);
  } catch (e) {
    fehler++;
    console.log('ABBRUCH:', e.message);
  } finally {
    await browser.close();
  }
  console.log(`\n${schritte - (fehler - 0)} von ${schritte} Prüfungen bestanden${fehler ? `, ${fehler} Fehler` : ''}.`);
  process.exit(fehler ? 1 : 0);
})();
