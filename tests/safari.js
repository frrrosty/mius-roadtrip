// Test mit der Browser-Technik von Safari (WebKit), wie auf iPhone und iPad.
// Passkeys lassen sich in WebKit nicht simulieren: Die Sitzung kommt darum aus tests/seed.php.
// Aufruf: node tests/safari.js <basis-url> <sitzungs-token>
'use strict';
const { webkit, chromium, devices } = require('playwright');
// Zum Ausprobieren ohne WebKit: ENGINE=chromium node tests/safari.js …
const ENGINE = process.env.ENGINE === 'chromium' ? chromium : webkit;
const fs = require('fs');
const path = require('path');

const BASIS = process.argv[2] || 'http://localhost:8080';
const SITZUNG = process.argv[3];
const AUSGABE = path.join(__dirname, 'ergebnisse');
fs.mkdirSync(AUSGABE, { recursive: true });
const FOTO = path.join(__dirname, '..', 'public', 'icon-512.png');

let schritte = 0, fehler = 0;
function pruefe(ok, text) { schritte++; if (ok) console.log(`  ✓ ${text}`); else { fehler++; console.log(`  ✗ ${text}`); } }

async function kontext(browser, mitSitzung) {
  // Service Worker blockieren: Sonst laufen Anfragen in WebKit an den nachgebildeten Antworten vorbei
  const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'de-CH', timezoneId: 'Europe/Zurich', serviceWorkers: 'block' });
  if (mitSitzung) await ctx.addCookies([{ name: 'rp_sitzung', value: SITZUNG, url: BASIS }]);
  await ctx.route('https://tile.openstreetmap.org/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: fs.readFileSync(path.join(__dirname, '..', 'public', 'icon-180.png')) }));
  await ctx.route('https://nominatim.openstreetmap.org/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify([{ lat: '43.9475', lon: '4.5355', name: 'Pont du Gard', display_name: 'Pont du Gard, Frankreich' }]) }));
  await ctx.route('https://photon.komoot.io/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ features: [{ geometry: { coordinates: [4.5355, 43.9475] }, properties: { name: 'Pont du Gard', country: 'Frankreich' } }] }) }));
  await ctx.route('https://api.open-meteo.com/**', (r) => {
    const tage = [...Array(16)].map((_, i) => { const d = new Date(); d.setDate(d.getDate() + i); return d.toISOString().slice(0, 10); });
    r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ daily: { time: tage, weather_code: tage.map(() => 2), temperature_2m_max: tage.map(() => 18), temperature_2m_min: tage.map(() => 8), precipitation_sum: tage.map(() => 0) } }) });
  });
  await ctx.route('https://overpass-api.de/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ elements: [{ type: 'node', lat: 43.95, lon: 4.54, tags: { tourism: 'caravan_site', name: 'Aire du Pont' } }] }) }));
  const page = await ctx.newPage();
  page.fehlerListe = [];
  page.on('pageerror', (e) => page.fehlerListe.push(e.message));
  // Ladefehler sind erwartet (absichtlich offline, 401 auf der Anmeldeseite); echte Skriptfehler zählen
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) page.fehlerListe.push('Konsole: ' + m.text()); });
  page.ctx = ctx;
  return page;
}
const knopf = (p, t) => p.getByRole('button', { name: t }).first();
const warteSync = (p) => p.waitForFunction(() => !(JSON.parse(localStorage.getItem('reiseplaner.warteschlange') || '[]').length), null, { timeout: 15000 });

(async () => {
  const browser = await ENGINE.launch();
  const seiten = [];
  try {
    console.log('Safari (WebKit): App');
    const p = await kontext(browser, true); seiten.push(p);
    await p.goto(BASIS);
    await p.waitForSelector('text=Für heute ist kein Halt geplant', { timeout: 20000 });
    pruefe(true, 'App startet angemeldet mit «Heute»');

    await p.locator('.tab[data-tab="orte"]').click();
    await p.locator('a.schwebend').click();
    await p.fill('#ort-titel', 'Pont du Gard');
    await p.fill('input[aria-label="Ort suchen"]', 'Pont du Gard');
    await knopf(p, 'Suchen').click();
    await p.locator('.liste.kompakt .zeile').first().click();
    await p.locator('.kachel[data-kat="historisch"]').click();
    await p.click('#ort-speichern');
    await p.waitForSelector('.etikett');
    await p.waitForSelector('.wetter-tag', { timeout: 10000 });
    pruefe(true, 'Ort gemerkt, Wetter angezeigt');
    await knopf(p, 'Stellplätze und Entsorgung in der Nähe').click();
    await p.waitForSelector('.osm-zeile');
    pruefe(true, 'Stellplätze in der Nähe gefunden');
    await p.screenshot({ path: path.join(AUSGABE, 'safari-ort.png') });

    await p.goto(`${BASIS}/#/tagebuch-neu`);
    await p.waitForSelector('#tb-text');
    await p.fill('#tb-titel', 'Safari-Test');
    await p.fill('#tb-text', 'Foto aus der Kamera');
    await p.setInputFiles('#tb-foto', FOTO);
    await p.waitForSelector('.fotos img[alt="Neues Foto"]', { timeout: 10000 });
    await p.click('#tb-speichern');
    await p.waitForSelector('.tagebuch-text');
    await warteSync(p);
    await p.reload();
    await p.waitForSelector('.tagebuch-text');
    pruefe(await p.waitForFunction(() => { const i = document.querySelector('.fotos img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 10000 }).then(() => true, () => false), 'Foto verkleinert, hochgeladen und angezeigt');

    await p.goto(`${BASIS}/#/touren`);
    await knopf(p, 'Neue Tour').click();
    await p.waitForSelector('.titel-eingabe');
    await knopf(p, 'Ort hinzufügen').click();
    await p.locator('.modal .zeile', { hasText: 'Pont du Gard' }).click();
    await p.waitForSelector('.stopp');
    const d = new Date(); d.setDate(d.getDate() + 3);
    const datum = d.toISOString().slice(0, 10);
    await p.locator('.stopp input[type=date]').first().fill(datum);
    await p.locator('.stopp input[type=date]').first().dispatchEvent('change');
    await p.waitForFunction(() => [...document.querySelectorAll('.stopp-wetter')].some((e) => e.textContent.includes('°')), null, { timeout: 10000 });
    pruefe(true, 'Tour mit Datum und Wetter beim Stopp');

    await p.goto(`${BASIS}/#/ausgabe-neu`);
    await p.waitForSelector('#a-betrag');
    await p.fill('#a-betrag', '12,50');
    await p.click('#a-speichern');
    await p.waitForSelector('text=Total');
    pruefe((await p.locator('.hinweisbox').first().textContent()).includes('12.50'), 'Ausgabe mit Komma erfasst');

    await p.goto(`${BASIS}/#/checklisten`);
    await knopf(p, 'Vorlagen fürs Büssli hinzufügen').click();
    await p.locator('.zeile', { hasText: 'Packliste' }).click();
    await p.locator('.punkt-zeile input[type=checkbox]').first().check();
    await p.waitForSelector('.punkt-zeile.erledigt');
    pruefe(true, 'Checkliste abhaken');

    await p.goto(`${BASIS}/#/treffen`);
    await p.waitForSelector('details.ferien');
    await p.locator('details.ferien summary').click();
    await p.locator('.ferien-zeile').first().getByText('Da habe ich frei').click();
    await p.waitForSelector('.fenster');
    pruefe(true, 'Treffen: Ferien übernehmen');

    await p.ctx.setOffline(true);
    await p.evaluate(() => window.dispatchEvent(new Event('offline')));
    await p.goto(`${BASIS}/#/ausgabe-neu`).catch(() => {});
    await p.waitForSelector('#a-betrag');
    await p.fill('#a-betrag', '5');
    await p.click('#a-speichern');
    await p.waitForSelector('#status:not([hidden])');
    pruefe((await p.locator('#status').textContent()).includes('wartet'), 'Ohne Internet: Änderung wartet');
    await p.ctx.setOffline(false);
    await p.evaluate(() => window.dispatchEvent(new Event('online')));
    await warteSync(p);
    pruefe(true, 'Wieder online: Änderung gesendet');
    await p.screenshot({ path: path.join(AUSGABE, 'safari-ausgaben.png') });

    console.log('Safari (WebKit): Gäste und Anmeldung');
    const gast = await kontext(browser, false); seiten.push(gast);
    await gast.goto(`${BASIS}/fest.html?k=test-fest-tischkarte-000000000000000`);
    await gast.waitForSelector('#g-name');
    await gast.fill('#g-name', 'Safari-Gast');
    await gast.locator('#g-ort').pressSequentially('Pont du G', { delay: 20 });
    await gast.waitForSelector('.vorschlag', { timeout: 5000 });
    await gast.locator('.vorschlag').first().click();
    await gast.waitForSelector('.ortsuche-status:has-text("✓")');
    pruefe(true, 'Gästeseite: Vorschläge beim Tippen und Auswahl');
    await gast.fill('#g-nachricht', 'Gute Reise!');
    await gast.setInputFiles('#g-foto', FOTO);
    await gast.waitForSelector('.fotos img', { timeout: 10000 });
    await gast.click('#g-senden');
    await gast.waitForSelector('text=Danke, Safari-Gast!', { timeout: 15000 });
    pruefe(true, 'Gästeseite mit Foto im Safari-Browser');
    await gast.screenshot({ path: path.join(AUSGABE, 'safari-gast.png') });

    const neu = await kontext(browser, false); seiten.push(neu);
    await neu.goto(BASIS);
    await neu.waitForSelector('text=Mit Face ID anmelden', { timeout: 20000 });
    pruefe(true, 'Anmeldeseite erscheint');
    await neu.goto(`${BASIS}/#einladung=test-geschenk-marcel-0000000000000000`);
    await neu.reload();
    await neu.waitForSelector('text=Hallo Marcel!', { timeout: 20000 });
    pruefe(true, 'Geschenkkarte öffnet die Begrüssung');
    await neu.screenshot({ path: path.join(AUSGABE, 'safari-geschenk.png') });

    for (const s of seiten) pruefe(s.fehlerListe.length === 0, `Keine JavaScript-Fehler${s.fehlerListe.length ? ': ' + s.fehlerListe.join(' | ') : ''}`);
  } catch (e) {
    fehler++;
    console.log('ABBRUCH:', e.message.split('\n')[0]);
    for (const s of seiten) {
      console.log('  Seite:', s.url(), '| Inhalt:', (await s.locator('.inhalt, .start, .fest-seite').first().textContent().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300));
      if (s.fehlerListe.length) console.log('  JS-Fehler:', s.fehlerListe.join(' | '));
      await s.screenshot({ path: path.join(AUSGABE, `safari-fehler-${seiten.indexOf(s)}.png`) }).catch(() => {});
    }
  } finally {
    await browser.close();
  }
  console.log(`\n${schritte - fehler} von ${schritte} Prüfungen bestanden (Safari/WebKit)${fehler ? `, ${fehler} Fehler` : ''}.`);
  process.exit(fehler ? 1 : 0);
})();
