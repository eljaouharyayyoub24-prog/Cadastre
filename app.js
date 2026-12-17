/* Cadastre mobile — navigation sur titres et réquisitions (prototype) */
{
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (v, d = 2) => Number(v).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });
const COL = { T: '#2b3cff', R: '#e8251a', DA: '#f08c00', '?': '#7a7f87' };
const NAT = { T: 'Titre foncier', R: 'Réquisition', DA: 'DA', '?': 'Nature non renseignée' };

/* ---------- Réglages ---------- */
const DEF = { zone: 26191, dx: 0, dy: 0, base: 'esri', curl: '', vT: true, vR: true, vDA: true, vL: true, vB: true, vN: true, zmax: 18, view: null, filt: '*' };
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
  esri: () => [L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 18, maxZoom: 22, attribution: 'Imagerie © Esri, Maxar, Earthstar Geographics' })],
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

const gParc = L.layerGroup().addTo(map), gLbl = L.layerGroup().addTo(map), gSel = L.layerGroup().addTo(map), gMes = L.layerGroup().addTo(map), gPt = L.layerGroup().addTo(map), gGps = L.layerGroup().addTo(map), gB = L.layerGroup().addTo(map), gN = L.layerGroup().addTo(map);

/* ---------- Données ---------- */
// Parcelle : { nat, num, ind, cpl, lab, props, polys:[[[ [x,y],... ], trous...]], bb:[minx,miny,maxx,maxy], area, per, c:[x,y] }  (Lambert, zone S.zone)
let P = [], isDemo = false;
// Bornes / points : { x, y, name, props } ; Notes : { id, t, txt, x, y, par, photos:[{b:ArrayBuffer, ty}] }
let B = [], N = [];
const toLL = (x, y) => { const g = LZ.inv(x + (+S.dx || 0), y + (+S.dy || 0)); return [g[1], g[0]]; };
const toXY = (lat, lng) => LZ.fwd(lng, lat);

function ringArea(r) { let s = 0; for (let i = 0, n = r.length; i < n; i++) { const a = r[i], b = r[(i + 1) % n]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; }
function ringLen(r) { let s = 0; for (let i = 0, n = r.length; i < n; i++) { const a = r[i], b = r[(i + 1) % n]; s += Math.hypot(b[0] - a[0], b[1] - a[1]); } return s; }
function ringCent(r) { let A = 0, cx = 0, cy = 0; for (let i = 0, n = r.length; i < n; i++) { const a = r[i], b = r[(i + 1) % n], f = a[0] * b[1] - b[0] * a[1]; A += f; cx += (a[0] + b[0]) * f; cy += (a[1] + b[1]) * f; } if (!A) return r[0]; return [cx / (3 * A), cy / (3 * A)]; }
function inRing(x, y, r) { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; }
function inParc(f, x, y) { if (x < f.bb[0] || x > f.bb[2] || y < f.bb[1] || y > f.bb[3]) return false; return f.polys.some(p => inRing(x, y, p[0]) && !p.slice(1).some(h => inRing(x, y, h))); }
const hid = o => !!(S.hide && S.hide[o.src || '']);
const visible = f => S['v' + f.nat] !== false && !hid(f);
const bVis = p => S.vB && !hid(p);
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
  const out = [], pts = []; let skip = 0;
  for (const f of feats) {
    const g = f.geometry; if (!g) { skip++; continue; }
    if (g.type === 'Point' || g.type === 'MultiPoint') {
      const list = g.type === 'Point' ? [g.coordinates] : g.coordinates, pr = f.properties || {};
      list.forEach((c, i) => { const [x, y] = conv(c); if (isFinite(x) && isFinite(y)) pts.push({ x, y, name: ptName(pr) + (list.length > 1 ? '.' + (i + 1) : ''), props: pr, src: fname || '' }); });
      continue;
    }
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : null;
    if (!polys) { skip++; continue; }
    const a = attrs(f.properties || {}, hint);
    const p = finish({ ...a, src: fname || '', props: f.properties || {}, polys: polys.map(pl => pl.map(r => r.map(conv))) });
    if (p.polys.length) out.push(p); else skip++;
  }
  return { out, pts, skip, crs };
}
const PKEYS = ['nom', 'name', 'borne', 'numborne', 'numero', 'num', 'id', 'label', 'etiquette', 'code', 'point', 'matricule', 'reference', 'ref'];
function ptName(pr) {
  const m = {}; for (const k in pr) m[norm(k)] = pr[k];
  for (const k of PKEYS) if (m[k] != null && String(m[k]).trim() !== '') return String(m[k]).trim().replace(/\.0+$/, '');
  return 'Point';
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
  drawPts(); drawLabels(); stat(); if (typeof xyMark !== 'undefined' && xyMark) markXY(xyMark);
  $('#demo').style.display = isDemo ? 'block' : 'none';
  if (sel) highlight(sel, false);
}
function drawPts() {
  gB.clearLayers(); gN.clearLayers();
  for (const p of B) if (bVis(p)) L.circleMarker(toLL(p.x, p.y), { renderer: rend, interactive: false, radius: 4.5, color: '#111', weight: 2, fillColor: '#fff', fillOpacity: 1 }).addTo(gB);
  if (S.vN) for (const n of N) L.circleMarker(toLL(n.x, n.y), { renderer: rend, interactive: false, radius: 7, color: '#fff', weight: 2.5, fillColor: '#ff6d00', fillOpacity: 1 }).addTo(gN);
}
function drawLabels() {
  gLbl.clearLayers();
  const b = map.getBounds(); let n = 0;
  if (S.vL && map.getZoom() >= 17) for (const f of P) {
    if (!visible(f)) continue;
    const ll = toLL(f.c[0], f.c[1]);
    if (!b.contains(ll)) continue;
    const p0 = map.latLngToContainerPoint(toLL(f.bb[0], f.bb[1])), p1 = map.latLngToContainerPoint(toLL(f.bb[2], f.bb[3]));
    if (Math.abs(p1.x - p0.x) < f.lab.length * 7) continue;
    if (++n > 300) break;
    L.marker(ll, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'lbl', html: `<span style="color:${COL[f.nat]}">${esc(f.lab)}</span>`, iconSize: null }) }).addTo(gLbl);
  }
  if (S.vB && map.getZoom() >= 18) {
    let k = 0;
    for (const p of B) {
      if (hid(p)) continue;
      const ll = toLL(p.x, p.y); if (!b.contains(ll)) continue; if (++k > 300) break;
      L.marker(ll, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'lbl blbl', html: `<span>${esc(p.name)}</span>`, iconSize: null }) }).addTo(gLbl);
    }
  }
}
// élément ponctuel le plus proche du toucher (notes puis bornes), dans un rayon de 16 px
function nearPt(latlng) {
  const c = map.latLngToContainerPoint(latlng); let best = null, bd = 16;
  const test = (list, kind) => { for (const o of list) { const p = map.latLngToContainerPoint(toLL(o.x, o.y)), d = Math.hypot(p.x - c.x, p.y - c.y); if (d < bd) { bd = d; best = { kind, o }; } } };
  if (S.vB) test(B.filter(p => !hid(p)), 'b');
  if (S.vN) test(N, 'n');
  return best;
}
map.on('moveend zoomend', drawLabels);

function bboxLL(list) {
  let b = null;
  for (const f of list) { const p = [toLL(f.bb[0], f.bb[1]), toLL(f.bb[2], f.bb[3])]; b = b ? b.extend(p) : L.latLngBounds(p); }
  return b;
}
function fitAll() {
  const v = P.filter(visible), pb = B.map(p => ({ bb: [p.x, p.y, p.x, p.y] }));
  if (!v.length && !pb.length) return toast('Aucune donnée chargée');
  map.fitBounds(bboxLL(v.concat(pb)), { padding: [30, 30], maxZoom: 19 });
}

/* ---------- Fiche ---------- */
const sheet = $('#sheet'), sc = $('#sc');
let sel = null;
function openSheet(h) { sc.innerHTML = h; sheet.classList.remove('peek'); sheet.classList.add('open'); sheet.scrollTop = 0; }
function closeSheet() { sheet.classList.remove('open', 'peek'); sel = null; gSel.clearLayers(); gPt.clearLayers(); sheetMode = null; }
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
    <div class="row">${pt ? navLinks(...toLL(pt[0], pt[1])) : navLinks(cLL[0], cLL[1])}<button class="btn pri" data-note>+ Note / photo</button></div>
    <div class="row"><button class="btn" data-copy="coords">Copier les sommets</button><button class="btn" data-exp="csv">Exporter CSV</button><button class="btn" data-exp="dxf">Exporter DXF</button></div>
    ${notesHTML(N.filter(n => n.par === f.lab))}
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
  sc.querySelector('[data-exp=csv]').onclick = () => expCSV(f);
  sc.querySelector('[data-exp=dxf]').onclick = () => expDXF(f);
  sc.querySelector('[data-note]').onclick = () => noteEditor({ par: f.lab, x: pt ? pt[0] : f.c[0], y: pt ? pt[1] : f.c[1], back: () => showParcel(f, pt) });
  bindNotes(() => showParcel(f, pt));
}

function showPoint(x, y, latlng, title) {
  sheetMode = 'point'; sel = null; gSel.clearLayers(); gPt.clearLayers(); cur = { x, y };
  L.circleMarker(latlng, { radius: 7, color: '#fff', weight: 2, fillColor: '#111', fillOpacity: 1 }).addTo(gPt);
  openSheet(`<h2>${esc(title || 'Point')}</h2><p class="sub">Hors des parcelles chargées</p>${coordsHTML(x, y)}<div id="gd">${guide(x, y)}</div>
    <div class="row"><button class="btn pri" data-note>+ Note / photo</button><button class="btn" data-copy>Copier X, Y</button>${navLinks(latlng.lat, latlng.lng)}${title ? '<button class="btn red" data-clrxy>Effacer le repère</button>' : ''}<button class="btn" data-close>Fermer</button></div>`);
  const cx = sc.querySelector('[data-clrxy]'); if (cx) cx.onclick = clearXY;
  sc.querySelector('[data-copy]').onclick = () => copy(`${x.toFixed(2)}\t${y.toFixed(2)}`);
  sc.querySelector('[data-note]').onclick = () => noteEditor({ par: '', x, y, back: () => showPoint(x, y, latlng, title) });
}
sheet.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeSheet(); });
/* Fiche : croix, toucher la barre pour réduire / agrandir, glisser vers le bas pour réduire puis fermer */
const setPeek = v => { sheet.classList.toggle('peek', v); sheet.scrollTop = 0; };
$('#sX').onclick = closeSheet;
$('#sGrip').onclick = () => setPeek(!sheet.classList.contains('peek'));
{
  let y0 = null, dy = 0, base = 0;
  sheet.addEventListener('touchstart', e => {
    if (!sheet.classList.contains('open') || e.target.closest('#sX')) return;
    const head = e.target.closest('.shead'), peek = sheet.classList.contains('peek');
    if (!head && !peek && sheet.scrollTop > 0) return;
    y0 = e.touches[0].clientY; dy = 0; base = peek ? sheet.offsetHeight - 118 : 0;
  }, { passive: true });
  sheet.addEventListener('touchmove', e => {
    if (y0 == null) return;
    dy = e.touches[0].clientY - y0;
    const t = Math.max(0, base + dy);
    if (t > 0 || base > 0) { sheet.classList.add('drag'); sheet.style.transform = `translateY(${t}px)`; }
  }, { passive: true });
  sheet.addEventListener('touchend', () => {
    if (y0 == null) return;
    const peek = sheet.classList.contains('peek'); y0 = null;
    sheet.classList.remove('drag'); sheet.style.transform = '';
    if (!peek) { if (dy > 160) closeSheet(); else if (dy > 50) setPeek(true); }
    else { if (dy < -40) setPeek(false); else if (dy > 50) closeSheet(); }
  });
}

/* ---------- Recherche ---------- */
// Coordonnées saisies : "410462.54 195539.54", "410462,54 ; 195539,54", "X=410462.54 Y=195539.54", "32.3365, -6.3505" (lat, lon)
function parseXY(s) {
  let t = s.trim().replace(/[xXyY]\s*[=:]/g, ' ').replace(/\b[XY]\b/g, ' ').replace(/[()]/g, ' ').trim();
  if (!/^[-+\d\s.,;\/]+$/.test(t)) return null;
  t = t.replace(/\s*[;\/]\s*/g, ' ').replace(/,\s+/g, ' ').trim();
  let parts = t.split(/\s+/);
  if (parts.length === 1) { const c = t.split(','); if (c.length !== 2) return null; parts = c; }
  if (parts.length !== 2) return null;
  const v = parts.map(p => (p.match(/,/g) || []).length === 1 && !p.includes('.') ? p.replace(',', '.') : p).map(Number);
  if (!v.every(isFinite)) return null;
  const [a, b] = v;
  // latitude / longitude (Maroc : lat 20..37, lon -18..0)
  if (Math.abs(a) <= 180 && Math.abs(b) <= 180 && parts.every(p => /[.,]\d/.test(p))) {
    let lat = a, lon = b; if (a < 0 && b > 0) { lat = b; lon = a; }
    if (Math.abs(lat) > 90) return null;
    const [x, y] = LZ.fwd(lon, lat);
    return { x, y, wgs: true, txt: `${lat.toFixed(6)}, ${lon.toFixed(6)}` };
  }
  if (a < 1000 || b < 1000 || a > 2e6 || b > 2e6) return null;
  return { x: a, y: b, wgs: false, txt: `X ${fmt(a)} · Y ${fmt(b)}` };
}
// Repère du point recherché : épingle rouge (pointe = point exact) + réticule clignotant. Reste affiché jusqu'à effacement.
const gXY = L.layerGroup().addTo(map); let xyMark = null;
const PIN = '<svg width="44" height="60" viewBox="0 0 44 60" aria-hidden="true"><path d="M22 58C22 58 4 35 4 22a18 18 0 1 1 36 0c0 13-18 36-18 36Z" fill="#e8251a" stroke="#fff" stroke-width="3"/><circle cx="22" cy="22" r="7" fill="#fff"/></svg>';
const CROSS = '<span></span><svg width="70" height="70" viewBox="0 0 70 70" aria-hidden="true"><path d="M35 14v14M35 42v14M14 35h14M42 35h14" stroke="#000" stroke-width="5" stroke-linecap="round"/><path d="M35 14v14M35 42v14M14 35h14M42 35h14" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/><circle cx="35" cy="35" r="2.5" fill="#e8251a" stroke="#fff" stroke-width="1.5"/></svg>';
function markXY(c) {
  gXY.clearLayers(); xyMark = c;
  const ll = toLL(c.x, c.y);
  L.marker(ll, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'xyCross', html: CROSS, iconSize: [70, 70], iconAnchor: [35, 35] }) }).addTo(gXY);
  L.marker(ll, { interactive: false, keyboard: false, zIndexOffset: 1000, icon: L.divIcon({ className: 'xyPin', html: PIN, iconSize: [44, 60], iconAnchor: [22, 58] }) }).addTo(gXY);
  $('#xyTxt').textContent = `X ${fmt(c.x)} · Y ${fmt(c.y)}`; $('#xyChip').style.display = 'flex';
}
function clearXY() { gXY.clearLayers(); xyMark = null; $('#xyChip').style.display = 'none'; if (sheetMode === 'point' && $('#sc [data-clrxy]')) closeSheet(); }
function goXY(c) {
  const ll = toLL(c.x, c.y), latlng = L.latLng(ll[0], ll[1]);
  map.setView(ll, Math.max(map.getZoom(), 19));
  const f = findAt(c.x, c.y);
  if (f) showParcel(f, [c.x, c.y]);
  else showPoint(c.x, c.y, latlng, 'Point recherché');
  markXY(c);
}
const res = $('#res'), q = $('#q'); let lastXY = null;
function search() {
  const s = q.value.trim(); res.innerHTML = '';
  if (!s) return;
  const xy = parseXY(s);
  if (xy) { lastXY = xy; res.innerHTML = `<button role="option" data-xy="1"><span><span class="tag" style="background:#1a8cff">XY</span> <span class="n">Aller au point</span></span><small>${esc(xy.txt)}${xy.wgs ? ' (WGS84)' : ''}</small></button>`; return; }
  if (!P.length && !B.length) { res.innerHTML = '<p>Aucune donnée chargée. Ouvrez le menu pour importer un fichier.</p>'; return; }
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
  const ns = norm(s), bh = S.vB ? B.filter(p => !hid(p)).filter(p => norm(p.name).startsWith(ns) || norm(p.name).includes(ns)).slice(0, 20) : [];
  res.innerHTML = (hits.length || bh.length) ? hits.map((f, i) => `<button role="option" data-i="${P.indexOf(f)}"><span>${tag(f.nat)} <span class="n">${esc(f.lab)}</span></span><small>${fmt(f.area, 0)} m²</small></button>`).join('') + bh.map(p => `<button role="option" data-b="${B.indexOf(p)}"><span><span class="tag" style="background:#111">B</span> <span class="n">${esc(p.name)}</span></span><small>Borne / point</small></button>`).join('') + (tot > 50 ? `<p>${tot - 50} autres résultats, précisez la recherche.</p>` : '') : '<p>Aucun résultat.</p>';
}
q.addEventListener('input', search);
$('#sf').addEventListener('submit', e => { e.preventDefault(); const b = res.querySelector('button'); if (b) b.click(); });
res.addEventListener('click', e => {
  const b = e.target.closest('button[data-i],button[data-b],button[data-xy]'); if (!b) return; res.innerHTML = ''; q.blur();
  if (b.dataset.xy) return goXY(lastXY);
  if (b.dataset.b != null) { const p = B[+b.dataset.b]; map.setView(toLL(p.x, p.y), Math.max(map.getZoom(), 19)); showBorne(p); } else showParcel(P[+b.dataset.i]);
});
document.querySelectorAll('.chip').forEach(c => c.addEventListener('click', () => { S.filt = c.dataset.n; save(); document.querySelectorAll('.chip').forEach(x => x.setAttribute('aria-pressed', x === c)); search(); }));
document.querySelectorAll('.chip').forEach(x => x.setAttribute('aria-pressed', x.dataset.n === S.filt));

/* ---------- Repère : pastille ---------- */
$('#xyGo').onclick = () => { if (xyMark) goXY(xyMark); };
$('#xyClr').onclick = clearXY;

/* ---------- Clic carte ---------- */
map.on('click', e => {
  res.innerHTML = '';
  const [x, y] = toXY(e.latlng.lat, e.latlng.lng);
  if (mes.on) return addMes(e.latlng, x, y);
  const np = nearPt(e.latlng);
  if (np) { gPt.clearLayers(); return np.kind === 'b' ? showBorne(np.o) : showNote(np.o); }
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
  else if ((sheetMode === 'borne' || sheetMode === 'point') && cur) { const g = $('#gd'); if (g) g.innerHTML = guide(cur.x, cur.y); }
  firstFix = false;
}
function showGps() {
  if (!gps.pos) return;
  const [x, y] = gps.xy, px = x - (+S.dx || 0), py = y - (+S.dy || 0), f = findAt(px, py);
  sheetMode = 'gps';
  openSheet(`<h2>Ma position</h2><p class="sub">Précision ± ${fmt(gps.acc, 0)} m · ${f ? 'dans ' + esc(f.lab) : 'hors des parcelles chargées'}</p>
    ${coordsHTML(px, py)}
    <div class="row">${f ? `<button class="btn pri" data-open="${P.indexOf(f)}">Fiche ${esc(f.lab)}</button>` : ''}<button class="btn" data-note>+ Note / photo ici</button><button class="btn" data-copy>Copier X, Y</button><button class="btn" data-close>Fermer</button></div>
    <p class="note">Précision d'un GPS de téléphone : quelques mètres. Ne remplace pas un levé GNSS.</p>`);
  sc.querySelector('[data-copy]').onclick = () => copy(`${px.toFixed(2)}\t${py.toFixed(2)}`);
  const o = sc.querySelector('[data-open]'); if (o) o.onclick = () => showParcel(P[+o.dataset.open], [px, py]);
  sc.querySelector('[data-note]').onclick = () => noteEditor({ par: f ? f.lab : '', x: px, y: py, back: showGps });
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
$('#bBase').onclick = showLayers;
function fileList() {
  const m = new Map();
  for (const f of P) { const k = f.src || ''; const o = m.get(k) || { p: 0, b: 0 }; o.p++; m.set(k, o); }
  for (const p of B) { const k = p.src || ''; const o = m.get(k) || { p: 0, b: 0 }; o.b++; m.set(k, o); }
  return [...m.entries()];
}
function showLayers() {
  sheetMode = 'layers'; sel = null; gSel.clearLayers();
  const c = { T: 0, R: 0, DA: 0, '?': 0 }; P.forEach(f => c[f.nat]++);
  const files = fileList();
  const cat = [['vT', 'Titres fonciers (T)', COL.T, c.T], ['vR', 'Réquisitions (R)', COL.R, c.R], ['vDA', 'DA', COL.DA, c.DA], ['vB', 'Bornes / points', '#111', B.length], ['vN', 'Notes de terrain', '#ff6d00', N.length], ['vL', 'Étiquettes des numéros', '#888', null]];
  openSheet(`<h2>Couches</h2><p class="sub">${isDemo ? 'Données de démonstration fictives' : files.length + ' fichier(s) chargé(s)'}</p>
    <div class="seg" role="group" aria-label="Fond de carte">${order.filter(k => k !== 'custom' || S.curl).map(k => `<button data-base="${k}" aria-pressed="${S.base === k}">${esc(bNames[k])}</button>`).join('')}</div>
    <h3 class="lh">Fichiers</h3>
    <div class="files">${files.length ? files.map(([k, o], i) => `<div class="file"><label class="chk"><input type="checkbox" data-src="${i}" ${hid({ src: k }) ? '' : 'checked'}><span><b>${esc(k || (isDemo ? 'Démo' : 'Données importées'))}</b><small>${o.p ? o.p.toLocaleString('fr-FR') + ' parcelle(s)' : ''}${o.p && o.b ? ' · ' : ''}${o.b ? o.b.toLocaleString('fr-FR') + ' borne(s) / point(s)' : ''}</small></span></label><button class="btn" data-fit="${i}">Voir</button><button class="btn red" data-rm="${i}">Retirer</button></div>`).join('') : '<p class="note">Aucun fichier. Ajoutez vos fichiers GeoJSON exportés de QGIS (titres, bornes…).</p>'}</div>
    <div class="row"><label class="btn pri" for="fIn2">+ Ajouter des fichiers</label><input id="fIn2" type="file" multiple hidden></div>
    <p class="note" id="fMsg2">Astuce : sélectionnez titre et borne en une fois (appui long sur le premier fichier, puis touchez le second). Un fichier déjà chargé avec le même nom est remplacé par la nouvelle version.</p>
    <h3 class="lh">Affichage</h3>
    <div class="cats">${cat.map(([k, t, col, n]) => `<label class="chk"><input type="checkbox" data-v="${k}" ${S[k] ? 'checked' : ''}><i class="sw" style="background:${col}"></i><span>${t}${n != null ? ` <small>(${n.toLocaleString('fr-FR')})</small>` : ''}</span></label>`).join('')}</div>
    <div class="row"><button class="btn" data-close>Fermer</button></div>`);
  sc.querySelectorAll('[data-base]').forEach(b => b.onclick = () => { S.base = b.dataset.base; save(); setBase(); $('#base').value = S.base; showLayers(); });
  sc.querySelectorAll('[data-v]').forEach(i => i.onchange = () => { S[i.dataset.v] = i.checked; save(); drawAll(); });
  sc.querySelectorAll('[data-src]').forEach(i => i.onchange = () => { const k = files[+i.dataset.src][0]; S.hide = S.hide || {}; if (i.checked) delete S.hide[k]; else S.hide[k] = true; save(); drawAll(); });
  sc.querySelectorAll('[data-fit]').forEach(b => b.onclick = () => {
    const k = files[+b.dataset.fit][0], list = P.filter(f => (f.src || '') === k).concat(B.filter(p => (p.src || '') === k).map(p => ({ bb: [p.x, p.y, p.x, p.y] })));
    if (list.length) map.fitBounds(bboxLL(list), { padding: [30, 30], maxZoom: 19 });
  });
  sc.querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => {
    if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Confirmer'; return; }
    const k = files[+b.dataset.rm][0];
    P = P.filter(f => (f.src || '') !== k); B = B.filter(p => (p.src || '') !== k); if (S.hide) delete S.hide[k];
    if (!P.length && !B.length) isDemo = false;
    save(); await persist(); drawAll(); showLayers(); toast('Fichier retiré de l\'application');
  });
  $('#fIn2').onchange = async e => { const n = await importFiles([...e.target.files], $('#fMsg2')); e.target.value = ''; if (n) showLayers(); };
}
$('#bFit').onclick = fitAll;

/* ---------- Panneau ---------- */
const panel = $('#panel');
function stat() {
  const c = { T: 0, R: 0, DA: 0, '?': 0 }; P.forEach(f => c[f.nat]++);
  $('#sN').textContent = `${P.length.toLocaleString('fr-FR')} parcelle${P.length > 1 ? 's' : ''}`;
  $('#sD').textContent = (P.length ? `${c.T} T · ${c.R} R · ${c.DA} DA${c['?'] ? ' · ' + c['?'] + ' sans nature' : ''}` : 'Aucune parcelle') + ` · ${B.length} borne(s) / point(s) · ${N.length} note(s)` + (isDemo ? ' · données de démonstration fictives' : '');
  const nn = $('#nN'); if (nn) nn.textContent = `${N.length} note(s), ${N.reduce((s, n) => s + n.photos.length, 0)} photo(s)`;
}
function syncForm() {
  $('#zone').value = S.zone; $('#dx').value = S.dx; $('#dy').value = S.dy; $('#base').value = S.base; $('#curl').value = S.curl;
  ['vT', 'vR', 'vDA', 'vL', 'vB', 'vN'].forEach(k => $('#' + k).checked = !!S[k]); $('#zmax').value = S.zmax;
}
$('#bMenu').onclick = () => { syncForm(); stat(); panel.classList.add('open'); offEstimate(); offStorage(); };
$('#bOff').onclick = offStart;
$('#bOffClr').onclick = async () => { try { await caches.delete(TILES); } catch (e) {} offStorage(); toast('Images hors connexion supprimées'); };
$('#bExpN').onclick = exportNotes;
$('#bClrN').onclick = async () => { const b = $('#bClrN'); if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Confirmer : effacer toutes les notes'; setTimeout(() => { b.textContent = 'Effacer les notes'; delete b.dataset.sure; }, 4000); return; } N = []; await saveNotes(); drawPts(); b.textContent = 'Effacer les notes'; delete b.dataset.sure; toast('Notes effacées'); };
$('#base').addEventListener('change', offEstimate);
$('#bClose').onclick = () => { panel.classList.remove('open'); drawAll(); };
$('#zone').onchange = e => {
  const nz = +e.target.value; if (nz === S.zone) return;
  // reprojeter les données dans la nouvelle zone
  const nl = Lambert.make(nz);
  const rp = (x, y) => { const g = LZ.inv(x, y); return nl.fwd(g[0], g[1]); };
  P = P.map(f => finish({ ...f, polys: f.polys.map(p => p.map(r => r.map(c => rp(c[0], c[1])))) }));
  B.forEach(p => { [p.x, p.y] = rp(p.x, p.y); }); N.forEach(n => { [n.x, n.y] = rp(n.x, n.y); }); saveNotes();
  S.zone = nz; LZ = nl; save(); persist(); toast('Zone : ' + LZ.name);
};
['dx', 'dy'].forEach(k => $('#' + k).oninput = e => { S[k] = parseFloat(String(e.target.value).replace(',', '.')) || 0; save(); });
$('#bCal0').onclick = () => { S.dx = S.dy = 0; save(); syncForm(); toast('Calage remis à zéro'); };
$('#base').onchange = e => { S.base = e.target.value; save(); setBase(); };
$('#curl').onchange = e => { S.curl = e.target.value.trim(); save(); if (S.base === 'custom') setBase(); };
['vT', 'vR', 'vDA', 'vL', 'vB', 'vN'].forEach(k => $('#' + k).onchange = e => { S[k] = e.target.checked; save(); });
$('#zmax').onchange = e => { S.zmax = +e.target.value; save(); offEstimate(); };

async function persist() {
  try { await DB.set('parcels', { zone: S.zone, demo: isDemo, P: P.map(({ nat, num, ind, cpl, props, polys, src }) => ({ nat, num, ind, cpl, props, polys, src })), B }); }
  catch (e) { toast('Stockage local indisponible : les données seront perdues à la fermeture'); }
}
// Import : chaque fichier est une couche. Réimporter un fichier du même nom remplace son ancienne version ; les autres fichiers restent.
async function importFiles(files, msg) {
  if (!files.length) return;
  msg.textContent = 'Lecture…';
  let nP = 0, nB = 0, skip = 0, noNum = 0; const err = [];
  // Lire tous les fichiers tout de suite : l'iPhone peut effacer sa copie temporaire pendant le traitement d'un gros fichier
  const MAXMB = 150;
  const texts = await Promise.all(files.map(f => f.size > MAXMB * 1048576 ? Promise.resolve(new Error(`fichier trop volumineux (${Math.round(f.size / 1048576)} Mo, maximum ${MAXMB} Mo sur téléphone). Dans QGIS, réexportez-le avec seulement les champs utiles, COORDINATE_PRECISION = 2 et uniquement votre zone de travail`)) : f.text().catch(x => x)));
  for (const [k, file] of files.entries()) {
    try {
      if (texts[k] instanceof Error) throw new Error(/volumineux/.test(texts[k].message) ? texts[k].message : 'fichier illisible, choisissez-le à nouveau seul (' + texts[k].message + ')');
      const r = parseGeoJSON(JSON.parse(texts[k]), file.name); texts[k] = null;
      if (!r.out.length && !r.pts.length) { err.push(`${file.name} : aucune parcelle ni point`); continue; }
      if (isDemo) { P = []; B = []; isDemo = false; }
      P = P.filter(f => f.src !== file.name).concat(r.out); B = B.filter(p => p.src !== file.name).concat(r.pts);
      if (S.hide) delete S.hide[file.name];
      nP += r.out.length; nB += r.pts.length; skip += r.skip; noNum += r.out.filter(f => !f.num).length;
    } catch (x) { err.push(`${file.name} : ${x.message}`); }
  }
  save();
  msg.textContent = `${nP.toLocaleString('fr-FR')} parcelle(s) et ${nB.toLocaleString('fr-FR')} borne(s) / point(s) importé(s)` + (skip ? `, ${skip} entité(s) ignorée(s) (lignes)` : '') + (noNum ? `. ${noNum} parcelle(s) sans numéro reconnu : vérifiez les noms de champs (nature, numero, indice).` : '.') + (err.length ? ' Erreurs : ' + err.join(' ; ') : '');
  await persist(); stat(); drawAll();
  if (nP || nB) { toast(msg.textContent); panel.classList.remove('open'); fitAll(); }
  return nP + nB;
}
$('#fIn').onchange = async e => { await importFiles([...e.target.files], $('#fMsg')); e.target.value = ''; };
$('#bDemo').onclick = async () => { P = demo().map(f => (f.src = 'Démo', f)); B = demoB().map(p => (p.src = 'Démo', p)); isDemo = true; if (S.zone !== 26191) { S.zone = 26191; LZ = Lambert.make(26191); save(); syncForm(); } await persist(); panel.classList.remove('open'); drawAll(); fitAll(); };
$('#bClear').onclick = () => {
  const b = $('#bClear');
  if (b.dataset.sure) { P = []; B = []; isDemo = false; persist(); stat(); drawAll(); closeSheet(); b.textContent = 'Tout effacer'; delete b.dataset.sure; toast('Données effacées'); }
  else { b.dataset.sure = 1; b.textContent = 'Confirmer l\'effacement'; setTimeout(() => { b.textContent = 'Tout effacer'; delete b.dataset.sure; }, 4000); }
};

/* ---------- Bornes / points ---------- */
function demoB() {
  // bornes fictives aux sommets des deux premières parcelles de démo
  const out = []; let k = 1;
  for (const f of P.slice(0, 2)) for (const c of f.polys[0][0]) {
    if (out.some(o => Math.hypot(o.x - c[0], o.y - c[1]) < 0.01)) continue;
    out.push({ x: c[0], y: c[1], name: 'B' + k, props: { nom: 'B' + k, source: 'démo fictive' } }); k++;
  }
  return out;
}
const GR = 200 / Math.PI;
function guide(x, y) {
  if (!gps.pos) return '<p class="note">Activez le GPS pour afficher la distance et le gisement depuis votre position.</p>';
  const mx = gps.xy[0] - (+S.dx || 0), my = gps.xy[1] - (+S.dy || 0), dx = x - mx, dy = y - my;
  const d = Math.hypot(dx, dy); let g = Math.atan2(dx, dy) * GR; if (g < 0) g += 400;
  const arrow = `<svg viewBox="0 0 40 40" width="44" height="44" aria-hidden="true" style="transform:rotate(${(g * 0.9).toFixed(1)}deg)"><path d="M20 3 31 34 20 27 9 34Z" fill="currentColor"/></svg>`;
  return `<div class="big guide"><div><b>${d < 1000 ? fmt(d, 1) + ' m' : fmt(d / 1000, 2) + ' km'}</b><span>Distance depuis ma position (± ${fmt(gps.acc, 0)} m)</span></div><div class="gis">${arrow}<span><b>${fmt(g, 2)} gr</b><span>Gisement (nord du quadrillage)</span></span></div></div>`;
}
function showBorne(p) {
  sheetMode = 'borne'; sel = null; gSel.clearLayers(); gPt.clearLayers(); cur = p;
  const ll = toLL(p.x, p.y), f = findAt(p.x, p.y);
  L.circleMarker(ll, { radius: 10, color: '#ffeb3b', weight: 4, fill: false, interactive: false }).addTo(gPt);
  const extra = Object.entries(p.props || {}).filter(([k, v]) => v != null && v !== '').slice(0, 30);
  openSheet(`<h2><span class="tag" style="background:#111">B</span> ${esc(p.name)}</h2>
    <p class="sub">Borne / point importé${f ? ' · dans ' + esc(f.lab) : ''}</p>
    ${coordsHTML(p.x, p.y)}<div id="gd">${guide(p.x, p.y)}</div>
    <div class="row">${navLinks(ll[0], ll[1])}<button class="btn" data-copy>Copier X, Y</button><button class="btn pri" data-note>+ Note / photo</button></div>
    ${notesHTML(N.filter(n => n.bor === p.name))}
    ${extra.length ? `<details><summary>Attributs</summary><dl class="kv">${extra.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></details>` : ''}
    <div class="row"><button class="btn" data-close>Fermer</button></div>`);
  sc.querySelector('[data-copy]').onclick = () => copy(`${p.name}\t${p.x.toFixed(2)}\t${p.y.toFixed(2)}`);
  sc.querySelector('[data-note]').onclick = () => noteEditor({ par: f ? f.lab : '', bor: p.name, x: p.x, y: p.y, back: () => showBorne(p) });
  bindNotes(() => showBorne(p));
}
let cur = null;

/* ---------- Notes et photos de terrain ---------- */
const pad = n => String(n).padStart(2, '0');
const now = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const purl = new WeakMap();
const phURL = ph => { if (!purl.has(ph)) purl.set(ph, URL.createObjectURL(new Blob([ph.b], { type: ph.ty || 'image/jpeg' }))); return purl.get(ph); };
async function saveNotes() { try { await DB.set('notes', N); } catch (e) { toast('Enregistrement des notes impossible sur cet appareil'); } stat(); }
function notesHTML(list) {
  if (!list.length) return '';
  return `<details open><summary>Notes de terrain (${list.length})</summary><div class="notes">${list.map(n => `<button class="nt" data-nid="${esc(n.id)}"><span><b>${esc(n.t)}</b> ${esc((n.txt || '').slice(0, 90)) || '<i>(sans texte)</i>'}</span><span class="th">${n.photos.slice(0, 3).map(ph => `<img src="${phURL(ph)}" alt="">`).join('')}</span></button>`).join('')}</div></details>`;
}
function bindNotes(back) { sc.querySelectorAll('[data-nid]').forEach(b => b.onclick = () => showNote(N.find(n => n.id === b.dataset.nid), back)); }
function showNote(n, back) {
  if (!n) return;
  sheetMode = 'note'; sel = null; gSel.clearLayers(); gPt.clearLayers();
  const ll = toLL(n.x, n.y);
  L.circleMarker(ll, { radius: 11, color: '#ffeb3b', weight: 4, fill: false, interactive: false }).addTo(gPt);
  openSheet(`<h2>Note de terrain</h2><p class="sub">${esc(n.t)}${n.par ? ' · ' + esc(n.par) : ''}${n.bor ? ' · borne ' + esc(n.bor) : ''}${n.gps ? ' · position GPS' : ''}</p>
    ${n.txt ? `<p class="ntxt">${esc(n.txt)}</p>` : ''}
    ${n.photos.length ? `<div class="grid">${n.photos.map((ph, i) => `<button class="ph" data-ph="${i}"><img src="${phURL(ph)}" alt="Photo ${i + 1}"></button>`).join('')}</div>` : ''}
    ${coordsHTML(n.x, n.y)}
    <div class="row"><button class="btn pri" data-a="edit">Modifier</button><button class="btn red" data-a="del">Supprimer</button>${back ? '<button class="btn" data-a="back">Retour</button>' : ''}<button class="btn" data-close>Fermer</button></div>`);
  sc.querySelectorAll('[data-ph]').forEach(b => b.onclick = () => viewer(phURL(n.photos[+b.dataset.ph])));
  sc.querySelector('[data-a=edit]').onclick = () => noteEditor({ note: n, back: () => showNote(n, back) });
  const bb = sc.querySelector('[data-a=back]'); if (bb) bb.onclick = back;
  const del = sc.querySelector('[data-a=del]');
  del.onclick = async () => {
    if (!del.dataset.sure) { del.dataset.sure = 1; del.textContent = 'Confirmer la suppression'; return; }
    N = N.filter(o => o !== n); await saveNotes(); drawPts(); back ? back() : closeSheet(); toast('Note supprimée');
  };
}
async function shrink(file) {
  try {
    const url = URL.createObjectURL(file), img = new Image(); img.src = url; await img.decode();
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement('canvas'); cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url);
    const blob = await new Promise(ok => cv.toBlob(ok, 'image/jpeg', 0.82));
    return { b: await blob.arrayBuffer(), ty: 'image/jpeg' };
  } catch (e) { return { b: await file.arrayBuffer(), ty: file.type || 'image/jpeg' }; }
}
function noteEditor(o) {
  const n = o.note, ph = n ? n.photos.slice() : [];
  let x = n ? n.x : o.x, y = n ? n.y : o.y, useGps = n ? !!n.gps : false;
  sheetMode = 'edit';
  const render = () => {
    openSheet(`<h2>${n ? 'Modifier la note' : 'Nouvelle note'}</h2><p class="sub">${esc((n ? n.par : o.par) || 'Hors parcelle')}${(n ? n.bor : o.bor) ? ' · borne ' + esc(n ? n.bor : o.bor) : ''}</p>
      <label class="lab" for="nTxt">Observation</label>
      <textarea id="nTxt" rows="4" placeholder="Constat, borne retrouvée ou manquante, clôture, construction, déclaration…">${esc(n ? n.txt : (o.draft || ''))}</textarea>
      <div class="row"><label class="btn" for="nCam">Prendre une photo</label><label class="btn" for="nGal">Galerie</label>
        <input id="nCam" type="file" accept="image/*" capture="environment" hidden><input id="nGal" type="file" accept="image/*" multiple hidden></div>
      <div class="grid" id="nPh">${ph.map((p, i) => `<div class="ph"><img src="${phURL(p)}" alt=""><button data-rm="${i}" aria-label="Retirer la photo">×</button></div>`).join('')}</div>
      <p class="note">Position : X ${fmt(x)} · Y ${fmt(y)}${useGps ? ' (GPS)' : ''}</p>
      ${gps.pos ? '<div class="row"><button class="btn" data-a="gps">Placer à ma position GPS</button></div>' : ''}
      <div class="row"><button class="btn pri" data-a="ok">Enregistrer</button><button class="btn" data-a="cancel">Annuler</button></div>`);
    const txt = $('#nTxt');
    const add = async e => { o.draft = txt.value; if (n) n._draft = txt.value; for (const f of e.target.files) ph.push(await shrink(f)); render(); if (n) $('#nTxt').value = n._draft; };
    $('#nCam').onchange = add; $('#nGal').onchange = add;
    sc.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { o.draft = txt.value; if (n) n._draft = txt.value; ph.splice(+b.dataset.rm, 1); render(); if (n) $('#nTxt').value = n._draft; });
    const g = sc.querySelector('[data-a=gps]');
    if (g) g.onclick = () => { o.draft = txt.value; if (n) n._draft = txt.value; x = gps.xy[0] - (+S.dx || 0); y = gps.xy[1] - (+S.dy || 0); useGps = true; render(); if (n) $('#nTxt').value = n._draft; };
    sc.querySelector('[data-a=cancel]').onclick = () => { if (n) delete n._draft; o.back ? o.back() : closeSheet(); };
    sc.querySelector('[data-a=ok]').onclick = async () => {
      const t = $('#nTxt').value.trim();
      if (!t && !ph.length) return toast('Ajoutez un texte ou une photo');
      if (n) { n.txt = t; n.photos = ph; n.x = x; n.y = y; n.gps = useGps; delete n._draft; }
      else N.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), t: now(), txt: t, x, y, gps: useGps, par: o.par || '', bor: o.bor || '', photos: ph });
      await saveNotes(); drawPts(); toast('Note enregistrée'); o.back ? o.back() : closeSheet();
    };
  };
  render();
}
const pv = $('#pv');
function viewer(src) { pv.querySelector('img').src = src; pv.classList.add('open'); }
pv.onclick = () => pv.classList.remove('open');

/* ---------- Exports ---------- */
const safe = s => String(s || 'sans-nom').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-|-$/g, '') || 'sans-nom';
async function dl(name, blob) {
  const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
  if (navigator.canShare && matchMedia('(pointer:coarse)').matches) {
    try { if (navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; } }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
  toast('Fichier enregistré : ' + name);
}
function ringOf(f) { return f.polys[0][0]; }
function expCSV(f) {
  const r = ringOf(f);
  const rows = ['Sommet;X;Y;Cote_m', ...r.map((c, i) => { const n = r[(i + 1) % r.length]; return `S${i + 1};${c[0].toFixed(2)};${c[1].toFixed(2)};${Math.hypot(n[0] - c[0], n[1] - c[1]).toFixed(2)}`; })];
  dl(`${safe(f.lab)}_sommets_EPSG${S.zone}.csv`, new Blob(['﻿' + rows.join('\r\n') + '\r\n'], { type: 'text/csv' }));
}
function expDXF(f) {
  const L8 = (...a) => a.join('\n');
  const out = [L8('0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '6', '0', 'ENDSEC'), L8('0', 'SECTION', '2', 'ENTITIES')];
  f.polys.forEach(p => p.forEach(r => {
    out.push(L8('0', 'POLYLINE', '8', 'PARCELLE', '66', '1', '70', '1', '10', '0', '20', '0', '30', '0'));
    r.forEach(c => out.push(L8('0', 'VERTEX', '8', 'PARCELLE', '10', c[0].toFixed(3), '20', c[1].toFixed(3), '30', '0')));
    out.push(L8('0', 'SEQEND', '8', 'PARCELLE'));
  }));
  ringOf(f).forEach((c, i) => {
    out.push(L8('0', 'POINT', '8', 'SOMMETS', '10', c[0].toFixed(3), '20', c[1].toFixed(3), '30', '0'));
    out.push(L8('0', 'TEXT', '8', 'SOMMETS', '10', (c[0] + 0.3).toFixed(3), '20', (c[1] + 0.3).toFixed(3), '30', '0', '40', '0.5', '1', 'S' + (i + 1)));
  });
  out.push(L8('0', 'TEXT', '8', 'ETIQUETTE', '10', f.c[0].toFixed(3), '20', f.c[1].toFixed(3), '30', '0', '40', '1.0', '72', '1', '11', f.c[0].toFixed(3), '21', f.c[1].toFixed(3), '31', '0', '1', f.lab));
  out.push(L8('0', 'ENDSEC', '0', 'EOF'));
  dl(`${safe(f.lab)}_EPSG${S.zone}.dxf`, new Blob([out.join('\n') + '\n'], { type: 'application/dxf' }));
}
// ZIP sans compression (photos déjà compressées)
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u) { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zip(files) {
  const enc = new TextEncoder(), d = new Date();
  const tm = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dt = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const parts = [], cen = []; let off = 0;
  for (const f of files) {
    const nm = enc.encode(f.name), data = f.data instanceof Uint8Array ? f.data : new Uint8Array(f.data), crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, tm, 2], [12, dt, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, nm.length, 2], [28, 0, 2]].forEach(([o, v, s]) => s === 4 ? h.setUint32(o, v, true) : h.setUint16(o, v, true));
    parts.push(h, nm, data);
    const c = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, tm, 2], [14, dt, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, nm.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, off, 4]].forEach(([o, v, s]) => s === 4 ? c.setUint32(o, v, true) : c.setUint16(o, v, true));
    cen.push(c, nm);
    off += 30 + nm.length + data.length;
  }
  const cs = cen.reduce((s, p) => s + p.byteLength, 0), e = new DataView(new ArrayBuffer(22));
  [[0, 0x06054b50, 4], [4, 0, 2], [6, 0, 2], [8, files.length, 2], [10, files.length, 2], [12, cs, 4], [16, off, 4], [20, 0, 2]].forEach(([o, v, s]) => s === 4 ? e.setUint32(o, v, true) : e.setUint16(o, v, true));
  return new Blob([...parts, ...cen, e], { type: 'application/zip' });
}
async function exportNotes() {
  if (!N.length) return toast('Aucune note à exporter');
  const enc = new TextEncoder(), files = [], feats = [], rows = ['id;date;parcelle;borne;X;Y;position;observation;photos'];
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  for (const n of N) {
    const names = n.photos.map((p, i) => `photos/${safe(n.par || n.bor || 'point')}_${n.id}_${i + 1}.jpg`);
    n.photos.forEach((p, i) => files.push({ name: names[i], data: p.b }));
    rows.push([n.id, n.t, q(n.par), q(n.bor), n.x.toFixed(2), n.y.toFixed(2), n.gps ? 'GPS' : 'carte', q(n.txt), q(names.join(', '))].join(';'));
    feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [+n.x.toFixed(3), +n.y.toFixed(3)] }, properties: { id: n.id, date: n.t, parcelle: n.par, borne: n.bor, position: n.gps ? 'GPS' : 'carte', observation: n.txt, photos: names.join(', '), photo1: names[0] || '' } });
  }
  files.unshift(
    { name: 'notes_terrain.csv', data: enc.encode('﻿' + rows.join('\r\n') + '\r\n') },
    { name: 'notes_terrain.geojson', data: enc.encode(JSON.stringify({ type: 'FeatureCollection', name: 'notes_terrain', crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::' + S.zone } }, features: feats }, null, 1)) },
    { name: 'LISEZMOI.txt', data: enc.encode(`Notes de terrain exportées le ${now()}\r\nCoordonnées : ${LZ.name}\r\nnotes_terrain.geojson : couche de points à ouvrir dans QGIS (le champ photo1 donne le chemin relatif de la première photo).\r\nnotes_terrain.csv : tableau (séparateur point-virgule).\r\nphotos/ : photos JPEG.\r\nPositions GPS de téléphone : précision de quelques mètres.\r\n`) });
  const d = new Date();
  await dl(`notes_terrain_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}.zip`, zip(files));
}

/* ---------- Zone hors connexion ---------- */
const TILES = 'cad-tiles-v1';
const OFF_TPL = {
  esri: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
  esril: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'],
  osm: [], custom: []
};
const tx = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z);
const ty = (lat, z) => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z); };
function offList() {
  const tpl = S.base === 'custom' ? (S.curl ? [S.curl] : OFF_TPL.esri) : OFF_TPL[S.base];
  const b = map.getBounds(), z0 = Math.max(10, Math.floor(map.getZoom()) - 3), z1 = Math.max(z0, +S.zmax || 19), out = [];
  for (let z = z0; z <= z1; z++) {
    const x0 = tx(b.getWest(), z), x1 = tx(b.getEast(), z), y0 = ty(b.getNorth(), z), y1 = ty(b.getSouth(), z);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (const t of tpl) out.push(t.replace('{z}', z).replace('{x}', x).replace('{y}', y).replace('{s}', 'a').replace('{r}', ''));
    if (out.length > 20000) break;
  }
  return { out, z0, z1, n: tpl.length };
}
const MAXOFF = 6000;
function offEstimate() {
  const el = $('#offInfo'); if (!el) return;
  if (S.base === 'osm') { el.textContent = 'Le fond OpenStreetMap ne peut pas être téléchargé en masse (règles d\'usage OSM). Choisissez le fond satellite.'; $('#bOff').disabled = true; return; }
  const { out, z0, z1 } = offList();
  $('#bOff').disabled = out.length > MAXOFF;
  el.textContent = out.length > MAXOFF ? `Zone trop grande (${out.length > 20000 ? 'plus de 20 000' : out.length.toLocaleString('fr-FR')} images). Rapprochez la carte de votre secteur ou baissez le zoom maximal.` : `Zone affichée : ${out.length.toLocaleString('fr-FR')} images (zoom ${z0} à ${z1}), environ ${Math.max(1, Math.round(out.length * 0.025))} Mo.`;
}
let offRun = null;
async function offStart() {
  if (!('caches' in window)) return toast('Mode hors connexion indisponible sur ce navigateur');
  if (offRun) { offRun.stop = true; return; }
  const { out } = offList(); if (!out.length || out.length > MAXOFF) return;
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) {}
  const run = offRun = { stop: false }, cache = await caches.open(TILES), bar = $('#offBar'), btn = $('#bOff');
  let done = 0, ok = 0, fail = 0, i = 0;
  btn.textContent = 'Arrêter'; bar.style.display = 'block';
  const upd = () => { bar.firstElementChild.style.width = (done / out.length * 100).toFixed(1) + '%'; $('#offInfo').textContent = `${done.toLocaleString('fr-FR')} / ${out.length.toLocaleString('fr-FR')} images${fail ? ` · ${fail} échec(s)` : ''}`; };
  const worker = async () => {
    while (!run.stop && i < out.length) {
      const u = out[i++];
      try {
        if (!(await cache.match(u))) {
          let r; try { r = await fetch(u, { mode: 'cors' }); } catch (e) { r = await fetch(u, { mode: 'no-cors' }); }
          if (r.ok || r.type === 'opaque') { await cache.put(u, r); ok++; } else fail++;
        } else ok++;
      } catch (e) { fail++; }
      done++; if (done % 10 === 0 || done === out.length) upd();
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  upd(); offRun = null; btn.textContent = 'Télécharger la zone affichée';
  toast(run.stop ? 'Téléchargement arrêté' : `Zone prête hors connexion (${ok.toLocaleString('fr-FR')} images)`);
  offStorage();
}
async function offStorage() {
  const el = $('#offSto'); if (!el) return;
  try {
    const n = 'caches' in window ? (await (await caches.open(TILES)).keys()).length : 0;
    const e = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null;
    el.textContent = `${n.toLocaleString('fr-FR')} images en cache` + (e ? ` · ${fmt((e.usage || 0) / 1048576, 0)} Mo utilisés sur l'appareil` : '');
  } catch (x) { el.textContent = ''; }
}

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
      P = d.P.map(finish); isDemo = !!d.demo;
    }
    if (d && d.B) B = d.B;
    try { N = (await DB.get('notes')) || []; } catch (x) {}
    drawAll();
    if (!P.length && !B.length) toast('Ouvrez le menu ☰ pour importer vos parcelles ou charger la démo');
  } catch (e) { stat(); }
})();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
