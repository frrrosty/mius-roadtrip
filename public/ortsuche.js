// Ortssuche mit Vorschlägen beim Tippen, tolerant gegenüber Tippfehlern.
// Quelle: Photon (photon.komoot.io, OpenStreetMap, ohne Schlüssel, für Suche beim Tippen gemacht).
// Rückfall: Nominatim, aber nur auf ausdrücklichen Wunsch (Knopf oder Enter), wie es dessen Nutzungsregeln verlangen.
'use strict';
(function () {
  const el = (tag, attrs, ...kinder) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, String(v));
    }
    kinder.flat().forEach((c) => { if (c !== null && c !== undefined && c !== false) e.append(c instanceof Node ? c : document.createTextNode(String(c))); });
    return e;
  };

  /** Kleine Rückfrage direkt auf der Karte. Ohne «Ja» passiert nichts (beiNein wird dann aufgerufen). */
  function pinFrage(karte, latlng, text, jaText, beiJa, beiNein) {
    let bestaetigt = false;
    const box = el('div', { class: 'pin-frage' }, el('p', null, text), el('div', { class: 'knopfreihe' },
      el('button', { type: 'button', class: 'knopf klein haupt pin-ja', onclick: () => { bestaetigt = true; karte.closePopup(); beiJa(); } }, jaText),
      el('button', { type: 'button', class: 'knopf klein pin-nein', onclick: () => karte.closePopup() }, 'Abbrechen')));
    const popup = L.popup({ closeButton: false, className: 'pin-popup', maxWidth: 240, autoPan: true, keepInView: true, autoPanPadding: [12, 12] }).setLatLng(latlng).setContent(box);
    popup.on('remove', () => { if (!bestaetigt && beiNein) beiNein(); });
    popup.openOn(karte);
  }

  /**
   * Pin genau setzen: Tippen auf die Karte fragt nach, der Pin lässt sich ziehen (danach ebenfalls Rückfrage).
   * Anschauen, verschieben und zoomen verändert nichts.
   */
  function pinSteuerung(karte, holeMarker, beiSetzen) {
    karte.on('click', (e) => pinFrage(karte, e.latlng, 'Pin hier setzen?', 'Ja, hier setzen', () => beiSetzen(e.latlng)));
    const ziehbar = (m) => {
      if (!m || m._ziehbar) return;
      m._ziehbar = true;
      m.dragging.enable();
      let vorher = null;
      m.on('dragstart', () => { vorher = m.getLatLng(); karte.closePopup(); });
      m.on('dragend', () => {
        const neu = m.getLatLng();
        pinFrage(karte, neu, 'Pin hier setzen?', 'Ja, hier setzen', () => beiSetzen(neu), () => m.setLatLng(vorher));
      });
    };
    ziehbar(holeMarker());
    return ziehbar;
  }

  /** Sucht Orte und gibt einheitliche Treffer zurück: { name, beschreibung, lat, lng } */
  async function ortSuchen(q, { genau = false } = {}) {
    q = (q || '').trim();
    if (q.length < 3) return [];
    try {
      const r = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&lang=de&limit=6`);
      if (!r.ok) throw new Error();
      const j = await r.json();
      const liste = (j.features || []).map((f) => {
        const p = f.properties || {};
        const name = p.name || [p.street, p.housenumber].filter(Boolean).join(' ') || p.city || p.county || p.state || '';
        const teile = [p.city || p.town || p.village || p.district, p.state, p.country].filter((t) => t && t !== name);
        return { name, beschreibung: [...new Set(teile)].join(', '), lat: f.geometry?.coordinates?.[1], lng: f.geometry?.coordinates?.[0] };
      }).filter((t) => t.name && Number.isFinite(t.lat) && Number.isFinite(t.lng));
      if (liste.length || !genau) return liste;
    } catch {
      if (!genau) throw new Error('Suche nicht möglich');
    }
    // Rückfall bei ausdrücklicher Suche
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=de&q=${encodeURIComponent(q)}`);
    const j = await r.json();
    return j.map((x) => ({ name: x.name || x.display_name.split(',')[0], beschreibung: x.display_name.split(',').slice(1, 4).join(',').trim(), lat: +x.lat, lng: +x.lon }));
  }

  /**
   * Baut Vorschlagsliste (und auf Wunsch eine kleine Karte) zu einem Eingabefeld.
   * beiWahl({ name, beschreibung, lat, lng }) wird bei Auswahl und beim Tippen auf die Karte aufgerufen.
   */
  function ortsucheErstellen({ eingabe, beiWahl, mitKarte = false }) {
    const liste = el('ul', { class: 'liste kompakt vorschlagsliste', role: 'listbox' });
    const status = el('p', { class: 'klein ortsuche-status', 'aria-live': 'polite' });
    const kartenBox = el('div', { class: 'karte ortsuche-karte', hidden: true });
    const kartenHinweis = el('p', { class: 'klein karten-hinweis', hidden: true }, 'Zum Anschauen verschieben und zoomen. Zum genauen Setzen auf die Karte tippen oder den Pin ziehen.');
    const zurueck = el('button', { type: 'button', class: 'knopf klein', hidden: true }, '↺ Zurück zum Suchergebnis');
    let karte = null, marker = null, warte = null, letzte = '', aktuell = [], gewaehlt = null, ziehbar = null;

    const zeigeKarte = (t) => {
      if (!mitKarte || !window.L) return;
      kartenBox.hidden = false;
      if (!karte) {
        karte = L.map(kartenBox, { fadeAnimation: false, zoomAnimation: false, markerZoomAnimation: false }).setView([t.lat, t.lng], 11);
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap' }).addTo(karte);
        ziehbar = pinSteuerung(karte, () => marker, (ll) => {
          const neu = { ...gewaehlt, lat: Math.round(ll.lat * 1e6) / 1e6, lng: Math.round(ll.lng * 1e6) / 1e6 };
          marker.setLatLng([neu.lat, neu.lng]);
          status.textContent = `✓ Pin genau gesetzt (${gewaehlt.name}).`;
          zurueck.hidden = false;
          beiWahl(neu);
        });
        zurueck.addEventListener('click', () => {
          marker.setLatLng([gewaehlt.lat, gewaehlt.lng]);
          karte.setView([gewaehlt.lat, gewaehlt.lng], Math.max(karte.getZoom(), 11));
          zurueck.hidden = true;
          status.textContent = `✓ ${gewaehlt.name}${gewaehlt.beschreibung ? ', ' + gewaehlt.beschreibung : ''}`;
          beiWahl(gewaehlt);
        });
      }
      karte.closePopup();
      karte.setView([t.lat, t.lng], 11);
      if (marker) marker.setLatLng([t.lat, t.lng]); else marker = L.marker([t.lat, t.lng]).addTo(karte);
      ziehbar(marker);
      kartenHinweis.hidden = false;
      zurueck.hidden = true;
      setTimeout(() => karte.invalidateSize(), 50);
    };

    const waehle = (t) => {
      liste.replaceChildren();
      eingabe.value = t.name;
      letzte = t.name;
      gewaehlt = t;
      status.textContent = `✓ ${t.name}${t.beschreibung ? ', ' + t.beschreibung : ''}`;
      zeigeKarte(t);
      beiWahl(t);
    };

    const zeige = (treffer, q) => {
      aktuell = treffer;
      if (!treffer.length) { liste.replaceChildren(); status.textContent = `Nichts gefunden für «${q}». Anders schreiben, oder einfach so lassen: Der Name genügt.`; return; }
      status.textContent = 'Vorschläge: tippe auf den richtigen Ort.';
      liste.replaceChildren(...treffer.map((t) => el('li', null, el('button', { type: 'button', class: 'zeile vorschlag', onclick: () => waehle(t) },
        el('span', { class: 'zeile-icon', 'aria-hidden': 'true' }, '📍'),
        el('span', { class: 'zeile-text' }, el('strong', null, t.name), t.beschreibung ? el('small', null, t.beschreibung) : null)))));
    };

    async function suchen(genau = false) {
      const q = eingabe.value.trim();
      if (q.length < 3) { liste.replaceChildren(); status.textContent = ''; return; }
      if (q === letzte && !genau) return;
      letzte = q;
      status.textContent = 'Suche …';
      try {
        const t = await ortSuchen(q, { genau });
        if (eingabe.value.trim() === q) zeige(t, q);
      } catch {
        status.textContent = 'Suche gerade nicht möglich (kein Internet?). Der Name genügt.';
      }
    }

    eingabe.setAttribute('autocomplete', 'off');
    eingabe.addEventListener('input', () => { clearTimeout(warte); warte = setTimeout(() => suchen(false), 350); });
    eingabe.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (aktuell.length && liste.childElementCount) waehle(aktuell[0]); else suchen(true);
    });
    return { element: el('div', { class: 'ortsuche' }, status, liste, kartenBox, kartenHinweis, zurueck), suchen };
  }

  window.ortSuchen = ortSuchen;
  window.pinSteuerung = pinSteuerung;
  window.ortsucheErstellen = ortsucheErstellen;
})();
