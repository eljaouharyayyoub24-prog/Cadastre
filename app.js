/* Cadastre mobile — navigation sur titres et réquisitions (prototype) */
{
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (v, d = 2) => Number(v).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });
const COL = { T: '#2b3cff', R: '#e8251a', DA: '#f08c00', '?': '#7a7f87' };
const NAT = { T: 'Titre foncier', R: 'Réquisition', DA: 'DA', '?': 'Nature non renseignée' };

/* ---------- Réglages ---------- */
const DEF = { zone: 26191, dx: 0, dy: 0, base: 'esri', curl: '', vT: true, vR: true, vDA: true, vL: true, view: null, filt: '*' };
let S = { ...DEF };
try { Object.assign(S, JSON.parse(localStorage.getItem('cad-set') || '{}')); } catch (e) {}
const save = () => { try { localStorage.setItem('cad-set', JSON.stringify(S)); } catch (e) {} };
let LZ = Lambert.make(S.zone);

/* ---------- Stockage des parcelles (IndexedDB) ---------- */
const DB = {
  open() { return new Promise((ok, ko) => { try { const r = indexedDB.open('cadastre-mobile', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); } catch (e) { ko(e); } }); },
  async get(k) { const d = await this.open(); return new Promise((ok, ko) => { const r = d.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); }); },
  async set(k, v) { const d = await this.open(); return new Promise((ok, ko) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = ok; t.onerror = () => ko(t.error); }); }
};

/* ---------- Carte ---------- */
const map = L.map('map', { zoomControl: false, preferCanvas: true, maxZoom: 22, attributionControl: true }).setView([32.3365, -6.3505], 15);
const rend = L.canvas({ padding: 0.3 });
const BASES = {
  esri: () => [L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 19, maxZoom: 22, attribution: 'Imagerie © Esri, Maxar, Earthstar Geographics' })],
  esril: () => [BASES.esri()[0],
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 19, maxZoom: 22 }),
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 19, maxZoom: 22 })],
  osm: () => [L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxNativeZoom: 19, maxZoom: 22, attribution: '© OpenStreetMap' })],
  custom: () => S.curl ? [L.tileLayer(S.curl, { maxZoom: 22, maxNativeZoom: 20, attribution: 'Fond personnalisé' })] : BASES.esri()
};
let baseLayers = [];
function setBase() { baseLayers.forEach(l => map.removeLayer(l)); baseLayers = BASES[S.base]().map(l => l.addTo(map)); baseLayers.forEach(l => l.bringToBack()); }
setBase();
if (S.view) map.setView(S.view.c, S.view.z);
map.on('moveend', () => { S.view = { c: [map.getCenter().lat, map.getCenter().lng], z: map.getZoom() }; save(); });

const gParc = L.layerGroup().addTo(map), gLbl = L.layerGroup().addTo(map), gSel = L.layerGroup().addTo(map), gMes = L.layerGroup().addTo(map), gPt = L.layerGroup().addTo(map), gGps = L.layerGroup().addTo(map);

/* ---------- Données ---------- */
// Parcelle : { nat, num, ind, cpl, lab, props, polys:[[[ [x,y],... ], trous...]], bb:[minx,miny,maxx,maxy], area, per, c:[x,y] }  (Lambert, zone S.zone)
let P = [], isDemo = false;
const toLL = (x, y) => { const g = LZ.inv(x + (+S.dx || 0), y + (+S.dy || 0)); return [g[1], g[0]]; };
const toXY = (lat, lng) => LZ.fwd(lng, lat);

function ringArea(r) { let s = 0; for (let i = 0, n = r.length; i < n; i++) { const a = r[i], b = r[(i + 1) % n]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; }
function ringLen(r) { let s = 0; for (let i = 0, n = r.length; i < n; i++) { const a = r[i], b = r[(i + 1) % n]; s += Math.hypot(b[0] - a[0], b[1] - a[1]); } return s; }
function ringCent(r) { let A = 0, cx = 0, cy = 0; for (let i = 0, n = r.length; i < n; i++) { const a = r[i], b = r[(i + 1) % n], f = a[0] * b[1] - b[0] * a[1]; A += f; cx += (a[0] + b[0]) * f; cy += (a[1] + b[1]) * f; } if (!A) return r[0]; return [cx / (3 * A), cy / (3 * A)]; }
function inRing(x, y, r) { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; }
function inParc(f, x, y) { if (x < f.bb[0] || x > f.bb[2] || y < f.bb[1] || y > f.bb[3]) return false; return f.polys.some(p => inRing(x, y, p[0]) && !p.slice(1).some(h => inRing(x, y, h))); }
const visible = f => S['v' + f.nat] !== false;
function findAt(x, y) { const hits = P.filter(f => visible(f) && inParc(f, x, y)); hits.sort((a, b) => a.area - b.area); return hits[0] || null; }

function finish(f) {
  f.polys = f.polys.map(p => p.map(r => { r = r.slice(); const a = r[0], b = r[r.length - 1]; if (r.length > 1 && a[0] === b[0] && a[1] === b[1]) r.pop(); return r; }).filter(r => r.length >= 3)).filter(p => p.length);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, A = 0, per = 0, big = null, bigA = -1;
  for (const p of f.polys) {
    for (const [x, y] of p[0]) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
    const a = Math.abs(ringArea(p[0])) - p.slice(1).reduce((s, h) => s + Math.abs(ringArea(h)), 0);
    A += a; per += ringLen(p[0]);
    if (a > bigA) { bigA = a; big = p[0]; }
  }
  f.bb = [x0, y0, x1, y1]; f.area = A; f.per = per; f.c = big ? ringCent(big) : [x0, y0];
  f.lab = (f.nat === '?' ? '' : f.nat) + (f.num || '?') + (f.ind ? '/' + f.ind : '') + (f.cpl ? '-' + f.cpl : '');
  return f;
}

/* ---------- Import GeoJSON ---------- */
const norm = k => k.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const KEYS = {
  nat: ['nature', 'nat', 'type', 'typ', 'naturetitre', 'nattitre'],
  num: ['numero', 'num', 'numtitre', 'numerotitre', 'ntitre', 'no', 'number', 'numreq', 'numero_titre'].map(norm),
  ind: ['indice', 'ind', 'idx', 'indicetitre'],
  cpl: ['complement', 'compl', 'comp', 'cpl', 'complementtitre']
};
const RX = /\b(T|R|DA)\s*[-.]?\s*(\d{1,7})\s*\/\s*(\d{1,4})(?:\s*[-/]?\s*([A-Z0-9]{1,6}))?\b/i;
function natOf(v) { v = String(v ?? '').trim().toUpperCase(); if (/^T|TITRE|TF/.test(v)) return 'T'; if (/^R|REQ/.test(v)) return 'R'; if (/^DA/.test(v)) return 'DA'; return null; }
function attrs(props, hint) {
  const m = {}; for (const k in props) m[norm(k)] = props[k];
  const pick = l => { for (const k of l) if (m[k] != null && String(m[k]).trim() !== '') return String(m[k]).trim(); return ''; };
  let nat = natOf(pick(KEYS.nat)), num = pick(KEYS.num).replace(/\.0+$/, ''), ind = pick(KEYS.ind).replace(/\.0+$/, ''), cpl = pick(KEYS.cpl);
  if (!num) for (const k in props) { const r = RX.exec(String(props[k] ?? '')); if (r) { nat = nat || r[1].toUpperCase(); num = r[2]; ind = ind || r[3]; cpl = cpl || r[4] || ''; break; } }
  if (num && !nat) { const r = /^(T|R|DA)\s*(\d+)/i.exec(num); if (r) { nat = r[1].toUpperCase(); num = r[2]; } }
  return { nat: nat || hint || '?', num, ind, cpl };
}
function crsOf(gj) {
  const n = String(gj?.crs?.properties?.name || '');
  if (/26191/.test(n)) return 26191; if (/26192/.test(n)) return 26192; if (/4326|CRS84/i.test(n)) return 4326; return null;
}
function firstCoord(c) { while (Array.isArray(c) && Array.isArray(c[0])) c = c[0]; return c; }

function parseGeoJSON(gj, fname) {
  let feats = gj.type === 'FeatureCollection' ? gj.features : gj.type === 'Feature' ? [gj] : gj.coordinates ? [{ type: 'Feature', properties: {}, geometry: gj }] : null;
  if (!feats) throw new Error('Ce fichier n\'est pas un GeoJSON de polygones.');
  let crs = $('#fCrs').value === 'auto' ? crsOf(gj) : +$('#fCrs').value;
  if (!crs) { const g = feats.find(f => f.geometry); const c = g && firstCoord(g.geometry.coordinates); crs = c && Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90 ? 4326 : S.zone; }
  if ((crs === 26191 || crs === 26192) && crs !== S.zone) { S.zone = crs; LZ = Lambert.make(crs); $('#zone').value = crs; save(); }
  const conv = crs === 4326 ? (c => LZ.fwd(c[0], c[1])) : (c => [c[0], c[1]]);
  const hm = /^(T|R|DA)(?:[^A-Z]|$)/i.exec(fname || ''); const hint = hm ? hm[1].toUpperCase() : null;
  const out = []; let skip = 0;
  for (const f of feats) {
    const g = f.geometry; if (!g) { skip++; continue; }
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : null;
    if (!polys) { skip++; continue; }
    const a = attrs(f.properties || {}, hint);
    const p = finish({ ...a, props: f.properties || {}, polys: polys.map(pl => pl.map(r => r.map(conv))) });
    if (p.polys.length) out.push(p); else skip++;
  }
  return { out, skip, crs };
}

/* ---------- Démo (parcelles fictives) ---------- */
function demo() {
  const out = [], nats = ['T', 'T', 'T', 'R', 'T', 'DA', 'T', 'R'];
  let k = 0;
  for (let bx = 0; bx < 3; bx++) for (let i = 0; i < 2; i++) for (let j = 0; j < 6; j++) {
    const x = 410280 + bx * 150 + i * 30, y = 195700 - j * 20;
    const nat = nats[k % nats.length];
    out.push(finish({ nat, num: String(90001 + k), ind: '10', cpl: '', props: { nature: nat, numero: 90001 + k, indice: 10, source: 'démo fictive' }, polys: [[[[x, y], [x + 28.5, y], [x + 28.5, y - 18.6], [x, y - 18.6]]]] }));
    k++;
  }
  return out;
}

/* ---------- Dessin ---------- */
let llCache = new Map();
function drawAll() {
  gParc.clearLayers(); gSel.clearLayers(); llCache = new Map();
  for (const f of P) {
    if (!visible(f)) continue;
    const ll = f.polys.map(p => p.map(r => r.map(c => toLL(c[0], c[1]))));
    llCache.set(f, ll);
    L.polygon(ll, { renderer: rend, interactive: false, color: COL[f.nat], weight: 1.6, fillColor: COL[f.nat], fillOpacity: 0.06 }).addTo(gParc);
  }
  drawLabels(); stat();
  $('#demo').style.display = isDemo ? 'block' : 'none';
  if (sel) highlight(sel, false);
}
function drawLabels() {
  gLbl.clearLayers();
  if (!S.vL || map.getZoom() < 17) return;
  const b = map.getBounds(); let n = 0;
  for (const f of P) {
    if (!visible(f)) continue;
    const ll = toLL(f.c[0], f.c[1]);
    if (!b.contains(ll)) continue;
    const p0 = map.latLngToContainerPoint(toLL(f.bb[0], f.bb[1])), p1 = map.latLngToContainerPoint(toLL(f.bb[2], f.bb[3]));
    if (Math.abs(p1.x - p0.x) < f.lab.length * 7) continue;
    if (++n > 300) break;
    L.marker(ll, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'lbl', html: `<span style="color:${COL[f.nat]}">${esc(f.lab)}</span>`, iconSize: null }) }).addTo(gLbl);
  }
}
map.on('moveend zoomend', drawLabels);

function bboxLL(list) {
  let b = null;
  for (const f of list) { const p = [toLL(f.bb[0], f.bb[1]), toLL(f.bb[2], f.bb[3])]; b = b ? b.extend(p) : L.latLngBounds(p); }
  return b;
}
function fitAll() { const v = P.filter(visible); if (!v.length) return toast('Aucune parcelle chargée'); map.fitBounds(bboxLL(v), { padding: [30, 30] }); }

/* ---------- Fiche ---------- */
const sheet = $('#sheet'), sc = $('#sc');
let sel = null;
function openSheet(h) { sc.innerHTML = h; sheet.classList.add('open'); sheet.scrollTop = 0; }
function closeSheet() { sheet.classList.remove('open'); sel = null; gSel.clearLayers(); gPt.clearLayers(); sheetMode = null; }
let sheetMode = null;

function contenance(m2) {
  let t = Math.round(m2), ha = Math.floor(t / 10000), a = Math.floor((t % 10000) / 100), ca = t % 100;
  return `${ha} ha ${String(a).padStart(2, '0')} a ${String(ca).padStart(2, '0')} ca`;
}
const tag = n => `<span class="tag" style="background:${COL[n]}">${esc(n === '?' ? '—' : n)}</span>`;
function coordsHTML(x, y) {
  const g = LZ.inv(x, y);
  return `<dl class="kv"><dt>X</dt><dd>${fmt(x)} m</dd><dt>Y</dt><dd>${fmt(y)} m</dd><dt>Lat / Lon</dt><dd>${g[1].toFixed(6)}, ${g[0].toFixed(6)}</dd></dl>`;
}
function navLinks(lat, lng) {
  return `<a class="btn" href="https://maps.apple.com/?daddr=${lat},${lng}&dirflg=d" target="_blank" rel="noopener">Itinéraire Plans</a><a class="btn" href="https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}" target="_blank" rel="noopener">Google Maps</a>`;
}

function highlight(f, zoom) {
  gSel.clearLayers();
  const ll = llCache.get(f) || f.polys.map(p => p.map(r => r.map(c => toLL(c[0], c[1]))));
  L.polygon(ll, { renderer: rend, interactive: false, color: '#ffeb3b', weight: 4, fillColor: '#ffeb3b', fillOpacity: 0.18 }).addTo(gSel);
  if (zoom) map.fitBounds(bboxLL([f]), { padding: [60, 60], maxZoom: 20 });
}

function showParcel(f, pt) {
  sel = f; sheetMode = 'parcel'; highlight(f, !pt);
  const ring = f.polys[0][0], cLL = toLL(f.c[0], f.c[1]);
  const extra = Object.entries(f.props).filter(([k, v]) => v != null && v !== '').slice(0, 30);
  let dist = '';
  if (gps.pos) { const d = Math.hypot(gps.xy[0] - f.c[0], gps.xy[1] - f.c[1]); dist = `<div><b>${d < 1000 ? fmt(d, 0) + ' m' : fmt(d / 1000, 2) + ' km'}</b><span>Distance depuis ma position</span></div>`; }
  openSheet(`
    <h2>${tag(f.nat)} ${esc(f.lab)}</h2>
    <p class="sub">${esc(NAT[f.nat])}${f.polys.length > 1 ? ' · ' + f.polys.length + ' parties' : ''}</p>
    <div class="big">
      <div><b>${contenance(f.area)}</b><span>Contenance graphique (${fmt(f.area, 0)} m²)</span></div>
      <div><b>${fmt(f.per, 1)} m</b><span>Périmètre</span></div>
      <div><b>${ring.length}</b><span>Sommets</span></div>${dist}
    </div>
    <div class="row">${navLinks(cLL[0], cLL[1])}<button class="btn" data-copy="coords">Copier les sommets</button></div>
    ${pt ? `<details open><summary>Point touché</summary>${coordsHTML(pt[0], pt[1])}</details>` : ''}
    <details><summary>Sommets (${esc(LZ.name)})</summary>
      <table><thead><tr><th>Sommet</th><th>X (m)</th><th>Y (m)</th><th>Côté (m)</th></tr></thead><tbody>
      ${ring.map((c, i) => { const n = ring[(i + 1) % ring.length]; return `<tr><td>S${i + 1}</td><td>${fmt(c[0])}</td><td>${fmt(c[1])}</td><td>${fmt(Math.hypot(n[0] - c[0], n[1] - c[1]))}</td></tr>`; }).join('')}
      </tbody></table>
      <p class="note">Sommets numérotés dans l'ordre du polygone (S1…Sn) : cette numérotation n'est pas celle des bornes du PV. Côté = distance au sommet suivant.</p>
    </details>
    ${extra.length ? `<details><summary>Attributs</summary><dl class="kv">${extra.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></details>` : ''}
    <p class="note">Valeurs calculées sur le polygone, à titre indicatif.</p>
    <div class="row"><button class="btn" data-close>Fermer</button></div>`);
  sc.querySelector('[data-copy]').onclick = () => copy(`${f.lab}\n` + ring.map((c, i) => `S${i + 1}\t${c[0].toFixed(2)}\t${c[1].toFixed(2)}`).join('\n'));
}

function showPoint(x, y, latlng) {
  sheetMode = 'point'; sel = null; gSel.clearLayers(); gPt.clearLayers();
  L.circleMarker(latlng, { radius: 7, color: '#fff', weight: 2, fillColor: '#111', fillOpacity: 1 }).addTo(gPt);
  openSheet(`<h2>Point</h2><p class="sub">Hors des parcelles chargées</p>${coordsHTML(x, y)}
    <div class="row"><button class="btn" data-copy>Copier X, Y</button>${navLinks(latlng.lat, latlng.lng)}<button class="btn" data-close>Fermer</button></div>`);
  sc.querySelector('[data-copy]').onclick = () => copy(`${x.toFixed(2)}\t${y.toFixed(2)}`);
}
sheet.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeSheet(); });

/* ---------- Recherche ---------- */
const res = $('#res'), q = $('#q');
function search() {
  const s = q.value.trim(); res.innerHTML = '';
  if (!s) return;
  if (!P.length) { res.innerHTML = '<p>Aucune parcelle chargée. Ouvrez le menu pour importer un fichier.</p>'; return; }
  const m = /^\s*(T|R|DA)?\s*[-.]?\s*(\d+)?\s*(?:\/\s*(\d*))?\s*(?:-\s*(\S+))?\s*$/i.exec(s);
  let hits;
  if (m && m[2]) {
    const nat = (m[1] || '').toUpperCase(), num = m[2], ind = m[3] || '', cpl = (m[4] || '').toUpperCase();
    hits = P.filter(f => (!nat || f.nat === nat) && f.num.startsWith(num) && (!ind || f.ind === ind) && (!cpl || f.cpl.toUpperCase().startsWith(cpl)));
    hits.sort((a, b) => (a.num !== num) - (b.num !== num) || a.num.length - b.num.length || a.num.localeCompare(b.num) || a.ind.localeCompare(b.ind));
  } else {
    const t = norm(s); hits = P.filter(f => Object.values(f.props).some(v => norm(String(v ?? '')).includes(t)));
  }
  if (S.filt !== '*') hits = hits.filter(f => f.nat === S.filt);
  const tot = hits.length; hits = hits.slice(0, 50);
  res.innerHTML = hits.length ? hits.map((f, i) => `<button role="option" data-i="${P.indexOf(f)}"><span>${tag(f.nat)} <span class="n">${esc(f.lab)}</span></span><small>${fmt(f.area, 0)} m²</small></button>`).join('') + (tot > 50 ? `<p>${tot - 50} autres résultats, précisez la recherche.</p>` : '') : '<p>Aucun résultat.</p>';
}
q.addEventListener('input', search);
$('#sf').addEventListener('submit', e => { e.preventDefault(); const b = res.querySelector('button'); if (b) b.click(); });
res.addEventListener('click', e => { const b = e.target.closest('button[data-i]'); if (!b) return; const f = P[+b.dataset.i]; res.innerHTML = ''; q.blur(); showParcel(f); });
document.querySelectorAll('.chip').forEach(c => c.addEventListener('click', () => { S.filt = c.dataset.n; save(); document.querySelectorAll('.chip').forEach(x => x.setAttribute('aria-pressed', x === c)); search(); }));
document.querySelectorAll('.chip').forEach(x => x.setAttribute('aria-pressed', x.dataset.n === S.filt));

/* ---------- Clic carte ---------- */
map.on('click', e => {
  res.innerHTML = '';
  const [x, y] = toXY(e.latlng.lat, e.latlng.lng);
  if (mes.on) return addMes(e.latlng, x, y);
  // coordonnées du point en système des parcelles (sans calage)
  const px = x - (+S.dx || 0), py = y - (+S.dy || 0);
  const f = findAt(px, py);
  if (f) { gPt.clearLayers(); showParcel(f, [px, py]); } else showPoint(px, py, e.latlng);
});

/* ---------- GPS ---------- */
const gps = { id: null, follow: false, pos: null, xy: null, mk: null, ci: null };
const bGps = $('#bGps');
function gpsUI() { bGps.dataset.on = gps.id == null ? 'false' : gps.follow ? 'follow' : 'true'; }
bGps.onclick = () => {
  if (!('geolocation' in navigator)) return toast('GPS indisponible sur cet appareil');
  if (gps.id == null) {
    gps.follow = true;
    gps.id = navigator.geolocation.watchPosition(onPos, err => { toast(err.code === 1 ? 'Autorisez la localisation pour Safari dans Réglages' : 'Position GPS introuvable'); stopGps(); }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
    toast('Recherche de la position…');
  } else if (!gps.follow) { gps.follow = true; if (gps.pos) map.setView(gps.pos, Math.max(map.getZoom(), 18)); showGps(); }
  else stopGps();
  gpsUI();
};
function stopGps() { if (gps.id != null) navigator.geolocation.clearWatch(gps.id); gps.id = null; gps.follow = false; gps.pos = null; gGps.clearLayers(); gps.mk = gps.ci = null; firstFix = true; gpsUI(); if (sheetMode === 'gps') closeSheet(); }
map.on('dragstart', () => { if (gps.follow) { gps.follow = false; gpsUI(); } });
let firstFix = true;
function onPos(p) {
  const ll = L.latLng(p.coords.latitude, p.coords.longitude), acc = p.coords.accuracy;
  gps.pos = ll; gps.acc = acc; gps.xy = toXY(ll.lat, ll.lng);
  if (!gps.mk) { gps.ci = L.circle(ll, { radius: acc, color: '#1a8cff', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(gGps); gps.mk = L.circleMarker(ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#1a8cff', fillOpacity: 1, interactive: false }).addTo(gGps); }
  else { gps.mk.setLatLng(ll); gps.ci.setLatLng(ll).setRadius(acc); }
  if (gps.follow) map.setView(ll, firstFix ? Math.max(map.getZoom(), 18) : map.getZoom(), { animate: !firstFix });
  if (firstFix || sheetMode === 'gps') showGps();
  firstFix = false;
}
function showGps() {
  if (!gps.pos) return;
  const [x, y] = gps.xy, px = x - (+S.dx || 0), py = y - (+S.dy || 0), f = findAt(px, py);
  sheetMode = 'gps';
  openSheet(`<h2>Ma position</h2><p class="sub">Précision ± ${fmt(gps.acc, 0)} m · ${f ? 'dans ' + esc(f.lab) : 'hors des parcelles chargées'}</p>
    ${coordsHTML(px, py)}
    <div class="row">${f ? `<button class="btn pri" data-open="${P.indexOf(f)}">Fiche ${esc(f.lab)}</button>` : ''}<button class="btn" data-copy>Copier X, Y</button><button class="btn" data-close>Fermer</button></div>
    <p class="note">Précision d'un GPS de téléphone : quelques mètres. Ne remplace pas un levé GNSS.</p>`);
  sc.querySelector('[data-copy]').onclick = () => copy(`${px.toFixed(2)}\t${py.toFixed(2)}`);
  const o = sc.querySelector('[data-open]'); if (o) o.onclick = () => showParcel(P[+o.dataset.open], [px, py]);
}

/* ---------- Mesure ---------- */
const mes = { on: false, pts: [] };
$('#bMes').onclick = () => { mes.on = !mes.on; $('#bMes').dataset.on = mes.on; if (mes.on) { mes.pts = []; gMes.clearLayers(); closeSheet(); toast('Touchez la carte pour placer les points'); showMes(); } else { gMes.clearLayers(); closeSheet(); } };
function addMes(ll, x, y) { mes.pts.push({ ll, x, y }); drawMes(); showMes(); }
function drawMes() {
  gMes.clearLayers(); const lls = mes.pts.map(p => p.ll);
  if (lls.length > 1) L.polyline(lls, { color: '#ffeb3b', weight: 3, dashArray: '6 6', interactive: false }).addTo(gMes);
  lls.forEach(l => L.circleMarker(l, { radius: 5, color: '#111', weight: 2, fillColor: '#ffeb3b', fillOpacity: 1, interactive: false }).addTo(gMes));
}
function showMes() {
  const p = mes.pts; let tot = 0; const seg = [];
  for (let i = 1; i < p.length; i++) { const d = Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y); tot += d; seg.push(d); }
  const ar = p.length >= 3 ? Math.abs(ringArea(p.map(o => [o.x, o.y]))) : 0;
  sheetMode = 'mes';
  openSheet(`<h2>${p.length < 2 ? 'Mesure' : fmt(tot, 2) + ' m'}</h2><p class="sub">${p.length} point${p.length > 1 ? 's' : ''} · distances planes en Lambert</p>
    ${ar ? `<div class="big"><div><b>${fmt(ar, 0)} m²</b><span>Surface du polygone fermé</span></div><div><b>${contenance(ar)}</b><span>Contenance</span></div></div>` : ''}
    ${seg.length ? `<table><thead><tr><th>Segment</th><th>Distance (m)</th></tr></thead><tbody>${seg.map((d, i) => `<tr><td>${i + 1} → ${i + 2}</td><td>${fmt(d)}</td></tr>`).join('')}</tbody></table>` : '<p class="note">Touchez la carte pour placer le premier point.</p>'}
    <div class="row"><button class="btn" data-a="undo">Annuler le dernier</button><button class="btn" data-a="clr">Effacer</button><button class="btn pri" data-a="end">Terminer</button></div>`);
  sc.querySelectorAll('[data-a]').forEach(b => b.onclick = () => {
    if (b.dataset.a === 'undo') mes.pts.pop(); if (b.dataset.a === 'clr') mes.pts = [];
    if (b.dataset.a === 'end') { $('#bMes').click(); return; }
    drawMes(); showMes();
  });
}

/* ---------- Fonds ---------- */
const order = ['esri', 'esril', 'osm', 'custom'];
const bNames = { esri: 'Satellite', esril: 'Satellite + noms', osm: 'Plan OpenStreetMap', custom: 'Fond personnalisé' };
$('#bBase').onclick = () => { let i = order.indexOf(S.base); do { i = (i + 1) % order.length; } while (order[i] === 'custom' && !S.curl); S.base = order[i]; save(); setBase(); $('#base').value = S.base; toast(bNames[S.base]); };
$('#bFit').onclick = fitAll;

/* ---------- Panneau ---------- */
const panel = $('#panel');
function stat() {
  const c = { T: 0, R: 0, DA: 0, '?': 0 }; P.forEach(f => c[f.nat]++);
  $('#sN').textContent = `${P.length.toLocaleString('fr-FR')} parcelle${P.length > 1 ? 's' : ''}`;
  $('#sD').textContent = P.length ? `${c.T} T · ${c.R} R · ${c.DA} DA${c['?'] ? ' · ' + c['?'] + ' sans nature' : ''}${isDemo ? ' · données de démonstration fictives' : ''}` : 'Aucune donnée chargée';
}
function syncForm() {
  $('#zone').value = S.zone; $('#dx').value = S.dx; $('#dy').value = S.dy; $('#base').value = S.base; $('#curl').value = S.curl;
  ['vT', 'vR', 'vDA', 'vL'].forEach(k => $('#' + k).checked = !!S[k]);
}
$('#bMenu').onclick = () => { syncForm(); stat(); panel.classList.add('open'); };
$('#bClose').onclick = () => { panel.classList.remove('open'); drawAll(); };
$('#zone').onchange = e => {
  const nz = +e.target.value; if (nz === S.zone) return;
  // reprojeter les données dans la nouvelle zone
  const nl = Lambert.make(nz);
  P = P.map(f => finish({ ...f, polys: f.polys.map(p => p.map(r => r.map(c => { const g = LZ.inv(c[0], c[1]); return nl.fwd(g[0], g[1]); }))) }));
  S.zone = nz; LZ = nl; save(); persist(); toast('Zone : ' + LZ.name);
};
['dx', 'dy'].forEach(k => $('#' + k).oninput = e => { S[k] = parseFloat(String(e.target.value).replace(',', '.')) || 0; save(); });
$('#bCal0').onclick = () => { S.dx = S.dy = 0; save(); syncForm(); toast('Calage remis à zéro'); };
$('#base').onchange = e => { S.base = e.target.value; save(); setBase(); };
$('#curl').onchange = e => { S.curl = e.target.value.trim(); save(); if (S.base === 'custom') setBase(); };
['vT', 'vR', 'vDA', 'vL'].forEach(k => $('#' + k).onchange = e => { S[k] = e.target.checked; save(); });

async function persist() {
  try { await DB.set('parcels', { zone: S.zone, demo: isDemo, P: P.map(({ nat, num, ind, cpl, props, polys }) => ({ nat, num, ind, cpl, props, polys })) }); }
  catch (e) { toast('Stockage local indisponible : les données seront perdues à la fermeture'); }
}
$('#fIn').onchange = async e => {
  const files = [...e.target.files]; if (!files.length) return;
  const msg = $('#fMsg'); msg.textContent = 'Lecture…';
  let add = [], skip = 0, err = [];
  for (const file of files) {
    try { const r = parseGeoJSON(JSON.parse(await file.text()), file.name); add = add.concat(r.out); skip += r.skip; }
    catch (x) { err.push(`${file.name} : ${x.message}`); }
  }
  if ($('#fAdd').checked && !isDemo) P = P.concat(add); else P = add;
  isDemo = false; e.target.value = '';
  const noNum = add.filter(f => !f.num).length;
  msg.textContent = `${add.length} parcelle(s) importée(s)` + (skip ? `, ${skip} entité(s) ignorée(s) (non polygonales)` : '') + (noNum ? `. ${noNum} sans numéro reconnu : vérifiez les noms de champs (nature, numero, indice).` : '.') + (err.length ? ' Erreurs : ' + err.join(' ; ') : '');
  await persist(); stat(); drawAll(); if (add.length) { panel.classList.remove('open'); fitAll(); }
};
$('#bDemo').onclick = async () => { P = demo(); isDemo = true; if (S.zone !== 26191) { S.zone = 26191; LZ = Lambert.make(26191); save(); syncForm(); } await persist(); panel.classList.remove('open'); drawAll(); fitAll(); };
$('#bClear').onclick = () => {
  const b = $('#bClear');
  if (b.dataset.sure) { P = []; isDemo = false; persist(); stat(); drawAll(); closeSheet(); b.textContent = 'Tout effacer'; delete b.dataset.sure; toast('Données effacées'); }
  else { b.dataset.sure = 1; b.textContent = 'Confirmer l\'effacement'; setTimeout(() => { b.textContent = 'Tout effacer'; delete b.dataset.sure; }, 4000); }
};

/* ---------- Utilitaires ---------- */
let tt;
function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => el.classList.remove('on'), 2400); }
async function copy(t) {
  try { await navigator.clipboard.writeText(t); toast('Copié'); }
  catch (e) { const a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); try { document.execCommand('copy'); toast('Copié'); } catch (x) { toast('Copie impossible'); } a.remove(); }
}

/* ---------- Démarrage ---------- */
(async () => {
  try {
    const d = await DB.get('parcels');
    if (d && d.P && d.P.length) {
      if (d.zone && d.zone !== S.zone) { S.zone = d.zone; LZ = Lambert.make(d.zone); save(); }
      P = d.P.map(finish); isDemo = !!d.demo; drawAll();
    } else { stat(); toast('Ouvrez le menu ☰ pour importer vos parcelles ou charger la démo'); }
  } catch (e) { stat(); }
})();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
