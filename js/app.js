import { Capacitor, registerPlugin } from '../vendor/capacitor-core.js';
import { db } from './db.js';
import { haversine, buildPieces, matchTrack } from './geo.js';
import { roadsForTrack, prefetchAround } from './roads.js';

const COLORS = [null, '#0ea5e9', '#22c55e', '#eab308', '#f97316', '#e11d48'];
const WEIGHT = [0, 5, 6, 6, 7, 8];
const MAX_ACCURACY = 35; // m — ignore fixes worse than this
const MIN_STEP = 3;      // m — ignore jitter smaller than this
const MAX_SPEED = 25;    // m/s — ignore teleports
const GEO_OPTS = { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 };
const NATIVE = Capacitor.isNativePlatform();
const BgGeo = NATIVE ? registerPlugin('BackgroundGeolocation') : null;
const Notifs = NATIVE ? registerPlugin('LocalNotifications') : null;

const $ = (id) => document.getElementById(id);

// ---------- state ----------
let rides = [];            // all saved rides
const segments = new Map(); // key -> {a,b,len,name}
let counts = new Map();     // key -> times ridden (all rides)
let ridden = new Set();     // pieces actually snapped to (for 'km of streets')
let rec = null;            // active recording
let watchId = null, timerId = null, wakeLock = null;
let follow = true, showTraces = false, selectedRide = null;
let lastFix = null;
// exposed for debugging / tests
window.ridemap = { get rides() { return rides; }, get counts() { return counts; }, segments, get rec() { return rec; }, fixes: 0, geoErrors: [] };

// ---------- map ----------
const map = L.map('map', { zoomControl: false, preferCanvas: true, attributionControl: true });
const baseLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);
// If OSM's tile servers refuse us (they rate-limit apps), switch to CARTO's OSM-based street map.
let tileErrors = 0;
baseLayer.on('tileerror', () => {
  if (++tileErrors === 6) {
    baseLayer.setUrl('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png');
    map.attributionControl.addAttribution('&copy; <a href="https://carto.com/attributions">CARTO</a>');
  }
});
map.attributionControl.setPrefix(false);
const renderer = L.canvas({ padding: 0.5, tolerance: 8 });
const traceLayer = L.layerGroup().addTo(map);
const riddenLayer = L.layerGroup().addTo(map);
const liveLayer = L.layerGroup().addTo(map);
let liveLine = null, meMarker = null, accCircle = null;

map.on('dragstart', () => { follow = false; });
// map.getZoom() is undefined until the map has a view; Math.max(undefined, z) = NaN breaks Leaflet.
const zoomAtLeast = (z) => (map._loaded ? Math.max(map.getZoom() || 0, z) : z);

// ---------- helpers ----------
function toast(msg, ms = 3500) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast._t);
  if (ms) toast._t = setTimeout(() => t.classList.add('hidden'), ms);
}
const fmtKm = (m) => (m / 1000).toFixed(m < 100000 ? 1 : 0);
function fmtDur(ms) {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}
const fmtDate = (t) =>
  new Date(t).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ---------- ridden-road layer ----------
function recount() {
  counts = new Map();
  ridden = new Set();
  for (const r of rides) {
    for (const [k, n] of Object.entries(r.pieces || {})) { counts.set(k, (counts.get(k) || 0) + n); ridden.add(k); }
    for (const [k, n] of Object.entries(r.parallel || {})) counts.set(k, (counts.get(k) || 0) + n);
  }
}

function renderRidden() {
  riddenLayer.clearLayers();
  const buckets = [[], [], [], [], [], []];
  for (const [k, c] of counts) {
    const s = segments.get(k);
    if (s) buckets[Math.min(c, 5)].push([s.a, s.b]);
  }
  const opts = { renderer, lineCap: 'round', lineJoin: 'round', interactive: false };
  for (let b = 1; b <= 5; b++)
    if (buckets[b].length)
      L.polyline(buckets[b], { ...opts, color: '#0f172a', weight: WEIGHT[b] + 3, opacity: 0.5 }).addTo(riddenLayer);
  for (let b = 1; b <= 5; b++)
    if (buckets[b].length) L.polyline(buckets[b], { ...opts, color: COLORS[b], weight: WEIGHT[b], opacity: 0.95 }).addTo(riddenLayer);
  renderStats();
}

function renderTraces() {
  traceLayer.clearLayers();
  const list = selectedRide ? [selectedRide] : showTraces ? rides : [];
  for (const r of list) {
    const ll = r.points.map((p) => [p[0], p[1]]);
    L.polyline(ll, {
      renderer, interactive: false,
      color: selectedRide ? '#7c3aed' : '#475569',
      weight: selectedRide ? 3 : 2, opacity: selectedRide ? 0.9 : 0.6, dashArray: '6 6',
    }).addTo(traceLayer);
  }
}

function renderStats() {
  let total = 0, unique = 0;
  for (const r of rides) total += r.distance || 0;
  for (const k of ridden) unique += segments.get(k)?.len || 0;
  $('st-rides').textContent = rides.length;
  $('st-km').textContent = fmtKm(total);
  $('st-unique').textContent = fmtKm(unique);
}

// Tap a highlighted street → how many times it was ridden.
map.on('click', (e) => {
  const p = map.latLngToContainerPoint(e.latlng);
  let best = null, bestD = 16;
  for (const [k, c] of counts) {
    const s = segments.get(k);
    if (!s) continue;
    const a = map.latLngToContainerPoint(s.a), b = map.latLngToContainerPoint(s.b);
    const d = L.LineUtil.pointToSegmentDistance(p, a, b);
    if (d < bestD) { bestD = d; best = { s, c }; }
  }
  if (!best) return;
  const name = best.s.name ? `<b>${esc(best.s.name)}</b><br>` : '';
  L.popup().setLatLng(e.latlng)
    .setContent(`${name}Ridden <b>${best.c}×</b>`)
    .openOn(map);
});

// ---------- position marker ----------
function showMe(lat, lon, acc) {
  const ll = [lat, lon];
  if (!meMarker) {
    meMarker = L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [18, 18] }), interactive: false, zIndexOffset: 1000 }).addTo(map);
    accCircle = L.circle(ll, { radius: acc, color: '#2563eb', weight: 1, fillOpacity: 0.08, interactive: false }).addTo(map);
  } else {
    meMarker.setLatLng(ll);
    accCircle.setLatLng(ll).setRadius(acc);
  }
}

// ---------- location source ----------
// Browser: navigator.geolocation (stops when the screen locks).
// Android app: native foreground service that keeps tracking with the phone locked.
let stopSource = null;
async function startSource() {
  if (!NATIVE) {
    const id = navigator.geolocation.watchPosition(onPosition, onGeoError, GEO_OPTS);
    stopSource = () => navigator.geolocation.clearWatch(id);
    return;
  }
  try { await Notifs.requestPermissions(); } catch { /* Android < 13 or denied: tracking still works */ }
  const id = await BgGeo.addWatcher(
    {
      backgroundTitle: 'RideMap is recording your ride',
      backgroundMessage: 'Tap to open RideMap',
      requestPermissions: true,
      stale: false,
      distanceFilter: 0,
    },
    (loc, err) => {
      if (err) {
        if (err.code === 'NOT_AUTHORIZED') {
          onGeoError({ code: 1 });
          if (confirm('RideMap needs location permission to record rides. Open settings?')) BgGeo.openSettings();
        } else onGeoError({ code: 2, message: err.message });
        return;
      }
      onPosition({
        coords: { latitude: loc.latitude, longitude: loc.longitude, accuracy: loc.accuracy, speed: loc.speed },
        timestamp: loc.time || Date.now(),
      });
    },
  );
  stopSource = () => BgGeo.removeWatcher({ id });
  if (!rec) stopSource(); // ride finished while the watcher was starting
}

// ---------- recording ----------
async function startRide() {
  if (!NATIVE && !('geolocation' in navigator)) return toast('This browser has no GPS/location support.');
  rec = { key: 'active', id: Date.now().toString(36), start: Date.now(), points: [], distance: 0 };
  await db.put('state', rec);
  beginWatching();
  toast('Recording started — ride safe!');
}

function beginWatching() {
  document.body.classList.add('recording');
  $('btn-start').classList.add('hidden');
  $('rec-panel').classList.remove('hidden');
  selectedRide = null;
  renderTraces();
  liveLayer.clearLayers();
  liveLine = L.polyline(rec.points.map((p) => [p[0], p[1]]), { renderer, color: '#7c3aed', weight: 5, opacity: 0.9, interactive: false }).addTo(liveLayer);
  follow = true;
  lastFixAt = Date.now();
  watchId = 1;
  startSource().catch((e) => toast(`Could not start GPS: ${e.message || e}`, 6000));
  timerId = setInterval(() => { updateRecPanel(); watchdog(); }, 1000);
  updateRecPanel();
  requestWakeLock();
}

let saveCounter = 0;
function onPosition(pos) {
  const { latitude: lat, longitude: lon, accuracy: acc, speed } = pos.coords;
  const t = pos.timestamp || Date.now();
  lastFix = { lat, lon, acc, speed, t };
  lastFixAt = Date.now();
  window.ridemap.fixes++;
  showMe(lat, lon, acc);
  if (follow) map.setView([lat, lon], zoomAtLeast(16), { animate: true });
  const gps = $('rec-gps');
  gps.textContent = `GPS ±${Math.round(acc)} m`;
  gps.classList.toggle('bad', acc > MAX_ACCURACY);
  if (!rec || acc > MAX_ACCURACY) return;

  const last = rec.points[rec.points.length - 1];
  if (last) {
    const d = haversine(last, [lat, lon]);
    if (d < MIN_STEP) return;
    const dt = (t - last[2]) / 1000;
    if (dt > 0 && d / dt > MAX_SPEED) return;
    rec.distance += d;
  }
  rec.points.push([+lat.toFixed(7), +lon.toFixed(7), t, Math.round(acc)]);
  liveLine.addLatLng([lat, lon]);
  if (++saveCounter % 5 === 0 || document.visibilityState === 'hidden') db.put('state', rec);
  if (saveCounter % 10 === 1) prefetchAround([lat, lon]); // street data ready by Finish
}

function onGeoError(err) {
  window.ridemap.geoErrors.push([err.code, Date.now()]);
  const gps = $('rec-gps');
  gps.classList.add('bad');
  if (err.code === 1) {
    gps.textContent = 'No permission';
    toast('Location permission denied. Allow location access for this site to record rides.', 6000);
  } else {
    gps.textContent = 'Searching for GPS…'; // transient — the watch keeps running
  }
}

// Some phones silently stop delivering positions; restart the watch if it goes quiet.
let lastFixAt = 0;
function watchdog() {
  if (NATIVE || !rec || watchId == null) return;
  if (Date.now() - lastFixAt > 20000) {
    stopSource?.();
    startSource();
    lastFixAt = Date.now();
  }
}

function updateRecPanel() {
  if (!rec) return;
  $('rec-time').textContent = fmtDur(Date.now() - rec.start);
  $('rec-dist').textContent = (rec.distance / 1000).toFixed(2);
  let kmh = 0;
  if (lastFix && Date.now() - lastFix.t < 10000) {
    if (lastFix.speed != null && lastFix.speed >= 0) kmh = lastFix.speed * 3.6;
    else {
      const p = rec.points, n = p.length;
      if (n > 1 && p[n - 1][2] > p[n - 2][2]) kmh = (haversine(p[n - 2], p[n - 1]) / ((p[n - 1][2] - p[n - 2][2]) / 1000)) * 3.6;
    }
  }
  $('rec-speed').textContent = kmh.toFixed(1);
}

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && rec) wakeLock = await navigator.wakeLock.request('screen');
  } catch { /* not critical */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    map.invalidateSize(); // WebView may have resized while in the background
    if (rec) requestWakeLock();
  }
  if (document.visibilityState === 'hidden' && rec) db.put('state', rec);
});

async function finishRide() {
  if (!rec) return;
  if (rec.points.length < 2 || rec.distance < 30) {
    if (!confirm('This ride is too short to save (no movement recorded). Discard it?')) return;
    stopWatching();
    await db.del('state', 'active');
    rec = null;
    return toast('Ride discarded.');
  }
  stopWatching();
  const ride = {
    id: rec.id, start: rec.start, end: Date.now(), points: rec.points,
    distance: rec.distance, duration: Date.now() - rec.start, pieces: {}, matched: false,
  };
  rec = null;
  await db.put('rides', ride);
  await db.del('state', 'active');
  rides.push(ride);
  renderStats();
  renderRideList();
  await matchRide(ride);
}

function stopWatching() {
  if (watchId != null) stopSource?.();
  watchId = null;
  stopSource = null;
  clearInterval(timerId);
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  document.body.classList.remove('recording');
  $('btn-start').classList.remove('hidden');
  $('rec-panel').classList.add('hidden');
  liveLayer.clearLayers();
}

// Snap a ride onto the street network and add it to the map.
let matching = Promise.resolve();
function matchRide(ride) {
  matching = matching.then(async () => {
    try {
      toast('Loading streets…', 0);
      const ways = await roadsForTrack(ride.points, (d, n) => toast(`Loading streets ${d}/${n}…`, 0));
      const pieces = buildPieces(ways);
      const m = matchTrack(ride.points, pieces);
      const segs = [...Object.keys(m.pieces), ...Object.keys(m.parallel)].map((k) => {
        const p = pieces.get(k);
        return { key: k, a: p.a, b: p.b, len: p.len, name: p.name };
      });
      await db.putMany('segments', segs);
      for (const s of segs) segments.set(s.key, s);
      ride.pieces = m.pieces;
      ride.parallel = m.parallel;
      ride.matched = true;
      await db.put('rides', ride);
      recount();
      renderRidden();
      renderRideList();
      const repeat = Object.keys(m.pieces).filter((k) => counts.get(k) > 1).length;
      const names = new Set(Object.keys(m.pieces).map((k) => segments.get(k).name).filter(Boolean));
      toast(`Ride saved: ${fmtKm(ride.distance)} km` +
        (names.size ? ` on ${names.size} street${names.size > 1 ? 's' : ''}` : '') +
        (repeat ? ` · ${Math.round((repeat / Math.max(1, Object.keys(m.pieces).length)) * 100)}% ridden before` : ''), 5000);
    } catch (e) {
      console.error(e);
      toast('Ride saved. Could not load street data (offline?) — will retry automatically.', 6000);
    }
  });
  return matching;
}

function matchPending() {
  for (const r of rides) if (!r.matched) matchRide(r);
}
window.addEventListener('online', matchPending);

// ---------- rides sheet ----------
function renderRideList() {
  const el = $('ride-list');
  if (!rides.length) {
    el.innerHTML = '<div class="empty">No rides yet.<br>Tap <b>Start ride</b> and go cycling — the streets you ride will light up on the map.</div>';
    return;
  }
  const sorted = [...rides].sort((a, b) => b.start - a.start);
  el.innerHTML = sorted.map((r) => {
    const kmh = r.duration ? (r.distance / (r.duration / 1000)) * 3.6 : 0;
    const status = r.matched ? `${Object.keys(r.pieces).length} street sections` : '<span class="pending">waiting for street data</span>';
    return `<div class="ride ${selectedRide?.id === r.id ? 'sel' : ''}" data-id="${r.id}">
      <div class="ride-top"><span>${fmtDate(r.start)}</span><span>${fmtKm(r.distance)} km</span></div>
      <div class="ride-meta">${fmtDur(r.duration)} · ${kmh.toFixed(1)} km/h avg · ${status}</div>
      <div class="ride-actions">
        <button data-act="gpx">GPX</button>
        ${r.matched ? '' : '<button data-act="retry">Retry</button>'}
        <button data-act="del" class="danger">Delete</button>
      </div></div>`;
  }).join('');
}

$('ride-list').addEventListener('click', async (e) => {
  const card = e.target.closest('.ride');
  if (!card) return;
  const ride = rides.find((r) => r.id === card.dataset.id);
  const act = e.target.dataset.act;
  if (act === 'del') {
    if (!confirm('Delete this ride? Its streets will be un-counted.')) return;
    await db.del('rides', ride.id);
    rides = rides.filter((r) => r !== ride);
    if (selectedRide === ride) selectedRide = null;
    recount(); renderRidden(); renderTraces(); renderRideList();
  } else if (act === 'gpx') {
    download(`ride-${new Date(ride.start).toISOString().slice(0, 16).replace(':', '')}.gpx`, toGpx(ride), 'application/gpx+xml');
  } else if (act === 'retry') {
    matchRide(ride);
  } else {
    selectedRide = selectedRide === ride ? null : ride;
    renderTraces(); renderRideList();
    if (selectedRide) {
      map.fitBounds(L.latLngBounds(ride.points.map((p) => [p[0], p[1]])), { padding: [40, 40] });
      if (innerWidth < 700) $('sheet').classList.add('hidden');
    }
  }
});

function toGpx(r) {
  const pts = r.points.map((p) => `<trkpt lat="${p[0]}" lon="${p[1]}"><time>${new Date(p[2]).toISOString()}</time></trkpt>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="RideMap" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${fmtDate(r.start)}</name><type>cycling</type><trkseg>${pts}</trkseg></trk></gpx>`;
}

function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- buttons ----------
$('btn-start').onclick = startRide;
$('btn-finish').onclick = finishRide;
$('btn-rides').onclick = () => { renderRideList(); $('sheet').classList.toggle('hidden'); };
$('btn-close-sheet').onclick = () => $('sheet').classList.add('hidden');
$('btn-traces').onclick = () => {
  showTraces = !showTraces;
  $('btn-traces').classList.toggle('active', showTraces);
  renderTraces();
};
$('btn-locate').onclick = () => {
  follow = true;
  if (lastFix && Date.now() - lastFix.t < 15000) return map.setView([lastFix.lat, lastFix.lon], zoomAtLeast(16));
  navigator.geolocation?.getCurrentPosition(
    (p) => { showMe(p.coords.latitude, p.coords.longitude, p.coords.accuracy); map.setView([p.coords.latitude, p.coords.longitude], 16); },
    (e) => toast(e.code === 1 ? 'Location permission denied.' : 'Could not get your location.'),
    { enableHighAccuracy: true, timeout: 15000 },
  );
};
$('btn-export').onclick = async () => {
  const data = { app: 'ridemap', version: 1, rides, segments: [...segments.values()] };
  download(`ridemap-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data), 'application/json');
};
$('inp-import').onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (data.app !== 'ridemap') throw new Error('not a RideMap backup');
    await db.putMany('segments', data.segments);
    await db.putMany('rides', data.rides);
    await load();
    toast(`Imported ${data.rides.length} rides.`);
  } catch (err) {
    toast(`Import failed: ${err.message}`);
  }
  e.target.value = '';
};
$('btn-clear').onclick = async () => {
  if (!confirm('Delete ALL rides and your ridden-streets map? This cannot be undone.')) return;
  await db.clear('rides');
  await db.clear('segments');
  await load();
};

// ---------- boot ----------
async function load() {
  rides = await db.all('rides');
  segments.clear();
  for (const s of await db.all('segments')) segments.set(s.key, s);
  recount();
  renderRidden();
  renderTraces();
  renderRideList();
}

if (NATIVE) $('rec-hint').textContent = 'You can lock your phone — recording continues in the background.';

(async function boot() {
  await load();
  const active = await db.get('state', 'active');
  const ridden = [...counts.keys()].map((k) => segments.get(k)).filter(Boolean);
  if (active) {
    rec = active;
    // give the map a view before anything else — otherwise no tiles load
    const last = rec.points[rec.points.length - 1];
    if (last) map.setView([last[0], last[1]], 16);
    else if (ridden.length) map.fitBounds(L.latLngBounds(ridden.flatMap((s) => [s.a, s.b])), { maxZoom: 16 });
    else map.setView([30, 10], 3);
    beginWatching();
    toast('Resumed your ride in progress.');
  } else if (ridden.length) {
    map.fitBounds(L.latLngBounds(ridden.flatMap((s) => [s.a, s.b])), { padding: [30, 30], maxZoom: 16 });
  } else {
    map.setView([30, 10], 3);
    navigator.geolocation?.getCurrentPosition(
      (p) => { showMe(p.coords.latitude, p.coords.longitude, p.coords.accuracy); map.setView([p.coords.latitude, p.coords.longitude], 16); },
      () => {}, { enableHighAccuracy: true, timeout: 15000 },
    );
  }
  matchPending();
})();

