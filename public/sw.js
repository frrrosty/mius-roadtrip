// Service Worker: die App startet auch ohne Internet. Daten kommen nie aus dem Cache, sondern aus der App selbst.
const VERSION = 'reiseplaner-0.5.10';
const DATEIEN = ['./', 'index.html', 'app.js', 'style.css', 'treffpunkte.js', 'laender.js', 'ortsuche.js', 'manifest.webmanifest',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css', 'icon-180.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(DATEIEN)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION && !k.startsWith('kacheln')).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // Kartenkacheln: zuletzt gesehene Ausschnitte behalten, damit die Karte offline nicht leer ist
  if (url.hostname === 'tile.openstreetmap.org') {
    e.respondWith(caches.open('kacheln').then(async (c) => {
      const treffer = await c.match(e.request);
      const neu = fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => treffer);
      return treffer || neu;
    }));
    return;
  }
  if (url.origin !== location.origin) return;
  if (url.pathname.endsWith('api.php')) return; // Daten immer frisch vom Server
  // App-Dateien: zuerst Netz (für Updates), sonst Cache
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const k = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, k)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
});
