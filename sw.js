/* Service worker : application disponible hors connexion + cache des tuiles déjà consultées */
const APP = 'cad-app-v1', TILES = 'cad-tiles-v1', MAXT = 6000;
const SHELL = ['./', 'index.html', 'app.js', 'lambert.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.css',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.js'];
self.addEventListener('install', e => e.waitUntil(caches.open(APP).then(c => Promise.allSettled(SHELL.map(u => c.add(u)))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== APP && k !== TILES).map(k => caches.delete(k)))).then(() => self.clients.claim())));
const isTile = u => /\/tile\/\d+\/\d+\/\d+|\/\d+\/\d+\/\d+\.(png|jpe?g|webp)(\?|$)/i.test(u);
let n = 0;
async function trim() { const c = await caches.open(TILES); const k = await c.keys(); for (let i = 0; i < k.length - MAXT; i++) await c.delete(k[i]); }
self.addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET') return;
  if (isTile(r.url)) {
    e.respondWith(caches.open(TILES).then(async c => {
      const hit = await c.match(r); if (hit) return hit;
      try { const res = await fetch(r); if (res.ok || res.type === 'opaque') { c.put(r, res.clone()); if (++n % 200 === 0) trim(); } return res; }
      catch (x) { return hit || Response.error(); }
    }));
    return;
  }
  if (r.mode === 'navigate') { e.respondWith(fetch(r).then(res => { caches.open(APP).then(c => c.put('index.html', res.clone())); return res; }).catch(() => caches.match('index.html'))); return; }
  e.respondWith(caches.match(r).then(hit => {
    const net = fetch(r).then(res => { if (res.ok) caches.open(APP).then(c => c.put(r, res.clone())); return res; }).catch(() => hit);
    return hit || net;
  }));
});
