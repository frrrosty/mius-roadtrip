// Gästeseite fürs Fest: ohne Anmeldung einen Reisetipp, ein paar Worte und auf Wunsch ein Foto schenken.
'use strict';

const k = new URLSearchParams(location.search).get('k') || '';
const app = document.getElementById('app');

function h(tag, attrs, ...kinder) {
  const el = document.createElement(tag);
  for (const [a, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (a === 'class') el.className = v;
    else if (a.startsWith('on')) el.addEventListener(a.slice(2), v);
    else if (a === 'value') el.value = v;
    else el.setAttribute(a, v === true ? '' : String(v));
  }
  kinder.flat().forEach((c) => { if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c))); });
  return el;
}

function neueId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const x = [...b].map((n) => n.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

const KATEGORIEN = { schoen: ['🌄', 'Schöner Ort'], historisch: ['🏰', 'Historisch'], natur: ['🌲', 'Natur'], stadt: ['🏙️', 'Stadt'], baden: ['🏖️', 'Baden'], wandern: ['🥾', 'Wandern'], essen: ['🍽️', 'Essen'], sonstiges: ['📌', 'Anderes'] };

function bildVerkleinern(datei, max = 1600) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(datei);
    const img = new Image();
    img.onload = () => {
      const f = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * f); c.height = Math.round(img.height * f);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      res(c.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Das Bild konnte nicht gelesen werden.')); };
    img.src = url;
  });
}

function merke(key, v) { try { localStorage.setItem('fest.' + key, v); } catch { /* egal */ } }
function hole(key) { try { return localStorage.getItem('fest.' + key) || ''; } catch { return ''; } }

let info = null;

async function start() {
  try {
    const r = await fetch(`api.php?a=fest_info&k=${encodeURIComponent(k)}`, { cache: 'no-store' });
    const j = await r.json();
    if (!r.ok) throw new Error(j.fehler || 'Fehler');
    info = j;
    document.title = info.titel;
    formular();
  } catch (e) {
    app.replaceChildren(h('div', { class: 'start' }, h('div', { class: 'logo' }, '🚐'), h('h1', null, 'Schade'), h('p', { class: 'gross-text' }, e.message || 'Keine Verbindung. Bitte nochmals versuchen.')));
  }
}

function formular() {
  const d = { id: neueId(), kategorie: 'schoen', lat: null, lng: null, bild: null };
  const meldung = h('p', { class: 'meldung', role: 'alert' });
  const name = h('input', { id: 'g-name', type: 'text', autocomplete: 'name', value: hole('name'), placeholder: 'z. B. Tante Rosmarie' });
  const ort = h('input', { id: 'g-ort', type: 'text', placeholder: 'z. B. Cinque Terre, Italien' });
  const treffer = h('ul', { class: 'liste kompakt' });
  const gewaehlt = h('p', { class: 'klein', id: 'g-gewaehlt' });

  async function suchen() {
    const q = ort.value.trim();
    if (q.length < 3) return;
    treffer.replaceChildren(h('li', { class: 'klein' }, 'Suche …'));
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=4&accept-language=de&q=${encodeURIComponent(q)}`);
      const j = await r.json();
      treffer.replaceChildren(...j.map((x) => h('li', null, h('button', { type: 'button', class: 'zeile', onclick: () => {
        d.lat = +x.lat; d.lng = +x.lon;
        gewaehlt.textContent = `✓ Auf der Karte: ${x.display_name.split(',').slice(0, 3).join(',')}`;
        treffer.replaceChildren();
      } }, h('span', { class: 'zeile-text' }, h('strong', null, x.name || x.display_name.split(',')[0]), h('small', null, x.display_name))))));
      if (!j.length) treffer.replaceChildren(h('li', { class: 'klein' }, 'Nicht gefunden. Kein Problem, der Name genügt.'));
    } catch {
      treffer.replaceChildren(h('li', { class: 'klein' }, 'Suche gerade nicht möglich. Der Name genügt.'));
    }
  }

  const kacheln = h('div', { class: 'kacheln' }, Object.entries(KATEGORIEN).map(([key, [ic, txt]]) => h('button', {
    type: 'button', class: key === d.kategorie ? 'kachel aktiv' : 'kachel', 'data-kat': key,
    onclick: () => { d.kategorie = key; kacheln.querySelectorAll('.kachel').forEach((b) => b.classList.toggle('aktiv', b.dataset.kat === key)); },
  }, h('span', null, ic), txt)));

  const vorschau = h('div', { class: 'fotos' });
  const foto = h('input', { type: 'file', accept: 'image/*', id: 'g-foto', class: 'versteckt', onchange: async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      d.bild = await bildVerkleinern(f);
      vorschau.replaceChildren(h('figure', null, h('img', { src: d.bild, alt: 'Dein Foto' })));
    } catch (err) { meldung.textContent = err.message; }
  } });

  const knopf = h('button', { class: 'knopf gross haupt', id: 'g-senden', onclick: async () => {
    meldung.textContent = '';
    const daten = { ...d, k, name: name.value.trim(), ort: ort.value.trim(), nachricht: document.getElementById('g-nachricht').value.trim() };
    if (!daten.name) { meldung.textContent = 'Bitte schreib deinen Namen dazu.'; name.focus(); return; }
    if (!daten.ort && !daten.nachricht) { meldung.textContent = 'Bitte einen Ort oder ein paar Worte eingeben.'; return; }
    knopf.disabled = true; knopf.textContent = 'Wird gesendet …';
    try {
      const r = await fetch('api.php?a=fest_eintrag', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Reiseplaner': '1' }, body: JSON.stringify(daten) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.fehler || 'Das hat nicht geklappt.');
      merke('name', daten.name);
      danke(daten);
    } catch (e) {
      meldung.textContent = e.message === 'Failed to fetch' ? 'Keine Verbindung. Bitte nochmals tippen.' : e.message;
      knopf.disabled = false; knopf.textContent = 'Absenden';
    }
  } }, 'Absenden');

  app.replaceChildren(h('div', { class: 'fest-seite' },
    h('div', { class: 'fest-kopf' }, h('div', { class: 'logo' }, '🎉🚐'), h('h1', null, info.titel),
      h('p', { class: 'gross-text' }, info.text || 'Welcher Ort darf auf den Touren mit dem Marco Polo auf keinen Fall fehlen? Dein Tipp kommt direkt in die Reise-App.')),
    h('label', { for: 'g-name' }, 'Dein Name'), name,
    h('label', { for: 'g-ort' }, 'Dein Lieblingsort (freiwillig)'), ort,
    h('div', { class: 'knopfreihe' }, h('button', { type: 'button', class: 'knopf', onclick: suchen }, '🔎 Auf der Karte finden')),
    treffer, gewaehlt,
    h('p', { class: 'klein' }, 'Was für ein Ort ist es?'), kacheln,
    h('label', { for: 'g-nachricht' }, 'Warum solltet ihr da hin? Oder einfach ein paar Worte zum 60.'),
    h('textarea', { id: 'g-nachricht', rows: 4, placeholder: 'z. B. Dort gibt es die beste Glace, und abends ist das Licht wunderschön.' }),
    h('label', { for: 'g-foto', class: 'knopf' }, '📷 Foto dazu (freiwillig)'), foto, vorschau,
    meldung, knopf,
    h('p', { class: 'klein mitte' }, 'Dein Eintrag ist nur für ihn und seine Familie sichtbar.')));
}

function danke(daten) {
  app.replaceChildren(h('div', { class: 'start' },
    h('div', { class: 'logo' }, '💛'),
    h('h1', null, `Danke, ${daten.name}!`),
    h('p', { class: 'gross-text' }, daten.ort ? `«${daten.ort}» ist jetzt in seiner Reise-App.` : 'Deine Worte sind angekommen.'),
    h('button', { class: 'knopf gross haupt', onclick: formular }, 'Noch einen Tipp schenken')));
  window.scrollTo(0, 0);
}

start();
