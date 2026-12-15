'use strict';
/* Thai Road GPS - browser-only navigation prototype.
   Map: MapLibre + OpenFreeMap. Routing: Valhalla demo (fallback OSRM demo). Search: Photon. */

const STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const TILEJSON = 'https://tiles.openfreemap.org/planet';
const BANGKOK = [100.5018, 13.7563];
const $ = id => document.getElementById(id);
const rad = Math.PI / 180;

/* ---------- state ---------- */
const S = {
  mode: 'car', lang: 'en', fix: null, dest: null, route: null,
  nav: false, sim: null, follow: true, lastIdx: 0, offCount: 0,
  spoken: {}, lastReroute: 0, insetStep: -1, watchId: null, wake: null, lastSnap: null
};

/* ---------- geo helpers ---------- */
function hav(a, b) {
  const dLat = (b[1] - a[1]) * rad, dLon = (b[0] - a[0]) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(s));
}
function bearing(a, b) {
  const dl = (b[0] - a[0]) * rad;
  const y = Math.sin(dl) * Math.cos(b[1] * rad);
  const x = Math.cos(a[1] * rad) * Math.sin(b[1] * rad) - Math.sin(a[1] * rad) * Math.cos(b[1] * rad) * Math.cos(dl);
  return (Math.atan2(y, x) / rad + 360) % 360;
}
function projectSeg(p, a, b) {
  const kx = Math.cos(p[1] * rad) * 111320, ky = 110540;
  const ax = (a[0] - p[0]) * kx, ay = (a[1] - p[1]) * ky, bx = (b[0] - p[0]) * kx, by = (b[1] - p[1]) * ky;
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
  return { t, dist: Math.hypot(ax + t * dx, ay + t * dy) };
}
function decodePoly(str, prec) {
  let i = 0, lat = 0, lon = 0; const out = [], f = Math.pow(10, prec);
  while (i < str.length) {
    let b, s = 0, r = 0;
    do { b = str.charCodeAt(i++) - 63; r |= (b & 31) << s; s += 5; } while (b >= 32);
    lat += (r & 1) ? ~(r >> 1) : r >> 1; s = 0; r = 0;
    do { b = str.charCodeAt(i++) - 63; r |= (b & 31) << s; s += 5; } while (b >= 32);
    lon += (r & 1) ? ~(r >> 1) : r >> 1;
    out.push([lon / f, lat / f]);
  }
  return out;
}
function pointAt(route, d) {
  const c = route.cum; d = Math.max(0, Math.min(d, c[c.length - 1]));
  let i = Math.min(route.coords.length - 2, Math.max(0, bsearch(c, d)));
  const seg = c[i + 1] - c[i] || 1, t = (d - c[i]) / seg, a = route.coords[i], b = route.coords[i + 1];
  return { pt: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], i, hdg: bearing(a, b) };
}
function bsearch(arr, v) { let lo = 0, hi = arr.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (arr[m] <= v) lo = m; else hi = m - 1; } return lo; }
function slice(route, d0, d1) {
  const out = [pointAt(route, d0).pt];
  for (let i = 0; i < route.coords.length; i++) if (route.cum[i] > d0 && route.cum[i] < d1) out.push(route.coords[i]);
  out.push(pointAt(route, d1).pt); return out;
}

/* ---------- text (EN / TH) ---------- */
const DIR_EN = { via: 'Stop reached', depart: 'Head out', straight: 'Continue straight', 'slight-right': 'Bear right', right: 'Turn right', 'sharp-right': 'Sharp right', uturn: 'Make a U-turn', 'sharp-left': 'Sharp left', left: 'Turn left', 'slight-left': 'Bear left', roundabout: 'Take the roundabout', arrive: 'You have arrived' };
const DIR_TH = { via: 'ถึงจุดแวะแล้ว', depart: 'เริ่มเดินทาง', straight: 'ตรงไป', 'slight-right': 'เฉียงขวา', right: 'เลี้ยวขวา', 'sharp-right': 'เลี้ยวขวาหักศอก', uturn: 'ยูเทิร์น', 'sharp-left': 'เลี้ยวซ้ายหักศอก', left: 'เลี้ยวซ้าย', 'slight-left': 'เฉียงซ้าย', roundabout: 'เข้าวงเวียน', arrive: 'ถึงที่หมายแล้ว' };
const ANGLE = { via: 0, depart: 0, straight: 0, 'slight-right': 45, right: 90, 'sharp-right': 135, uturn: 180, 'sharp-left': -135, left: -90, 'slight-left': -45, roundabout: 0, arrive: 0 };
function fmtDist(m) {
  if (m >= 1000) return (m / 1000).toFixed(m >= 10000 ? 0 : 1) + ' km';
  return (m >= 100 ? Math.round(m / 10) * 10 : Math.round(m / 5) * 5) + ' m';
}
/* UI strings (screen language follows the EN/TH button) */
const I18N = {
  en: { multi: 'Start & stops (A–D)', fs: '⛶ Full screen', fsHint: 'Full screen: on iPhone tap Share, then Add to Home Screen, and open the app from your home screen.', myloc: 'My location', ptStart: 'Start', ptDest: 'Destination', ptStop: 'Stop', needStart: 'No GPS yet. Allow location, or turn on "Start & stops" in ⚙ options and pick a start A.', startSet: 'Start set. Now pick the destination.', tapMap: 'Tap the map or search to set point', viewroad: 'View: Road', viewwide: 'View: Wide', viewtop: 'View: Top', keepOn: 'Keep screen on', gmap: 'Traffic in Google Maps', search: 'Search place (Thailand)...', noToll: 'Avoid tolls', noHw: 'Avoid highways', voice: 'Voice', hint: 'Tap the map or search to pick a destination', go: 'Go', sim: 'Simulate', stop: 'Stop', recenter: 'Recenter', last: 'Last route', offline: 'Offline maps', pause: 'Pause', resume: 'Resume', skip: 'Next turn', offroute: 'Go off route', offTitle: 'Offline maps', r10: '10 km around me', r25: '25 km around me', r50: '50 km around me', download: 'Download', deleteAll: 'Delete all', close: 'Close', car: 'Car', moto: 'Moto', finding: 'Finding route...', then: 'Then ', left: 'left', min: 'min', rerouting: 'Rerouting...', noSaved: 'No saved route', searchFail: 'Search unavailable', routeFail: 'Could not get a route (offline or API busy)', pin: 'Dropped pin', selected: 'selected', saved: 'Saved route', drift: 'Drifting off route...' },
  th: { multi: 'ต้นทาง/จุดแวะ (A–D)', fs: '⛶ เต็มจอ', fsHint: 'เต็มจอ: บน iPhone แตะปุ่มแชร์ แล้วเลือก เพิ่มไปยังหน้าจอโฮม จากนั้นเปิดแอปจากหน้าจอโฮม', myloc: 'ตำแหน่งฉัน', ptStart: 'ต้นทาง', ptDest: 'ปลายทาง', ptStop: 'จุดแวะ', needStart: 'ยังไม่มี GPS กรุณาอนุญาตตำแหน่ง หรือเปิด "ต้นทาง/จุดแวะ" ในตัวเลือก ⚙ แล้วเลือกต้นทาง A', startSet: 'ตั้งต้นทางแล้ว เลือกปลายทาง', tapMap: 'แตะแผนที่หรือค้นหาเพื่อตั้งจุด', viewroad: 'มุมมอง: ถนน', viewwide: 'มุมมอง: กว้าง', viewtop: 'มุมมอง: จากบน', keepOn: 'เปิดหน้าจอค้างไว้', gmap: 'ดูการจราจรใน Google Maps', search: 'ค้นหาสถานที่ (ประเทศไทย)...', noToll: 'เลี่ยงทางด่วน/ค่าผ่านทาง', noHw: 'เลี่ยงทางหลวง', voice: 'เสียงนำทาง', hint: 'แตะแผนที่หรือค้นหาเพื่อเลือกปลายทาง', go: 'เริ่ม', sim: 'จำลอง', stop: 'หยุด', recenter: 'กลับตำแหน่งฉัน', last: 'เส้นทางล่าสุด', offline: 'แผนที่ออฟไลน์', pause: 'หยุดชั่วคราว', resume: 'เล่นต่อ', skip: 'ทางแยกถัดไป', offroute: 'ออกนอกเส้นทาง', offTitle: 'แผนที่ออฟไลน์', r10: 'รอบตัว 10 กม.', r25: 'รอบตัว 25 กม.', r50: 'รอบตัว 50 กม.', download: 'ดาวน์โหลด', deleteAll: 'ลบทั้งหมด', close: 'ปิด', car: 'รถยนต์', moto: 'มอเตอร์ไซค์', finding: 'กำลังหาเส้นทาง...', then: 'จากนั้น ', left: 'เหลือ', min: 'นาที', rerouting: 'กำลังคำนวณเส้นทางใหม่...', noSaved: 'ไม่มีเส้นทางที่บันทึกไว้', searchFail: 'ค้นหาไม่ได้', routeFail: 'หาเส้นทางไม่ได้ (ออฟไลน์หรือเซิร์ฟเวอร์ไม่ว่าง)', pin: 'ปักหมุด', selected: 'ถูกเลือกแล้ว', saved: 'เส้นทางที่บันทึก', drift: 'กำลังออกนอกเส้นทาง...' }
};
function T(k) { return (I18N[S.lang] || I18N.en)[k] || I18N.en[k] || k; }
function applyLang() {
  document.documentElement.lang = S.lang;
  document.querySelectorAll('[data-i]').forEach(e => { e.textContent = T(e.dataset.i); });
  document.querySelectorAll('[data-ph]').forEach(e => { e.placeholder = T(e.dataset.ph); });
  $('modeBtn').textContent = T(S.mode === 'car' ? 'car' : 'moto');
  $('viewBtn').textContent = T('view' + S.view);
  $('langBtn').textContent = S.lang === 'th' ? 'ไทย' : 'EN';
  if (S.sim) $('pauseBtn').textContent = T(S.sim.paused ? 'resume' : 'pause');
  if (S.nav && S.lastSnap) updateBanner(S.lastSnap.along);
}

/* Street names: Thai (OSM name) plus English read from the rendered map labels when available */
const enCache = {};
function enName(st) {
  if (!st.name) return '';
  if (enCache[st.name]) return enCache[st.name];
  try {
    const p = map.project(st.point);
    for (const f of map.queryRenderedFeatures([[p.x - 80, p.y - 80], [p.x + 80, p.y + 80]])) {
      const pr = f.properties || {};
      const en = pr['name:en'] || pr['name:latin'];
      if (en && en !== st.name && (pr.name === st.name || pr['name:th'] === st.name)) return (enCache[st.name] = en);
    }
  } catch (e) { }
  return '';
}
function nameText(st, voice) {
  if (!st.name) return '';
  const en = enName(st);
  if (voice) return S.lang === 'th' ? st.name : (en || st.name);
  return en ? st.name + ' / ' + en : st.name;
}
function stepText(st, voice) {
  const th = S.lang === 'th', base = (th ? DIR_TH : DIR_EN)[st.dir] || '';
  const nm = nameText(st, voice), name = nm ? (th ? ' ไป ' : ' onto ') + nm : '';
  return st.dir === 'arrive' || st.dir === 'via' || st.dir === 'straight' && !st.name ? base : base + name;
}
function speakPhrase(st, dist) {
  const th = S.lang === 'th';
  const d = dist < 60 ? '' : (th ? 'อีก ' + Math.round(dist / 50) * 50 + ' เมตร ' : 'In ' + Math.round(dist / 50) * 50 + ' meters, ');
  return d + stepText(st, true);
}

/* ---------- map ---------- */
const map = new maplibregl.Map({ container: 'map', style: STYLE, center: BANGKOK, zoom: 11, attributionControl: { compact: true }, maxPitch: 80 });
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
let carMarker;
map.on('load', () => {
  map.addSource('route', { type: 'geojson', data: empty() });
  map.addLayer({ id: 'route-case', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 11 } });
  map.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#1f6feb', 'line-width': 7 } });
});
function empty() { return { type: 'Feature', geometry: { type: 'LineString', coordinates: [] } }; }
function setRouteLine(coords) { const s = map.getSource('route'); if (s) s.setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords } }); }
map.on('dragstart', () => { if (S.nav) { S.follow = false; $('recBtn').hidden = false; } });
map.on('click', e => { if (S.nav || (S.lpFired && Date.now() - S.lpFired < 900)) return; setDest([e.lngLat.lng, e.lngLat.lat], T('pin')); });
$('recBtn').onclick = () => { S.follow = true; $('recBtn').hidden = true; };

function toast(msg, ms = 3500) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(() => t.hidden = true, ms); }

/* ---------- routing ---------- */
async function fetchJSON(url, ms = 12000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
const VT = { 1: 'depart', 2: 'depart', 3: 'depart', 4: 'arrive', 5: 'arrive', 6: 'arrive', 7: 'straight', 8: 'straight', 9: 'slight-right', 10: 'right', 11: 'sharp-right', 12: 'uturn', 13: 'uturn', 14: 'sharp-left', 15: 'left', 16: 'slight-left', 17: 'straight', 18: 'slight-right', 19: 'slight-left', 20: 'slight-right', 21: 'slight-left', 22: 'straight', 23: 'slight-right', 24: 'slight-left', 25: 'straight', 26: 'roundabout', 27: 'straight' };

async function routeValhalla(pts) {
  const hw = $('noHw').checked ? 0 : 0.5, tl = $('noToll').checked ? 0 : 0.5;
  const costing = S.mode === 'moto' ? 'motorcycle' : 'auto';
  const body = {
    locations: pts.map(p => ({ lat: p[1], lon: p[0] })), costing,
    costing_options: { [costing]: { use_highways: hw, use_tolls: tl } },
    directions_options: { units: 'kilometers', language: 'en-US' }
  };
  const j = await fetchJSON('https://valhalla1.openstreetmap.de/route?json=' + encodeURIComponent(JSON.stringify(body)));
  const legs = j.trip.legs; let coords = []; const steps = [];
  legs.forEach((leg, li) => {
    const c = decodePoly(leg.shape, 6), base = coords.length ? coords.length - 1 : 0;
    coords = coords.concat(li ? c.slice(1) : c); // legs share their joining point
    leg.maneuvers.forEach(m => {
      let dir = VT[m.type] || 'straight';
      if (dir === 'depart' && li > 0) return;
      if (dir === 'arrive' && li < legs.length - 1) dir = 'via'; // reached an intermediate stop
      steps.push({ idx: base + m.begin_shape_index, dir, name: (m.street_names || [])[0] || '' });
    });
  });
  return build(coords, steps, j.trip.summary.time, 'Valhalla');
}
async function routeOSRM(pts) {
  const j = await fetchJSON(`https://router.project-osrm.org/route/v1/driving/${pts.map(p => p[0] + ',' + p[1]).join(';')}?overview=full&geometries=geojson&steps=true`);
  const r = j.routes[0], coords = r.geometry.coordinates, steps = [];
  let acc = 0;
  r.legs.forEach((leg, li) => {
    for (const st of leg.steps) {
      const m = st.maneuver; let dir = 'straight';
      if (m.type === 'depart') { if (li > 0) { acc += st.distance; continue; } dir = 'depart'; }
      else if (m.type === 'arrive') dir = li < r.legs.length - 1 ? 'via' : 'arrive';
      else if (m.type === 'roundabout' || m.type === 'rotary') dir = 'roundabout';
      else if (m.modifier) dir = ({ 'straight': 'straight', 'slight right': 'slight-right', 'right': 'right', 'sharp right': 'sharp-right', 'uturn': 'uturn', 'sharp left': 'sharp-left', 'left': 'left', 'slight left': 'slight-left' })[m.modifier] || 'straight';
      steps.push({ at: acc, dir, name: st.name || '' }); acc += st.distance;
    }
  });
  return build(coords, steps, r.duration, 'OSRM');
}
function build(coords, steps, duration, src) {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + hav(coords[i - 1], coords[i]));
  steps = steps.map(s => ({ ...s, at: s.at !== undefined ? s.at : cum[Math.min(s.idx, cum.length - 1)] }));
  steps.forEach(s => { s.point = pointAt({ coords, cum }, s.at).pt; s.minor = s.dir === 'straight' || s.dir === 'depart'; });
  return { coords, cum, steps, total: cum[cum.length - 1], duration, src };
}
async function getRoute(pts) {
  try { return await routeValhalla(pts); }
  catch (e) { console.warn('Valhalla failed', e); toast('Valhalla busy, trying OSRM (car only)...'); return await routeOSRM(pts); }
}

/* ---------- route points: tap = destination, long press = add another point (up to 4, visited in the order added) ---------- */
S.list = [];
const markers = [], MAXP = 4;
Object.assign(I18N.en, {
  hint: 'Tap the map or search to pick a destination. Long press to add more points.',
  startSet: 'Point 1 set. Long press to add the next point, or allow GPS to start from where you are.',
  needStart: 'No GPS yet. Allow location, or long press to add a second point (the first becomes the start).',
  added: 'Point added:', removed: 'Point removed', maxPts: 'Maximum 4 points. Tap a pin to remove one.', points: 'points'
});
Object.assign(I18N.th, {
  hint: 'แตะแผนที่หรือค้นหาเพื่อเลือกปลายทาง กดค้างเพื่อเพิ่มจุด',
  startSet: 'ตั้งจุดที่ 1 แล้ว กดค้างเพื่อเพิ่มจุดถัดไป หรืออนุญาต GPS เพื่อเริ่มจากตำแหน่งปัจจุบัน',
  needStart: 'ยังไม่มี GPS กรุณาอนุญาตตำแหน่ง หรือกดค้างเพื่อเพิ่มจุดที่ 2 (จุดแรกจะเป็นต้นทาง)',
  added: 'เพิ่มจุดที่', removed: 'ลบจุดแล้ว', maxPts: 'สูงสุด 4 จุด แตะหมุดเพื่อลบ', points: 'จุด'
});
function syncMarkers() {
  markers.forEach(m => m && m.remove()); markers.length = 0;
  S.list.forEach((p, i) => {
    const el = document.createElement('div'); el.className = 'dest';
    // last point (red) is the destination; with "Start from my location" off, point 1 (green) is the start
    el.style.background = i === S.list.length - 1 ? '#d1242f' : (i === 0 && !$('gpsStart').checked) ? '#2da44e' : '#d29922'; el.textContent = i + 1;
    el.onclick = e => { e.stopPropagation(); if (!S.nav) removePoint(i); };
    markers.push(new maplibregl.Marker({ element: el }).setLngLat(p.ll).addTo(map));
  });
}
function clearRoute() { S.route = null; S.dest = null; setRouteLine([]); $('goBtn').disabled = $('simBtn').disabled = $('gmapBtn').disabled = true; }
function removePoint(i) {
  S.list.splice(i, 1); syncMarkers(); toast(T('removed'), 1800);
  if (S.list.length) planRoute(); else { clearRoute(); $('info').textContent = T('hint'); }
}
async function planRoute() {
  if (!S.list.length) return;
  const gps = !$('gpsStart').checked ? null : S.fix ? [S.fix.lng, S.fix.lat] : (S.sim && S.sim.pos) || null;
  // "Start from my location" on: the route starts at your position (needs GPS). Off, or no GPS: the first point you picked is the start
  const pts = gps ? [gps, ...S.list.map(p => p.ll)] : S.list.map(p => p.ll);
  if (pts.length < 2) { clearRoute(); $('info').textContent = T($('gpsStart').checked ? 'startSet' : 'startOwn'); return; }
  $('info').textContent = T('finding');
  try {
    const r = await getRoute(pts);
    r.viaPts = pts.slice(1); S.route = r; S.dest = pts[pts.length - 1]; S.lastIdx = 0; S.spoken = {};
    setRouteLine(r.coords);
    const b = r.coords.reduce((bb, c) => bb.extend(c), new maplibregl.LngLatBounds(r.coords[0], r.coords[0]));
    map.fitBounds(b, { padding: { top: 200, bottom: 200, left: 40, right: 40 }, pitch: 0, bearing: 0 });
    $('info').textContent = `${(r.total / 1000).toFixed(1)} km · ${Math.round(r.duration / 60)} min · ${r.src}` + (S.list.length > 1 ? ` · ${S.list.length} ${T('points')}` : '');
    $('goBtn').disabled = false; $('simBtn').disabled = false; $('gmapBtn').disabled = false;
    localStorage.setItem('lastRoute', JSON.stringify({ route: r, list: S.list, mode: S.mode }));
  } catch (e) { console.error(e); $('info').textContent = 'Route failed: ' + e.message; toast(T('routeFail')); }
}
function setDest(pt, label) { // tap on the map / pick a search result: this becomes the only point (the destination)
  S.list = [{ ll: pt, name: label || '' }]; syncMarkers();
  $('info').textContent = (label || '') + ' ' + T('selected'); planRoute();
}
function addPoint(pt, label) { // long press: add one more point after the others
  if (S.nav) return;
  if (S.list.length >= MAXP) { toast(T('maxPts'), 3500); return; }
  S.list.push({ ll: pt, name: label || '' }); syncMarkers();
  toast(T('added') + ' ' + S.list.length, 1800); planRoute();
}

/* long press (finger hold or mouse hold; right-click on desktop) on the map adds a point */
let lp = null;
function lpCancel() { if (lp) { clearTimeout(lp.t); lp = null; } }
function lpStart(e) {
  if (S.nav) return;
  const oe = e.originalEvent || {};
  if ((oe.touches && oe.touches.length > 1) || oe.button > 0) return;
  lpCancel();
  const ll = e.lngLat, start = e.point;
  lp = { start, t: setTimeout(() => { lp = null; S.lpFired = Date.now(); if (navigator.vibrate) navigator.vibrate(35); addPoint([ll.lng, ll.lat], T('pin')); }, 600) };
}
function lpMove(e) { if (lp && Math.hypot(e.point.x - lp.start.x, e.point.y - lp.start.y) > 8) lpCancel(); }
map.on('touchstart', lpStart); map.on('mousedown', lpStart);
map.on('touchmove', lpMove); map.on('mousemove', lpMove);
['touchend', 'touchcancel', 'mouseup'].forEach(ev => map.on(ev, lpCancel));
// the user's own drag / pinch / tilt cancels a long press; the map's automatic zoom-to-route (no originalEvent) must not
['dragstart', 'zoomstart', 'pitchstart', 'rotatestart'].forEach(ev => map.on(ev, e => { if (e && e.originalEvent) lpCancel(); }));
map.on('contextmenu', e => { // Android Chrome may fire this on a long press; desktop right-click too
  e.preventDefault && e.preventDefault(); if (S.nav || (S.lpFired && Date.now() - S.lpFired < 1000)) return;
  lpCancel(); S.lpFired = Date.now(); addPoint([e.lngLat.lng, e.lngLat.lat], T('pin'));
});

/* ---------- search (Photon) ---------- */
let qTimer;
$('q').addEventListener('input', () => {
  clearTimeout(qTimer); const q = $('q').value.trim();
  if (q.length < 3) { $('results').hidden = true; return; }
  qTimer = setTimeout(async () => {
    try {
      const c = map.getCenter();
      const j = await fetchJSON(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6&lat=${c.lat}&lon=${c.lng}&bbox=97.3,5.5,105.7,20.5`);
      const box = $('results'); box.innerHTML = '';
      j.features.forEach(f => {
        const p = f.properties, d = document.createElement('div');
        d.textContent = [p.name, p.street, p.district || p.city, p.state].filter(Boolean).join(', ');
        d.onclick = () => { box.hidden = true; $('q').value = p.name || ''; setDest(f.geometry.coordinates, p.name); };
        box.appendChild(d);
      });
      box.hidden = !j.features.length;
    } catch (e) { toast(T('searchFail')); }
  }, 350);
});

/* ---------- options ---------- */
$('modeBtn').onclick = () => { S.mode = S.mode === 'car' ? 'moto' : 'car'; applyLang(); if (S.list.length && !S.nav) planRoute(); };
$('langBtn').onclick = () => { S.lang = S.lang === 'en' ? 'th' : 'en'; localStorage.setItem('lang', S.lang); applyLang(); };
['noToll', 'noHw'].forEach(id => $(id).onchange = () => { if (S.list.length && !S.nav) planRoute(); });

/* ---------- voice ---------- */
function say(text) {
  if (!$('voice').checked || !('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text); u.lang = S.lang === 'th' ? 'th-TH' : 'en-US';
  speechSynthesis.cancel(); speechSynthesis.speak(u);
}

/* ---------- navigation core ---------- */
function startNav(simulate) {
  if (!S.route) return;
  S.nav = true; S.follow = true; S.lastIdx = 0; S.spoken = {}; S.offCount = 0; S.insetStep = -1; S.insetOff = -1;
  $('goBtn').hidden = $('simBtn').hidden = $('lastBtn').hidden = $('offBtn').hidden = true;
  $('stopBtn').hidden = false; $('viewBtn').hidden = false; $('banner').hidden = false; $('top').style.display = 'none';
  if (!carMarker) { const el = document.createElement('div'); el.className = 'car'; carMarker = new maplibregl.Marker({ element: el, rotationAlignment: 'viewport', pitchAlignment: 'viewport' }); }
  carMarker.setLngLat(S.route.coords[0]).addTo(map);
  requestWake();
  if (simulate) startSim(); else startGPS();
}
function stopNav() {
  S.nav = false; clearInterval(S.simTimer); S.sim = null;
  if (S.watchId != null) navigator.geolocation.clearWatch(S.watchId); S.watchId = null;
  speechSynthesis && speechSynthesis.cancel();
  $('goBtn').hidden = $('simBtn').hidden = $('lastBtn').hidden = $('offBtn').hidden = false;
  $('stopBtn').hidden = $('viewBtn').hidden = $('banner').hidden = $('inset').hidden = $('simBar').hidden = $('recBtn').hidden = true;
  $('top').style.display = '';
  if (carMarker) carMarker.remove();
  map.easeTo({ pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
}
$('goBtn').onclick = () => startNav(false);
$('simBtn').onclick = () => startNav(true);
$('stopBtn').onclick = stopNav;
/* Keep the screen on whenever the page is open (not only while navigating); toggle in the options row */
async function requestWake() {
  if (!$('keepOn').checked || S.wake || S.wakePending || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  S.wakePending = true;
  try { S.wake = await navigator.wakeLock.request('screen'); S.wake.addEventListener('release', () => { S.wake = null; }); } catch (e) { }
  S.wakePending = false;
}
function releaseWake() { if (S.wake) { S.wake.release(); S.wake = null; } }
$('keepOn').onchange = () => $('keepOn').checked ? requestWake() : releaseWake();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') requestWake(); });
['click', 'touchstart'].forEach(ev => document.addEventListener(ev, requestWake, { passive: true })); // retry after a first tap if the browser refused an automatic request
requestWake();

function startGPS() {
  if (!navigator.geolocation) { toast('No GPS in this browser'); return; }
  S.watchId = navigator.geolocation.watchPosition(p => {
    const prev = S.fix;
    const fix = { lng: p.coords.longitude, lat: p.coords.latitude, hdg: p.coords.heading, spd: p.coords.speed, acc: p.coords.accuracy };
    if ((fix.hdg == null || isNaN(fix.hdg)) && prev && hav([prev.lng, prev.lat], [fix.lng, fix.lat]) > 3) fix.hdg = bearing([prev.lng, prev.lat], [fix.lng, fix.lat]);
    onFix(fix, 900);
  }, err => toast('GPS: ' + err.message), { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 });
}

function snap(p) {
  const R = S.route, n = R.coords.length;
  const scan = (from, to) => {
    let best = { dist: Infinity, i: 0, t: 0 };
    for (let i = Math.max(0, from); i < Math.min(n - 1, to); i++) {
      const r = projectSeg(p, R.coords[i], R.coords[i + 1]);
      if (r.dist < best.dist) best = { dist: r.dist, i, t: r.t };
    }
    return best;
  };
  let b = scan(S.lastIdx - 3, S.lastIdx + 80);
  if (b.dist > 40) { const g = scan(0, n); if (g.dist < b.dist) b = g; }
  const seg = R.cum[b.i + 1] - R.cum[b.i];
  return { dist: b.dist, i: b.i, along: R.cum[b.i] + b.t * seg };
}

function onFix(fix, dur) {
  S.fix = fix; if (!S.nav || !S.route) return;
  const R = S.route, sn = snap([fix.lng, fix.lat]);
  const onRoute = sn.dist < 40;
  S.offCount = onRoute ? 0 : S.offCount + 1;
  let pos = [fix.lng, fix.lat], hdg = fix.hdg;
  if (onRoute) {
    S.lastIdx = sn.i; const q = pointAt(R, sn.along); pos = q.pt; hdg = q.hdg;
  } else if (S.offCount >= 3 && Date.now() - S.lastReroute > 8000) {
    S.lastReroute = Date.now(); reroute(fix);
  }
  S.lastSnap = { along: sn.along, pos, hdg };
  carMarker.setLngLat(pos);
  updateBanner(sn.along);
  if (S.follow) applyCamera(pos, hdg, sn.along, dur);
}

/* Camera views: road = low chase camera behind the car (like looking down the road), wide = higher and further out, top = flat overhead.
   3D buildings stay on in all of them (the map style extrudes buildings from zoom 14). */
const VIEWS = {
  road: { p: 70, z: [18.9, 18.5, 18.1], pad: 0.5 },
  wide: { p: 55, z: [17.6, 16.9, 16.0], pad: 0.34 },
  top:  { p: 0,  z: [17.3, 16.6, 15.8], pad: 0.20 }
};
S.view = localStorage.getItem('view') || 'road';
function applyCamera(pos, hdg, along, dur) {
  const V = VIEWS[S.view] || VIEWS.road, next = nextStep(along), dnext = next ? next.at - along : 1000;
  const zoom = dnext < 120 ? V.z[0] : dnext < 400 ? V.z[1] : V.z[2];
  const hh = S.hdgSmooth = smoothAngle(S.hdgSmooth, hdg == null ? (S.hdgSmooth || 0) : hdg);
  map.easeTo({ center: pos, bearing: S.view === 'top' ? hh : hh, pitch: V.p, zoom, padding: { top: Math.round(innerHeight * V.pad), bottom: 0, left: 0, right: 0 }, duration: dur, easing: x => x });
}
$('viewBtn').onclick = () => {
  const o = ['road', 'wide', 'top']; S.view = o[(o.indexOf(S.view) + 1) % o.length]; localStorage.setItem('view', S.view); applyLang();
  if (S.nav && S.lastSnap) { S.follow = true; $('recBtn').hidden = true; applyCamera(S.lastSnap.pos, S.lastSnap.hdg, S.lastSnap.along, 700); }
};
function smoothAngle(a, b) { if (a == null) return b; let d = ((b - a + 540) % 360) - 180; return (a + d * 0.45 + 360) % 360; }

async function reroute(fix) {
  toast(T('rerouting')); say(T('rerouting'));
  try {
    const passed = S.route.steps.filter(s => s.dir === 'via' && s.at < (S.lastSnap ? S.lastSnap.along : 0) - 5).length;
    const rem = (S.route.viaPts || [S.dest]).slice(passed);
    const r = await getRoute([[fix.lng, fix.lat], ...rem]); r.viaPts = rem;
    S.route = r; S.lastIdx = 0; S.spoken = {}; S.insetStep = -1; setRouteLine(r.coords);
    if (S.sim) { S.sim.d = 0; S.sim.off = false; S.sim.pos = [fix.lng, fix.lat]; }
  } catch (e) { toast('Reroute failed'); }
}

function nextStep(along) { return S.route.steps.find(s => s.dir !== 'depart' && s.at > along + 4); }
function updateBanner(along) {
  const R = S.route, i = R.steps.findIndex(s => s.dir !== 'depart' && s.at > along + 4);
  const st = R.steps[i];
  if (!st) return;
  const dist = st.at - along;
  $('bDist').textContent = fmtDist(dist);
  $('bInstr').textContent = stepText(st);
  const nx = R.steps[i + 1];
  $('bThen').textContent = nx ? T('then') + stepText(nx) : '';
  $('arrow').innerHTML = arrowSVG(st.dir, ANGLE[st.dir]);
  const rem = R.total - along;
  $('info').textContent = S.lang === 'th' ? `${T('left')} ${(rem / 1000).toFixed(1)} กม. · ${Math.max(1, Math.round(R.duration * rem / R.total / 60))} ${T('min')}` : `${(rem / 1000).toFixed(1)} km ${T('left')} · ${Math.max(1, Math.round(R.duration * rem / R.total / 60))} ${T('min')}`;
  // voice: far + near warnings, once per step
  if (!st.minor) {
    if (dist < 450 && !S.spoken[i + 'a']) { S.spoken[i + 'a'] = 1; say(speakPhrase(st, dist)); }
    if (dist < 70 && !S.spoken[i + 'b']) { S.spoken[i + 'b'] = 1; say(speakPhrase(st, 0)); }
  } else if (st.dir === 'arrive' && dist < 40 && !S.spoken.arr) { S.spoken.arr = 1; say(stepText(st)); }
  // junction inset
  const needInset = (!st.minor && st.dir !== 'arrive' && st.dir !== 'via') && dist < 300 && S.insetOff !== i;
  if (needInset) showInset(i, st, dist); else if (!$('inset').hidden) $('inset').hidden = true;
  if (st.dir === 'arrive' && dist < 15 && !S.arrived) { S.arrived = true; toast(stepText(st), 6000); }
}
function arrowSVG(dir, ang) {
  if (dir === 'arrive' || dir === 'via') return '<svg viewBox="0 0 24 24"><path fill="#fff" d="M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"/></svg>';
  if (dir === 'roundabout') return '<svg viewBox="0 0 24 24"><path fill="none" stroke="#fff" stroke-width="2.4" d="M12 4a8 8 0 1 1-8 8"/><path fill="#fff" d="M2 9l2 5 4-4z"/></svg>';
  return `<div class="arot" style="transform:rotate(${ang}deg)"><svg class="nudge" viewBox="0 0 24 24"><path fill="#fff" d="M12 2L5 11h4v11h6V11h4z"/></svg></div>`;
}

/* ---------- junction inset (small second map) ---------- */
let inset;
function ensureInset() {
  if (inset) return inset;
  inset = new maplibregl.Map({ container: 'insetMap', style: STYLE, center: BANGKOK, zoom: 17, interactive: false, attributionControl: false });
  inset.on('load', () => {
    inset.addSource('r', { type: 'geojson', data: empty() });
    inset.addSource('seg', { type: 'geojson', data: empty() });
    inset.addLayer({ id: 'r', type: 'line', source: 'r', paint: { 'line-color': '#7aa7f5', 'line-width': 6, 'line-opacity': .55 } });
    inset.addLayer({ id: 'seg-case', type: 'line', source: 'seg', paint: { 'line-color': '#fff', 'line-width': 12 } });
    inset.addLayer({ id: 'seg', type: 'line', source: 'seg', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#1f6feb', 'line-width': 8 } });
    const el = document.createElement('div'); el.className = 'icar';
    inset._car = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat(BANGKOK).addTo(inset);
    // three arrows that travel along the highlighted route through the junction (the "which way to go" animation)
    inset._arrows = [0, 1, 2].map(() => {
      const a = document.createElement('div'); a.className = 'aarrow';
      return new maplibregl.Marker({ element: a, rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat(BANGKOK).addTo(inset);
    });
    inset._ready = true; if (inset._pending) inset._pending();
  });
  return inset;
}
function mkPath(coords) {
  const cum = [0]; for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + hav(coords[i - 1], coords[i]));
  return { coords, cum, total: cum[cum.length - 1] };
}
let insetAnim = null;
function startInsetAnim() {
  if (insetAnim) return;
  const tick = t => {
    if ($('inset').hidden || !S.nav || !S.insetPath || !inset || !inset._arrows) { insetAnim = null; return; }
    const P = S.insetPath;
    if (P.total > 1) for (let k = 0; k < 3; k++) {
      const f = ((t / 2000) + k / 3) % 1, q = pointAt(P, f * P.total), m = inset._arrows[k];
      m.setLngLat(q.pt); m.setRotation(q.hdg); // heading is relative to north; the map's own rotation is applied by 'map' alignment
      m.getElement().style.opacity = Math.sin(f * Math.PI); // fade in at the start, out at the end
    }
    insetAnim = requestAnimationFrame(tick);
  };
  insetAnim = requestAnimationFrame(tick);
}
// X closes the junction window for this turn only (it comes back for the next turn)
$('insetClose').onclick = e => {
  e.stopPropagation();
  if ($('inset').classList.contains('big')) { $('inset').onclick(); return; } // full-screen: X goes back to the small window
  S.insetOff = S.insetStep; $('inset').hidden = true;
};
// tap the inset to enlarge it (more map), tap again to shrink
$('inset').onclick = () => {
  const el = $('inset'); el.classList.toggle('big'); $('insetHint').textContent = el.classList.contains('big') ? '⤡' : '⤢';
  setTimeout(() => { if (inset) { inset.resize(); S.insetStep = -1; /* re-run to redraw label for the new size */ if (S.lastSnap) updateBanner(S.lastSnap.along); } }, 280);
};
function showInset(i, st, dist) {
  $('inset').hidden = false;
  const m = ensureInset(), big = $('inset').classList.contains('big');
  const go = () => {
    if (S.insetStep !== i) {
      S.insetStep = i; const R = S.route;
      m.getSource('r').setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: R.coords } });
      // highlight a longer stretch of the route: 150 m before to 200 m after the turn
      m.getSource('seg').setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: slice(R, Math.max(0, st.at - 150), Math.min(R.total, st.at + 200)) } });
      const a = pointAt(R, Math.max(0, st.at - 40)).pt;
      S.insetPath = mkPath(slice(R, Math.max(0, st.at - 70), Math.min(R.total, st.at + 90)));
      m.resize();
      // wider area (zoom 16.4, 17 when enlarged-out) with the junction placed in the upper part so the road you are coming from is visible below it
      m.jumpTo({ center: st.point, bearing: bearing(a, st.point), zoom: big ? 16.9 : 16.2, pitch: 0, padding: { top: 0, bottom: Math.round($('insetMap').clientHeight * 0.25), left: 0, right: 0 } });
    }
    // live details: distance, instruction, what comes next, and the car position
    $('insetDist').textContent = fmtDist(dist);
    const nx = S.route.steps[i + 1];
    $('insetLabel').innerHTML = '';
    const b = document.createElement('div'); b.textContent = big ? stepText(st) : stepText({ ...st, name: '' }); b.style.fontWeight = '600'; $('insetLabel').appendChild(b);
    if (nx && big) { const t = document.createElement('div'); t.style.opacity = '.8'; t.textContent = T('then') + stepText(nx) + ' (' + fmtDist(nx.at - st.at) + ')'; $('insetLabel').appendChild(t); }
    if (m._car && S.lastSnap) { m._car.setLngLat(S.lastSnap.pos); m._car.setRotation(S.lastSnap.hdg || 0); }
    startInsetAnim();
  };
  if (m._ready) go(); else m._pending = go;
}

/* ---------- simulator ---------- */
function startSim() {
  const R = S.route;
  S.sim = { d: 0, speed: 13.9, mult: 1, paused: false, off: false, pos: R.coords[0] };
  $('simBar').hidden = false; $('pauseBtn').textContent = T('pause'); $('spdBtn').textContent = '1x';
  let last = performance.now();
  S.simTimer = setInterval(() => {
    const now = performance.now(), dt = (now - last) / 1000; last = now;
    const sm = S.sim; if (!sm || sm.paused || !S.route) return;
    sm.d = Math.min(S.route.total, sm.d + sm.speed * sm.mult * dt);
    const q = pointAt(S.route, sm.d); let pt = q.pt, h = q.hdg;
    if (sm.off) { // drift sideways ~80 m to force a reroute
      const k = Math.cos(pt[1] * rad) * 111320; pt = [pt[0] + (80 / k), pt[1]]; sm.d -= sm.speed * sm.mult * dt * 0.0; // stay in place along route
    }
    sm.pos = pt;
    onFix({ lng: pt[0], lat: pt[1], hdg: h, spd: sm.speed * sm.mult, acc: 5 }, 280);
  }, 250);
}
$('pauseBtn').onclick = () => { if (!S.sim) return; S.sim.paused = !S.sim.paused; $('pauseBtn').textContent = T(S.sim.paused ? 'resume' : 'pause'); };
$('spdBtn').onclick = () => { if (!S.sim) return; const o = [1, 2, 4, 8]; S.sim.mult = o[(o.indexOf(S.sim.mult) + 1) % o.length]; $('spdBtn').textContent = S.sim.mult + 'x'; };
$('skipBtn').onclick = () => { if (!S.sim) return; const n = nextStep(S.sim.d); if (n) S.sim.d = Math.max(0, n.at - 150); };
$('offRouteBtn').onclick = () => { if (S.sim) { S.sim.off = true; toast(T('drift')); } };

/* ---------- live traffic: hand off to Google Maps (plain link, no key, no account) ---------- */
$('gmapBtn').onclick = () => {
  if (!S.list.length) return;
  const mode = S.mode === 'moto' ? 'two-wheeler' : 'driving';
  const all = S.list.map(p => p.ll), gps = $('gpsStart').checked && S.fix ? [S.fix.lng, S.fix.lat] : null;
  const st = gps || (all.length > 1 ? all.shift() : null), dest = all.pop();
  if (!dest) return;
  const org = st ? `&origin=${st[1]},${st[0]}` : '', wp = all.length ? '&waypoints=' + all.map(p => p[1] + ',' + p[0]).join('%7C') : '';
  window.open(`https://www.google.com/maps/dir/?api=1${org}&destination=${dest[1]},${dest[0]}${wp}&travelmode=${mode}`, '_blank', 'noopener');
};

/* ---------- last route ---------- */
$('lastBtn').onclick = () => {
  const j = localStorage.getItem('lastRoute'); if (!j) { toast(T('noSaved')); return; }
  const o = JSON.parse(j); S.route = o.route; S.mode = o.mode; applyLang();
  S.list = o.list || (o.pts || []).filter(Boolean) || []; // older saves used a 4-slot array
  if (!S.list.length && o.dest) S.list = [{ ll: o.dest, name: '' }];
  S.dest = S.list.length ? S.list[S.list.length - 1].ll : null;
  setRouteLine(o.route.coords); syncMarkers();
  const b = o.route.coords.reduce((bb, c) => bb.extend(c), new maplibregl.LngLatBounds(o.route.coords[0], o.route.coords[0]));
  map.fitBounds(b, { padding: { top: 200, bottom: 200, left: 40, right: 40 } });
  $('goBtn').disabled = $('simBtn').disabled = $('gmapBtn').disabled = false;
  $('info').textContent = `${T('saved')} · ${(o.route.total / 1000).toFixed(1)} km`;
};

/* ---------- offline map download ---------- */
function lon2x(lon, z) { return Math.floor((lon + 180) / 360 * 2 ** z); }
function lat2y(lat, z) { const r = lat * rad; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z); }
function tileList(c, km) {
  const dLat = km / 110.54, dLon = km / (111.32 * Math.cos(c[1] * rad)), out = [];
  for (let z = 0; z <= 14; z++) {
    const n = 2 ** z, x0 = Math.max(0, lon2x(c[0] - dLon, z)), x1 = Math.min(n - 1, lon2x(c[0] + dLon, z));
    const y0 = Math.max(0, lat2y(c[1] + dLat, z)), y1 = Math.min(n - 1, lat2y(c[1] - dLat, z));
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([z, x, y]);
  }
  return out;
}
function offCenter() { return S.fix ? [S.fix.lng, S.fix.lat] : map.getCenter().toArray(); }
function offEstimate() {
  const km = +$('offRadius').value, n = tileList(offCenter(), km).length;
  $('offInfo').textContent = `About ${n} tiles, roughly ${Math.round(n * 0.06)} MB. Centre: ${S.fix ? 'your GPS position' : 'current map centre'}.`;
  return n;
}
$('offBtn').onclick = () => { $('offPanel').hidden = false; $('offFill').style.width = '0'; offEstimate(); };
$('offRadius').onchange = offEstimate;
$('offClose').onclick = () => $('offPanel').hidden = true;
$('offClear').onclick = async () => { await caches.delete('tiles-v1'); toast('Offline maps deleted'); $('offFill').style.width = '0'; };
$('offStart').onclick = async () => {
  try {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
    const tj = await fetchJSON(TILEJSON), tpl = tj.tiles[0], cache = await caches.open('tiles-v1');
    const urls = tileList(offCenter(), +$('offRadius').value).map(([z, x, y]) => tpl.replace('{z}', z).replace('{x}', x).replace('{y}', y));
    // fonts (Latin + Thai ranges) so labels render offline
    try {
      const st = await fetchJSON(STYLE); const fonts = new Set();
      st.layers.forEach(l => { const f = l.layout && l.layout['text-font']; if (Array.isArray(f)) f.forEach(x => typeof x === 'string' && fonts.add(x)); });
      fonts.forEach(f => ['0-255', '256-511', '3584-3839', '8192-8447'].forEach(r => urls.push(st.glyphs.replace('{fontstack}', encodeURIComponent(f)).replace('{range}', r))));
    } catch (e) { }
    let done = 0, fail = 0; const total = urls.length, q = urls.slice();
    const worker = async () => {
      while (q.length) {
        const u = q.pop();
        try { if (!(await cache.match(u))) { const r = await fetch(u); if (r.ok) await cache.put(u, r.clone()); else if (r.status !== 404) fail++; } } catch (e) { fail++; }
        done++; $('offFill').style.width = (done / total * 100) + '%'; $('offInfo').textContent = `Downloading ${done}/${total}`;
      }
    };
    await Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);
    $('offInfo').textContent = `Done. ${total - fail} of ${total} saved${fail ? ` (${fail} failed)` : ''}.`;
  } catch (e) { $('offInfo').textContent = 'Download failed: ' + e.message; }
};

/* ---------- full screen (Android / desktop browsers; iPhone Safari needs Add to Home Screen) ---------- */
$('fsBtn').onclick = () => {
  const d = document, el = d.documentElement;
  if (d.fullscreenElement || d.webkitFullscreenElement) { (d.exitFullscreen || d.webkitExitFullscreen).call(d); return; }
  const req = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!req) { toast(T('fsHint'), 8000); return; }
  try { const p = req.call(el); if (p && p.catch) p.catch(() => toast(T('fsHint'), 8000)); } catch (e) { toast(T('fsHint'), 8000); }
};

/* ---------- "Start from my location" option (off = the first picked point is the start, even with GPS on) ---------- */
Object.assign(I18N.en, { gpsStart: 'Start from my location', startOwn: 'Point 1 is the start. Long press to add the next points.' });
Object.assign(I18N.th, { gpsStart: 'เริ่มจากตำแหน่งฉัน', startOwn: 'จุดที่ 1 คือจุดเริ่มต้น กดค้างเพื่อเพิ่มจุดถัดไป' });
$('gpsStart').checked = localStorage.getItem('gpsStart') !== '0';
$('gpsStart').onchange = () => {
  localStorage.setItem('gpsStart', $('gpsStart').checked ? '1' : '0'); syncMarkers();
  if (S.list.length && !S.nav) planRoute();
};

/* ---------- bottom panel: hide / show (remembered) ---------- */
function setBottom(min) { $('bottom').classList.toggle('min', min); $('botToggle').textContent = min ? '▲' : '▼'; localStorage.setItem('bottomMin', min ? '1' : '0'); }
$('botToggle').onclick = () => setBottom(!$('bottom').classList.contains('min'));
setBottom(localStorage.getItem('bottomMin') === '1');

/* ---------- options row: hide / show (remembered) ---------- */
function setOpts(show) { $('opts').hidden = !show; $('optsBtn').textContent = show ? '▲' : '⚙'; localStorage.setItem('opts', show ? '1' : '0'); }
$('optsBtn').onclick = () => setOpts($('opts').hidden);
setOpts(localStorage.getItem('opts') !== '0');

/* ---------- boot ---------- */
S.lang = localStorage.getItem('lang') || (/^th/i.test(navigator.language || '') ? 'th' : 'en');
applyLang();
if ('serviceWorker' in navigator) {
  const hadSW = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').catch(() => { });
  // when a newer version takes over, reload once so you are never stuck on an old copy (not while navigating)
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadSW && !S.nav && !S._reloaded) { S._reloaded = true; location.reload(); } });
}
if (navigator.geolocation) navigator.geolocation.getCurrentPosition(p => {
  S.fix = { lng: p.coords.longitude, lat: p.coords.latitude };
  // only jump to GPS if inside Thailand; otherwise stay on Bangkok
  if (p.coords.latitude > 5.5 && p.coords.latitude < 20.5 && p.coords.longitude > 97.3 && p.coords.longitude < 105.7) map.jumpTo({ center: [p.coords.longitude, p.coords.latitude], zoom: 14 });
}, () => { }, { timeout: 8000 });
window.__S = S; // debugging handle
