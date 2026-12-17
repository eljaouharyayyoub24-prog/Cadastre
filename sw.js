/* Service worker : application hors connexion + images de fond (consultées ou téléchargées) */
const APP = 'cad-app-v3', TILES = 'cad-tiles-v1', MAXT = 25000;
const SHELL = ['./', 'index.html', 'app.js', 'lambert.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
const CDN = ['https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.css', 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.js'];
self.addEventListener('install', e => e.waitUntil(caches.open(APP).then(c => Promise.allSettled([...SHELL, ...CDN].map(u => c.add(u)))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== APP && k !== TILES).map(k => caches.delete(k)))).then(() => self.clients.claim())));
const isTile = u => /\/tile\/\d+\/\d+\/\d+|\/\d+\/\d+\/\d+\.(png|jpe?g|webp)(\?|$)/i.test(u);
let n = 0;
async function trim() { const c = await caches.open(TILES); const k = await c.keys(); for (let i = 0; i < k.length - MAXT; i++) await c.delete(k[i]); }
self.addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (isTile(r.url)) {
    e.respondWith(caches.open(TILES).then(async c => {
      const hit = await c.match(r.url); if (hit) return hit;
      try { const res = await fetch(r); if (res.ok || res.type === 'opaque') { c.put(r.url, res.clone()); if (++n % 300 === 0) trim(); } return res; }
      catch (x) { return Response.error(); }
    }));
    return;
  }
  // fichiers de l'application : réseau d'abord (mises à jour immédiates), cache si hors connexion
  if (u.origin === location.origin) {
    // no-cache : toujours revalider auprès du serveur (sinon le cache HTTP garde l'ancienne version ~10 min)
    e.respondWith(fetch(r.url, { cache: 'no-cache', credentials: 'same-origin' }).then(res => { if (res.ok) { const cl = res.clone(); caches.open(APP).then(c => c.put(r.mode === 'navigate' ? 'index.html' : r, cl)); } return res; })
      .catch(() => caches.match(r.mode === 'navigate' ? 'index.html' : r, { ignoreSearch: true })));
    return;
  }
  // bibliothèques (CDN) : cache d'abord
  e.respondWith(caches.match(r).then(hit => hit || fetch(r).then(res => { if (res.ok) { const cl = res.clone(); caches.open(APP).then(c => c.put(r, cl)); } return res; })));
});
