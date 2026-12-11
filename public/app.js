// Camper-Reiseplaner: die ganze Oberfläche in einer Datei, ohne Build-Schritt.
// Grundsatz: alles mit grossen Knöpfen, nichts geht verloren (Papierkorb, Offline-Warteschlange).
'use strict';

const API = 'api.php';
const SPEICHER = 'reiseplaner.';

// ---------- Kleine Helfer ----------

const $ = (s, r = document) => r.querySelector(s);

/** Baut DOM-Elemente. Texte werden immer als Text eingesetzt, nie als HTML (Schutz vor eingeschleustem Code). */
function h(tag, attrs, ...kinder) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (['value', 'checked', 'disabled', 'selected'].includes(k)) el[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  const add = (c) => {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) c.forEach(add);
    else if (c instanceof Node) el.appendChild(c);
    else el.appendChild(document.createTextNode(String(c)));
  };
  kinder.forEach(add);
  return el;
}

function laden(k, std) {
  try { const v = localStorage.getItem(SPEICHER + k); return v ? JSON.parse(v) : std; } catch { return std; }
}
function sichern(k, v) {
  try { localStorage.setItem(SPEICHER + k, JSON.stringify(v)); return true; } catch { return false; }
}

function neueId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const x = [...b].map((n) => n.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

const heute = () => isoTag(new Date());
function isoTag(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function tagPlus(iso, n) { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return isoTag(d); }
function tageZwischen(a, b) { return Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 86400000); }

function datumText(iso, mitWochentag = true) {
  if (!iso) return '';
  const d = new Date(iso + 'T12:00:00');
  return d.toLocaleDateString('de-CH', { weekday: mitWochentag ? 'short' : undefined, day: 'numeric', month: 'short', year: 'numeric' });
}
function spanneText(von, bis) {
  if (!bis || bis === von) return datumText(von);
  return `${datumText(von)} bis ${datumText(bis)}`;
}

/** Luftlinie in km */
function distanz(a, b) {
  const R = 6371, rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}
/** Strassen-Kilometer grob geschätzt */
const strassenKm = (a, b) => Math.round(distanz(a, b) * 1.25);
const hatKoord = (o) => !!o && o.lat !== null && o.lat !== undefined && o.lat !== '' && Number.isFinite(+o.lat) && Number.isFinite(+o.lng);
/** Zahlen vom Server sicher als Zahlen behandeln */
function zahlenNormalisieren(st) {
  for (const k of ['orte', 'treffen', 'eingang']) for (const x of st[k] || []) {
    x.lat = x.lat === null || x.lat === '' || x.lat === undefined ? null : +x.lat;
    x.lng = x.lng === null || x.lng === '' || x.lng === undefined ? null : +x.lng;
  }
  for (const a of st.ausgaben || []) a.betrag = +a.betrag;
  return st;
}

const KATEGORIEN = {
  schoen: ['🌄', 'Schöner Ort'], historisch: ['🏰', 'Historisch'], natur: ['🌲', 'Natur'], stadt: ['🏙️', 'Stadt'],
  baden: ['🏖️', 'Baden'], wandern: ['🥾', 'Wandern'], essen: ['🍽️', 'Essen'], stellplatz: ['🚐', 'Stellplatz'],
  service: ['🚰', 'Wasser / Entsorgung'], sonstiges: ['📌', 'Sonstiges'],
};
const ORT_STATUS = { idee: 'Idee', geplant: 'Geplant', besucht: 'Besucht' };
const TREFFEN_STATUS = { vorgeschlagen: 'Vorgeschlagen', bestaetigt: 'Bestätigt', erledigt: 'Erledigt', abgesagt: 'Abgesagt' };

// ---------- Zustand ----------

let S = laden('stand', null);          // letzter Stand vom Server
let warteschlange = laden('warteschlange', []); // Änderungen, die noch nicht beim Server sind
let senden = false;
let karten = [];                         // offene Leaflet-Karten, werden beim Seitenwechsel entfernt
let formularGeaendert = false;

const liste = { ort: 'orte', tour: 'touren', fenster: 'fenster', treffen: 'treffen', gast: 'gaeste', ausgabe: 'ausgaben', checkliste: 'checklisten', tagebuch: 'tagebuch' };
const aktiv = (arr) => (arr || []).filter((x) => !x.geloescht);
const ortVon = (id) => S?.orte.find((o) => o.id === id);
const personName = (id) => S?.personen.find((p) => p.id === id)?.name || 'jemand';

function stelleSicher() {
  if (S) for (const k of ['gaeste', 'ausgaben', 'checklisten', 'tagebuch']) if (!S[k]) S[k] = [];
  if (!S) S = { orte: [], touren: [], fenster: [], treffen: [], eingang: [], gaeste: [], ausgaben: [], checklisten: [], tagebuch: [], personen: [], ferien: { eintraege: [] }, einstellungen: { km_pro_tag: 250 } };
}

// ---------- Server ----------

async function api(aktion, daten) {
  let r;
  try {
    r = await fetch(`${API}?a=${aktion}`, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Reiseplaner': '1' },
      body: JSON.stringify(daten || {}),
    });
  } catch {
    const e = new Error('Keine Verbindung zum Internet.'); e.netz = true; throw e;
  }
  let j = null;
  try { j = await r.json(); } catch { /* leer */ }
  if (!r.ok) {
    const e = new Error(j?.fehler || `Fehler ${r.status}`); e.status = r.status;
    if (r.status >= 502) e.netz = true; // Server kurz nicht erreichbar: später nochmals
    throw e;
  }
  return j;
}

async function standHolen() {
  let r;
  try { r = await fetch(`${API}?a=stand`, { credentials: 'same-origin', cache: 'no-store' }); } catch { return 'offline'; }
  if (r.status === 401) return 'abgemeldet';
  if (!r.ok) return 'offline';
  const neu = await r.json();
  // Gehören wartende Änderungen einer anderen Person (anderes Konto auf diesem Gerät)? Dann nicht unter fremdem Namen senden.
  const von = laden('warteschlange_von', null);
  if (von && von !== neu.ich?.id && warteschlange.length) { warteschlange = []; sichern('warteschlange', []); }
  sichern('warteschlange_von', neu.ich?.id || null);
  S = zahlenNormalisieren(neu);
  // Noch nicht gesendete Änderungen wieder darüberlegen, damit nichts verschwindet
  for (const job of warteschlange) lokalAnwenden(job);
  sichern('stand', S);
  return 'ok';
}

function lokalAnwenden(job) {
  stelleSicher();
  if (job.a === 'speichern') {
    const l = S[liste[job.d.art]];
    const i = l.findIndex((x) => x.id === job.d.daten.id);
    const alt = i >= 0 ? l[i] : {};
    const neu = { ...alt, ...job.d.daten };
    if (job.d.art === 'treffen' && i < 0) { neu.status = 'vorgeschlagen'; neu.vorgeschlagen_von = S.ich?.id; }
    if (['ort', 'tagebuch'].includes(job.d.art) && !neu.fotos) neu.fotos = [];
    if (i >= 0) l[i] = neu; else l.unshift(neu);
  } else if (job.a === 'loeschen' || job.a === 'wiederherstellen') {
    if (job.d.art === 'foto') {
      // Fotos stecken bei den Orten
      for (const o of [...S.orte, ...S.tagebuch]) {
        if (job.a === 'loeschen') o.fotos = (o.fotos || []).filter((f) => f !== job.d.id);
      }
      return;
    }
    const x = (S[liste[job.d.art]] || []).find((y) => y.id === job.d.id);
    if (x) x.geloescht = job.a === 'loeschen' ? new Date().toISOString() : null;
  } else if (job.a === 'treffen_status') {
    const t = S.treffen.find((y) => y.id === job.d.id);
    if (t) { t.status = job.d.status; if (job.d.status === 'bestaetigt') t.bestaetigt_von = S.ich?.id; }
  } else if (job.a === 'eingang_erledigt') {
    S.eingang = S.eingang.filter((e) => e.id !== job.d.id);
  } else if (job.a === 'eingang_neu') {
    if (!S.eingang.find((e) => e.id === job.d.id)) S.eingang.unshift({ id: job.d.id, text: job.d.text, titel: job.d.text, erstellt: new Date().toISOString(), user_id: S.ich?.id, lokal: true });
  } else if (job.a === 'foto_hochladen') {
    const o = S.orte.find((y) => y.id === job.d.ort_id) || S.tagebuch.find((y) => y.id === job.d.ort_id);
    if (o && !(o.fotos || []).includes(job.d.id)) o.fotos = [...(o.fotos || []), job.d.id];
  }
}

/** Jede Änderung: sofort im Handy sichtbar, dann so bald wie möglich zum Server. */
function aendern(aktion, daten) {
  const job = { a: aktion, d: daten, zeit: Date.now() };
  lokalAnwenden(job);
  warteschlange.push(job);
  if (!sichern('warteschlange', warteschlange)) {
    hinweis('Der Speicher im Handy ist voll. Bitte mit Internet verbinden, damit alles gesendet wird.', 'fehler');
  }
  sichern('stand', S);
  wegschicken();
}

async function wegschicken() {
  if (senden) return;
  senden = true;
  try {
    while (warteschlange.length) {
      const job = warteschlange[0];
      try {
        await api(job.a, job.d);
      } catch (e) {
        if (e.netz) break;
        if (e.status === 401) { zeigeAnmeldung(); break; }
        hinweis(`Konnte nicht gespeichert werden: ${e.message}`, 'fehler');
      }
      warteschlange.shift();
      sichern('warteschlange', warteschlange);
    }
  } finally {
    senden = false;
    statusLeiste();
  }
}

async function aktualisieren() {
  await wegschicken();
  if (warteschlange.length) return;
  const r = await standHolen();
  if (r === 'abgemeldet') { zeigeAnmeldung(); return; }
  statusLeiste();
  if (r === 'ok' && !formularGeaendert && !document.querySelector('.modal')) zeichnen();
}

// ---------- Rückmeldungen ----------

function hinweis(text, art = 'ok', knopf = null) {
  const alt = $('.toast'); if (alt) alt.remove();
  const t = h('div', { class: `toast ${art}`, role: 'status' }, h('span', null, text),
    knopf ? h('button', { class: 'toast-knopf', onclick: () => { t.remove(); knopf.aktion(); } }, knopf.text) : null);
  document.body.appendChild(t);
  setTimeout(() => t.remove(), knopf ? 7000 : 4000);
}

/** Grosse, klare Rückfrage statt kleiner Systemdialoge. */
function frage(text, ja = 'Ja', nein = 'Abbrechen', gefaehrlich = false) {
  return new Promise((res) => {
    const zu = (w) => { m.remove(); res(w); };
    const m = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
      h('div', { class: 'modal-box' },
        h('p', { class: 'modal-text' }, text),
        h('button', { class: `knopf gross ${gefaehrlich ? 'rot' : 'haupt'}`, onclick: () => zu(true) }, ja),
        h('button', { class: 'knopf gross leise', onclick: () => zu(false) }, nein)));
    document.body.appendChild(m);
  });
}

function statusLeiste() {
  const el = $('#status');
  if (!el) return;
  const n = warteschlange.length;
  if (!navigator.onLine || n) {
    el.textContent = n ? `Ohne Internet: ${n} ${n === 1 ? 'Änderung wartet' : 'Änderungen warten'} und ${n === 1 ? 'wird' : 'werden'} später gesendet.` : 'Ohne Internet. Du kannst trotzdem weiter erfassen.';
    el.hidden = false;
  } else {
    el.hidden = true;
  }
  const b = $('#badge-eingang');
  if (b) { const k = S?.eingang?.length || 0; b.textContent = k; b.hidden = !k; }
}

// ---------- Passkeys ----------

const b64u = {
  zu(buf) { return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); },
  von(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer; },
};

function optionenUmwandeln(o) {
  const pk = o.publicKey;
  pk.challenge = b64u.von(pk.challenge);
  if (pk.user) pk.user.id = b64u.von(pk.user.id);
  for (const k of ['excludeCredentials', 'allowCredentials']) {
    if (pk[k]) pk[k] = pk[k].map((c) => ({ ...c, id: b64u.von(c.id) }));
  }
  return o;
}

function passkeyFehler(e) {
  if (e?.name === 'NotAllowedError') return 'Abgebrochen oder nicht erkannt. Tippe nochmals auf den Knopf.';
  if (e?.name === 'InvalidStateError') return 'Dieses iPhone ist schon eingerichtet. Du kannst dich direkt anmelden.';
  return e?.message || 'Das hat nicht geklappt. Bitte nochmals versuchen.';
}

// ---------- Startbildschirme (vor der Anmeldung) ----------

function bildschirm(...inhalt) {
  kartenEntfernen();
  const app = $('#app');
  app.replaceChildren(h('div', { class: 'start' }, ...inhalt));
}

let anmeldeOptionen = null;

async function zeigeAnmeldung() {
  S = null; sichern('stand', null);
  const info = await fetch(`${API}?a=einrichtung_status`).then((r) => r.json()).catch(() => null);
  if (info && !info.eingerichtet) return zeigeEinrichtung(info);
  const name = info?.app_name || 'Reiseplaner';
  document.title = name;
  const meldung = h('p', { class: 'meldung', role: 'alert' });
  const knopf = h('button', { class: 'knopf gross haupt', onclick: anmelden }, 'Mit Face ID anmelden');
  bildschirm(
    h('div', { class: 'logo' }, '🚐'),
    h('h1', null, name),
    h('p', { class: 'gross-text' }, 'Willkommen zurück! Tippe auf den Knopf und schau kurz auf dein iPhone.'),
    knopf, meldung,
    h('p', { class: 'klein' }, `Klappt es nicht? Melde dich bei ${info?.helfer || 'deinem Helfer'}${info?.helfer_telefon ? ' (' + info.helfer_telefon + ')' : ''}. Er schickt dir einen neuen Link.`),
  );
  anmeldeOptionen = null;
  holeAnmeldeOptionen();

  async function anmelden() {
    meldung.textContent = '';
    knopf.disabled = true;
    try {
      if (!anmeldeOptionen) await holeAnmeldeOptionen();
      const o = anmeldeOptionen; anmeldeOptionen = null;
      const cred = await navigator.credentials.get(optionenUmwandeln(o.optionen));
      await api('anmelden_ende', {
        challenge_id: o.challenge_id, id: b64u.zu(cred.rawId),
        clientDataJSON: b64u.zu(cred.response.clientDataJSON),
        authenticatorData: b64u.zu(cred.response.authenticatorData),
        signature: b64u.zu(cred.response.signature),
      });
      location.hash = '#/heute';
      await starten();
    } catch (e) {
      meldung.textContent = e.netz ? 'Keine Verbindung. Zum Anmelden braucht es einmal Internet.' : passkeyFehler(e);
      holeAnmeldeOptionen();
    } finally {
      knopf.disabled = false;
    }
  }
}

// Optionen im Voraus holen: Safari verlangt, dass Face ID direkt nach dem Tippen startet.
async function holeAnmeldeOptionen() {
  try { anmeldeOptionen = await api('anmelden_start'); } catch { anmeldeOptionen = null; }
}

function zeigeEinrichtung(info) {
  const meldung = h('p', { class: 'meldung', role: 'alert' });
  const schl = h('input', { type: 'password', autocomplete: 'off', id: 'einr-schluessel' });
  const name = h('input', { type: 'text', autocomplete: 'name', id: 'einr-name' });
  bildschirm(
    h('div', { class: 'logo' }, '🛠️'),
    h('h1', null, 'Erste Einrichtung'),
    h('p', null, 'Diese Seite sieht nur der Verwalter, einmalig. Danach verschwindet sie.'),
    h('label', { for: 'einr-name' }, 'Dein Name (Verwalter)'), name,
    h('label', { for: 'einr-schluessel' }, 'Einrichtungsschlüssel aus config.php'), schl,
    h('button', {
      class: 'knopf gross haupt', onclick: async () => {
        try {
          const r = await api('einrichten', { name: name.value, schluessel: schl.value });
          location.hash = `#einladung=${r.einladung}`;
          route();
        } catch (e) { meldung.textContent = e.message; }
      },
    }, 'Einrichten'),
    meldung,
  );
}

async function zeigeEinladung(token) {
  const meldung = h('p', { class: 'meldung', role: 'alert' });
  let info, optionen = null;
  try { info = await api('einladung_info', { einladung: token }); } catch (e) {
    bildschirm(h('div', { class: 'logo' }, '🔗'), h('h1', null, 'Link abgelaufen'), h('p', { class: 'gross-text' }, e.message),
      h('button', { class: 'knopf gross', onclick: () => { location.hash = ''; route(); } }, 'Zur Anmeldung'));
    return;
  }
  // Safari verlangt, dass Face ID direkt nach dem Tippen startet: Optionen darum im Voraus holen,
  // beim Namensfeld nach jeder Eingabe neu (der Name erscheint im Schlüsselbund).
  let wartet = null;
  const nameFeld = info.name_frage ? h('input', { id: 'einl-name', type: 'text', autocomplete: 'given-name', placeholder: 'Dein Vorname', 'aria-label': 'Dein Vorname',
    oninput: () => { optionen = null; clearTimeout(wartet); wartet = setTimeout(holen, 400); } }) : null;
  const holen = async () => { try { optionen = await api('registrieren_start', { einladung: token, name: nameFeld?.value.trim() || '' }); } catch (e) { meldung.textContent = e.message; } };
  if (!nameFeld) holen();
  const knopf = h('button', {
    class: 'knopf gross haupt', onclick: async () => {
      meldung.textContent = '';
      if (nameFeld && !nameFeld.value.trim()) { meldung.textContent = 'Bitte zuerst deinen Vornamen eintippen.'; nameFeld.focus(); return; }
      knopf.disabled = true;
      try {
        if (!optionen) await holen();
        const o = optionen; optionen = null;
        const cred = await navigator.credentials.create(optionenUmwandeln(o.optionen));
        await api('registrieren_ende', {
          einladung: token, challenge_id: o.challenge_id, name: nameFeld?.value.trim() || '',
          clientDataJSON: b64u.zu(cred.response.clientDataJSON),
          attestationObject: b64u.zu(cred.response.attestationObject),
        });
        history.replaceState(null, '', location.pathname + '#/willkommen');
        await starten();
      } catch (e) {
        meldung.textContent = e.netz ? 'Keine Verbindung. Bitte mit dem Internet verbinden.' : passkeyFehler(e);
        holen();
      } finally { knopf.disabled = false; }
    },
  }, 'iPhone als Schlüssel einrichten');
  bildschirm(
    h('div', { class: 'logo' }, info.geschenk && info.rolle !== 'admin' ? '🎁🚐' : '🚐'),
    h('h1', null, info.name ? `Hallo ${info.name}!` : 'Herzlich willkommen!'),
    info.rolle === 'admin' ? h('p', { class: 'gross-text' }, 'Hier richtest du dieses Gerät als weiteren Schlüssel für deinen Verwalter-Zugang ein. Deine Daten und Rechte bleiben gleich.') : info.geschenk ? h('p', { class: 'gross-text' }, info.rolle === 'partnerin' ? 'Hier plant ihr eure gemeinsamen Ausflüge mit dem Büssli. Und ist Marcel einmal länger unterwegs, trägst du einfach deine freien Tage ein: Die App schlägt Treffpunkte vor, die du gut erreichst. Du entscheidest, wann und wo.' : 'Deine Reise-App für eure gemeinsamen Touren mit dem Büssli. Und falls du nach der Pension einmal länger unterwegs bist, lassen sich Treffen mit Sarah ganz einfach planen. Alles Gute zum 60.!') : null,
    nameFeld ? [h('label', { for: 'einl-name' }, 'Wie heisst du?'), nameFeld] : null,
    h('p', { class: 'gross-text' }, 'Mit einem Tipp richtest du dein iPhone als Schlüssel ein. Danach meldest du dich nur noch mit Face ID an. Kein Passwort, nichts zum Merken.'),
    knopf, meldung,
    h('p', { class: 'klein' }, 'Der Schlüssel wird im iCloud-Schlüsselbund gespeichert. So funktioniert er auch auf einem neuen iPhone.'),
  );
}

// ---------- Rahmen der App ----------

const TABS = [
  ['heute', '🏠', 'Heute'], ['orte', '📍', 'Orte'], ['touren', '🗺️', 'Touren'], ['treffen', '💞', 'Treffen'], ['eingang', '📥', 'Eingang'], ['mehr', '☰', 'Mehr'],
];

function rahmen() {
  if ($('#hauptbereich')) return;
  const nav = h('nav', { class: 'tabs', 'aria-label': 'Hauptnavigation' },
    TABS.map(([id, ic, txt]) => h('a', { href: `#/${id}`, class: 'tab', 'data-tab': id },
      h('span', { class: 'tab-icon', 'aria-hidden': 'true' }, ic), h('span', null, txt),
      id === 'eingang' ? h('span', { class: 'badge', id: 'badge-eingang', hidden: true }) : null)));
  $('#app').replaceChildren(
    h('div', { id: 'status', class: 'statusleiste', hidden: true, role: 'status' }),
    h('main', { id: 'hauptbereich' }),
    nav,
  );
}

async function starten() {
  stelleSicher();
  rahmen();
  const r = await standHolen();
  if (r === 'abgemeldet') return zeigeAnmeldung();
  if (r === 'offline' && !S.ich) return zeigeAnmeldung();
  document.title = S.einstellungen?.app_name || 'Reiseplaner';
  statusLeiste();
  if (!location.hash || location.hash === '#' || location.hash === '#/') location.hash = '#/heute';
  zeichnen();
  wegschicken();
}

function route() {
  const hash = location.hash || '';
  const m = hash.match(/^#einladung=([A-Za-z0-9_-]+)/);
  if (m) return zeigeEinladung(m[1]);
  if (!S?.ich) return starten();
  zeichnen();
}

function seite(titel, opt, ...inhalt) {
  kartenEntfernen();
  formularGeaendert = false;
  rahmen();
  const main = $('#hauptbereich');
  const kopf = h('header', { class: 'kopf' },
    opt?.zurueck ? h('button', { class: 'zurueck', 'aria-label': 'Zurück', onclick: async () => {
      if (formularGeaendert && !(await frage('Deine Änderungen sind noch nicht gespeichert. Trotzdem zurück?', 'Ja, verwerfen', 'Weiter bearbeiten'))) return;
      formularGeaendert = false;
      location.hash = opt.zurueck;
    } }, '‹ Zurück') : null,
    h('h1', null, titel));
  // Zuerst das aktive Eingabefeld verlassen: Sein «change» speichert dann noch, bevor die Seite neu aufgebaut wird.
  // Sonst baut der Speichervorgang die Seite mitten im Wechsel neu auf, und der Wechsel bricht ab.
  if (document.activeElement && main.contains(document.activeElement)) document.activeElement.blur();
  main.replaceChildren(kopf, h('div', { class: 'inhalt' }, ...inhalt));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('aktiv', t.dataset.tab === opt?.tab));
  window.scrollTo(0, 0);
  statusLeiste();
}

function zeichnen() {
  const [pfad, abfrage] = (location.hash.replace(/^#\//, '') || 'orte').split('?');
  const p = new URLSearchParams(abfrage || '');
  const [teil, id] = pfad.split('/');
  const ansichten = {
    heute: ansichtHeute, 'test-uebergabe': ansichtTestUebergabe,
    orte: () => ansichtOrte(p), ort: () => ansichtOrt(id), 'ort-neu': () => formularOrt(null, p), 'ort-bearbeiten': () => formularOrt(id, p),
    touren: ansichtTouren, tour: () => ansichtTour(id),
    treffen: ansichtTreffen, 'treffen-detail': () => ansichtTreffenDetail(id), 'treffen-neu': () => formularTreffen(null, p), 'treffen-bearbeiten': () => formularTreffen(id, p),
    'frei-neu': () => formularFenster(null, p), 'frei-bearbeiten': () => formularFenster(id, p),
    eingang: ansichtEingang, mehr: ansichtMehr, teilen: ansichtTeilenEinrichten, kalender: ansichtKalender,
    ausgaben: ansichtAusgaben, 'ausgabe-neu': () => formularAusgabe(null), ausgabe: () => formularAusgabe(id),
    checklisten: ansichtChecklisten, checkliste: () => ansichtCheckliste(id),
    tagebuch: () => (id ? ansichtTagebuchEintrag(id) : ansichtTagebuch()), 'tagebuch-neu': () => formularTagebuch(null), 'tagebuch-bearbeiten': () => formularTagebuch(id),
    laender: ansichtLaender, statistik: ansichtStatistik, geraete: () => ansichtGeraete(),
    papierkorb: ansichtPapierkorb, gaestebuch: ansichtGaestebuch, fest: () => ansichtFest(), zugaenge: () => ansichtZugaenge(), hilfe: ansichtHilfe, willkommen: ansichtWillkommen,
  };
  (ansichten[teil] || ansichten.orte)();
}

// ---------- Karten ----------

function kartenEntfernen() {
  for (const k of karten) { try { k.stop(); k.off(); k.remove(); } catch { /* schon weg */ } }
  karten = [];
}

function karte(el, opt = {}) {
  if (!window.L) { el.replaceChildren(h('p', { class: 'klein' }, 'Karte nicht verfügbar.')); return null; }
  const k = L.map(el, { zoomControl: true, attributionControl: true, fadeAnimation: false, zoomAnimation: false, markerZoomAnimation: false }).setView(opt.mitte || [46.8, 8.2], opt.zoom || 5);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap' }).addTo(k);
  karten.push(k);
  setTimeout(() => { if (karten.includes(k) && el.isConnected) k.invalidateSize(); }, 50);
  return k;
}

function markerIcon(o) {
  const [ic] = KATEGORIEN[o.kategorie] || KATEGORIEN.sonstiges;
  const status = ORT_STATUS[o.status] ? o.status : 'idee'; // nur bekannte Werte ins HTML der Karte
  return L.divIcon({ className: '', html: `<div class="marker marker-${status}">${ic}</div>`, iconSize: [36, 36], iconAnchor: [18, 18] });
}

// ---------- Orte ----------

let ortFilter = laden('ortfilter', { status: '', kategorie: '', suche: '', ansicht: 'liste' });

function ansichtOrte() {
  const alle = aktiv(S.orte);
  const passt = (o) => (!ortFilter.status || o.status === ortFilter.status) && (!ortFilter.kategorie || o.kategorie === ortFilter.kategorie) &&
    (!ortFilter.suche || `${o.titel} ${o.notiz || ''}`.toLowerCase().includes(ortFilter.suche.toLowerCase()));
  const gefiltert = alle.filter(passt);
  const setze = (k, v) => { ortFilter[k] = v; sichern('ortfilter', ortFilter); zeichnen(); };

  const umschalter = h('div', { class: 'segment', role: 'tablist' },
    ['liste', 'karte'].map((a) => h('button', { class: ortFilter.ansicht === a ? 'aktiv' : '', role: 'tab', onclick: () => setze('ansicht', a) }, a === 'liste' ? 'Liste' : 'Karte')));

  const filter = h('div', { class: 'filter' },
    h('input', { type: 'search', placeholder: 'Suchen …', value: ortFilter.suche, 'aria-label': 'Orte suchen', onchange: (e) => setze('suche', e.target.value) }),
    h('select', { 'aria-label': 'Status', onchange: (e) => setze('status', e.target.value) },
      h('option', { value: '' }, 'Alle'), Object.entries(ORT_STATUS).map(([k, v]) => h('option', { value: k, selected: ortFilter.status === k }, v))),
    h('select', { 'aria-label': 'Kategorie', onchange: (e) => setze('kategorie', e.target.value) },
      h('option', { value: '' }, 'Alle Arten'), Object.entries(KATEGORIEN).map(([k, [ic, v]]) => h('option', { value: k, selected: ortFilter.kategorie === k }, `${ic} ${v}`))));

  let inhalt;
  if (!alle.length) {
    inhalt = h('div', { class: 'leer' }, h('p', { class: 'gross-text' }, 'Noch keine Orte gemerkt.'),
      h('p', null, 'Tippe unten auf «Ort merken», wenn dir etwas gefällt. Oder teile einen Link aus Safari, Google Maps oder Instagram. Er landet im Eingang.'));
  } else if (ortFilter.ansicht === 'karte') {
    inhalt = h('div', { class: 'karte gross-karte', id: 'karte-orte' });
  } else {
    inhalt = h('ul', { class: 'liste' }, gefiltert.map(ortZeile));
    if (!gefiltert.length) inhalt = h('p', { class: 'leer' }, 'Kein Ort passt zum Filter.');
  }

  const gaeste = aktiv(S.gaeste);
  const banner = gaeste.length ? h('a', { class: 'fest-banner', href: '#/gaestebuch' }, `🎉 ${gaeste.length} ${gaeste.length === 1 ? 'Tipp' : 'Tipps'} und Wünsche vom Fest ›`) : null;
  seite('Orte', { tab: 'orte' }, banner, umschalter, filter, inhalt,
    h('a', { class: 'knopf schwebend', href: '#/ort-neu' }, '＋ Ort merken'));

  if (ortFilter.ansicht === 'karte' && alle.length) {
    const k = karte($('#karte-orte'));
    if (!k) return;
    const mitKoord = gefiltert.filter(hatKoord);
    mitKoord.forEach((o) => {
      const popup = h('div', null, h('strong', null, o.titel), h('br'), h('a', { href: `#/ort/${o.id}` }, 'Öffnen ›'));
      L.marker([o.lat, o.lng], { icon: markerIcon(o) }).addTo(k).bindPopup(popup);
    });
    if (mitKoord.length) k.fitBounds(L.latLngBounds(mitKoord.map((o) => [o.lat, o.lng])).pad(0.2), { maxZoom: 11 });
  }
}

function ortZeile(o) {
  const [ic, kat] = KATEGORIEN[o.kategorie] || KATEGORIEN.sonstiges;
  return h('li', null, h('a', { class: 'zeile', href: `#/ort/${o.id}` },
    h('span', { class: 'zeile-icon', 'aria-hidden': 'true' }, ic),
    h('span', { class: 'zeile-text' }, h('strong', null, o.titel), h('small', null, `${kat} · ${ORT_STATUS[o.status] || 'Idee'}${hatKoord(o) ? '' : ' · ohne Kartenpunkt'}`)),
    h('span', { class: `punkt punkt-${o.status}`, 'aria-hidden': 'true' })));
}

function fahrLinks(ziel) {
  if (!hatKoord(ziel)) return null;
  return h('div', { class: 'knopfreihe' },
    h('a', { class: 'knopf', href: `https://maps.apple.com/?daddr=${ziel.lat},${ziel.lng}&dirflg=d`, target: '_blank', rel: 'noopener' }, '🧭 Hierhin fahren'),
    h('a', { class: 'knopf', href: `https://www.google.com/maps/search/?api=1&query=${ziel.lat},${ziel.lng}`, target: '_blank', rel: 'noopener' }, 'Google Maps'),
    h('a', { class: 'knopf', href: `https://park4night.com/de/search?lat=${ziel.lat}&lng=${ziel.lng}&z=12`, target: '_blank', rel: 'noopener' }, '🚐 Stellplätze'));
}

function ansichtOrt(id) {
  const o = ortVon(id);
  if (!o || o.geloescht) return seite('Ort', { zurueck: '#/orte', tab: 'orte' }, h('p', null, 'Diesen Ort gibt es nicht mehr. Schau im Papierkorb nach.'));
  const [ic, kat] = KATEGORIEN[o.kategorie] || KATEGORIEN.sonstiges;
  const touren = aktiv(S.touren).filter((t) => t.stopps.some((s) => s.ort_id === o.id));
  seite(o.titel, { zurueck: '#/orte', tab: 'orte' },
    h('p', { class: 'etikett' }, `${ic} ${kat} · ${ORT_STATUS[o.status] || 'Idee'}`),
    hatKoord(o) ? h('div', { class: 'karte', id: 'karte-ort' }) : h('p', { class: 'hinweisbox' }, 'Dieser Ort hat noch keinen Punkt auf der Karte. Tippe auf «Bearbeiten», um ihn festzulegen.'),
    o.notiz ? h('p', { class: 'notiz' }, o.notiz) : null,
    o.link ? h('p', null, h('a', { href: o.link, target: '_blank', rel: 'noopener noreferrer' }, '🔗 Link öffnen')) : null,
    o.quelle ? h('p', { class: 'klein' }, `Tipp von: ${o.quelle}`) : null,
    fotoGalerie(o),
    fahrLinks(o),
    wetterKarte(o),
    naeheKnopf(o),
    touren.length ? h('p', { class: 'klein' }, `In Tour: ${touren.map((t) => t.titel).join(', ')}`) : null,
    h('div', { class: 'knopfspalte' },
      o.status !== 'besucht' ? h('button', { class: 'knopf gross haupt', onclick: () => { aendern('speichern', { art: 'ort', daten: { ...ortDaten(o), status: 'besucht' } }); hinweis('Als besucht markiert.'); zeichnen(); } }, '✓ Hier war ich') : null,
      h('a', { class: 'knopf gross', href: `#/ort-bearbeiten/${o.id}` }, '✎ Bearbeiten'),
      h('button', { class: 'knopf gross', onclick: () => zuTourHinzufuegen(o) }, '＋ Zu einer Tour'),
      h('button', { class: 'knopf gross leise rot-text', onclick: () => loeschen('ort', o.id, o.titel, '#/orte') }, 'Löschen')));
  if (hatKoord(o)) {
    const k = karte($('#karte-ort'), { mitte: [o.lat, o.lng], zoom: 11 });
    if (k) L.marker([o.lat, o.lng], { icon: markerIcon(o) }).addTo(k);
  }
}

const ortDaten = (o) => ({ id: o.id, titel: o.titel, lat: o.lat, lng: o.lng, kategorie: o.kategorie, notiz: o.notiz, status: o.status, link: o.link, quelle: o.quelle });

function fotoUrl(id) {
  const wartend = warteschlange.find((j) => j.a === 'foto_hochladen' && j.d.id === id);
  return wartend ? wartend.d.bild : `${API}?a=foto&id=${id}`;
}

function fotoGalerie(o, bearbeiten = false) {
  if (!o.fotos?.length) return null;
  return h('div', { class: 'fotos' }, o.fotos.map((f) => h('figure', null,
    h('img', { src: fotoUrl(f), alt: `Foto von ${o.titel}`, loading: 'lazy', onclick: () => grossesBild(fotoUrl(f)) }),
    bearbeiten ? h('button', { class: 'foto-weg', 'aria-label': 'Foto entfernen', onclick: async (e) => {
      e.preventDefault();
      if (await frage('Dieses Foto entfernen?', 'Entfernen', 'Behalten', true)) { aendern('loeschen', { art: 'foto', id: f }); zeichnen(); }
    } }, '✕') : null)));
}

function grossesBild(src) {
  const m = h('div', { class: 'modal bild', onclick: () => m.remove() }, h('img', { src, alt: '' }), h('p', null, 'Tippen zum Schliessen'));
  document.body.appendChild(m);
}

async function loeschen(art, id, name, danach) {
  if (!(await frage(`«${name}» wirklich löschen? Du findest es danach im Papierkorb.`, 'Löschen', 'Behalten', true))) return;
  aendern('loeschen', { art, id });
  if (danach) location.hash = danach; else zeichnen();
  hinweis(`«${name}» ist im Papierkorb.`, 'ok', { text: 'Rückgängig', aktion: () => { aendern('wiederherstellen', { art, id }); zeichnen(); } });
}

/** Bild verkleinern, bevor es hochgeladen wird: spart Datenvolumen unterwegs. */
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
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Bild konnte nicht gelesen werden.')); };
    img.src = url;
  });
}

function formularOrt(id, p) {
  const alt = id ? ortVon(id) : null;
  const aus = p.get('eingang') ? S.eingang.find((e) => e.id === p.get('eingang')) : null;
  const d = alt ? ortDaten(alt) : {
    id: neueId(), titel: aus?.titel || '', lat: aus?.lat ?? null, lng: aus?.lng ?? null, kategorie: 'schoen', status: 'idee',
    notiz: aus && aus.text !== aus.titel ? (aus.text || '').replace(aus.link || '', '').trim() : '', link: aus?.link || '', quelle: '',
  };
  const neueFotos = [];
  const meldung = h('p', { class: 'meldung', role: 'alert' });
  const geaendert = () => { formularGeaendert = true; };

  const titel = h('input', { id: 'ort-titel', type: 'text', value: d.titel, placeholder: 'z. B. Pont du Gard', oninput: (e) => { d.titel = e.target.value; geaendert(); } });
  const ortInfo = h('p', { class: 'klein', id: 'ort-koord' });
  const zeigeKoord = () => { ortInfo.textContent = hatKoord(d) ? '✓ Punkt auf der Karte gesetzt.' : 'Noch kein Punkt gesetzt. Nimm deinen Standort, suche den Ort oder tippe auf die Karte.'; };
  let k = null, marker = null, pinZiehbar = null;
  const setzePunkt = (lat, lng, zoom) => {
    d.lat = Math.round(lat * 1e6) / 1e6; d.lng = Math.round(lng * 1e6) / 1e6; geaendert(); zeigeKoord();
    if (k) { if (marker) marker.setLatLng([d.lat, d.lng]); else { marker = L.marker([d.lat, d.lng]).addTo(k); pinZiehbar?.(marker); } k.setView([d.lat, d.lng], zoom || Math.max(k.getZoom(), 12)); }
  };

  const suchErgebnisse = h('ul', { class: 'liste kompakt' });
  let suchWarte = null;
  const suchfeld = h('input', { type: 'search', placeholder: 'Ort, Sehenswürdigkeit oder Adresse', 'aria-label': 'Ort suchen', autocomplete: 'off',
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); suchen(true); } },
    // Vorschläge schon beim Tippen, tolerant gegenüber Tippfehlern
    oninput: () => { clearTimeout(suchWarte); suchWarte = setTimeout(() => suchen(false), 350); } });
  async function suchen(genau = true) {
    const q = suchfeld.value.trim() || (genau ? titel.value.trim() : '');
    if (q.length < 3) { if (!genau) suchErgebnisse.replaceChildren(); return; }
    if (genau) suchErgebnisse.replaceChildren(h('li', { class: 'klein' }, 'Suche läuft …'));
    try {
      const treffer = await window.ortSuchen(q, { genau });
      if (!genau && suchfeld.value.trim() !== q) return; // inzwischen weitergetippt
      suchErgebnisse.replaceChildren(...(treffer.length ? treffer.map((t) => h('li', null, h('button', { class: 'zeile vorschlag', type: 'button', onclick: () => {
        setzePunkt(t.lat, t.lng, 13);
        if (!titel.value.trim()) { titel.value = t.name; d.titel = titel.value; }
        suchErgebnisse.replaceChildren();
      } }, h('span', { class: 'zeile-text' }, h('strong', null, t.name), t.beschreibung ? h('small', null, t.beschreibung) : null)))) :
        [h('li', { class: 'klein' }, genau ? 'Nichts gefunden. Versuch es anders geschrieben oder tippe auf die Karte.' : 'Noch kein Vorschlag. Weitertippen oder «Suchen» drücken.')]));
    } catch {
      suchErgebnisse.replaceChildren(h('li', { class: 'klein' }, 'Suche geht nur mit Internet. Tippe sonst auf die Karte oder nimm deinen Standort.'));
    }
  }

  const standortKnopf = h('button', { class: 'knopf', type: 'button', onclick: () => {
    if (!navigator.geolocation) return hinweis('Standort ist auf diesem Gerät nicht verfügbar.', 'fehler');
    standortKnopf.disabled = true; standortKnopf.textContent = 'Standort wird gesucht …';
    navigator.geolocation.getCurrentPosition((pos) => {
      standortKnopf.disabled = false; standortKnopf.textContent = '📍 Mein Standort';
      setzePunkt(pos.coords.latitude, pos.coords.longitude, 14);
    }, () => {
      standortKnopf.disabled = false; standortKnopf.textContent = '📍 Mein Standort';
      hinweis('Standort nicht gefunden. Erlaube den Standort in den Einstellungen oder tippe auf die Karte.', 'fehler');
    }, { enableHighAccuracy: true, timeout: 15000 });
  } }, '📍 Mein Standort');

  const katWahl = h('div', { class: 'kacheln', role: 'radiogroup', 'aria-label': 'Art des Ortes' },
    Object.entries(KATEGORIEN).map(([key, [ic, txt]]) => h('button', {
      type: 'button', role: 'radio', 'aria-checked': String(d.kategorie === key), class: d.kategorie === key ? 'kachel aktiv' : 'kachel', 'data-kat': key,
      onclick: (e) => { d.kategorie = key; geaendert(); katWahl.querySelectorAll('.kachel').forEach((b) => { const an = b.dataset.kat === key; b.classList.toggle('aktiv', an); b.setAttribute('aria-checked', String(an)); }); },
    }, h('span', { 'aria-hidden': 'true' }, ic), txt)));

  const statusWahl = h('div', { class: 'segment' }, Object.entries(ORT_STATUS).map(([key, txt]) => h('button', {
    type: 'button', class: d.status === key ? 'aktiv' : '', 'data-status': key,
    onclick: () => { d.status = key; geaendert(); statusWahl.querySelectorAll('button').forEach((b) => b.classList.toggle('aktiv', b.dataset.status === key)); },
  }, txt)));

  const fotoVorschau = h('div', { class: 'fotos' });
  const fotoInput = h('input', { type: 'file', accept: 'image/*', multiple: true, id: 'foto-input', class: 'versteckt', onchange: async (e) => {
    for (const f of [...e.target.files].slice(0, 10)) {
      try {
        const bild = await bildVerkleinern(f);
        neueFotos.push(bild); geaendert();
        fotoVorschau.appendChild(h('figure', null, h('img', { src: bild, alt: 'Neues Foto' })));
      } catch (err) { hinweis(err.message, 'fehler'); }
    }
    e.target.value = '';
  } });

  async function speichern() {
    d.titel = titel.value.trim();
    if (!d.titel) { meldung.textContent = 'Bitte gib dem Ort einen Namen.'; titel.focus(); return; }
    d.notiz = $('#ort-notiz').value; d.link = $('#ort-link').value.trim(); d.quelle = $('#ort-quelle').value.trim();
    if (d.link && !/^https?:\/\//i.test(d.link)) d.link = 'https://' + d.link;
    aendern('speichern', { art: 'ort', daten: { ...d } });
    for (const bild of neueFotos) aendern('foto_hochladen', { id: neueId(), ort_id: d.id, bild });
    if (aus) aendern('eingang_erledigt', { id: aus.id });
    formularGeaendert = false;
    hinweis(alt ? 'Gespeichert.' : `«${d.titel}» ist gemerkt.`);
    location.hash = `#/ort/${d.id}`;
  }

  seite(alt ? 'Ort bearbeiten' : 'Ort merken', { zurueck: alt ? `#/ort/${alt.id}` : (aus ? '#/eingang' : '#/orte'), tab: aus ? 'eingang' : 'orte' },
    h('label', { for: 'ort-titel' }, 'Name'), titel,
    h('fieldset', null, h('legend', null, 'Wo ist es?'),
      h('div', { class: 'knopfreihe' }, standortKnopf),
      h('div', { class: 'suchzeile' }, suchfeld, h('button', { class: 'knopf', type: 'button', onclick: () => suchen(true) }, 'Suchen')),
      suchErgebnisse,
      h('div', { class: 'karte', id: 'karte-form' }),
      h('p', { class: 'klein' }, 'Du kannst auch auf die Karte tippen (die App fragt nach) oder den Pin ziehen, um ihn genau zu setzen.'),
      ortInfo),
    h('fieldset', null, h('legend', null, 'Was ist es?'), katWahl),
    h('fieldset', null, h('legend', null, 'Stand'), statusWahl),
    h('label', { for: 'ort-notiz' }, 'Notiz'),
    h('textarea', { id: 'ort-notiz', rows: 4, placeholder: 'Was ist besonders? Beste Zeit? Parkieren?', oninput: geaendert }, d.notiz || ''),
    h('label', { for: 'ort-link' }, 'Link (freiwillig)'),
    h('input', { id: 'ort-link', type: 'url', inputmode: 'url', value: d.link || '', placeholder: 'https://…', oninput: geaendert }),
    h('label', { for: 'ort-quelle' }, 'Tipp von (freiwillig)'),
    h('input', { id: 'ort-quelle', type: 'text', value: d.quelle || '', placeholder: 'z. B. Zeitung, Freunde', oninput: geaendert }),
    h('fieldset', null, h('legend', null, 'Fotos'),
      alt ? fotoGalerie(alt, true) : null, fotoVorschau, fotoInput,
      h('label', { for: 'foto-input', class: 'knopf' }, '📷 Foto hinzufügen')),
    meldung,
    h('button', { class: 'knopf gross haupt', id: 'ort-speichern', onclick: speichern }, 'Speichern'));

  zeigeKoord();
  k = karte($('#karte-form'), hatKoord(d) ? { mitte: [d.lat, d.lng], zoom: 12 } : {});
  if (k) {
    if (hatKoord(d)) marker = L.marker([d.lat, d.lng]).addTo(k);
    // Tippen fragt nach, Pin lässt sich ziehen: Anschauen und Zoomen verändert nichts
    pinZiehbar = window.pinSteuerung(k, () => marker, (ll) => { k.closePopup(); setzePunkt(ll.lat, ll.lng); });
  }
  if (aus && !hatKoord(d) && d.titel) { suchfeld.value = d.titel; }
}

async function zuTourHinzufuegen(o) {
  const touren = aktiv(S.touren);
  const m = h('div', { class: 'modal', role: 'dialog' }, h('div', { class: 'modal-box' },
    h('p', { class: 'modal-text' }, `«${o.titel}» zu welcher Tour hinzufügen?`),
    touren.map((t) => h('button', { class: 'knopf gross', onclick: () => {
      aendern('speichern', { art: 'tour', daten: { ...tourDaten(t), stopps: [...t.stopps, { ort_id: o.id, datum: null, naechte: 0 }] } });
      m.remove(); hinweis(`Zu «${t.titel}» hinzugefügt.`);
    } }, t.titel)),
    h('button', { class: 'knopf gross haupt', onclick: () => {
      const id = neueId();
      aendern('speichern', { art: 'tour', daten: { id, titel: 'Neue Tour', notiz: '', stopps: [{ ort_id: o.id, datum: null, naechte: 0 }] } });
      m.remove(); location.hash = `#/tour/${id}`;
    } }, '＋ Neue Tour'),
    h('button', { class: 'knopf gross leise', onclick: () => m.remove() }, 'Abbrechen')));
  document.body.appendChild(m);
}

// ---------- Touren ----------

const tourDaten = (t) => ({ id: t.id, titel: t.titel, notiz: t.notiz || '', stopps: t.stopps.map((s) => ({ ...s })) });

function tourSpanne(t) {
  const d = t.stopps.map((s) => s.datum).filter(Boolean).sort();
  return d.length ? spanneText(d[0], d[d.length - 1]) : 'noch ohne Daten';
}

function ansichtTouren() {
  const touren = aktiv(S.touren);
  seite('Touren', { tab: 'touren' },
    h('p', null, 'Eine Tour ist eine Reise mit dem Büssli, zum Beispiel «Herbstferien in der Provence», oder später einmal eine längere Reise. Abgemachte Treffen erscheinen automatisch dazwischen.'),
    touren.length ? h('ul', { class: 'liste' }, touren.map((t) => h('li', null, h('a', { class: 'zeile', href: `#/tour/${t.id}` },
      h('span', { class: 'zeile-icon', 'aria-hidden': 'true' }, '🗺️'),
      h('span', { class: 'zeile-text' }, h('strong', null, t.titel), h('small', null, `${t.stopps.length} Stopps · ${tourSpanne(t)}`)))))) :
      h('p', { class: 'leer' }, 'Noch keine Tour geplant.'),
    h('button', { class: 'knopf gross haupt', onclick: () => {
      const id = neueId();
      aendern('speichern', { art: 'tour', daten: { id, titel: 'Neue Tour', notiz: '', stopps: [] } });
      location.hash = `#/tour/${id}`;
    } }, '＋ Neue Tour'));
}

/** Wo ist der Reisende laut Plan an einem Tag? */
function woAm(datum) {
  const stopps = [];
  for (const t of aktiv(S.touren)) for (const s of t.stopps) {
    const o = ortVon(s.ort_id);
    if (s.datum && hatKoord(o) && !o.geloescht) stopps.push({ ...s, ort: o, tour: t });
  }
  stopps.sort((a, b) => a.datum.localeCompare(b.datum));
  let treffer = null;
  for (const s of stopps) { if (s.datum <= datum) treffer = s; else break; }
  if (!treffer) return stopps.length && tageZwischen(datum, stopps[0].datum) <= 3 ? { ...stopps[0], vorher: true } : null;
  const bis = tagPlus(treffer.datum, Math.max(0, treffer.naechte));
  return { ...treffer, genau: datum <= bis };
}

function treffenWarnung(t) {
  if (!hatKoord(t) || ['abgesagt', 'erledigt'].includes(t.status)) return null;
  const wo = woAm(t.von);
  if (!wo) return null;
  const km = strassenKm(wo.ort, t);
  if (km < 150) return null;
  return `Laut Tour «${wo.tour.titel}» bist du am ${datumText(t.von)} bei «${wo.ort.titel}», rund ${km} km vom Treffpunkt entfernt.`;
}

function ansichtTour(id) {
  const t = S.touren.find((x) => x.id === id);
  if (!t || t.geloescht) return seite('Tour', { zurueck: '#/touren', tab: 'touren' }, h('p', null, 'Diese Tour gibt es nicht mehr.'));
  const d = tourDaten(t);
  const kmTag = S.einstellungen?.km_pro_tag || 250;
  const speichern = () => { aendern('speichern', { art: 'tour', daten: d }); setTimeout(() => { if (location.hash.startsWith(`#/tour/${t.id}`)) zeichnen(); }, 0); };

  const titel = h('input', { type: 'text', value: d.titel, 'aria-label': 'Name der Tour', class: 'titel-eingabe', onchange: (e) => { d.titel = e.target.value.trim() || 'Tour'; speichern(); } });

  // Zeitleiste: Stopps und Treffen nach Reihenfolge, mit Kilometern und Warnungen
  const zeilen = [];
  const treffenInTour = aktiv(S.treffen).filter((m) => m.status !== 'abgesagt');
  d.stopps.forEach((s, i) => {
    const o = ortVon(s.ort_id);
    const vorher = i > 0 ? d.stopps[i - 1] : null;
    const ov = vorher ? ortVon(vorher.ort_id) : null;
    if (vorher && hatKoord(o) && hatKoord(ov)) {
      const km = strassenKm(ov, o);
      let info = `ca. ${km} km`;
      let warn = null;
      if (vorher.datum && s.datum) {
        // Abreise nach den Nächten am vorherigen Stopp; der Abreisetag ist schon ein Fahrtag
        const ab = tagPlus(vorher.datum, vorher.naechte || 0);
        const fahrtage = tageZwischen(ab, s.datum) + 1;
        if (s.datum < vorher.datum) warn = 'Achtung: Dieses Datum liegt vor dem vorherigen Stopp.';
        else if (fahrtage < 1) warn = `Achtung: Ankunft schon vor der Abreise vom vorherigen Stopp (${vorher.naechte} ${vorher.naechte === 1 ? 'Nacht' : 'Nächte'} dort).`;
        else if (km / fahrtage > kmTag) warn = `${Math.round(km / fahrtage)} km pro Tag, mehr als dein gemütliches Tagespensum von ${kmTag} km.`;
        if (fahrtage >= 1) info += ` · ${fahrtage} ${fahrtage === 1 ? 'Fahrtag' : 'Fahrtage'}`;
      } else {
        info += ` · etwa ${Math.max(1, Math.ceil(km / kmTag))} Fahrtag(e)`;
      }
      zeilen.push(h('li', { class: `etappe ${warn ? 'warn' : ''}` }, h('span', null, `↓ ${info}`), warn ? h('strong', null, warn) : null));
    }
    if (s.datum) {
      for (const m of treffenInTour) {
        if (m.von >= (vorher?.datum || '0000') && m.von < s.datum && !zeilen.some((z) => z.dataset?.treffen === m.id)) {
          zeilen.push(treffenZeileTour(m));
        }
      }
    }
    zeilen.push(h('li', { class: 'stopp' },
      h('div', { class: 'stopp-kopf' },
        h('span', { class: 'stopp-nr' }, String(i + 1)),
        o ? h('a', { href: `#/ort/${o.id}`, class: 'stopp-name' }, `${(KATEGORIEN[o.kategorie] || KATEGORIEN.sonstiges)[0]} ${o.titel}`) : h('span', null, '(gelöschter Ort)'),
        stoppWetter(o, s.datum)),
      h('div', { class: 'stopp-felder' },
        h('label', null, 'Ankunft', h('input', { type: 'date', value: s.datum || '', onchange: (e) => { s.datum = e.target.value || null; speichern(); } })),
        h('label', null, 'Nächte', h('input', { type: 'number', min: 0, max: 60, inputmode: 'numeric', value: s.naechte || 0, onchange: (e) => { s.naechte = Math.max(0, Math.min(60, +e.target.value || 0)); speichern(); } }))),
      h('div', { class: 'stopp-knoepfe' },
        h('button', { class: 'knopf klein', disabled: i === 0, 'aria-label': 'Nach oben', onclick: () => { [d.stopps[i - 1], d.stopps[i]] = [d.stopps[i], d.stopps[i - 1]]; speichern(); } }, '▲'),
        h('button', { class: 'knopf klein', disabled: i === d.stopps.length - 1, 'aria-label': 'Nach unten', onclick: () => { [d.stopps[i + 1], d.stopps[i]] = [d.stopps[i], d.stopps[i + 1]]; speichern(); } }, '▼'),
        h('button', { class: 'knopf klein rot-text', 'aria-label': 'Aus Tour entfernen', onclick: async () => {
          if (await frage(`«${o?.titel || 'Stopp'}» aus der Tour nehmen? Der Ort selbst bleibt gemerkt.`, 'Herausnehmen', 'Behalten')) { d.stopps.splice(i, 1); speichern(); }
        } }, 'Entfernen'))));
  });
  const letzte = d.stopps.map((s) => s.datum).filter(Boolean).sort().pop();
  if (letzte) for (const m of treffenInTour) if (m.von >= letzte && tageZwischen(letzte, m.von) <= 14 && !zeilen.some((z) => z.dataset?.treffen === m.id)) zeilen.push(treffenZeileTour(m));

  const koords = d.stopps.map((s) => ortVon(s.ort_id)).filter(hatKoord);
  let gesamt = 0;
  for (let i = 1; i < koords.length; i++) gesamt += strassenKm(koords[i - 1], koords[i]);

  seite(d.titel, { zurueck: '#/touren', tab: 'touren' },
    h('label', null, 'Name der Tour'), titel,
    koords.length ? h('div', { class: 'karte', id: 'karte-tour' }) : null,
    koords.length > 1 ? h('p', { class: 'klein' }, `Gesamt ca. ${gesamt} km (geschätzt). Die genaue Route zeigt Google Maps.`) : null,
    koords.length > 1 ? h('div', { class: 'knopfreihe' }, h('a', { class: 'knopf', target: '_blank', rel: 'noopener', href: googleRoute(koords) }, '🧭 Ganze Route in Google Maps')) : null,
    d.stopps.length ? h('ol', { class: 'zeitleiste' }, zeilen) : h('p', { class: 'leer' }, 'Noch keine Stopps. Füge Orte hinzu, die du besuchen möchtest.'),
    h('button', { class: 'knopf gross haupt', onclick: () => ortAuswaehlen((o) => { d.stopps.push({ ort_id: o.id, datum: null, naechte: 1 }); speichern(); }) }, '＋ Ort hinzufügen'),
    h('label', { for: 'tour-notiz' }, 'Notizen zur Tour'),
    h('textarea', { id: 'tour-notiz', rows: 3, onchange: (e) => { d.notiz = e.target.value; speichern(); } }, d.notiz),
    h('button', { class: 'knopf gross leise rot-text', onclick: () => loeschen('tour', t.id, t.titel, '#/touren') }, 'Tour löschen'));

  if (koords.length) {
    const k = karte($('#karte-tour'));
    if (k) {
      koords.forEach((o, i) => L.marker([o.lat, o.lng], { icon: L.divIcon({ className: '', html: `<div class="marker nummer">${i + 1}</div>`, iconSize: [30, 30], iconAnchor: [15, 15] }) }).addTo(k));
      if (koords.length > 1) L.polyline(koords.map((o) => [o.lat, o.lng]), { color: '#0f6b6b', weight: 4, dashArray: '6 8' }).addTo(k);
      treffenInTour.filter(hatKoord).forEach((m) => L.marker([m.lat, m.lng], { icon: L.divIcon({ className: '', html: '<div class="marker treffen">💞</div>', iconSize: [34, 34], iconAnchor: [17, 17] }) }).addTo(k));
      k.fitBounds(L.latLngBounds(koords.map((o) => [o.lat, o.lng])).pad(0.25), { maxZoom: 10 });
    }
  }
}

/** Kleines Wetter-Symbol bei einem Stopp, wenn das Datum in den nächsten 16 Tagen liegt. */
function stoppWetter(o, datum) {
  if (!hatKoord(o) || !datum || datum < heute() || tageZwischen(heute(), datum) > 15) return null;
  const el = h('span', { class: 'stopp-wetter' });
  wetterHolen(o.lat, o.lng).then((tage) => {
    const t = tage.find((x) => x.datum === datum);
    if (!t) return;
    const [ic, txt] = WETTER[t.code] || ['🌡️', ''];
    el.replaceChildren(h('span', { 'aria-label': txt, title: txt }, ic), ` ${Math.round(t.max)}°`);
  }).catch(() => {});
  return el;
}

function treffenZeileTour(m) {
  const w = treffenWarnung(m);
  const li = h('li', { class: `treffen-zeile ${w ? 'warn' : ''}` },
    h('a', { href: `#/treffen-detail/${m.id}` }, h('strong', null, `💞 Treffen: ${m.titel}`), h('br'), h('span', null, `${spanneText(m.von, m.bis)} · ${TREFFEN_STATUS[m.status]}`)),
    w ? h('p', null, w) : null);
  li.dataset.treffen = m.id;
  return li;
}

function googleRoute(punkte) {
  const p = punkte.slice(0, 10).map((o) => `${o.lat},${o.lng}`);
  const u = new URL('https://www.google.com/maps/dir/');
  u.searchParams.set('api', '1');
  u.searchParams.set('origin', p[0]);
  u.searchParams.set('destination', p[p.length - 1]);
  if (p.length > 2) u.searchParams.set('waypoints', p.slice(1, -1).join('|'));
  u.searchParams.set('travelmode', 'driving');
  return u.toString();
}

function ortAuswaehlen(fertig) {
  const orte = aktiv(S.orte);
  const ul = h('ul', { class: 'liste kompakt' });
  const filtern = (q) => ul.replaceChildren(...orte.filter((o) => !q || o.titel.toLowerCase().includes(q.toLowerCase())).slice(0, 50).map((o) =>
    h('li', null, h('button', { class: 'zeile', onclick: () => { m.remove(); fertig(o); } },
      h('span', { class: 'zeile-icon' }, (KATEGORIEN[o.kategorie] || KATEGORIEN.sonstiges)[0]), h('span', { class: 'zeile-text' }, h('strong', null, o.titel), h('small', null, ORT_STATUS[o.status]))))));
  const m = h('div', { class: 'modal', role: 'dialog' }, h('div', { class: 'modal-box hoch' },
    h('p', { class: 'modal-text' }, 'Welchen Ort?'),
    h('input', { type: 'search', placeholder: 'Suchen …', oninput: (e) => filtern(e.target.value), 'aria-label': 'Ort suchen' }),
    ul,
    orte.length ? null : h('p', null, 'Du hast noch keine Orte gemerkt.'),
    h('a', { class: 'knopf gross', href: '#/ort-neu', onclick: () => m.remove() }, '＋ Neuen Ort merken'),
    h('button', { class: 'knopf gross leise', onclick: () => m.remove() }, 'Abbrechen')));
  filtern('');
  document.body.appendChild(m);
}

// ---------- Treffen und freie Tage ----------

function ansichtTreffen() {
  const h0 = heute();
  const treffen = aktiv(S.treffen).sort((a, b) => a.von.localeCompare(b.von));
  const kommend = treffen.filter((t) => (t.bis || t.von) >= h0 && t.status !== 'abgesagt');
  const vergangen = treffen.filter((t) => (t.bis || t.von) < h0 || t.status === 'abgesagt');
  const fenster = aktiv(S.fenster).filter((f) => f.bis >= h0).sort((a, b) => a.von.localeCompare(b.von));
  const offen = kommend.filter((t) => t.status === 'vorgeschlagen' && t.vorgeschlagen_von !== S.ich.id);

  const vorschlaege = (S.ferien?.eintraege || []).filter((f) => f.bis >= h0 && !aktiv(S.fenster).some((x) => x.von === f.von && x.bis === f.bis))
    .sort((a, b) => a.von.localeCompare(b.von)).slice(0, 16);

  seite('Treffen', { tab: 'treffen' },
    offen.length ? h('div', { class: 'hinweisbox wichtig' }, h('strong', null, `${offen.length} ${offen.length === 1 ? 'Vorschlag wartet' : 'Vorschläge warten'} auf deine Bestätigung`),
      offen.map((t) => h('a', { class: 'knopf gross haupt', href: `#/treffen-detail/${t.id}` }, `${t.titel}, ${datumText(t.von)}`))) : null,

    h('h2', null, 'Nächste Treffen'),
    kommend.length ? h('ul', { class: 'liste' }, kommend.map(treffenZeile)) : h('p', { class: 'leer' }, 'Noch kein Treffen abgemacht.'),
    h('a', { class: 'knopf gross haupt', href: '#/treffen-neu' }, '＋ Treffen vorschlagen'),

    h('h2', null, 'Freie Tage der Partnerin'),
    h('p', { class: 'klein' }, 'Hier stehen die Zeiten, in denen sie dazustossen kann. Zu jedem Zeitfenster zeigt die App, wo du laut Plan gerade bist.'),
    fenster.length ? h('ul', { class: 'liste' }, fenster.map(fensterZeile)) : h('p', { class: 'leer' }, 'Noch keine freien Tage eingetragen.'),
    h('a', { class: 'knopf gross', href: '#/frei-neu' }, '＋ Freie Tage eintragen'),

    vorschlaege.length ? h('details', { class: 'ferien' },
      h('summary', null, `Thurgauer Ferien und Feiertage (${vorschlaege.length} Vorschläge)`),
      h('p', { class: 'klein' }, S.ferien.hinweis),
      h('ul', { class: 'liste kompakt' }, vorschlaege.map((f) => h('li', { class: 'ferien-zeile' },
        h('span', { class: 'zeile-text' }, h('strong', null, f.titel), h('small', null, `${spanneText(f.von, f.bis)}${f.art === 'schulferien' ? ' · bitte prüfen' : ''}`)),
        h('button', { class: 'knopf klein', onclick: () => {
          aendern('speichern', { art: 'fenster', daten: { id: neueId(), titel: f.titel, von: f.von, bis: f.bis, notiz: '' } });
          hinweis(`«${f.titel}» als freie Tage übernommen.`); zeichnen();
        } }, 'Da habe ich frei'))))) : null,

    vergangen.length ? h('details', null, h('summary', null, `Frühere und abgesagte Treffen (${vergangen.length})`), h('ul', { class: 'liste' }, vergangen.reverse().map(treffenZeile))) : null);
}

function treffenZeile(t) {
  const w = treffenWarnung(t);
  return h('li', null, h('a', { class: `zeile ${w ? 'warn' : ''}`, href: `#/treffen-detail/${t.id}` },
    h('span', { class: 'zeile-icon', 'aria-hidden': 'true' }, t.status === 'bestaetigt' ? '💞' : t.status === 'abgesagt' ? '✕' : '❔'),
    h('span', { class: 'zeile-text' }, h('strong', null, t.titel),
      h('small', null, `${spanneText(t.von, t.bis)} · ${TREFFEN_STATUS[t.status]}`),
      w ? h('small', { class: 'warn-text' }, '⚠️ ' + w) : null)));
}

function fensterZeile(f) {
  const wo = woAm(f.von);
  const drin = aktiv(S.treffen).filter((t) => t.status !== 'abgesagt' && t.von <= f.bis && (t.bis || t.von) >= f.von);
  const tage = tageZwischen(f.von, f.bis) + 1;
  return h('li', { class: 'fenster' },
    h('div', { class: 'fenster-kopf' }, h('strong', null, f.titel), h('span', null, `${spanneText(f.von, f.bis)} · ${tage} ${tage === 1 ? 'Tag' : 'Tage'}`)),
    h('p', { class: 'klein' }, wo ? `Du bist dann voraussichtlich bei «${wo.ort.titel}» (Tour «${wo.tour.titel}»).` : 'Für diese Zeit ist noch keine Tour mit Daten geplant.'),
    drin.length ? drin.map((t) => h('a', { class: 'fenster-treffen', href: `#/treffen-detail/${t.id}` }, `💞 ${t.titel} · ${TREFFEN_STATUS[t.status]}`)) :
      h('a', { class: 'knopf haupt', href: `#/treffen-neu?von=${f.von}&bis=${f.bis}` }, 'Treffen planen'),
    h('div', { class: 'knopfreihe' },
      h('a', { class: 'knopf klein', href: `#/frei-bearbeiten/${f.id}` }, 'Ändern'),
      h('button', { class: 'knopf klein rot-text', onclick: () => loeschen('fenster', f.id, f.titel) }, 'Löschen')));
}

function formularFenster(id) {
  const alt = id ? S.fenster.find((x) => x.id === id) : null;
  const d = alt ? { ...alt } : { id: neueId(), titel: '', von: '', bis: '', notiz: '' };
  const meldung = h('p', { class: 'meldung', role: 'alert' });
  seite(alt ? 'Freie Tage ändern' : 'Freie Tage eintragen', { zurueck: '#/treffen', tab: 'treffen' },
    h('label', { for: 'f-titel' }, 'Bezeichnung'),
    h('input', { id: 'f-titel', type: 'text', value: d.titel, placeholder: 'z. B. Herbstferien, langes Wochenende', oninput: () => { formularGeaendert = true; } }),
    h('label', { for: 'f-von' }, 'Erster freier Tag'),
    h('input', { id: 'f-von', type: 'date', value: d.von, onchange: (e) => { const b = $('#f-bis'); if (!b.value || b.value < e.target.value) b.value = e.target.value; formularGeaendert = true; } }),
    h('label', { for: 'f-bis' }, 'Letzter freier Tag'),
    h('input', { id: 'f-bis', type: 'date', value: d.bis }),
    h('label', { for: 'f-notiz' }, 'Notiz'),
    h('textarea', { id: 'f-notiz', rows: 2 }, d.notiz || ''),
    meldung,
    h('button', { class: 'knopf gross haupt', onclick: () => {
      d.titel = $('#f-titel').value.trim() || 'Frei'; d.von = $('#f-von').value; d.bis = $('#f-bis').value || d.von; d.notiz = $('#f-notiz').value;
      if (!d.von) { meldung.textContent = 'Bitte den ersten freien Tag wählen.'; return; }
      if (d.bis < d.von) { meldung.textContent = 'Der letzte Tag liegt vor dem ersten.'; return; }
      aendern('speichern', { art: 'fenster', daten: d });
      formularGeaendert = false; hinweis('Freie Tage gespeichert.'); location.hash = '#/treffen';
    } }, 'Speichern'));
}

function treffpunktVorschlaege(von) {
  const wo = woAm(von);
  if (!wo) return { wo: null, liste: [] };
  const naeheOrte = aktiv(S.orte).filter((o) => hatKoord(o) && distanz(o, wo.ort) < 80).map((o) => ({ name: o.titel, lat: o.lat, lng: o.lng, typ: 'eigen', km: strassenKm(o, wo.ort) }));
  const hubs = (window.TREFFPUNKTE || []).map(([name, lat, lng, typ]) => ({ name, lat, lng, typ, km: strassenKm({ lat, lng }, wo.ort) }))
    .sort((a, b) => a.km - b.km).slice(0, 6);
  return { wo, liste: [...hubs, ...naeheOrte.slice(0, 4)] };
}

function verbindungLinks(t) {
  const heimat = S.einstellungen?.heimat || 'Zürich HB';
  const ziel = t.ort_name || t.titel;
  if (!hatKoord(t) && !ziel) return null;
  const zug = new URL('https://www.google.com/maps/dir/');
  zug.searchParams.set('api', '1'); zug.searchParams.set('origin', heimat);
  zug.searchParams.set('destination', hatKoord(t) ? `${t.lat},${t.lng}` : ziel); zug.searchParams.set('travelmode', 'transit');
  const flug = `https://www.google.com/travel/flights?q=${encodeURIComponent(`Flüge von Zürich nach ${ziel.replace(/\s*\(.*\)/, '')} am ${t.von}`)}`;
  return h('div', { class: 'knopfreihe' },
    h('a', { class: 'knopf', href: zug.toString(), target: '_blank', rel: 'noopener' }, '🚆 Zugverbindung ansehen'),
    h('a', { class: 'knopf', href: flug, target: '_blank', rel: 'noopener' }, '✈️ Flüge ansehen'));
}

function formularTreffen(id, p) {
  const alt = id ? S.treffen.find((x) => x.id === id) : null;
  const d = alt ? { ...alt } : { id: neueId(), titel: '', ort_name: '', lat: null, lng: null, von: p.get('von') || '', bis: p.get('bis') || '', anreise: '', notiz: '' };
  const meldung = h('p', { class: 'meldung', role: 'alert' });
  const ortAnzeige = h('p', { class: 'gewaehlt' });
  const zeigeOrt = () => { ortAnzeige.textContent = d.ort_name ? `Treffpunkt: ${d.ort_name}` : 'Noch kein Treffpunkt gewählt.'; };
  const vorschlagBox = h('div', { class: 'vorschlaege' });

  const waehle = (v) => {
    d.ort_name = v.name; d.lat = v.lat; d.lng = v.lng;
    const t = $('#t-titel'); if (!t.value.trim()) t.value = v.name.replace(/\s*\(.*\)/, '');
    formularGeaendert = true; zeigeOrt();
  };

  const zeigeVorschlaege = () => {
    const von = $('#t-von')?.value || d.von;
    if (!von) { vorschlagBox.replaceChildren(h('p', { class: 'klein' }, 'Wähle zuerst ein Datum, dann schlage ich Treffpunkte vor.')); return; }
    const { wo, liste: l } = treffpunktVorschlaege(von);
    if (!wo) { vorschlagBox.replaceChildren(h('p', { class: 'klein' }, 'Für dieses Datum ist noch keine Tour mit Daten geplant. Wähle einen eigenen Ort oder suche einen.')); return; }
    vorschlagBox.replaceChildren(
      h('p', { class: 'klein' }, `Du bist dann voraussichtlich bei «${wo.ort.titel}». Gut erreichbar für sie:`),
      h('ul', { class: 'liste kompakt' }, l.map((v) => h('li', null, h('button', { type: 'button', class: 'zeile', onclick: () => waehle(v) },
        h('span', { class: 'zeile-icon' }, v.typ === 'flug' ? '✈️' : v.typ === 'zug' ? '🚆' : '📍'),
        h('span', { class: 'zeile-text' }, h('strong', null, v.name), h('small', null, `ca. ${v.km} km von dir${v.typ === 'flug' ? ' · meist Direktflug ab Zürich' : v.typ === 'zug' ? ' · gute Zugverbindung' : ' · dein gemerkter Ort'}`)))))),
      h('p', { class: 'klein' }, 'Verbindungen ändern sich. Vor dem Abmachen kurz prüfen.'));
  };

  seite(alt ? 'Treffen ändern' : 'Treffen vorschlagen', { zurueck: alt ? `#/treffen-detail/${alt.id}` : '#/treffen', tab: 'treffen' },
    h('label', { for: 't-von' }, 'Ab wann?'),
    h('input', { id: 't-von', type: 'date', value: d.von, onchange: (e) => { const b = $('#t-bis'); if (!b.value || b.value < e.target.value) b.value = e.target.value; formularGeaendert = true; zeigeVorschlaege(); } }),
    h('label', { for: 't-bis' }, 'Bis wann?'),
    h('input', { id: 't-bis', type: 'date', value: d.bis || d.von }),
    h('fieldset', null, h('legend', null, 'Wo trefft ihr euch?'), ortAnzeige, vorschlagBox,
      h('div', { class: 'knopfreihe' },
        h('button', { type: 'button', class: 'knopf', onclick: () => ortAuswaehlen((o) => waehle({ name: o.titel, lat: o.lat, lng: o.lng })) }, '📍 Eigenen Ort wählen'))),
    h('label', { for: 't-titel' }, 'Kurzer Titel'),
    h('input', { id: 't-titel', type: 'text', value: d.titel, placeholder: 'z. B. Herbstferien in Nizza' }),
    h('label', { for: 't-anreise' }, 'Wie kommt sie hin?'),
    h('textarea', { id: 't-anreise', rows: 2, placeholder: 'z. B. Flug Zürich–Nizza, Ankunft 14.30 Uhr' }, d.anreise || ''),
    h('label', { for: 't-notiz' }, 'Notiz'),
    h('textarea', { id: 't-notiz', rows: 3 }, d.notiz || ''),
    meldung,
    h('button', { class: 'knopf gross haupt', id: 't-speichern', onclick: () => {
      d.von = $('#t-von').value; d.bis = $('#t-bis').value || d.von;
      d.titel = $('#t-titel').value.trim() || d.ort_name || 'Treffen';
      d.anreise = $('#t-anreise').value; d.notiz = $('#t-notiz').value;
      if (!d.von) { meldung.textContent = 'Bitte ein Datum wählen.'; return; }
      if (d.bis < d.von) { meldung.textContent = 'Das Ende liegt vor dem Anfang.'; return; }
      const inhaltGeaendert = alt && (alt.von !== d.von || alt.bis !== d.bis || alt.lat !== d.lat || alt.lng !== d.lng);
      const daten = { id: d.id, titel: d.titel, ort_name: d.ort_name, lat: d.lat, lng: d.lng, von: d.von, bis: d.bis, anreise: d.anreise, notiz: d.notiz, geaendert_inhalt: !!inhaltGeaendert };
      aendern('speichern', { art: 'treffen', daten });
      if (inhaltGeaendert && alt.status === 'bestaetigt') {
        const t = S.treffen.find((x) => x.id === d.id); if (t) { t.status = 'vorgeschlagen'; t.vorgeschlagen_von = S.ich.id; }
      }
      formularGeaendert = false;
      const andere = S.personen.filter((x) => x.id !== S.ich.id && x.rolle !== 'admin').map((x) => x.name).join(' oder ') || 'die andere Person';
      hinweis(alt && !inhaltGeaendert ? 'Gespeichert.' : `Vorschlag gespeichert. Jetzt muss ${andere} bestätigen.`);
      location.hash = `#/treffen-detail/${d.id}`;
    } }, alt ? 'Speichern' : 'Vorschlagen'));
  zeigeOrt(); zeigeVorschlaege();
}

function ansichtTreffenDetail(id) {
  const t = S.treffen.find((x) => x.id === id);
  if (!t || t.geloescht) return seite('Treffen', { zurueck: '#/treffen', tab: 'treffen' }, h('p', null, 'Dieses Treffen gibt es nicht mehr.'));
  const w = treffenWarnung(t);
  const ichHabVorgeschlagen = t.vorgeschlagen_von === S.ich.id;
  const status = (s, text) => { aendern('treffen_status', { id: t.id, status: s }); hinweis(text); zeichnen(); };
  seite(t.titel, { zurueck: '#/treffen', tab: 'treffen' },
    h('p', { class: `status-band status-${t.status}` }, TREFFEN_STATUS[t.status],
      t.status === 'vorgeschlagen' ? ` von ${ichHabVorgeschlagen ? 'dir' : personName(t.vorgeschlagen_von)}` : '',
      t.status === 'bestaetigt' && t.bestaetigt_von ? ` von ${t.bestaetigt_von === S.ich.id ? 'dir' : personName(t.bestaetigt_von)}` : ''),
    h('p', { class: 'gross-text' }, spanneText(t.von, t.bis)),
    t.ort_name ? h('p', null, `📍 ${t.ort_name}`) : null,
    w ? h('p', { class: 'hinweisbox warn' }, '⚠️ ' + w) : null,
    hatKoord(t) ? h('div', { class: 'karte', id: 'karte-treffen' }) : null,
    t.anreise ? h('div', null, h('h2', null, 'Anreise'), h('p', { class: 'notiz' }, t.anreise)) : null,
    t.notiz ? h('p', { class: 'notiz' }, t.notiz) : null,
    verbindungLinks(t),
    hatKoord(t) && (t.bis || t.von) >= heute() ? wetterKarte(t, t.von < heute() ? heute() : t.von, Math.min(7, tageZwischen(t.von, t.bis || t.von) + 1)) : null,
    fahrLinks(t),
    h('div', { class: 'knopfspalte' },
      t.status === 'vorgeschlagen' && (!ichHabVorgeschlagen || S.ich.rolle === 'admin') ? h('button', { class: 'knopf gross haupt', onclick: () => status('bestaetigt', 'Bestätigt. Freut euch!') }, '✓ Passt, bestätigen') : null,
      t.status === 'vorgeschlagen' && ichHabVorgeschlagen ? h('p', { class: 'hinweisbox' }, 'Wartet auf Bestätigung der anderen Person.') : null,
      t.status === 'bestaetigt' && (t.bis || t.von) <= heute() ? h('button', { class: 'knopf gross', onclick: () => status('erledigt', 'Als erledigt markiert.') }, 'Treffen hat stattgefunden') : null,
      h('button', { class: 'knopf gross', onclick: () => icsTeilen(t) }, '📅 In meinen Kalender'),
      h('a', { class: 'knopf gross', href: `#/treffen-bearbeiten/${t.id}` }, '✎ Ändern'),
      t.status !== 'abgesagt' ? h('button', { class: 'knopf gross leise rot-text', onclick: async () => { if (await frage('Dieses Treffen absagen?', 'Absagen', 'Nicht absagen', true)) status('abgesagt', 'Abgesagt.'); } }, 'Absagen') :
        h('button', { class: 'knopf gross', onclick: () => status('vorgeschlagen', 'Wieder vorgeschlagen.') }, 'Wieder vorschlagen'),
      h('button', { class: 'knopf gross leise rot-text', onclick: () => loeschen('treffen', t.id, t.titel, '#/treffen') }, 'Löschen')));
  if (hatKoord(t)) {
    const k = karte($('#karte-treffen'), { mitte: [t.lat, t.lng], zoom: 10 });
    if (k) {
      L.marker([t.lat, t.lng], { icon: L.divIcon({ className: '', html: '<div class="marker treffen">💞</div>', iconSize: [34, 34], iconAnchor: [17, 17] }) }).addTo(k);
      const wo = woAm(t.von);
      if (wo) { L.marker([wo.ort.lat, wo.ort.lng], { icon: markerIcon(wo.ort) }).addTo(k); k.fitBounds([[t.lat, t.lng], [wo.ort.lat, wo.ort.lng]], { padding: [30, 30], maxZoom: 10 }); }
    }
  }
}

function icsTeilen(t) {
  const z = (s) => String(s || '').replace(/[\\;,]/g, (c) => '\\' + c).replace(/\r\n|\r|\n/g, '\\n');
  const ende = tagPlus(t.bis || t.von, 1).replace(/-/g, '');
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Reiseplaner//DE', 'BEGIN:VEVENT', `UID:${t.id}@reiseplaner`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')}`, `DTSTART;VALUE=DATE:${t.von.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${ende}`,
    `SUMMARY:${z('Treffen: ' + t.titel)}`, t.ort_name ? `LOCATION:${z(t.ort_name)}` : '', `DESCRIPTION:${z(t.anreise ? 'Anreise: ' + t.anreise : '')}`, 'END:VEVENT', 'END:VCALENDAR'].filter(Boolean).join('\r\n');
  const datei = new File([ics], 'treffen.ics', { type: 'text/calendar' });
  if (navigator.canShare?.({ files: [datei] })) {
    navigator.share({ files: [datei], title: t.titel }).catch(() => {});
  } else {
    const a = h('a', { href: URL.createObjectURL(datei), download: 'treffen.ics' });
    document.body.appendChild(a); a.click(); a.remove();
  }
}

// ---------- Eingang ----------

function ansichtEingang() {
  const eintraege = S.eingang || [];
  const feld = h('textarea', { id: 'eingang-text', rows: 2, placeholder: 'Link oder Notiz hier einfügen' });
  const ablegen = (text) => {
    text = (text || '').trim();
    if (!text) return hinweis('Da ist nichts zum Einfügen.', 'fehler');
    aendern('eingang_neu', { id: neueId(), text });
    hinweis('Im Eingang abgelegt.'); zeichnen();
  };
  seite('Eingang', { tab: 'eingang' },
    h('p', null, 'Hier landet alles, was du vom Handy aus teilst: Links aus Safari, Google Maps, Instagram oder Zeitungsartikel. Wenn du Zeit hast, machst du daraus Orte.'),
    h('div', { class: 'knopfspalte' },
      navigator.clipboard?.readText ? h('button', { class: 'knopf gross haupt', onclick: async () => {
        try { ablegen(await navigator.clipboard.readText()); } catch { hinweis('Einfügen nicht erlaubt. Halte stattdessen lange ins Feld unten und wähle «Einfügen».', 'fehler'); }
      } }, '📋 Kopierten Link einfügen') : null),
    h('details', null, h('summary', null, 'Von Hand einfügen'), feld, h('button', { class: 'knopf', onclick: () => ablegen(feld.value) }, 'Ablegen')),
    eintraege.length ? h('ul', { class: 'liste eingang' }, eintraege.map((e) => h('li', { class: 'eingang-eintrag' },
      h('strong', null, e.titel || kuerzen(e.link || e.text, 60) || 'Ohne Titel'),
      e.link ? h('a', { href: e.link, target: '_blank', rel: 'noopener noreferrer', class: 'klein link-umbruch' }, kuerzen(e.link, 70)) : null,
      h('small', null, `${hatKoord(e) ? '📍 Ort erkannt · ' : ''}${e.lokal ? 'wird gesendet' : `${personName(e.user_id)}, ${new Date(e.erstellt).toLocaleDateString('de-CH')}`}`),
      h('div', { class: 'knopfreihe' },
        h('a', { class: 'knopf haupt', href: `#/ort-neu?eingang=${e.id}` }, 'Als Ort merken'),
        h('button', { class: 'knopf leise', onclick: async () => {
          if (await frage('Diesen Eintrag wegwerfen?', 'Wegwerfen', 'Behalten')) { aendern('eingang_erledigt', { id: e.id }); zeichnen(); }
        } }, 'Wegwerfen'))))) :
      h('p', { class: 'leer' }, 'Der Eingang ist leer.'),
    h('p', { class: 'klein' }, h('a', { href: '#/teilen' }, 'So richtest du das Teilen vom iPhone ein ›')));
}

const kuerzen = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + '…' : s || '');

// ---------- Mehr ----------

function ansichtMehr() {
  const link = (href, ic, txt, info) => h('li', null, h('a', { class: 'zeile', href }, h('span', { class: 'zeile-icon' }, ic), h('span', { class: 'zeile-text' }, h('strong', null, txt), info ? h('small', null, info) : null)));
  seite('Mehr', { tab: 'mehr' },
    h('p', { class: 'gross-text' }, `Hallo ${S.ich.name}!`),
    h('ul', { class: 'liste' },
      link('#/tagebuch', '📖', 'Tagebuch', 'Erlebtes festhalten, mit Fotos'),
      link('#/ausgaben', '💶', 'Ausgaben', 'Diesel, Maut, Stellplatz'),
      link('#/checklisten', '☑️', 'Checklisten', 'Losfahren, Grenze, Wartung, Packliste'),
      link('#/laender', '🌍', 'Länderinfos', 'Maut, Vignetten, Umweltzonen, Tempo'),
      link('#/statistik', '📊', 'Reise in Zahlen'),
      link('#/geraete', '🔑', 'Meine Geräte', 'iPad oder Windows-PC hinzufügen'),
      link('#/teilen', '📤', 'Teilen vom iPhone einrichten', 'Links direkt aus Safari, Google Maps oder Instagram schicken'),
      link('#/kalender', '📅', 'Treffen im iPhone-Kalender', 'Alle Treffen automatisch im Kalender'),
      h('li', null, h('a', { class: 'zeile', href: `${API}?a=export&format=json`, download: true }, h('span', { class: 'zeile-icon' }, '💾'), h('span', { class: 'zeile-text' }, h('strong', null, 'Sicherung herunterladen'), h('small', null, 'Alle Daten als Datei')))),
      h('li', null, h('a', { class: 'zeile', href: `${API}?a=export&format=gpx`, download: true }, h('span', { class: 'zeile-icon' }, '🗺️'), h('span', { class: 'zeile-text' }, h('strong', null, 'Orte für Navi exportieren'), h('small', null, 'GPX-Datei für Navigations-Apps')))),
      aktiv(S.gaeste).length ? link('#/gaestebuch', '🎉', 'Gästebuch vom Fest', `${aktiv(S.gaeste).length} Einträge`) : null,
      link('#/papierkorb', '🗑️', 'Papierkorb', 'Gelöschtes zurückholen'),
      S.ich.rolle === 'admin' ? link('#/fest', '🔳', 'QR-Code fürs Fest', 'Gäste schenken Reisetipps ohne Anmeldung') : null,
      S.ich.rolle === 'admin' ? link('#/test-uebergabe', '🧪', 'Test und Übergabe', 'Beispieldaten, vor der Übergabe zurücksetzen') : null,
      S.ich.rolle === 'admin' ? link('#/zugaenge', '🔑', 'Zugänge verwalten', 'Einladungen und Schlüssel') : null,
      link('#/hilfe', '❓', 'Hilfe')),
    h('button', { class: 'knopf gross leise', onclick: async () => {
      if (warteschlange.length && !(await frage(`Es warten noch ${warteschlange.length} Änderungen ohne Internet. Wenn du dich jetzt abmeldest, gehen sie verloren.`, 'Trotzdem abmelden', 'Nicht abmelden', true))) return;
      if (!warteschlange.length && !(await frage('Wirklich abmelden? Danach meldest du dich wieder mit Face ID an.', 'Abmelden', 'Angemeldet bleiben'))) return;
      try { await api('abmelden'); } catch { /* egal */ }
      warteschlange = []; sichern('warteschlange', []);
      zeigeAnmeldung();
    } }, 'Abmelden'),
    h('p', { class: 'klein mitte' }, `Version ${S.version || ''}`));
}

function kopierKnopf(text, label = 'Kopieren') {
  const b = h('button', { class: 'knopf', type: 'button', onclick: async () => {
    try { await navigator.clipboard.writeText(text); b.textContent = '✓ Kopiert'; setTimeout(() => { b.textContent = label; }, 2000); } catch { hinweis('Kopieren nicht möglich. Bitte von Hand markieren.', 'fehler'); }
  } }, label);
  return b;
}

const basisUrl = () => location.origin + location.pathname.replace(/[^/]*$/, '');

function ansichtTeilenEinrichten() {
  const ziel = h('div');
  const url = `${basisUrl()}api.php?a=eingang_neu`;
  const zeigeSchluessel = (s) => ziel.replaceChildren(
    h('div', { class: 'hinweisbox wichtig' },
      h('p', null, h('strong', null, 'Dein persönlicher Teilen-Schlüssel'), ' (nur jetzt sichtbar):'),
      h('code', { class: 'code', id: 'teilen-schluessel' }, `Bearer ${s}`), kopierKnopf(`Bearer ${s}`)));
  seite('Teilen vom iPhone', { zurueck: '#/mehr', tab: 'mehr' },
    h('p', null, 'Am iPhone können Web-Apps nicht direkt im Teilen-Menü erscheinen. Darum braucht es einmalig einen kleinen Kurzbefehl. Danach siehst du überall beim Teilen «In Reiseplaner merken».'),
    h('p', { class: 'hinweisbox' }, 'Tipp: Am besten richtet das der Helfer einmal zusammen mit dir ein. Es dauert etwa fünf Minuten.'),
    h('h2', null, '1. Schlüssel erstellen'),
    h('button', { class: 'knopf gross haupt', onclick: async () => {
      try { const r = await api('schluessel_erstellen', { art: 'teilen' }); zeigeSchluessel(r.schluessel); } catch (e) { hinweis(e.message, 'fehler'); }
    } }, 'Neuen Teilen-Schlüssel erstellen'),
    h('p', { class: 'klein' }, 'Ein neuer Schlüssel macht den alten ungültig. Den Kurzbefehl musst du dann anpassen.'),
    ziel,
    h('h2', null, '2. Kurzbefehl bauen'),
    h('ol', { class: 'anleitung' },
      h('li', null, 'App «Kurzbefehle» öffnen, oben rechts auf «+» tippen.'),
      h('li', null, 'Oben den Namen «In Reiseplaner merken» eingeben.'),
      h('li', null, 'Auf «i» (Details) tippen und «Im Share-Sheet anzeigen» einschalten. Bei «Empfängt» URLs, Text und Safari-Webseiten auswählen.'),
      h('li', null, 'Aktion «Inhalte von URL abrufen» hinzufügen. Als URL diese Adresse einsetzen:', h('code', { class: 'code' }, url), kopierKnopf(url)),
      h('li', null, 'Bei dieser Aktion «Mehr anzeigen» tippen: Methode «POST». Unter «Header» einen Eintrag hinzufügen: Schlüssel «Authorization», Text = der Teilen-Schlüssel von oben (beginnt mit «Bearer»).'),
      h('li', null, 'Bei «Hauptteil anfordern» «JSON» wählen, ein Feld «text» anlegen und als Wert die Variable «Kurzbefehleingabe» einsetzen.'),
      h('li', null, 'Zweite Aktion «Mitteilung anzeigen» hinzufügen und dort «Inhalte von URL» einsetzen. So siehst du, dass es geklappt hat.'),
      h('li', null, 'Fertig. Testen: In Safari oder Google Maps auf «Teilen» tippen, dann «In Reiseplaner merken».')),
    h('h2', null, 'Ohne Kurzbefehl'),
    h('p', null, 'Link kopieren, Reiseplaner öffnen, im Eingang auf «Kopierten Link einfügen» tippen.'));
}

function ansichtKalender() {
  const ziel = h('div');
  seite('Treffen im Kalender', { zurueck: '#/mehr', tab: 'mehr' },
    h('p', null, 'Mit einem Kalender-Abo erscheinen alle Treffen automatisch im iPhone-Kalender und bleiben aktuell. Vorschläge sind mit «(Vorschlag)» markiert.'),
    h('button', { class: 'knopf gross haupt', onclick: async () => {
      try {
        const r = await api('schluessel_erstellen', { art: 'kalender' });
        const https = `${basisUrl()}api.php?a=kalender&t=${r.schluessel}`;
        const webcal = https.replace(/^https?:/, 'webcal:');
        ziel.replaceChildren(h('a', { class: 'knopf gross', href: webcal }, '📅 Kalender abonnieren'),
          h('p', { class: 'klein' }, 'Falls der Knopf nicht geht: Einstellungen › Kalender › Accounts › Account hinzufügen › Andere › Kalenderabo hinzufügen, und diese Adresse einsetzen:'),
          h('code', { class: 'code' }, https), kopierKnopf(https));
      } catch (e) { hinweis(e.message, 'fehler'); }
    } }, 'Kalender-Adresse erstellen'),
    h('p', { class: 'klein' }, 'Eine neue Adresse macht die alte ungültig.'),
    ziel);
}

function ansichtPapierkorb() {
  const eintraege = [
    ...S.orte.filter((x) => x.geloescht).map((x) => ['ort', x, '📍']),
    ...S.touren.filter((x) => x.geloescht).map((x) => ['tour', x, '🗺️']),
    ...S.treffen.filter((x) => x.geloescht).map((x) => ['treffen', x, '💞']),
    ...S.fenster.filter((x) => x.geloescht).map((x) => ['fenster', x, '🗓️']),
    ...(S.ausgaben || []).filter((x) => x.geloescht).map((x) => ['ausgabe', { ...x, titel: `Ausgabe ${betragText(x.betrag, x.waehrung)}` }, '💶']),
    ...(S.checklisten || []).filter((x) => x.geloescht).map((x) => ['checkliste', x, '☑️']),
    ...(S.tagebuch || []).filter((x) => x.geloescht).map((x) => ['tagebuch', { ...x, titel: x.titel || `Tagebuch ${datumText(x.datum)}` }, '📖']),
    ...(S.gaeste || []).filter((x) => x.geloescht).map((x) => ['gast', { ...x, titel: `Gästebuch: ${x.name}` }, '🎉']),
  ].sort((a, b) => (b[1].geloescht || '').localeCompare(a[1].geloescht || ''));
  seite('Papierkorb', { zurueck: '#/mehr', tab: 'mehr' },
    eintraege.length ? h('ul', { class: 'liste' }, eintraege.map(([art, x, ic]) => h('li', { class: 'zeile' },
      h('span', { class: 'zeile-icon' }, ic), h('span', { class: 'zeile-text' }, h('strong', null, x.titel), h('small', null, `gelöscht am ${new Date(x.geloescht).toLocaleDateString('de-CH')}`)),
      h('button', { class: 'knopf klein', onclick: () => { aendern('wiederherstellen', { art, id: x.id }); hinweis(`«${x.titel}» ist zurück.`); zeichnen(); } }, 'Zurückholen')))) :
      h('p', { class: 'leer' }, 'Der Papierkorb ist leer.'));
}

async function ansichtZugaenge(neu = null) {
  seite('Zugänge', { zurueck: '#/mehr', tab: 'mehr' }, h('p', null, 'Wird geladen …'));
  let liste;
  try { liste = (await api('zugaenge')).zugaenge; } catch (e) { return seite('Zugänge', { zurueck: '#/mehr', tab: 'mehr' }, h('p', { class: 'meldung' }, e.message)); }
  const ausgabe = h('div', { id: 'einladung-ausgabe' });
  const zeigeLink = (name, token) => {
    const url = `${basisUrl()}#einladung=${token}`;
    const text = `Hallo ${name}, hier ist dein Zugang zum Reiseplaner. Öffne den Link auf deinem iPhone in Safari: ${url}`;
    ausgabe.replaceChildren(h('div', { class: 'hinweisbox wichtig' },
      h('p', null, h('strong', null, `Einladung für ${name}`), ' (14 Tage gültig, einmal benutzbar):'),
      h('code', { class: 'code', id: 'einladung-link' }, url),
      h('div', { class: 'knopfreihe' }, kopierKnopf(url, 'Link kopieren'),
        h('a', { class: 'knopf', href: `https://wa.me/?text=${encodeURIComponent(text)}`, target: '_blank', rel: 'noopener' }, 'Per WhatsApp'),
        h('a', { class: 'knopf', href: `sms:&body=${encodeURIComponent(text)}` }, 'Per SMS'))));
    ausgabe.scrollIntoView({ behavior: 'smooth' });
  };
  const rollen = { reisender: 'Reisender', partnerin: 'Partnerin', admin: 'Verwalter' };
  seite('Zugänge', { zurueck: '#/mehr', tab: 'mehr' },
    h('ul', { class: 'liste' }, liste.map((u) => h('li', { class: 'zugang' },
      h('strong', null, `${u.name} (${rollen[u.rolle] || u.rolle})`),
      h('small', null, u.schluessel.length ? `${u.schluessel.length} Schlüssel` : 'Noch kein Schlüssel eingerichtet'),
      u.schluessel.map((c) => h('div', { class: 'schluessel' }, h('span', { class: 'klein' }, `Schlüssel vom ${new Date(c.erstellt).toLocaleDateString('de-CH')}${c.zuletzt ? ', zuletzt ' + new Date(c.zuletzt).toLocaleDateString('de-CH') : ''}`),
        h('button', { class: 'knopf klein rot-text', onclick: async () => {
          if (!(await frage(`Diesen Schlüssel von ${u.name} sperren? Zum Beispiel, wenn das iPhone verloren ist. ${u.name} braucht danach eine neue Einladung.`, 'Sperren', 'Abbrechen', true))) return;
          try { await api('schluessel_entfernen', { id: c.voll }); hinweis('Gesperrt.'); ansichtZugaenge(); } catch (e) { hinweis(e.message, 'fehler'); }
        } }, 'Sperren'))),
      u.aktiv ? h('div', { class: 'knopfreihe' },
        h('button', { class: 'knopf', onclick: async () => { try { zeigeLink(u.name, (await api('einladung_neu', { user_id: u.id })).einladung); } catch (e) { hinweis(e.message, 'fehler'); } } }, 'Neuen Einladungslink'),
        h('button', { class: 'knopf', onclick: async () => {
          const name = await eingabeFrage(`Neuer Name für ${u.name}:`, u.name);
          if (!name) return;
          try { await api('zugang_aendern', { id: u.id, name }); hinweis('Umbenannt.'); ansichtZugaenge(); } catch (e) { hinweis(e.message, 'fehler'); }
        } }, 'Umbenennen'),
        u.id !== S.ich.id ? h('button', { class: 'knopf rot-text', onclick: async () => {
          if (!(await frage(`Zugang von ${u.name} abschalten? ${u.name} wird sofort abgemeldet, auch Kurzbefehl und Kalender hören auf. Die Einträge bleiben erhalten.`, 'Abschalten', 'Abbrechen', true))) return;
          try { await api('zugang_aendern', { id: u.id, aktiv: false }); hinweis('Abgeschaltet.'); ansichtZugaenge(); } catch (e) { hinweis(e.message, 'fehler'); }
        } }, 'Abschalten') : null) :
        h('div', { class: 'knopfreihe' }, h('span', { class: 'klein' }, 'Abgeschaltet'),
          h('button', { class: 'knopf', onclick: async () => { try { await api('zugang_aendern', { id: u.id, aktiv: true }); hinweis('Wieder eingeschaltet. Bei Bedarf neuen Einladungslink schicken.'); ansichtZugaenge(); } catch (e) { hinweis(e.message, 'fehler'); } } }, 'Wieder einschalten'))))),
    h('h2', null, 'Neuer Zugang'),
    h('label', { for: 'z-name' }, 'Name'), h('input', { id: 'z-name', type: 'text' }),
    h('label', { for: 'z-rolle' }, 'Rolle'),
    h('select', { id: 'z-rolle' }, Object.entries(rollen).map(([k, v]) => h('option', { value: k }, v))),
    h('button', { class: 'knopf gross haupt', onclick: async () => {
      const name = $('#z-name').value.trim();
      if (!name) return hinweis('Bitte einen Namen eingeben.', 'fehler');
      try {
        const r = await api('zugang_neu', { name, rolle: $('#z-rolle').value });
        await ansichtZugaenge({ name, token: r.einladung });
      } catch (e) { hinweis(e.message, 'fehler'); }
    } }, 'Zugang erstellen'),
    ausgabe);
  if (neu) zeigeLink(neu.name, neu.token);
}

// ---------- Gästebuch und Fest ----------

function ansichtGaestebuch() {
  const eintraege = aktiv(S.gaeste);
  seite('Gästebuch vom Fest', { zurueck: '#/orte', tab: 'orte' },
    h('p', null, 'Tipps und Wünsche, die Gäste am Fest hinterlassen haben. Die Orte findest du auch in deiner Ortsliste.'),
    eintraege.length ? h('ul', { class: 'liste' }, eintraege.map((g) => {
      const o = g.ort_id ? ortVon(g.ort_id) : null;
      return h('li', { class: 'gast-eintrag' },
        h('div', { class: 'gast-kopf' }, h('strong', null, g.name), h('small', null, new Date(g.erstellt).toLocaleDateString('de-CH'))),
        g.nachricht ? h('p', { class: 'gast-text' }, g.nachricht) : null,
        g.foto_id ? h('img', { class: 'gast-foto', src: fotoUrl(g.foto_id), alt: `Foto von ${g.name}`, loading: 'lazy', onclick: () => grossesBild(fotoUrl(g.foto_id)) }) : null,
        o && !o.geloescht ? h('a', { class: 'knopf', href: `#/ort/${o.id}` }, `${(KATEGORIEN[o.kategorie] || KATEGORIEN.sonstiges)[0]} ${o.titel} ›`) : null,
        h('button', { class: 'knopf klein leise rot-text', onclick: () => loeschen('gast', g.id, `Eintrag von ${g.name}`) }, 'Löschen'));
    })) : h('p', { class: 'leer' }, 'Noch keine Einträge.'));
}

function qrLaden() {
  if (window.qrcode) return Promise.resolve();
  return new Promise((res, rej) => { const sc = h('script', { src: 'vendor/qrcode/qrcode.js' }); sc.onload = res; sc.onerror = rej; document.head.appendChild(sc); });
}

async function qrBild(text, zelle = 8) {
  await qrLaden();
  const q = window.qrcode(0, 'M');
  q.addData(text);
  q.make();
  return q.createDataURL(zelle, 2);
}

/** Legt eine Kopie der Karte direkt in den Body, damit beim Drucken nur sie erscheint (A5, eine Seite). */
function druckVorbereiten() {
  document.getElementById('druck')?.remove();
  const k = $('#druckkarte').cloneNode(true);
  k.id = 'druck';
  document.body.appendChild(k);
  window.addEventListener('afterprint', () => k.remove(), { once: true });
}
window.druckVorbereiten = druckVorbereiten;

async function ansichtFest() {
  seite('QR-Code fürs Fest', { zurueck: '#/mehr', tab: 'mehr' }, h('p', null, 'Wird geladen …'));
  let st;
  try { st = await api('fest_status'); } catch (e) { return seite('QR-Code fürs Fest', { zurueck: '#/mehr', tab: 'mehr' }, h('p', { class: 'meldung' }, e.message)); }
  const reisender = S.personen.find((p) => p.rolle === 'reisender')?.name || 'Er';
  const titel = h('input', { id: 'fest-titel', type: 'text', value: st.titel || `${reisender} wird 60!` });
  const text = h('textarea', { id: 'fest-text', rows: 3 }, st.text || `Gemeinsam mit dem Büssli unterwegs: Welcher Ort darf auf den nächsten Touren nicht fehlen? Dein Tipp kommt direkt in die Reise-App.`);
  const bis = h('input', { id: 'fest-bis', type: 'date', value: st.bis || tagPlus(heute(), 21) });
  const speichern = async (neu) => {
    try { await api('fest_einrichten', { titel: titel.value, text: text.value, bis: bis.value, neu }); hinweis(neu ? 'Neuer Code erstellt. Alte Ausdrucke gelten nicht mehr.' : 'Gespeichert.'); ansichtFest(); } catch (e) { hinweis(e.message, 'fehler'); }
  };
  const teile = [
    h('p', null, 'Gäste scannen den Code mit der Handykamera und schenken einen Reisetipp, ein paar Worte und auf Wunsch ein Foto. Ohne Anmeldung, nur bis zum Ablaufdatum.'),
    h('label', { for: 'fest-titel' }, 'Titel'), titel,
    h('label', { for: 'fest-text' }, 'Text für die Gäste'), text,
    h('label', { for: 'fest-bis' }, 'Gültig bis und mit'), bis,
    h('button', { class: 'knopf gross haupt', onclick: () => speichern(false) }, st.token ? 'Änderungen speichern' : 'QR-Code erstellen'),
  ];
  if (st.token) {
    const url = `${basisUrl()}fest.html?k=${st.token}`;
    const bild = await qrBild(url, 10);
    teile.push(
      h('div', { class: 'druckkarte', id: 'druckkarte' },
        h('div', { class: 'druck-logo' }, '🎉🚐'),
        h('h2', null, st.titel),
        h('p', null, st.text || ''),
        h('img', { class: 'qr', src: bild, alt: 'QR-Code zur Gästeseite', id: 'fest-qr' }),
        h('p', { class: 'druck-hinweis' }, 'Handykamera auf den Code halten und Tipp schenken')),
      h('div', { class: 'knopfspalte' },
        h('button', { class: 'knopf gross haupt', onclick: () => { druckVorbereiten(); window.print(); } }, '🖨️ Karte drucken'),
        h('a', { class: 'knopf gross', href: url, target: '_blank', rel: 'noopener' }, 'Gästeseite ansehen'),
        h('a', { class: 'knopf gross', href: bild, download: 'fest-qr-code.gif' }, 'QR-Code als Bild speichern')),
      h('code', { class: 'code' }, url), kopierKnopf(url, 'Link kopieren'),
      h('button', { class: 'knopf gross leise', onclick: async () => { if (await frage('Neuen Code erstellen? Bereits gedruckte Karten funktionieren dann nicht mehr.', 'Neuen Code', 'Abbrechen', true)) speichern(true); } }, 'Neuen Code erstellen'),
      h('button', { class: 'knopf gross leise rot-text', onclick: async () => {
        if (!(await frage('Gästeseite sofort schliessen? Die Einträge bleiben erhalten.', 'Schliessen', 'Offen lassen', true))) return;
        try { await api('fest_beenden'); hinweis('Gästeseite geschlossen.'); ansichtFest(); } catch (e) { hinweis(e.message, 'fehler'); }
      } }, 'Gästeseite schliessen'));
  }
  seite('QR-Code fürs Fest', { zurueck: '#/mehr', tab: 'mehr' }, ...teile);
}

function ansichtHilfe() {
  const e = S.einstellungen || {};
  seite('Hilfe', { zurueck: '#/mehr', tab: 'mehr' },
    h('h2', null, 'Das Wichtigste'),
    h('ul', { class: 'anleitung' },
      h('li', null, 'Etwas Schönes entdeckt? Unten «Orte», dann «Ort merken».'),
      h('li', null, 'Link gesehen? Teilen, dann «In Reiseplaner merken». Er landet im Eingang.'),
      h('li', null, 'Tour planen: «Touren», Orte hinzufügen und Ankunftstage eintragen.'),
      h('li', null, 'Treffen: Die Partnerin trägt ihre freien Tage ein. Dann schlägt einer ein Treffen vor, die andere bestätigt.'),
      h('li', null, 'Ohne Internet geht alles weiter. Die Änderungen werden später automatisch gesendet.'),
      h('li', null, 'Aus Versehen gelöscht? «Mehr», dann «Papierkorb».')),
    h('h2', null, 'Wenn etwas nicht geht'),
    h('p', null, `Melde dich bei ${e.helfer || 'deinem Helfer'}${e.helfer_telefon ? ': ' + e.helfer_telefon : '.'}`),
    e.helfer_telefon ? h('a', { class: 'knopf gross', href: `tel:${e.helfer_telefon.replace(/\s/g, '')}` }, '📞 Anrufen') : null);
}

function ansichtWillkommen() {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const installiert = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  seite('Willkommen!', { tab: 'orte' },
    h('p', { class: 'gross-text' }, 'Dein iPhone ist eingerichtet. Ab jetzt meldest du dich mit Face ID an.'),
    !installiert ? h('div', { class: 'hinweisbox wichtig' },
      h('strong', null, 'Noch ein Schritt: App auf den Home-Bildschirm legen'),
      h('ol', { class: 'anleitung' },
        h('li', null, ios ? 'Unten in Safari auf das Teilen-Symbol tippen (Viereck mit Pfeil nach oben).' : 'Im Browser-Menü «Zum Startbildschirm hinzufügen» wählen.'),
        h('li', null, 'Etwas nach unten wischen und «Zum Home-Bildschirm» wählen.'),
        h('li', null, 'Oben rechts «Hinzufügen» tippen.'),
        h('li', null, 'Die App ab jetzt immer über das neue Symbol öffnen und dort einmal mit Face ID anmelden.'))) : null,
    h('a', { class: 'knopf gross haupt', href: '#/heute' }, 'Los geht’s'));
}

// ---------- Wetter (Open-Meteo, ohne Schlüssel) ----------

const WETTER = { 0: ['☀️', 'Sonnig'], 1: ['🌤️', 'Meist sonnig'], 2: ['⛅', 'Teils bewölkt'], 3: ['☁️', 'Bewölkt'], 45: ['🌫️', 'Nebel'], 48: ['🌫️', 'Nebel'],
  51: ['🌦️', 'Niesel'], 53: ['🌦️', 'Niesel'], 55: ['🌦️', 'Niesel'], 56: ['🌧️', 'Eisiger Niesel'], 57: ['🌧️', 'Eisiger Niesel'],
  61: ['🌧️', 'Leichter Regen'], 63: ['🌧️', 'Regen'], 65: ['🌧️', 'Starker Regen'], 66: ['🌧️', 'Eisregen'], 67: ['🌧️', 'Eisregen'],
  71: ['🌨️', 'Leichter Schnee'], 73: ['🌨️', 'Schnee'], 75: ['❄️', 'Starker Schnee'], 77: ['🌨️', 'Schneegriesel'],
  80: ['🌦️', 'Schauer'], 81: ['🌧️', 'Schauer'], 82: ['⛈️', 'Heftige Schauer'], 85: ['🌨️', 'Schneeschauer'], 86: ['🌨️', 'Schneeschauer'],
  95: ['⛈️', 'Gewitter'], 96: ['⛈️', 'Gewitter mit Hagel'], 99: ['⛈️', 'Gewitter mit Hagel'] };
const wetterCache = new Map();

async function wetterHolen(lat, lng) {
  const key = `${(+lat).toFixed(2)},${(+lng).toFixed(2)}`;
  const alt = wetterCache.get(key);
  if (alt && Date.now() - alt.zeit < 3600000) return alt.daten;
  const u = `https://api.open-meteo.com/v1/forecast?latitude=${(+lat).toFixed(4)}&longitude=${(+lng).toFixed(4)}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=auto&forecast_days=16`;
  const r = await fetch(u);
  if (!r.ok) throw new Error('Wetter nicht verfügbar');
  const j = await r.json();
  const d = j.daily || {};
  const daten = (d.time || []).map((t, i) => ({ datum: t, code: d.weather_code?.[i], max: d.temperature_2m_max?.[i], min: d.temperature_2m_min?.[i], regen: d.precipitation_sum?.[i] }));
  wetterCache.set(key, { zeit: Date.now(), daten });
  return daten;
}

/** Wetterkarte: die nächsten Tage, oder ab einem bestimmten Datum (z. B. Treffen). */
function wetterKarte(ort, abDatum = null, tage = 5) {
  if (!hatKoord(ort)) return null;
  const box = h('div', { class: 'wetter', 'aria-live': 'polite' }, h('p', { class: 'klein' }, 'Wetter wird geladen …'));
  wetterHolen(ort.lat, ort.lng).then((alle) => {
    const ab = abDatum || heute();
    const zeigen = alle.filter((t) => t.datum >= ab).slice(0, tage);
    if (!zeigen.length) { box.replaceChildren(h('p', { class: 'klein' }, abDatum ? 'Für dieses Datum gibt es noch keine Vorhersage (höchstens 16 Tage im Voraus).' : 'Keine Vorhersage verfügbar.')); return; }
    box.replaceChildren(h('h2', null, abDatum ? 'Wetter an diesen Tagen' : 'Wetter'),
      h('div', { class: 'wetter-tage' }, zeigen.map((t) => {
        const [ic, txt] = WETTER[t.code] || ['🌡️', ''];
        return h('div', { class: 'wetter-tag', title: txt },
          h('small', null, new Date(t.datum + 'T12:00:00').toLocaleDateString('de-CH', { weekday: 'short', day: 'numeric' })),
          h('span', { class: 'wetter-icon', 'aria-label': txt }, ic),
          h('strong', null, `${Math.round(t.max)}°`), h('small', null, `${Math.round(t.min)}°`),
          t.regen >= 1 ? h('small', { class: 'regen' }, `${Math.round(t.regen)} mm`) : null);
      })),
      h('p', { class: 'klein' }, 'Quelle: Open-Meteo'));
  }).catch(() => box.replaceChildren(h('p', { class: 'klein' }, 'Wetter gibt es nur mit Internet.')));
  return box;
}

// ---------- Stellplätze, Wasser und Entsorgung in der Nähe (OpenStreetMap) ----------

const OSM_ARTEN = {
  caravan_site: ['🚐', 'Stellplatz', 'stellplatz'], camp_site: ['🏕️', 'Camping', 'stellplatz'],
  sanitary_dump_station: ['🚽', 'Entsorgung', 'service'], drinking_water: ['🚰', 'Trinkwasser', 'service'], water_point: ['🚰', 'Wasser', 'service'],
};

async function stellplaetzeSuchen(ort, ziel, knopf) {
  knopf.disabled = true; knopf.textContent = 'Suche in OpenStreetMap …';
  const umkreis = 15000;
  const q = `[out:json][timeout:20];(nwr["tourism"~"^(caravan_site|camp_site)$"](around:${umkreis},${ort.lat},${ort.lng});nwr["amenity"~"^(sanitary_dump_station|drinking_water|water_point)$"](around:${umkreis},${ort.lat},${ort.lng}););out center 60;`;
  try {
    // Der öffentliche Overpass-Dienst ist manchmal überlastet: einmal kurz warten und nochmals versuchen
    let r = null;
    for (let versuch = 0; versuch < 2; versuch++) {
      if (versuch) await new Promise((ok) => setTimeout(ok, 2500));
      try { r = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: new URLSearchParams({ data: q }) }); } catch { r = null; }
      if (r && r.ok) break;
    }
    if (!r || !r.ok) throw new Error();
    const j = await r.json();
    const treffer = (j.elements || []).map((e) => {
      const lat = e.lat ?? e.center?.lat, lng = e.lon ?? e.center?.lon;
      const art = e.tags?.tourism || e.tags?.amenity;
      if (lat === undefined || !OSM_ARTEN[art]) return null;
      return { lat, lng, art, name: e.tags?.name || OSM_ARTEN[art][1], km: Math.round(distanz(ort, { lat, lng }) * 10) / 10 };
    }).filter(Boolean).sort((a, b) => a.km - b.km).slice(0, 25);
    ziel.replaceChildren(
      h('h2', null, 'In der Nähe (bis 15 km)'),
      treffer.length ? h('ul', { class: 'liste kompakt' }, treffer.map((t) => h('li', { class: 'osm-zeile' },
        h('span', { class: 'zeile-icon', 'aria-hidden': 'true' }, OSM_ARTEN[t.art][0]),
        h('span', { class: 'zeile-text' }, h('strong', null, t.name), h('small', null, `${OSM_ARTEN[t.art][1]} · ${t.km} km Luftlinie`)),
        h('a', { class: 'knopf klein', href: `https://maps.apple.com/?daddr=${t.lat},${t.lng}&dirflg=d`, target: '_blank', rel: 'noopener' }, '🧭'),
        h('button', { class: 'knopf klein', 'aria-label': `${t.name} merken`, onclick: (ev) => {
          aendern('speichern', { art: 'ort', daten: { id: neueId(), titel: t.name, lat: t.lat, lng: t.lng, kategorie: OSM_ARTEN[t.art][2], status: 'idee', notiz: `${OSM_ARTEN[t.art][1]} in der Nähe von ${ort.titel}`, link: '', quelle: 'OpenStreetMap' } });
          ev.target.textContent = '✓'; ev.target.disabled = true; hinweis(`«${t.name}» gemerkt.`);
        } }, '＋')))) :
        h('p', { class: 'klein' }, 'Nichts gefunden. OpenStreetMap kennt nicht alle Plätze, Park4Night weiss oft mehr.'),
      h('p', { class: 'klein' }, 'Daten © OpenStreetMap-Mitwirkende. Angaben ohne Gewähr.'));
  } catch {
    ziel.replaceChildren(h('p', { class: 'klein' }, 'Die Suche hat nicht geklappt (kein Internet oder Dienst überlastet). Später nochmals versuchen.'));
  } finally {
    knopf.disabled = false; knopf.textContent = '🚐 Stellplätze und Entsorgung in der Nähe';
  }
}

function naeheKnopf(ort) {
  if (!hatKoord(ort)) return null;
  const ziel = h('div', { class: 'osm-ergebnis' });
  const knopf = h('button', { class: 'knopf gross', onclick: () => stellplaetzeSuchen(ort, ziel, knopf) }, '🚐 Stellplätze und Entsorgung in der Nähe');
  return h('div', null, knopf, ziel);
}

// ---------- Ausgaben ----------

const AUSGABEN_KAT = {
  diesel: ['⛽', 'Diesel'], maut: ['🛣️', 'Maut / Vignette'], stellplatz: ['🏕️', 'Stellplatz / Camping'], essen: ['🍽️', 'Essen auswärts'],
  einkauf: ['🛒', 'Einkauf'], faehre: ['⛴️', 'Fähre'], service: ['🔧', 'Werkstatt / Service'], sonstiges: ['💶', 'Sonstiges'],
};
const WAEHRUNGEN = ['EUR', 'CHF', 'GBP', 'NOK', 'SEK', 'DKK', 'CZK', 'HUF', 'PLN'];
const betragText = (b, w) => `${Number(b).toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${w}`;

function summenProWaehrung(liste) {
  const s = {};
  for (const a of liste) s[a.waehrung] = (s[a.waehrung] || 0) + Number(a.betrag);
  return Object.entries(s).map(([w, b]) => betragText(b, w)).join(' + ') || '0.00';
}

let ausgabenMonat = laden('ausgabenmonat', '');

function ansichtAusgaben() {
  const alle = aktiv(S.ausgaben);
  const monate = [...new Set(alle.map((a) => a.datum.slice(0, 7)))].sort().reverse();
  if (ausgabenMonat && !monate.includes(ausgabenMonat)) ausgabenMonat = '';
  const gefiltert = alle.filter((a) => !ausgabenMonat || a.datum.startsWith(ausgabenMonat));
  const proKat = Object.keys(AUSGABEN_KAT).map((k) => [k, gefiltert.filter((a) => a.kategorie === k)]).filter(([, l]) => l.length);
  const monatName = (m) => new Date(m + '-15T12:00:00').toLocaleDateString('de-CH', { month: 'long', year: 'numeric' });
  seite('Ausgaben', { zurueck: '#/mehr', tab: 'mehr' },
    h('a', { class: 'knopf gross haupt', href: '#/ausgabe-neu' }, '＋ Ausgabe erfassen'),
    alle.length ? h('select', { 'aria-label': 'Zeitraum', onchange: (e) => { ausgabenMonat = e.target.value; sichern('ausgabenmonat', ausgabenMonat); zeichnen(); } },
      h('option', { value: '' }, 'Alle Monate'), monate.map((m) => h('option', { value: m, selected: m === ausgabenMonat }, monatName(m)))) : null,
    alle.length ? h('div', { class: 'hinweisbox' },
      h('p', { class: 'gross-text' }, h('strong', null, `Total: ${summenProWaehrung(gefiltert)}`)),
      proKat.map(([k, l]) => h('p', { class: 'klein' }, `${AUSGABEN_KAT[k][0]} ${AUSGABEN_KAT[k][1]}: ${summenProWaehrung(l)}`))) : null,
    gefiltert.length ? h('ul', { class: 'liste' }, gefiltert.map((a) => h('li', null, h('a', { class: 'zeile', href: `#/ausgabe/${a.id}` },
      h('span', { class: 'zeile-icon', 'aria-hidden': 'true' }, (AUSGABEN_KAT[a.kategorie] || AUSGABEN_KAT.sonstiges)[0]),
      h('span', { class: 'zeile-text' }, h('strong', null, betragText(a.betrag, a.waehrung)),
        h('small', null, `${datumText(a.datum)} · ${(AUSGABEN_KAT[a.kategorie] || AUSGABEN_KAT.sonstiges)[1]}${a.notiz ? ' · ' + a.notiz : ''}`)))))) :
      h('p', { class: 'leer' }, 'Noch keine Ausgaben erfasst. Diesel, Maut, Stellplatz: tippe oben auf den Knopf.'),
    h('p', { class: 'klein' }, 'Die Beträge werden pro Währung zusammengezählt, ohne Umrechnung.'));
}

function formularAusgabe(id) {
  const alt = id ? S.ausgaben.find((a) => a.id === id) : null;
  const d = alt ? { ...alt } : { id: neueId(), datum: heute(), betrag: '', waehrung: laden('waehrung', 'EUR'), kategorie: 'diesel', notiz: '' };
  const meldung = h('p', { class: 'meldung', role: 'alert' });
  const kacheln = h('div', { class: 'kacheln' }, Object.entries(AUSGABEN_KAT).map(([k, [ic, txt]]) => h('button', {
    type: 'button', class: d.kategorie === k ? 'kachel aktiv' : 'kachel', 'data-kat': k,
    onclick: () => { d.kategorie = k; kacheln.querySelectorAll('.kachel').forEach((b) => b.classList.toggle('aktiv', b.dataset.kat === k)); },
  }, h('span', { 'aria-hidden': 'true' }, ic), txt)));
  seite(alt ? 'Ausgabe ändern' : 'Ausgabe erfassen', { zurueck: '#/ausgaben', tab: 'mehr' },
    h('label', { for: 'a-betrag' }, 'Betrag'),
    h('div', { class: 'suchzeile' },
      h('input', { id: 'a-betrag', type: 'text', inputmode: 'decimal', value: alt ? String(alt.betrag) : '', placeholder: 'z. B. 64.50', class: 'betrag-eingabe' }),
      h('select', { id: 'a-waehrung', 'aria-label': 'Währung', class: 'waehrung' }, WAEHRUNGEN.map((w) => h('option', { value: w, selected: w === d.waehrung }, w)))),
    h('fieldset', null, h('legend', null, 'Wofür?'), kacheln),
    h('label', { for: 'a-datum' }, 'Datum'), h('input', { id: 'a-datum', type: 'date', value: d.datum }),
    h('label', { for: 'a-notiz' }, 'Notiz (freiwillig)'), h('input', { id: 'a-notiz', type: 'text', value: d.notiz || '', placeholder: 'z. B. Tankstelle Montélimar' }),
    meldung,
    h('button', { class: 'knopf gross haupt', id: 'a-speichern', onclick: () => {
      const roh = $('#a-betrag').value.trim().replace(/[’' ]/g, '').replace(',', '.');
      const betrag = Number(roh);
      if (!roh || !Number.isFinite(betrag) || betrag <= 0) { meldung.textContent = 'Bitte einen Betrag eingeben, z. B. 64.50'; return; }
      d.betrag = Math.round(betrag * 100) / 100; d.waehrung = $('#a-waehrung').value; d.datum = $('#a-datum').value || heute(); d.notiz = $('#a-notiz').value.trim();
      sichern('waehrung', d.waehrung);
      aendern('speichern', { art: 'ausgabe', daten: { id: d.id, datum: d.datum, betrag: d.betrag, waehrung: d.waehrung, kategorie: d.kategorie, notiz: d.notiz } });
      hinweis(`${betragText(d.betrag, d.waehrung)} gespeichert.`);
      location.hash = '#/ausgaben';
    } }, 'Speichern'),
    alt ? h('button', { class: 'knopf gross leise rot-text', onclick: () => loeschen('ausgabe', alt.id, betragText(alt.betrag, alt.waehrung), '#/ausgaben') }, 'Löschen') : null);
  if (!alt) setTimeout(() => $('#a-betrag')?.focus(), 50);
}

// ---------- Checklisten ----------

const CHECKLISTEN_VORLAGEN = [
  ['Losfahren vom Stellplatz', ['Aufstelldach eingefahren und verriegelt', 'Fenster und Dachluke zu', 'Kühlbox auf Fahrbetrieb oder aus', 'Schränke und Schubladen zu', 'Lose Sachen verstaut', 'Kocher und Gas zu', 'Landstromkabel ab und verstaut', 'Tisch, Stühle, Keile eingepackt', 'Rundgang ums Auto']],
  ['Vor dem Grenzübertritt', ['Vignette oder Maut für das Land (Länderinfos)', 'Umweltplakette nötig? (Crit\'Air, Deutschland)', 'Ausweise für alle dabei', 'Fahrzeugausweis und Versicherungsnachweis', 'Einfuhrregeln für Lebensmittel (ausserhalb EU)', 'Roaming und Daten-Abo prüfen']],
  ['Wartung unterwegs', ['Reifendruck', 'Ölstand', 'Kühlwasser', 'AdBlue', 'Scheibenwaschwasser', 'Gasvorrat', 'Frischwasser, Tank ab und zu desinfizieren', 'Zweitbatterie geladen', 'Licht und Blinker']],
  ['Packliste', ['Pass, Ausweis, Führerausweis', 'Fahrzeugausweis, Versicherungskarte, Schutzbrief', 'Krankenkassenkarte', 'Bankkarte und etwas Bargeld in Euro', 'Medikamente', 'Ladekabel und Powerbank', 'Warnwesten und Pannendreieck', 'Verbandskasten', 'Adapter für Wasser und Strom (CEE)', 'Taschenlampe', 'Werkzeug und Ersatzsicherungen', 'Abfallsäcke']],
];

function ansichtChecklisten() {
  const listen = aktiv(S.checklisten);
  const vorhanden = new Set(listen.map((l) => l.titel));
  const fehlende = CHECKLISTEN_VORLAGEN.filter(([t]) => !vorhanden.has(t));
  seite('Checklisten', { zurueck: '#/mehr', tab: 'mehr' },
    listen.length ? h('ul', { class: 'liste' }, listen.map((l) => {
      const fertig = l.punkte.filter((p) => p.erledigt).length;
      return h('li', null, h('a', { class: 'zeile', href: `#/checkliste/${l.id}` },
        h('span', { class: 'zeile-icon', 'aria-hidden': 'true' }, fertig && fertig === l.punkte.length ? '✅' : '☑️'),
        h('span', { class: 'zeile-text' }, h('strong', null, l.titel), h('small', null, `${fertig} von ${l.punkte.length} erledigt`))));
    })) : h('p', { class: 'leer' }, 'Noch keine Checklisten.'),
    fehlende.length ? h('button', { class: 'knopf gross haupt', onclick: () => {
      for (const [titel, punkte] of fehlende) aendern('speichern', { art: 'checkliste', daten: { id: neueId(), titel, punkte: punkte.map((text) => ({ text, erledigt: false })) } });
      hinweis(`${fehlende.length} Vorlagen hinzugefügt.`); zeichnen();
    } }, listen.length ? 'Fehlende Vorlagen hinzufügen' : 'Vorlagen fürs Büssli hinzufügen') : null,
    h('button', { class: 'knopf gross', onclick: () => {
      const id = neueId();
      aendern('speichern', { art: 'checkliste', daten: { id, titel: 'Neue Liste', punkte: [] } });
      location.hash = `#/checkliste/${id}`;
    } }, '＋ Eigene Liste'));
}

function ansichtCheckliste(id) {
  const l = S.checklisten.find((x) => x.id === id);
  if (!l || l.geloescht) return seite('Checkliste', { zurueck: '#/checklisten', tab: 'mehr' }, h('p', null, 'Diese Liste gibt es nicht mehr.'));
  const d = { id: l.id, titel: l.titel, punkte: l.punkte.map((p) => ({ ...p })) };
  const speichern = () => { aendern('speichern', { art: 'checkliste', daten: d }); setTimeout(() => { if (location.hash === `#/checkliste/${id}`) zeichnen(); }, 0); };
  const neu = h('input', { type: 'text', id: 'cl-neu', placeholder: 'Neuer Punkt', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); dazu(); } } });
  const dazu = () => { const t = neu.value.trim(); if (!t) return; d.punkte.push({ text: t, erledigt: false }); speichern(); };
  const fertig = d.punkte.filter((p) => p.erledigt).length;
  seite(d.titel, { zurueck: '#/checklisten', tab: 'mehr' },
    h('p', { class: 'klein' }, `${fertig} von ${d.punkte.length} erledigt`),
    h('ul', { class: 'liste checkliste' }, d.punkte.map((p, i) => h('li', { class: p.erledigt ? 'punkt-zeile erledigt' : 'punkt-zeile' },
      h('label', { class: 'haken' },
        h('input', { type: 'checkbox', checked: p.erledigt, onchange: (e) => { p.erledigt = e.target.checked; speichern(); } }),
        h('span', null, p.text)),
      h('button', { class: 'knopf klein leise', 'aria-label': `«${p.text}» entfernen`, onclick: async () => {
        if (await frage(`«${p.text}» aus der Liste entfernen?`, 'Entfernen', 'Behalten')) { d.punkte.splice(i, 1); speichern(); }
      } }, '✕')))),
    h('div', { class: 'suchzeile' }, neu, h('button', { class: 'knopf', onclick: dazu }, 'Hinzufügen')),
    fertig ? h('button', { class: 'knopf gross haupt', onclick: async () => {
      if (await frage('Alle Haken entfernen und die Liste neu beginnen?', 'Neu beginnen', 'Abbrechen')) { d.punkte.forEach((p) => { p.erledigt = false; }); speichern(); }
    } }, '↺ Neu beginnen') : null,
    h('label', { for: 'cl-titel' }, 'Name der Liste'),
    h('input', { id: 'cl-titel', type: 'text', value: d.titel, onchange: (e) => { d.titel = e.target.value.trim() || 'Liste'; speichern(); } }),
    h('button', { class: 'knopf gross leise rot-text', onclick: () => loeschen('checkliste', l.id, l.titel, '#/checklisten') }, 'Liste löschen'));
}

// ---------- Tagebuch ----------

function ansichtTagebuch() {
  const eintraege = aktiv(S.tagebuch).sort((a, b) => b.datum.localeCompare(a.datum));
  seite('Tagebuch', { zurueck: '#/mehr', tab: 'mehr' },
    h('p', null, 'Was habt ihr heute erlebt? Ein paar Sätze und Fotos genügen. Nur für euch sichtbar. Später kann daraus ein Reiseblog werden.'),
    h('a', { class: 'knopf gross haupt', href: '#/tagebuch-neu' }, '＋ Neuer Eintrag'),
    eintraege.length ? h('ul', { class: 'liste' }, eintraege.map((e) => h('li', null, h('a', { class: 'zeile tagebuch-zeile', href: `#/tagebuch/${e.id}` },
      e.fotos?.length ? h('img', { class: 'mini', src: fotoUrl(e.fotos[0]), alt: '', loading: 'lazy' }) : h('span', { class: 'zeile-icon', 'aria-hidden': 'true' }, '📖'),
      h('span', { class: 'zeile-text' }, h('strong', null, e.titel || datumText(e.datum)),
        h('small', null, `${datumText(e.datum)}${e.ort_id && ortVon(e.ort_id) ? ' · ' + ortVon(e.ort_id).titel : ''}`),
        e.text ? h('small', null, kuerzen(e.text, 90)) : null))))) :
      h('p', { class: 'leer' }, 'Noch keine Einträge.'));
}

function ansichtTagebuchEintrag(id) {
  const e = S.tagebuch.find((x) => x.id === id);
  if (!e || e.geloescht) return seite('Tagebuch', { zurueck: '#/tagebuch', tab: 'mehr' }, h('p', null, 'Diesen Eintrag gibt es nicht mehr.'));
  const o = e.ort_id ? ortVon(e.ort_id) : null;
  seite(e.titel || datumText(e.datum), { zurueck: '#/tagebuch', tab: 'mehr' },
    h('p', { class: 'etikett' }, `📖 ${datumText(e.datum)}${e.erstellt_von ? ' · ' + personName(e.erstellt_von) : ''}`),
    o && !o.geloescht ? h('a', { class: 'knopf', href: `#/ort/${o.id}` }, `📍 ${o.titel} ›`) : null,
    e.text ? h('p', { class: 'notiz tagebuch-text' }, e.text) : null,
    fotoGalerie(e),
    h('div', { class: 'knopfspalte' },
      h('a', { class: 'knopf gross', href: `#/tagebuch-bearbeiten/${e.id}` }, '✎ Bearbeiten'),
      h('button', { class: 'knopf gross leise rot-text', onclick: () => loeschen('tagebuch', e.id, e.titel || `Eintrag vom ${datumText(e.datum)}`, '#/tagebuch') }, 'Löschen')));
}

function formularTagebuch(id) {
  const alt = id ? S.tagebuch.find((x) => x.id === id) : null;
  const vorschlag = woAm(heute());
  const d = alt ? { ...alt } : { id: neueId(), datum: heute(), titel: '', text: '', ort_id: vorschlag?.genau ? vorschlag.ort.id : null, fotos: [] };
  const neueFotos = [];
  const meldung = h('p', { class: 'meldung', role: 'alert' });
  const ortAnzeige = h('p', { class: 'gewaehlt' });
  const zeigeOrt = () => { const o = d.ort_id ? ortVon(d.ort_id) : null; ortAnzeige.textContent = o ? `📍 ${o.titel}` : 'Kein Ort verknüpft.'; };
  const vorschau = h('div', { class: 'fotos' });
  const geaendert = () => { formularGeaendert = true; };
  seite(alt ? 'Eintrag bearbeiten' : 'Neuer Eintrag', { zurueck: alt ? `#/tagebuch/${alt.id}` : '#/tagebuch', tab: 'mehr' },
    h('label', { for: 'tb-datum' }, 'Datum'), h('input', { id: 'tb-datum', type: 'date', value: d.datum, onchange: geaendert }),
    h('label', { for: 'tb-titel' }, 'Titel (freiwillig)'), h('input', { id: 'tb-titel', type: 'text', value: d.titel || '', placeholder: 'z. B. Sonnenuntergang am Pont du Gard', oninput: geaendert }),
    h('label', { for: 'tb-text' }, 'Was habt ihr erlebt?'), h('textarea', { id: 'tb-text', rows: 8, oninput: geaendert }, d.text || ''),
    h('fieldset', null, h('legend', null, 'Ort'), ortAnzeige,
      h('div', { class: 'knopfreihe' },
        h('button', { type: 'button', class: 'knopf', onclick: () => ortAuswaehlen((o) => { d.ort_id = o.id; geaendert(); zeigeOrt(); }) }, '📍 Ort wählen'),
        h('button', { type: 'button', class: 'knopf leise', onclick: () => { d.ort_id = null; zeigeOrt(); } }, 'Kein Ort'))),
    h('fieldset', null, h('legend', null, 'Fotos'), alt ? fotoGalerie(alt, true) : null, vorschau,
      h('input', { type: 'file', accept: 'image/*', multiple: true, id: 'tb-foto', class: 'versteckt', onchange: async (ev) => {
        for (const f of [...ev.target.files].slice(0, 10)) {
          try { const b = await bildVerkleinern(f); neueFotos.push(b); geaendert(); vorschau.appendChild(h('figure', null, h('img', { src: b, alt: 'Neues Foto' }))); } catch (err) { hinweis(err.message, 'fehler'); }
        }
        ev.target.value = '';
      } }),
      h('label', { for: 'tb-foto', class: 'knopf' }, '📷 Foto hinzufügen')),
    meldung,
    h('button', { class: 'knopf gross haupt', id: 'tb-speichern', onclick: () => {
      d.datum = $('#tb-datum').value || heute(); d.titel = $('#tb-titel').value.trim(); d.text = $('#tb-text').value.trim();
      if (!d.titel && !d.text) { meldung.textContent = 'Bitte etwas schreiben.'; return; }
      aendern('speichern', { art: 'tagebuch', daten: { id: d.id, datum: d.datum, titel: d.titel, text: d.text, ort_id: d.ort_id } });
      for (const bild of neueFotos) aendern('foto_hochladen', { id: neueId(), ort_id: d.id, bild });
      formularGeaendert = false; hinweis('Eintrag gespeichert.'); location.hash = `#/tagebuch/${d.id}`;
    } }, 'Speichern'));
  zeigeOrt();
}

// ---------- Länderinfos ----------

function ansichtLaender() {
  seite('Länderinfos', { zurueck: '#/mehr', tab: 'mehr' },
    h('p', { class: 'hinweisbox wichtig' }, `Für Personenwagen und Wohnmobile bis 3,5 t wie das Büssli. Stand ${window.LAENDER_STAND || ''}, ohne Gewähr: Regeln ändern sich. Vor der Reise beim TCS nachschauen.`),
    h('p', { class: 'klein' }, 'Notruf in ganz Europa: 112.'),
    (window.LAENDER || []).map((l) => h('details', { class: 'land' },
      h('summary', null, `${l.flagge} ${l.name}`),
      h('dl', null,
        h('dt', null, 'Tempo'), h('dd', null, `${l.tempo} km/h (innerorts / ausserorts / Autobahn)`),
        h('dt', null, 'Maut'), h('dd', null, l.maut),
        h('dt', null, 'Umweltzonen'), h('dd', null, l.umwelt),
        l.hinweise.length ? [h('dt', null, 'Gut zu wissen'), h('dd', null, h('ul', null, l.hinweise.map((x) => h('li', null, x))))] : null))),
    h('a', { class: 'knopf gross', href: 'https://www.tcs.ch', target: '_blank', rel: 'noopener' }, 'Zum TCS'));
}

// ---------- Reise in Zahlen ----------

function ansichtStatistik() {
  const orte = aktiv(S.orte), touren = aktiv(S.touren), treffen = aktiv(S.treffen);
  let km = 0, naechte = 0;
  for (const t of touren) {
    const k = t.stopps.map((s) => ortVon(s.ort_id)).filter(hatKoord);
    for (let i = 1; i < k.length; i++) km += strassenKm(k[i - 1], k[i]);
    naechte += t.stopps.reduce((n, s) => n + (+s.naechte || 0), 0);
  }
  const zahl = (wert, text) => h('div', { class: 'kennzahl' }, h('strong', null, String(wert)), h('span', null, text));
  seite('Reise in Zahlen', { zurueck: '#/mehr', tab: 'mehr' },
    h('div', { class: 'kennzahlen' },
      zahl(orte.length, 'Orte gemerkt'), zahl(orte.filter((o) => o.status === 'besucht').length, 'Orte besucht'),
      zahl(touren.length, 'Touren'), zahl(`${km.toLocaleString('de-CH')} km`, 'geplant (geschätzt)'),
      zahl(naechte, 'Nächte geplant'), zahl(treffen.filter((t) => ['bestaetigt', 'erledigt'].includes(t.status)).length, 'Treffen abgemacht'),
      zahl(aktiv(S.tagebuch).length, 'Tagebuch-Einträge'), zahl(aktiv(S.gaeste).length, 'Tipps vom Fest')),
    aktiv(S.ausgaben).length ? h('p', { class: 'hinweisbox' }, `Ausgaben bisher: ${summenProWaehrung(aktiv(S.ausgaben))}`) : null);
}

// ---------- Eigene Geräte ----------

async function ansichtGeraete() {
  bestaetigungVorbereiten();
  seite('Meine Geräte', { zurueck: '#/mehr', tab: 'mehr' }, h('p', null, 'Wird geladen …'));
  let geraete;
  try { geraete = (await api('meine_geraete')).geraete; } catch (e) { return seite('Meine Geräte', { zurueck: '#/mehr', tab: 'mehr' }, h('p', { class: 'meldung' }, e.message)); }
  const ausgabe = h('div', { id: 'geraet-ausgabe' });
  seite('Meine Geräte', { zurueck: '#/mehr', tab: 'mehr' },
    h('p', null, 'Jedes Gerät hat seinen eigenen Schlüssel: das iPhone, das iPad oder der Windows-PC mit Windows Hello. So meldest du dich überall ohne Passwort an. Zum Hinzufügen oder Entfernen fragt die App zur Sicherheit nochmals nach Face ID.'),
    h('ul', { class: 'liste' }, geraete.map((g, i) => h('li', { class: 'zeile' },
      h('span', { class: 'zeile-icon', 'aria-hidden': 'true' }, '🔑'),
      h('span', { class: 'zeile-text' }, h('strong', null, `Schlüssel ${i + 1}`),
        h('small', null, `eingerichtet ${new Date(g.erstellt).toLocaleDateString('de-CH')}${g.zuletzt ? ', zuletzt benutzt ' + new Date(g.zuletzt).toLocaleDateString('de-CH') : ''}`)),
      geraete.length > 1 ? h('button', { class: 'knopf klein rot-text', onclick: async () => {
        if (!(await frage('Diesen Schlüssel entfernen? Das Gerät, zu dem er gehört, kann sich danach nicht mehr anmelden. Alle anderen Geräte werden abgemeldet, Kurzbefehl und Kalender-Abo hören auf.', 'Entfernen', 'Behalten', true))) return;
        try { const bestaetigung = await mitFaceIdBestaetigen(); await api('geraet_entfernen', { id: g.id, bestaetigung }); hinweis('Entfernt.'); ansichtGeraete(); } catch (e) { hinweis(e.message, 'fehler'); }
      } }, 'Entfernen') : null))),
    h('button', { class: 'knopf gross haupt', id: 'geraet-neu', onclick: async () => {
      try {
        const bestaetigung = await mitFaceIdBestaetigen();
        const t = (await api('einladung_eigen', { bestaetigung })).einladung;
        const url = `${basisUrl()}#einladung=${t}`;
        const bild = await qrBild(url, 6);
        ausgabe.replaceChildren(h('div', { class: 'hinweisbox wichtig' },
          h('p', null, 'Öffne diesen Link auf dem neuen Gerät (14 Tage gültig, einmal benutzbar). Am einfachsten: per E-Mail an dich selbst schicken oder den Code mit der Kamera scannen.'),
          h('code', { class: 'code', id: 'geraet-link' }, url),
          h('div', { class: 'knopfreihe' }, kopierKnopf(url, 'Link kopieren'),
            h('a', { class: 'knopf', href: `mailto:?subject=${encodeURIComponent('Roadtrip auf weiterem Gerät')}&body=${encodeURIComponent(url)}` }, 'Per E-Mail')),
          h('img', { class: 'qr klein-qr', src: bild, alt: 'QR-Code mit dem Link' })));
      } catch (e) { hinweis(e.message, 'fehler'); }
    } }, '＋ Weiteres Gerät hinzufügen'),
    ausgabe,
    h('button', { class: 'knopf gross', onclick: async () => {
      if (!(await frage('Auf allen anderen Geräten abmelden? Dieses Gerät bleibt angemeldet. Sinnvoll, wenn ein Gerät verloren ging. Kurzbefehl und Kalender-Abo hören dann auch auf und müssen neu eingerichtet werden.', 'Überall sonst abmelden', 'Abbrechen'))) return;
      try { await api('ueberall_abmelden'); hinweis('Alle anderen Geräte sind abgemeldet.'); } catch (e) { hinweis(e.message, 'fehler'); }
    } }, 'Auf allen anderen Geräten abmelden'));
}

/** Grosse, klare Texteingabe statt prompt(). */
function eingabeFrage(text, wert = '') {
  return new Promise((res) => {
    const feld = h('input', { type: 'text', value: wert, 'aria-label': text });
    const zu = (w) => { m.remove(); res(w); };
    const m = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
      h('div', { class: 'modal-box' }, h('p', { class: 'modal-text' }, text), feld,
        h('button', { class: 'knopf gross haupt', onclick: () => zu(feld.value.trim() || null) }, 'Übernehmen'),
        h('button', { class: 'knopf gross leise', onclick: () => zu(null) }, 'Abbrechen')));
    document.body.appendChild(m);
    setTimeout(() => feld.focus(), 30);
  });
}

// ---------- Heute ----------

function ansichtHeute() {
  const h0 = heute();
  const stunde = new Date().getHours();
  const gruss = stunde < 11 ? 'Guten Morgen' : stunde < 18 ? 'Hallo' : 'Guten Abend';
  const wo = woAm(h0);
  const hier = wo && (wo.genau || wo.vorher) ? wo : null;
  // Nächster Halt nach heute, über alle Touren
  const kommende = [];
  for (const t of aktiv(S.touren)) for (const s of t.stopps) {
    const o = ortVon(s.ort_id);
    if (s.datum && s.datum > h0 && o && !o.geloescht) kommende.push({ ...s, ort: o, tour: t });
  }
  kommende.sort((a, b) => a.datum.localeCompare(b.datum));
  const naechster = kommende[0];
  const treffen = aktiv(S.treffen).filter((t) => (t.bis || t.von) >= h0 && !['abgesagt', 'erledigt'].includes(t.status)).sort((a, b) => a.von.localeCompare(b.von));
  const offen = treffen.filter((t) => t.status === 'vorgeschlagen' && t.vorgeschlagen_von !== S.ich.id);
  const naechstesTreffen = treffen[0];
  const eingang = (S.eingang || []).length;
  const tageBis = (d) => { const n = tageZwischen(h0, d); return n <= 0 ? 'heute' : n === 1 ? 'morgen' : `in ${n} Tagen`; };

  seite(`${gruss}, ${S.ich.name}!`, { tab: 'heute' },
    h('p', { class: 'etikett' }, new Date().toLocaleDateString('de-CH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })),
    offen.length ? h('div', { class: 'hinweisbox wichtig' }, h('strong', null, `${offen.length} ${offen.length === 1 ? 'Treffen wartet' : 'Treffen warten'} auf deine Bestätigung`),
      offen.map((t) => h('a', { class: 'knopf gross haupt', href: `#/treffen-detail/${t.id}` }, `${t.titel}, ${datumText(t.von)}`))) : null,
    hier ? h('div', { class: 'heute-karte' },
      h('small', null, hier.genau ? 'Heute laut Plan' : 'Bald laut Plan'),
      h('a', { class: 'heute-ort', href: `#/ort/${hier.ort.id}` }, `${(KATEGORIEN[hier.ort.kategorie] || KATEGORIEN.sonstiges)[0]} ${hier.ort.titel}`),
      h('small', null, `Tour «${hier.tour.titel}»`),
      wetterKarte(hier.ort, null, 3),
      fahrLinks(hier.ort)) :
      h('div', { class: 'heute-karte' }, h('p', null, 'Für heute ist kein Halt geplant.'),
        h('a', { class: 'knopf', href: '#/touren' }, '🗺️ Touren ansehen')),
    naechster && naechster.ort.id !== hier?.ort.id ? h('a', { class: 'zeile', href: `#/tour/${naechster.tour.id}` },
      h('span', { class: 'zeile-icon', 'aria-hidden': 'true' }, '➡️'),
      h('span', { class: 'zeile-text' }, h('strong', null, `Nächster Halt: ${naechster.ort.titel}`),
        h('small', null, `${datumText(naechster.datum)} (${tageBis(naechster.datum)})${hier && hatKoord(naechster.ort) ? ` · ca. ${strassenKm(hier.ort, naechster.ort)} km` : ''}`))) : null,
    naechstesTreffen ? h('a', { class: 'zeile', href: `#/treffen-detail/${naechstesTreffen.id}` },
      h('span', { class: 'zeile-icon', 'aria-hidden': 'true' }, '💞'),
      h('span', { class: 'zeile-text' }, h('strong', null, `Nächstes Treffen ${tageBis(naechstesTreffen.von)}`),
        h('small', null, `${naechstesTreffen.titel} · ${spanneText(naechstesTreffen.von, naechstesTreffen.bis)} · ${TREFFEN_STATUS[naechstesTreffen.status]}`))) : null,
    eingang ? h('a', { class: 'zeile', href: '#/eingang' },
      h('span', { class: 'zeile-icon', 'aria-hidden': 'true' }, '📥'),
      h('span', { class: 'zeile-text' }, h('strong', null, `${eingang} ${eingang === 1 ? 'Idee' : 'Ideen'} im Eingang`), h('small', null, 'Geteilte Links zum Einordnen'))) : null,
    h('h2', null, 'Schnell erfassen'),
    h('div', { class: 'schnell' },
      h('a', { class: 'kachel', href: '#/ort-neu' }, h('span', { 'aria-hidden': 'true' }, '📍'), 'Ort merken'),
      h('a', { class: 'kachel', href: '#/tagebuch-neu' }, h('span', { 'aria-hidden': 'true' }, '📖'), 'Tagebuch'),
      h('a', { class: 'kachel', href: '#/ausgabe-neu' }, h('span', { 'aria-hidden': 'true' }, '💶'), 'Ausgabe'),
      h('a', { class: 'kachel', href: '#/checklisten' }, h('span', { 'aria-hidden': 'true' }, '☑️'), 'Checklisten')));
}

// ---------- Bestätigung mit Face ID ----------

let bestaetigungOptionen = null;
async function bestaetigungVorbereiten() {
  try { bestaetigungOptionen = await api('bestaetigen_start'); } catch { bestaetigungOptionen = null; }
}

/** Fragt Face ID ab und gibt eine Einmal-Marke für eine heikle Aktion zurück. */
async function mitFaceIdBestaetigen() {
  if (!bestaetigungOptionen) await bestaetigungVorbereiten();
  const o = bestaetigungOptionen; bestaetigungOptionen = null;
  if (!o) throw new Error('Keine Verbindung.');
  try {
    const cred = await navigator.credentials.get(optionenUmwandeln(o.optionen));
    const r = await api('bestaetigen_ende', {
      challenge_id: o.challenge_id, id: b64u.zu(cred.rawId),
      clientDataJSON: b64u.zu(cred.response.clientDataJSON),
      authenticatorData: b64u.zu(cred.response.authenticatorData),
      signature: b64u.zu(cred.response.signature),
    });
    return r.bestaetigung;
  } catch (e) {
    throw new Error(e.status ? e.message : passkeyFehler(e));
  } finally {
    bestaetigungVorbereiten();
  }
}

// ---------- Test und Übergabe (nur Verwalter) ----------

function ansichtTestUebergabe() {
  bestaetigungVorbereiten();
  const meldung = h('p', { class: 'meldung', role: 'alert' });
  const wort = h('input', { id: 'reset-wort', type: 'text', autocomplete: 'off', placeholder: 'ZURÜCKSETZEN' });
  const zugaenge = h('input', { id: 'reset-zugaenge', type: 'checkbox', checked: true });
  seite('Test und Übergabe', { zurueck: '#/mehr', tab: 'mehr' },
    h('h2', null, '1. Ausprobieren'),
    h('p', null, 'Legt Beispiel-Orte, eine Tour in den nächsten Wochen, ein Treffen, Ausgaben, einen Tagebucheintrag und eine Idee im Eingang an. Alles beginnt mit «Beispiel», damit man es erkennt.'),
    h('button', { class: 'knopf gross', id: 'beispiel-laden', onclick: async () => {
      if (!(await frage('Beispieldaten anlegen?', 'Anlegen', 'Abbrechen'))) return;
      try { await api('beispieldaten'); await aktualisieren(); hinweis('Beispieldaten angelegt. Schau unter «Heute», «Orte» und «Touren».'); location.hash = '#/heute'; } catch (e) { hinweis(e.message, 'fehler'); }
    } }, '🧪 Beispieldaten anlegen'),
    h('p', { class: 'klein' }, 'Tipp: Für Treffen eine zweite Person als «Partnerin» anlegen und deren Einladungslink in einem privaten Fenster oder auf dem zweiten Gerät öffnen.'),
    h('h2', null, '2. Vor der Übergabe an Marcel zurücksetzen'),
    h('p', null, 'Löscht alle Orte, Touren, Treffen, Ausgaben, Checklisten, das Tagebuch, den Eingang, Fotos und das Gästebuch. Vorher wird automatisch eine Sicherung angelegt. Dein eigener Zugang bleibt.'),
    h('label', { class: 'haken' }, zugaenge, h('span', null, 'Auch alle anderen Zugänge entfernen (Testpersonen)')),
    h('label', { for: 'reset-wort' }, 'Zur Sicherheit ZURÜCKSETZEN eintippen'), wort,
    meldung,
    h('button', { class: 'knopf gross rot', id: 'reset-los', onclick: async () => {
      meldung.textContent = '';
      if (wort.value.trim() !== 'ZURÜCKSETZEN') { meldung.textContent = 'Bitte genau ZURÜCKSETZEN eintippen.'; return; }
      if (!(await frage('Wirklich alles zurücksetzen? Das lässt sich nur über die Sicherung auf dem Server rückgängig machen.', 'Ja, zurücksetzen', 'Abbrechen', true))) return;
      try {
        const bestaetigung = await mitFaceIdBestaetigen();
        const r = await api('zuruecksetzen', { bestaetigung, wort: 'ZURÜCKSETZEN', zugaenge: zugaenge.checked });
        warteschlange = []; sichern('warteschlange', []);
        await aktualisieren();
        hinweis(`Zurückgesetzt. Sicherung: ${r.sicherung}`);
        location.hash = '#/heute';
      } catch (e) { meldung.textContent = e.message; }
    } }, 'Alles zurücksetzen'),
    h('p', { class: 'klein' }, 'Danach: Zugänge für Marcel und seine Frau anlegen, QR-Code fürs Fest erstellen.'));
}

// ---------- Start ----------

window.addEventListener('hashchange', route);
window.addEventListener('online', () => { statusLeiste(); aktualisieren(); });
window.addEventListener('offline', statusLeiste);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S?.ich) aktualisieren(); });
setInterval(() => { if (document.visibilityState === 'visible' && S?.ich) aktualisieren(); }, 60000);

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

(async () => {
  if (/^#einladung=/.test(location.hash)) return route();
  if (S?.ich) { rahmen(); statusLeiste(); zeichnen(); }
  await starten();
})();
