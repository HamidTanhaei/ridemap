import { Capacitor, registerPlugin } from '../vendor/capacitor-core.js';
import { db } from './db.js';
import { haversine, buildPieces, matchTrack, trackLength } from './geo.js';
import { MotionDetector, STOP_GRACE_MS } from './motion.js';
import { roadsForTrack, prefetchAround } from './roads.js';
import { gtaStyle } from './gta-style.js';
import { createMeasure, fmtDist, profileSVG } from './measure.js';
import { rideClimb } from './elevation.js';
import * as social from './social-ui.js';
import * as backup from './backup.js';
import * as intro from './intro.js';
import * as dayview from './dayview.js';
import { fetchWeather, createRainLayer, weatherText, weatherIcon } from './weather.js';
import { computeAwards, newTrophies, TROPHY_BY_ID } from './awards.js';
import { awardsHomeHTML, streakRecordsHTML, awardsGridHTML, trophyDetailHTML, trophyCard, shareCanvas, celebrationHTML, confetti, flameSVG } from './awards-ui.js';
import { fetchConditions, loadCached, saveCached, REFRESH_MS, conditionName, aqiBand, weatherIconSVG, HUMIDITY_SVG, airIconSVG, ageText } from './conditions.js';
import { dailyStats, ringsSVG, ringValues, thumbSVG, maxSpeedKmh, loadGoals, saveGoals, dayKey, keyToDate, RING_COLORS } from './activity.js';

// Map themes. "gta" = dark vector map styled after the GTA V pause map.
const THEMES = {
  gta: {
    // no greens here — green is reserved for parks
    colors: [null, '#4fc3f7', '#c77dff', '#ffd54f', '#ff9f43', '#ff4d6d'],
    casing: '#0b0d0f', live: '#ffffff', trace: '#a35cff', traceAll: '#8a9096', acc: '#ffffff',
  },
  light: {
    colors: [null, '#0ea5e9', '#8b5cf6', '#eab308', '#f97316', '#e11d48'],
    casing: '#0f172a', live: '#7c3aed', trace: '#7c3aed', traceAll: '#475569', acc: '#2563eb',
  },
};
const WEIGHT = [0, 5, 6, 6, 7, 8];
let theme = 'gta'; // dark map only
const T = () => THEMES[theme];
const MAX_ACCURACY = 35; // m — ignore fixes worse than this
const MIN_STEP = 3;      // m — ignore jitter smaller than this
const MAX_SPEED = 25;    // m/s — ignore teleports
const GEO_OPTS = { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 };
const NATIVE = Capacitor.isNativePlatform();
const BgGeo = NATIVE ? registerPlugin('BackgroundGeolocation') : null;
const Notifs = NATIVE ? registerPlugin('LocalNotifications') : null;
const NativeShare = NATIVE ? { share: registerPlugin('Share'), fs: registerPlugin('Filesystem') } : null;

const $ = (id) => document.getElementById(id);

// ---------- state ----------
let rides = [];            // all saved rides
const segments = new Map(); // key -> {a,b,len,name}
let counts = new Map();     // key -> times ridden (all rides)
let ridden = new Set();     // pieces actually snapped to (for 'km of streets')
let rec = null;            // active recording
let watchId = null, timerId = null, wakeLock = null;
let follow = true, showTraces = false, selectedRides = [];
let lastFix = null;
// exposed for debugging / tests
window.ridemap = { get rides() { return rides; }, get counts() { return counts; }, segments, get rec() { return rec; }, fixes: 0, geoErrors: [] };

// ---------- map ----------
const map = L.map('map', { zoomControl: false, preferCanvas: true, attributionControl: true });
const lightLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
});
// If OSM's tile servers refuse us (they rate-limit apps), switch to CARTO's OSM-based street map.
let tileErrors = 0;
lightLayer.on('tileerror', () => {
  if (++tileErrors === 6) {
    lightLayer.setUrl('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png');
    map.attributionControl.addAttribution('&copy; <a href="https://carto.com/attributions">CARTO</a>');
  }
});
map.attributionControl.setPrefix(false);
window.ridemap.map = map;

const webgl = (() => {
  try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; }
})();
let gtaLayer = null;
function makeGtaLayer() {
  if (!gtaLayer && webgl && L.maplibreGL) {
    // Persian/Arabic need this plugin to join letters and lay text out right-to-left
    try {
      if (maplibregl.getRTLTextPluginStatus() === 'unavailable')
        maplibregl.setRTLTextPlugin(new URL('vendor/maplibre/mapbox-gl-rtl-text.js', location.href).href, false);
    } catch (e) { console.warn('RTL plugin', e); }
    gtaLayer = L.maplibreGL({
      style: gtaStyle,
      // performance: phones are 3× DPI — drawing the vector map at 2× looks the same and is ~45% less work;
      // no preserveDrawingBuffer (nothing reads the map canvas) so the GPU can swap buffers cheaply.
      pixelRatio: Math.min(2, window.devicePixelRatio || 1),
      fadeDuration: 150,
      attribution: '&copy; <a href="https://openfreemap.org">OpenFreeMap</a> &copy; <a href="https://www.openmaptiles.org/">OpenMapTiles</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    });
  }
  window.ridemap.gl = gtaLayer;
  return gtaLayer;
}

// Satellite view (Esri World Imagery) with road/place labels on top; the choice is remembered.
const satLayer = L.layerGroup([
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, maxNativeZoom: 18,
    attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics' }),
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, maxNativeZoom: 18, opacity: 0.7 }),
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, maxNativeZoom: 18 }),
]);
let satellite = localStorage.getItem('ridemap-basemap') === 'sat';
function applyBasemap() {
  localStorage.setItem('ridemap-basemap', satellite ? 'sat' : 'map');
  document.body.classList.toggle('sat', satellite);
  if (satellite) {
    if (gtaLayer && map.hasLayer(gtaLayer)) map.removeLayer(gtaLayer);
    if (map.hasLayer(lightLayer)) map.removeLayer(lightLayer);
    if (!map.hasLayer(satLayer)) satLayer.addTo(map);
    satLayer.eachLayer((l) => l.bringToBack());
  } else {
    if (map.hasLayer(satLayer)) map.removeLayer(satLayer);
    applyTheme('gta');
if (satellite) applyBasemap();
  }
  document.querySelectorAll('.btn-basemap').forEach((b) => b.classList.toggle('active', satellite));
}
export function toggleBasemap() { satellite = !satellite; applyBasemap(); }
window.ridemap.toggleBasemap = toggleBasemap;

function applyTheme(name) {
  theme = THEMES[name] ? name : 'gta';
  localStorage.setItem('ridemap-theme', theme);
  const gl = theme === 'gta' ? makeGtaLayer() : null;
  // no WebGL → fall back to darkened raster tiles
  document.body.classList.toggle('theme-gta', theme === 'gta');
  document.body.classList.toggle('gta-raster', theme === 'gta' && !gl);
  if (gl) { map.removeLayer(lightLayer); if (!map.hasLayer(gl)) gl.addTo(map); }
  else { if (gtaLayer) map.removeLayer(gtaLayer); if (!map.hasLayer(lightLayer)) lightLayer.addTo(map); }
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', theme === 'gta' ? '#0b0d0f' : '#0f172a');
  if (map._loaded) { renderRidden(); renderTraces(); }
  liveLine?.setStyle({ color: T().live });
  accCircle?.setStyle({ color: T().acc });
}

const renderer = L.canvas({ padding: 0.5, tolerance: 8 });
const traceLayer = L.layerGroup().addTo(map);
const riddenLayer = L.layerGroup().addTo(map);
const liveLayer = L.layerGroup().addTo(map);
let liveLine = null, meMarker = null, accCircle = null;

map.on('dragstart', () => { follow = false; });
// cheap glass while the map moves (see body.map-moving in style.css)
{
  let settle = null;
  map.on('movestart zoomstart', () => { clearTimeout(settle); document.body.classList.add('map-moving'); });
  map.on('moveend zoomend', () => { clearTimeout(settle); settle = setTimeout(() => document.body.classList.remove('map-moving'), 250); });
}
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
  awardsCache = null;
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
  // smoothFactor 0: Leaflet otherwise simplifies lines when zoomed out, which makes them look jagged
  const opts = { renderer, lineCap: 'round', lineJoin: 'round', interactive: false, smoothFactor: 0 };
  const zk = lineScale();
  for (let b = 1; b <= 5; b++)
    if (buckets[b].length) {
      const line = L.polyline(chains(buckets[b]), { ...opts, color: T().colors[b], weight: WEIGHT[b] * zk, opacity: 0.95 });
      line._rmBucket = b;
      line.addTo(riddenLayer);
    }
  renderStats();
}
// Ridden lines get thinner as you zoom out, so nearby streets don't merge into blobs
const lineScale = () => { const z = map.getZoom(); return z >= 16 ? 1 : z >= 15 ? 0.8 : z >= 14 ? 0.62 : z >= 13 ? 0.48 : 0.38; };
map.on('zoomend', () => riddenLayer.eachLayer((l) => l._rmBucket && l.setStyle({ weight: WEIGHT[l._rmBucket] * lineScale() })));
// Join road pieces that share an end point into longer polylines: one smooth stroke instead of
// many short ones whose round caps pile up into beads and steps.
function chains(pairs) {
  const key = (p) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;
  const ends = new Map();
  pairs.forEach((s, i) => { for (const p of s) { const k = key(p); if (!ends.has(k)) ends.set(k, []); ends.get(k).push(i); } });
  const used = new Uint8Array(pairs.length), out = [];
  const grow = (line, tail) => {
    for (;;) {
      const p = tail ? line[line.length - 1] : line[0];
      const next = (ends.get(key(p)) || []).find((j) => !used[j]);
      if (next == null) return;
      used[next] = 1;
      const [a, b] = pairs[next];
      const q = key(a) === key(p) ? b : a;
      if (tail) line.push(q); else line.unshift(q);
    }
  };
  for (let i = 0; i < pairs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const line = [pairs[i][0], pairs[i][1]];
    grow(line, true); grow(line, false);
    out.push(line);
  }
  return out;
}

function renderTraces() {
  traceLayer.clearLayers();
  const sel = selectedRides.length > 0;
  const list = sel ? selectedRides : showTraces ? rides : [];
  for (const r of list) {
    const ll = r.points.map((p) => [p[0], p[1]]);
    L.polyline(ll, {
      renderer, interactive: false,
      color: sel ? T().trace : T().traceAll,
      weight: sel ? 3 : 2, opacity: sel ? 0.9 : 0.6, dashArray: '6 6',
    }).addTo(traceLayer);
  }
}

function renderStats() {
  // today's rings on the map chip
  const goals = loadGoals();
  const today = dailyStats(rides, segments).get(dayKey(Date.now()));
  $('today-km').textContent = (today?.km || 0).toFixed(1);
  $('today-rings').innerHTML = ringsSVG(ringValues(today, goals), 46);
  const st = awardsNow().streak.current;
  $('today-streak').innerHTML = st >= 2 ? `${flameSVG}<b>${st}</b>` : '';
  $('today-streak').classList.toggle('hidden', st < 2);
}

// Tap a highlighted street → how many times it was ridden.
map.on('click', (e) => {
  if (measure.active) return;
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
// Cyclist marker: a top-down rider (biker.png, facing up) rotated to the direction of travel.
let heading = 0, prevPos = null;
const RIDER_HTML = '<div class="me-rider"><div class="me-halo"></div><img class="me-bike" src="biker.png" alt="" draggable="false"></div>';
function showMe(lat, lon, acc, hdg) {
  const ll = [lat, lon];
  if (hdg != null && !Number.isNaN(hdg)) heading = hdg;
  else if (prevPos && haversine(prevPos, ll) > 4) {
    const y = Math.sin((lon - prevPos[1]) * Math.PI / 180) * Math.cos(lat * Math.PI / 180);
    const x = Math.cos(prevPos[0] * Math.PI / 180) * Math.sin(lat * Math.PI / 180) -
      Math.sin(prevPos[0] * Math.PI / 180) * Math.cos(lat * Math.PI / 180) * Math.cos((lon - prevPos[1]) * Math.PI / 180);
    heading = (Math.atan2(y, x) * 180) / Math.PI;
  }
  if (!prevPos || haversine(prevPos, ll) > 4) prevPos = ll;
  if (!meMarker) {
    meMarker = L.marker(ll, { icon: L.divIcon({ className: 'me-wrap', html: RIDER_HTML, iconSize: [60, 60] }), interactive: false, zIndexOffset: 1000 }).addTo(map);
    accCircle = L.circle(ll, { radius: acc, color: T().acc, weight: 1, fillOpacity: 0.08, interactive: false }).addTo(map);
  } else {
    meMarker.setLatLng(ll);
    accCircle.setLatLng(ll).setRadius(acc);
  }
  const bike = meMarker.getElement()?.querySelector('.me-bike');
  if (bike) bike.style.transform = `translate(-50%, -50%) rotate(${heading}deg)`;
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
        coords: { latitude: loc.latitude, longitude: loc.longitude, accuracy: loc.accuracy, speed: loc.speed, heading: loc.bearing },
        timestamp: loc.time || Date.now(),
      });
    },
  );
  stopSource = () => BgGeo.removeWatcher({ id });
  if (!autoMode) stopSource(); // tracking stopped while the watcher was starting
}

// ---------- recording ----------
// Auto mode runs from the user's Start until the user's own Finish. In between, a stop of
// STOP_QUIET_MS (3:30, nothing shown) + STOP_GRACE_MS (countdown) ends the ride where the rider stopped; riding off again starts a new one.
let autoMode = false;
const motion = new MotionDetector();
let stopAt = null; // GPS time of the last point before the rider stopped

const newRec = (start, points = []) => ({
  key: 'active', id: start.toString(36), start, points, distance: trackLength(points),
});

async function startRide() {
  if (!NATIVE && !('geolocation' in navigator)) return toast('This browser has no GPS/location support.');
  autoMode = true;
  await db.put('state', { key: 'auto', on: true });
  rec = newRec(Date.now());
  motion.reset('moving');
  await db.put('state', rec);
  startTracking();
  setMode('recording');
  toast('Recording started — ride safe!');
}

function startTracking() {
  if (watchId != null) return;
  follow = true;
  lastFixAt = Date.now();
  watchId = 1;
  startSource().catch((e) => toast(`Could not start GPS: ${e.message || e}`, 6000));
  timerId = setInterval(tick, 1000);
  requestWakeLock();
}

// 'recording' | 'waiting' (auto-paused between rides) | 'idle'
function setMode(mode) {
  document.body.classList.toggle('recording', mode !== 'idle');
  document.body.classList.toggle('waiting', mode === 'waiting');
  $('btn-start').classList.toggle('hidden', mode !== 'idle');
  $('rec-panel').classList.toggle('hidden', mode === 'idle');
  $('rec-title').textContent = mode === 'waiting' ? 'Paused — ride on to start a new ride' : 'Recording';
  $('finish-label').textContent = mode === 'waiting' ? 'Stop' : 'End';
  liveLayer.clearLayers();
  liveLine = null;
  if (mode === 'recording') {
    selectedRides = [];
    renderTraces();
    liveLine = L.polyline(rec.points.map((p) => [p[0], p[1]]), { renderer, color: T().live, weight: 5, opacity: 0.95, interactive: false }).addTo(liveLayer);
  }
  showCountdown(null);
  updateRecPanel();
}

function tick() {
  updateRecPanel();
  watchdog();
  if (motion.tick(Date.now(), !!rec) === 'stopped') autoFinish();
  showCountdown(rec ? motion.countdown(Date.now()) : null);
}

let saveCounter = 0;
function onPosition(pos) {
  const { latitude: lat, longitude: lon, accuracy: acc, speed, heading: hdg } = pos.coords;
  const t = pos.timestamp || Date.now();
  lastFix = { lat, lon, acc, speed, t };
  lastFixAt = Date.now();
  window.ridemap.fixes++;
  showMe(lat, lon, acc, speed > 1.5 ? hdg : null);
  if (follow) map.setView([lat, lon], zoomAtLeast(16), { animate: true });
  const gps = $('rec-gps');
  gps.textContent = `GPS ±${Math.round(acc)} m`;
  gps.classList.toggle('bad', acc > MAX_ACCURACY);
  if (acc > MAX_ACCURACY || !autoMode) return;

  const ev = motion.update({ lat, lon, t, speed }, !!rec);
  if (ev === 'stopping') stopAt = rec.points.length ? rec.points[rec.points.length - 1][2] : t;
  else if (ev === 'resumed') stopAt = null;
  else if (ev === 'stopped') return autoFinish();
  else if (ev === 'started') autoStart(motion.startedAt);
  showCountdown(rec ? motion.countdown(t) : null);
  if (!rec) return;

  // One point per second, stops included, each with the phone's own speed (km/h, 0.1).
  // Moves smaller than MIN_STEP repeat the last position (GPS jitter adds no distance), so a stop at a light
  // is still recorded second by second without inflating the km.
  const kmh = speed != null && speed >= 0 ? Math.round(speed * 36) / 10 : null;
  const last = rec.points[rec.points.length - 1];
  if (last) {
    const d = haversine(last, [lat, lon]);
    const dt = (t - last[2]) / 1000;
    if (d < MIN_STEP) {
      if (dt < 0.95) return;
      rec.points.push([last[0], last[1], t, Math.round(acc), kmh ?? 0]);
      if (++saveCounter % 5 === 0 || document.visibilityState === 'hidden') db.put('state', rec);
      return;
    }
    if (dt > 0 && d / dt > MAX_SPEED) return;
    rec.distance += d;
  }
  rec.points.push([+lat.toFixed(7), +lon.toFixed(7), t, Math.round(acc), kmh]);
  liveLine?.addLatLng([lat, lon]);
  if (++saveCounter % 5 === 0 || document.visibilityState === 'hidden') db.put('state', rec);
  if (saveCounter % 10 === 1) prefetchAround([lat, lon]); // street data ready by Finish
}

// Small ring that empties while a stopped ride counts down to its automatic end.
let alarmRung = false;
function showCountdown(frac) {
  const el = $('autostop');
  if (frac == null) { el.classList.add('hidden'); alarmRung = false; return; }
  if (!alarmRung) { alarmRung = true; stopAlarm(); }
  el.classList.remove('hidden');
  const left = Math.max(0, Math.ceil((1 - frac) * STOP_GRACE_MS / 1000));
  $('autostop-s').textContent = left;
  $('autostop-ring').style.strokeDashoffset = String(frac * 100);
}

// After 3:30 standing still: alarm (sound + vibration + notification), then 30 s until the ride ends.
let audioCtx = null;
function stopAlarm() {
  navigator.vibrate?.([400, 200, 400, 200, 400]);
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    audioCtx.resume?.();
    const t0 = audioCtx.currentTime;
    for (let i = 0; i < 6; i++) { // three double-beeps
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'square'; o.frequency.value = i % 2 ? 1320 : 880;
      const s = t0 + Math.floor(i / 2) * 0.7 + (i % 2) * 0.22;
      g.gain.setValueAtTime(0.0001, s); g.gain.exponentialRampToValueAtTime(0.35, s + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, s + 0.18);
      o.connect(g).connect(audioCtx.destination); o.start(s); o.stop(s + 0.2);
    }
  } catch (e) { console.warn('alarm', e); }
  // the notification makes a sound even when the screen is off
  Notifs?.schedule({ notifications: [{ id: 777002, title: 'Still riding? 🚴', body: 'You’ve stopped for 3½ minutes — the ride ends in 30 seconds. Ride on to keep it going.' }] }).catch(() => {});
}

async function autoFinish() {
  if (!rec) return;
  const cut = stopAt ?? (rec.points.length ? rec.points[rec.points.length - 1][2] : rec.start);
  const points = rec.points.filter((p) => p[2] <= cut);
  const start = rec.start, id = rec.id;
  rec = null;
  stopAt = null;
  await db.del('state', 'active');
  setMode('waiting');
  const distance = trackLength(points);
  if (points.length < 2 || distance < 100) return; // never really rode — nothing to save
  navigator.vibrate?.([120, 80, 120]);
  toast(`Stopped — ride saved (${fmtKm(distance)} km). Ride on to start a new one.`, 6000);
  await saveRide({ id, start, end: cut, points, distance });
}

async function autoStart(since) {
  const seed = motion.fixesSince(since).map((f) => [+f.lat.toFixed(7), +f.lon.toFixed(7), f.t, 0]);
  rec = newRec(since, seed);
  await db.put('state', rec);
  setMode('recording');
  navigator.vibrate?.(150);
  toast('Moving again — new ride started.');
}

// The user's Finish: save the current ride (if any) and stop tracking for good.
async function finishRide() {
  if (!rec) {
    autoMode = false;
    await db.del('state', 'auto');
    stopWatching();
    return toast('Tracking stopped.');
  }
  if (rec.points.length < 2 || rec.distance < 30) {
    if (!confirm('This ride is too short to save (no movement recorded). Discard it?')) return;
    autoMode = false;
    await db.del('state', 'auto');
    stopWatching();
    await db.del('state', 'active');
    rec = null;
    return toast('Ride discarded.');
  }
  autoMode = false;
  await db.del('state', 'auto');
  stopWatching();
  const r = rec;
  rec = null;
  await db.del('state', 'active');
  await saveRide({ id: r.id, start: r.start, end: Date.now(), points: r.points, distance: r.distance });
}

async function saveRide({ id, start, end, points, distance }) {
  const ride = { id, start, end, points, distance, duration: end - start, pieces: {}, matched: false };
  // weather at the end of the ride (for weather trophies), if the strip's data is fresh and nearby
  const last = points[points.length - 1];
  if (cond && Date.now() - cond.at < 2 * 3600000 && last && haversine([cond.lat, cond.lon], last) < 20000)
    ride.weather = { code: cond.code, temp: cond.temp, aqi: cond.aqi };
  const before = awardsNow();
  await db.put('rides', ride);
  rides.push(ride);
  renderStats();
  renderRideList();
  await matchRide(ride);
  try {
    const climb = await rideClimb(points);
    if (climb != null) { ride.climb = climb; await db.put('rides', ride); }
  } catch { /* offline: back-filled later */ }
  awardsCache = null;
  renderStats();
  celebrate(ride, before);
  social.onRideSaved(ride, awardsNow());
  backup.sync();
  scheduleComeback();
}

// Comeback reminder: tomorrow at 18:00, re-planned after every ride (native only)
async function scheduleComeback() {
  if (!Notifs) return;
  try {
    await Notifs.cancel({ notifications: [{ id: 777001 }] }).catch(() => {});
    const at = new Date(); at.setDate(at.getDate() + 1); at.setHours(18, 0, 0, 0);
    const g = loadGoals();
    await Notifs.schedule({ notifications: [{ id: 777001, title: 'Your streak is waiting 🔥',
      body: `${g.km} km closes your Distance ring today. Pedal believes in you! 🚴`, schedule: { at, allowWhileIdle: true } }] });
  } catch (e) { console.warn('comeback', e); }
}

// ---------- awards ----------
let awardsCache = null;
function awardsNow() {
  if (!awardsCache) {
    let soc = null;
    try { soc = JSON.parse(localStorage.getItem('ridemap-social')); } catch { /* none */ }
    const rookieAt = intro.introState().rookieAt;
    if (rookieAt) soc = { ...(soc || {}), trophies: [...(soc?.trophies || []), { id: 'rookie', earnedAt: rookieAt }] };
    awardsCache = computeAwards(rides, segments, loadGoals(), Date.now(), soc);
  }
  return awardsCache;
}
const SEEN_KEY = 'ridemap-awards-seen';
const loadSeen = () => { try { return JSON.parse(localStorage.getItem(SEEN_KEY)); } catch { return null; } };
const markSeen = (ids) => localStorage.setItem(SEEN_KEY, JSON.stringify([...new Set([...(loadSeen() || []), ...ids])]));

const RECORD_LABEL = {
  longest: (v) => `Longest ride · ${v.toFixed(1)} km`, fastest: (v) => `Fastest average · ${v.toFixed(1)} km/h`,
  climb: (v) => `Biggest climb · ${Math.round(v)} m`, explore: (v) => `Most new streets · ${v.toFixed(1)} km`,
};

// Workout-style summary after a ride, with new trophies and broken records.
function celebrate(ride, before) {
  const after = awardsNow();
  const fresh = newTrophies(after, loadSeen() || []).map((e) => e.id);
  const records = Object.keys(RECORD_LABEL)
    .filter((k) => after.records[k]?.rideId === ride.id && before.records[k])
    .map((k) => RECORD_LABEL[k](after.records[k].value));
  const day = dailyStats(rides, segments).get(dayKey(ride.start));
  ride.newKm = 0;
  if (day) {
    const seen = new Set();
    for (const r of [...rides].sort((a, b) => a.start - b.start)) {
      for (const p of Object.keys(r.pieces || {})) {
        if (!seen.has(p) && r === ride) ride.newKm += (segments.get(p)?.len || 0) / 1000;
        seen.add(p);
      }
      if (r === ride) break;
    }
  }
  const show = () => {
    const el = $('celebrate');
    el.innerHTML = celebrationHTML({
      ride, dayVals: ringValues(day, loadGoals()), newIds: fresh, records,
      fmt: { km: (v) => v.toFixed(v >= 100 ? 0 : 1), dur: (ms) => fmtDur(ms) },
    }) + '<canvas class="cel-confetti"></canvas>';
    el.classList.remove('hidden');
    markSeen(fresh);
    if (fresh.length || records.length) setTimeout(() => confetti(el.querySelector('.cel-confetti')), 450);
    navigator.vibrate?.(fresh.length ? [60, 60, 120] : 40);
  };
  // auto-finished rides end while the phone is in a pocket: show it when the app is next visible
  if (document.visibilityState === 'visible') show();
  else document.addEventListener('visibilitychange', function once() {
    if (document.visibilityState !== 'visible') return;
    document.removeEventListener('visibilitychange', once);
    show();
  });
}

$('celebrate').addEventListener('click', (e) => {
  const t = e.target.closest('[data-act], [data-trophy]');
  if (!t) return;
  $('celebrate').classList.add('hidden');
  if (!t.dataset.trophy) setTimeout(async () => {
    const last = [...rides].sort((a, b) => a.start - b.start).at(-1);
    await intro.maybeEpisode2(last);
    await intro.maybeEpisode3();
  }, 500);
  if (t.dataset.trophy) {
    sheetView = 'awards'; viewStack = ['home'];
    openView('trophy:' + t.dataset.trophy);
    $('sheet').classList.remove('hidden');
  }
});

async function shareTrophy(id, btn, extra = {}) {
  const t = TROPHY_BY_ID[id];
  btn?.classList.add('busy');
  try {
    const aw = awardsNow();
    const totalKm = rides.reduce((s, r) => s + (r.distance || 0), 0) / 1000;
    const canvas = await trophyCard(id, aw, { totalKm: totalKm.toFixed(totalKm >= 100 ? 0 : 1), streak: aw.streak.best, trophies: aw.earned.length, ...extra });
    const r = await shareCanvas(canvas, {
      title: `${t.name} — RideMap`, text: `I earned the "${t.name}" trophy on RideMap 🚲 ${t.desc}.`,
      filename: `ridemap-${id}.png`, native: NativeShare,
    });
    if (r === 'downloaded') toast('Trophy image saved — share it anywhere.');
  } catch (e) {
    console.error(e);
    toast('Could not share the trophy image.');
  } finally { btn?.classList.remove('busy'); }
}

// test hook: replay the celebration for the newest ride
// The Activity sheet and celebration cover the whole screen on phones: hide the (WebGL) map
// underneath while they're open so the phone isn't rendering two heavy layers at once.
{
  const mo = new MutationObserver(() => {
    const covered = (!$('sheet').classList.contains('hidden') && innerWidth < 700) || !$('celebrate').classList.contains('hidden');
    if (covered === document.body.classList.contains('covered')) return;
    document.body.classList.toggle('covered', covered);
    if (!covered) setTimeout(() => map.invalidateSize(), 0);
  });
  for (const id of ['sheet', 'celebrate']) mo.observe($(id), { attributes: true, attributeFilter: ['class'] });
}

window.ridemap.celebrateLast = () => {
  const last = [...rides].sort((a, b) => a.start - b.start).at(-1);
  localStorage.setItem(SEEN_KEY, '[]');
  celebrate(last, computeAwards(rides.filter((r) => r !== last), segments, loadGoals()));
};

// Fill in climb for rides saved before climb tracking existed (quietly, one at a time).
let backfilling = false;
async function backfillClimb() {
  if (backfilling || !navigator.onLine) return;
  backfilling = true;
  let changed = 0;
  try {
    for (const r of [...rides]) {
      if (r.climb != null || !r.points || r.points.length < 2) continue;
      const c = await rideClimb(r.points).catch(() => null);
      if (c == null) break; // terrain data unavailable — try again later
      r.climb = c; await db.put('rides', r); changed++;
    }
  } finally { backfilling = false; }
  if (changed) { awardsCache = null; renderStats(); if (!$('sheet').classList.contains('hidden')) renderRideList(); }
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
  if (NATIVE || !autoMode || watchId == null) return;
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
    else if (motion.kmh != null) kmh = motion.kmh;
  }
  $('rec-speed').textContent = kmh.toFixed(1);
}

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && autoMode) wakeLock = await navigator.wakeLock.request('screen');
  } catch { /* not critical */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    map.invalidateSize(); // WebView may have resized while in the background
    if (autoMode) requestWakeLock();
  }
  if (document.visibilityState === 'hidden' && rec) db.put('state', rec);
});

function stopWatching() {
  if (watchId != null) stopSource?.();
  watchId = null;
  stopSource = null;
  clearInterval(timerId);
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  setMode('idle');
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

// ---------- activity sheet ----------
// Home: today's rings, last 7 days, history by month. Tap a day → its rings, stats and rides.
let sheetView = 'home'; // 'home' | 'YYYY-MM-DD' | 'awards' | 'trophy:<id>'
let viewStack = [];
let goalsOpen = false;
const fmtTime = (t) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const fmtMin = (m) => (m >= 60 ? `${Math.floor(m / 60)}h ${Math.round(m % 60)}m` : `${Math.round(m)} min`);
const fmtDayLong = (k) => keyToDate(k).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const n1 = (v) => (v >= 10 ? v.toFixed(0) : v.toFixed(1));

function ringLegend(d, goals) {
  const rows = [
    ['Distance', `${n1(d?.km || 0)}`, `/${goals.km} km`],
    ['Ride time', `${Math.round(d?.min || 0)}`, `/${goals.min} min`],
    ['New streets', `${(d?.newKm || 0).toFixed(1)}`, `/${goals.newKm} km`],
  ];
  return `<div class="act-legend">${rows.map(([label, v, g], i) =>
    `<div><span class="act-label" style="color:${RING_COLORS[i]}">${label}</span><b style="color:${RING_COLORS[i]}">${v}<small>${g}</small></b></div>`).join('')}</div>`;
}

function renderRideList() {
  const el = $('ride-list');
  const goals = loadGoals();
  const days = dailyStats(rides, segments);
  const isHome = sheetView === 'home';
  $('btn-back').classList.toggle('hidden', isHome);
  const isSocial = social.isSocialView(sheetView);
  $('btn-close-sheet').classList.toggle('hidden', sheetView === 'awards' || sheetView.startsWith('trophy:'));
  $('sheet').classList.toggle('kd-skin', isSocial);
  if (!isSocial) social.leaveSocial();
  const aw = awardsNow();
  if (sheetView === 'awards') {
    $('sheet-title').textContent = 'Awards';
    el.innerHTML = awardsGridHTML(aw);
  } else if (sheetView.startsWith('trophy:')) {
    $('sheet-title').textContent = '';
    el.innerHTML = trophyDetailHTML(sheetView.slice(7), aw);
  } else if (social.isSocialView(sheetView)) {
    social.renderSocialView(el, sheetView, (t) => { $('sheet-title').textContent = t; });
  } else {
    $('sheet-title').textContent = isHome ? 'Activity' : fmtDayLong(sheetView);
    el.innerHTML = isHome ? homeHTML(days, goals) : dayHTML(days.get(sheetView), goals);
  }
}

function homeHTML(days, goals) {
  const today = dayKey(Date.now());
  const td = days.get(today);
  let h = `<section class="act-hero" data-day="${today}">
    ${ringsSVG(ringValues(td, goals), 150)}
    <div><div class="act-kicker">Today</div>${ringLegend(td, goals)}</div>
  </section>`;
  // last 7 days strip
  h += '<div class="act-week">';
  for (let i = 6; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const k = dayKey(d);
    h += `<button class="act-day ${k === today ? 'today' : ''}" data-day="${k}">
      <span>${d.toLocaleDateString(undefined, { weekday: 'narrow' })}</span>${ringsSVG(ringValues(days.get(k), goals), 38)}<span>${d.getDate()}</span></button>`;
  }
  h += '</div>';
  h += `<button class="act-link" data-act="goals">${goalsOpen ? 'Done' : 'Change goals'}</button>`;
  if (goalsOpen) {
    h += `<div class="act-goals">
      <label style="color:${RING_COLORS[0]}">Distance <span><input type="number" min="1" step="1" data-goal="km" value="${goals.km}"> km</span></label>
      <label style="color:${RING_COLORS[1]}">Ride time <span><input type="number" min="5" step="5" data-goal="min" value="${goals.min}"> min</span></label>
      <label style="color:${RING_COLORS[2]}">New streets <span><input type="number" min="0.1" step="0.1" data-goal="newKm" value="${goals.newKm}"> km</span></label>
    </div>`;
  }
  const aw = awardsNow();
  // optional cards must never break the Activity page (and with it the boot)
  for (const card of [backup.homeCardHTML, social.socialHomeHTML]) { try { h += card(); } catch (e) { console.warn('card', e); } }
  h += awardsHomeHTML(aw);
  h += streakRecordsHTML(aw, { km: (v) => n1(v) });
  // map key + all-time totals (moved here from the map screen to keep the map clean)
  {
    let total = 0, unique = 0;
    for (const r of rides) total += r.distance || 0;
    for (const k of ridden) unique += segments.get(k)?.len || 0;
    const c = T().colors;
    h += `<h3 class="act-h">Your Map</h3><div class="map-key">
      <div class="mk-stats"><div><b>${fmtKm(total)}</b><span>km ridden</span></div><div><b>${fmtKm(unique)}</b><span>km of streets</span></div></div>
      <div class="mk-title">Street colour = times you rode it</div>
      <div class="mk-row">${['1×', '2×', '3×', '4×', '5×+'].map((n, i) => `<span><i style="background:${c[i + 1]}"></i>${n}</span>`).join('')}</div>
      <div class="mk-row"><span><i class="mk-bike"></i>Bike path</span><span class="mk-hint">Tap a street on the map to see its count</span></div>
    </div>`;
  }
  // history
  const keys = [...days.keys()].sort().reverse();
  if (!keys.length) {
    h += '<div class="empty">No rides yet.<br>Tap <b>Start ride</b> and go cycling — your rings fill up as you ride, and the streets you ride light up on the map.</div>';
  } else {
    h += '<h3 class="act-h">History</h3>';
    let month = '';
    for (const k of keys) {
      const d = days.get(k), date = keyToDate(k);
      const m = date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
      if (m !== month) { month = m; h += `<div class="act-month">${m}</div>`; }
      h += `<button class="act-row" data-day="${k}">
        ${ringsSVG(ringValues(d, goals), 44)}
        <div class="act-row-main"><b>${date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })}</b>
          <span><i style="color:${RING_COLORS[0]}">${n1(d.km)} km</i> · <i style="color:${RING_COLORS[1]}">${fmtMin(d.min)}</i> · <i style="color:${RING_COLORS[2]}">${d.newKm.toFixed(1)} km new</i></span></div>
        <span class="act-count">${d.rides.length} ride${d.rides.length > 1 ? 's' : ''} ›</span></button>`;
    }
  }
  h += `<div class="act-foot"><button data-act="intro">▶ Replay intro</button><button data-act="lab-home">Cadence lab (beta)</button><button data-act="export">Export backup</button><button data-act="import">Import backup</button><button data-act="clear" class="danger">Delete all</button></div>`;
  return h;
}

function dayHTML(d, goals) {
  if (!d) return '<div class="empty">No rides on this day.</div>';
  const avg = d.min ? d.km / (d.min / 60) : 0;
  const top = Math.max(0, ...d.rides.map((r) => maxSpeedKmh(r.points)));
  let h = `<section class="act-hero big">${ringsSVG(ringValues(d, goals), 190)}${ringLegend(d, goals)}</section>
    <div class="act-stats">
      <div><span>Rides</span><b>${d.rides.length}</b></div>
      <div><span>Avg speed</span><b>${avg.toFixed(1)}<small> km/h</small></b></div>
      <div><span>Top speed</span><b>${top.toFixed(1)}<small> km/h</small></b></div>
      <div><span>Total time</span><b>${fmtMin(d.min)}</b></div>
    </div>
    <div class="act-day-btns"><button class="act-primary" data-act="playday">▶ Play this day</button><button class="act-primary ghost" data-act="mapday">Show on map</button></div>
    <h3 class="act-h">Rides</h3>`;
  for (const r of [...d.rides].sort((a, b) => a.start - b.start)) {
    const kmh = r.duration ? (r.distance / (r.duration / 1000)) * 3.6 : 0;
    const status = r.matched ? '' : '<div class="pending">waiting for street data</div>';
    h += `<div class="ride act-ride" data-id="${r.id}">
      ${thumbSVG(r.points)}
      <div class="act-ride-main">
        <div class="ride-top"><span>${fmtTime(r.start)} – ${fmtTime(r.end)}</span><span>${fmtKm(r.distance)} km</span></div>
        <div class="ride-meta">${fmtMin(r.duration / 60000)} · ${kmh.toFixed(1)} km/h avg</div>${status}
        <div class="ride-actions">
          <button data-act="map">Map</button><button data-act="gpx">GPX</button>
          ${r.matched ? '' : '<button data-act="retry">Retry</button>'}
          <button data-act="del" class="danger">Delete</button>
        </div>
      </div></div>`;
  }
  return h;
}

function showOnMap(list) {
  selectedRides = list;
  renderTraces();
  const pts = list.flatMap((r) => r.points.map((p) => [p[0], p[1]]));
  if (pts.length) map.fitBounds(L.latLngBounds(pts), { padding: [40, 40] });
  $('sheet').classList.add('hidden');
}

function openView(v, { replace = false } = {}) { if (!replace) viewStack.push(sheetView); sheetView = v; renderRideList(); $('ride-list').scrollTop = 0; }
$('btn-back').onclick = () => { sheetView = viewStack.pop() || 'home'; renderRideList(); $('ride-list').scrollTop = 0; };

// ---------- pull down to refresh the Activity sheet ----------
(() => {
  const list = $('ride-list');
  const ind = document.createElement('div');
  ind.id = 'ptr'; ind.innerHTML = '<i></i>';
  list.parentElement.insertBefore(ind, list);
  let y0 = null, d = 0, busy = false;
  const set = (px, spin) => { ind.style.top = `${list.offsetTop + 8}px`; list.style.transform = px ? `translateY(${px}px)` : ''; ind.style.transform = `translate(-50%, ${px - 46}px) rotate(${px * 4}deg)`; ind.style.opacity = Math.min(1, px / 60); ind.classList.toggle('spin', !!spin); ind.classList.toggle('ready', px >= 70); };
  list.addEventListener('touchstart', (e) => { if (!busy && list.scrollTop <= 0) { y0 = e.touches[0].clientY; d = 0; ind.style.transition = list.style.transition = 'none'; } }, { passive: true });
  list.addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    d = e.touches[0].clientY - y0;
    if (d <= 0 || list.scrollTop > 0) { set(0); return; }
    set(Math.min(90, d * 0.5));
  }, { passive: true });
  list.addEventListener('touchend', async () => {
    if (y0 == null) return;
    y0 = null; ind.style.transition = ''; list.style.transition = 'transform .25s';
    if (d * 0.5 < 70) { set(0); return; }
    busy = true; set(60, true); navigator.vibrate?.(10);
    try {
      await Promise.all([social.refreshAll?.(), backup.sync().catch(() => {})]);
      renderRideList();
      // wait until the re-rendered view has its data (spinners/skeletons gone), max 8 s
      for (let t = 0; t < 40 && list.querySelector('.gr-skel, .soc-loading'); t++) await new Promise((r) => setTimeout(r, 200));
    } finally { busy = false; set(0); }
  });
})();
$('ride-list').addEventListener('input', (e) => social.onSocialInput(e));
$('ride-list').addEventListener('change', (e) => social.onSocialInput(e));
$('ride-list').addEventListener('input', (e) => {
  const k = e.target.dataset.goal;
  if (!k) return;
  const g = loadGoals();
  const v = parseFloat(e.target.value);
  if (v > 0) { g[k] = v; saveGoals(g); awardsCache = null; }
});

$('ride-list').addEventListener('click', async (e) => {
  if (e.target.closest('[data-av]')) return social.onSocialInput(e);
  const t = e.target.closest('[data-act], [data-day], [data-trophy], [data-user], .ride');
  if (!t) return;
  if (await social.onSocialClick(t)) return;
  if (await backup.onBackupClick(t)) return;
  const act = t.dataset.act;
  if (act === 'awards') return openView('awards');
  if (act === 'share') return shareTrophy(t.dataset.trophy, t);
  if (!act && t.dataset.trophy) return openView('trophy:' + t.dataset.trophy, { replace: sheetView.startsWith('trophy:') });
  if (act === 'goals') { goalsOpen = !goalsOpen; return renderRideList(); }
  if (act === 'intro') { $('sheet').classList.add('hidden'); return setTimeout(() => intro.playIntro({ replay: true }), 300); }
  if (act === 'export') return exportBackup();
  if (act === 'import') return $('inp-import').click();
  if (act === 'clear') return clearAll();
  if (act === 'mapday' || act === 'playday') {
    const list = dailyStats(rides, segments).get(sheetView)?.rides || [];
    $('sheet').classList.add('hidden');
    selectedRides = []; renderTraces();
    follow = false;
    return dayview.showDay(sheetView, list, { autoplay: act === 'playday',
      // ✕ on the playback bar brings the rider back to the day they came from
      onClose: (k) => { viewStack = ['home']; sheetView = k; renderRideList(); $('ride-list').scrollTop = 0; $('sheet').classList.remove('hidden'); } });
  }
  if (!act && t.dataset.day) {
    if (dailyStats(rides, segments).has(t.dataset.day)) openView(t.dataset.day);
    return;
  }
  const card = t.closest('.ride');
  if (!card) return;
  const ride = rides.find((r) => r.id === card.dataset.id);
  if (act === 'del') {
    if (!confirm('Delete this ride? Its streets will be un-counted.')) return;
    await db.del('rides', ride.id);
    backup.onRideDeleted(ride.id);
    rides = rides.filter((r) => r !== ride);
    selectedRides = selectedRides.filter((r) => r !== ride);
    recount(); renderRidden(); renderTraces();
    if (!dailyStats(rides, segments).has(sheetView)) sheetView = 'home';
    renderRideList();
  } else if (act === 'gpx') {
    download(`ride-${new Date(ride.start).toISOString().slice(0, 16).replace(':', '')}.gpx`, toGpx(ride), 'application/gpx+xml');
  } else if (act === 'retry') {
    matchRide(ride);
  } else {
    showOnMap([ride]);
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

// ---------- distance meter ----------
// Everything else is hidden; only the measured lines, leg lengths and the total remain.
const measure = createMeasure(map, {
  onChange: ({ total, count, up, down, profile, loading, reversed }) => {
    $('measure-total').textContent = fmtDist(total);
    $('measure-title').textContent = reversed && count > 1 ? `Way back · ${count} → 1` : 'Total distance';
    $('measure-reverse').classList.toggle('on', !!reversed);
    $('measure-undo').classList.toggle('hidden', count === 0);
    $('measure-clear').classList.toggle('hidden', count === 0);
    $('measure-climb').classList.toggle('hidden', count < 2);
    $('measure-climb').innerHTML = loading ? '<span class="muted">Loading heights…</span>'
      : `<span class="up">↑ ${Math.round(up)} m</span><span class="down">↓ ${Math.round(down)} m</span>`;
    // chart spans the full card width
    $('measure-profile').innerHTML = profileSVG(profile, Math.max(190, ($('measure-hud').clientWidth || 366) - 36), 64);
    $('measure-scale').classList.toggle('hidden', !profile);
    $('measure-hint').textContent = count === 0 ? 'Tap the map to add points'
      : count === 1 ? 'Tap again to measure a line' : `${count} points · drag to adjust, tap a point to remove`;
  },
});
let followBeforeMeasure = true;
$('btn-measure').onclick = () => {
  followBeforeMeasure = follow;
  follow = false;
  map.closePopup();
  document.body.classList.add('measuring');
  $('measure-hud').classList.remove('hidden');
  measure.start();
};
$('measure-undo').onclick = () => measure.undo();
$('measure-reverse').onclick = () => measure.reverse();
$('measure-clear').onclick = () => measure.clear();
$('measure-exit').onclick = () => {
  measure.stop();
  document.body.classList.remove('measuring');
  $('measure-hud').classList.add('hidden');
  follow = followBeforeMeasure;
};
$('btn-finish').onclick = finishRide;
$('btn-rides').onclick = () => { sheetView = 'home'; viewStack = []; goalsOpen = false; renderRideList(); $('sheet').classList.toggle('hidden'); };
// tapping the map clears a ride highlight
map.on('click', () => { if (!measure.active && selectedRides.length) { selectedRides = []; renderTraces(); } });
$('btn-close-sheet').onclick = () => { $('sheet').classList.add('hidden'); if (goalsOpen) { goalsOpen = false; } };
$('btn-basemap').onclick = () => toggleBasemap();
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
async function exportBackup() {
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
async function clearAll() {
  if (!confirm('Delete ALL rides and your ridden-streets map from this phone?')) return;
  const alsoServer = backup.backupMode() === 'on'
    && confirm('Also delete them from your online backup?\n\nOK = delete everywhere · Cancel = keep the backup (you can restore them later)');
  backup.onAllDeleted(alsoServer);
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

// ---------- rain warning ----------
// Checks the forecast for where you are (or the map centre) every 10 min / after moving 5 km.
const rain = createRainLayer($('rain'));
let wx = { state: null }, wxAt = 0, wxPos = null, wxDismissed = '';
const wxForced = new URLSearchParams(location.search).get('wx'); // test hook: now|soon|storm|snow
function showWeather(w) {
  wx = w;
  const key = w.state ? `${w.state}:${w.kind}` : '';
  const show = !!w.state && key !== wxDismissed;
  rain.set(show ? w : null);
  $('weather-banner').classList.toggle('hidden', !show);
  $('weather-banner').classList.toggle('soon', w.state === 'soon');
  if (w.state) $('weather-icon').innerHTML = weatherIcon(w);
  $('weather-text').textContent = weatherText(w);
}
async function checkWeather(force = false) {
  if (wxForced) {
    const demo = { now: { state: 'now', kind: 'rain', mmh: 2 }, soon: { state: 'soon', kind: 'rain', inMin: 40, prob: 80 },
      storm: { state: 'now', kind: 'storm', mmh: 6 }, snow: { state: 'now', kind: 'snow', mmh: 1 } }[wxForced];
    return showWeather(demo || { state: null });
  }
  let pos = lastFix && Date.now() - lastFix.t < 600000 ? [lastFix.lat, lastFix.lon] : null;
  if (!pos && map._loaded && map.getZoom() >= 8) { const c = map.getCenter(); pos = [c.lat, c.lng]; }
  if (!pos) return;
  const moved = wxPos ? haversine(wxPos, pos) > 5000 : true;
  if (!force && !moved && Date.now() - wxAt < 600000) return;
  wxAt = Date.now(); wxPos = pos;
  try { showWeather(await fetchWeather(pos[0], pos[1])); } catch (e) { console.warn('weather', e); }
}
$('weather-close').onclick = () => { wxDismissed = wx.state ? `${wx.state}:${wx.kind}` : ''; showWeather(wx); };
setInterval(checkWeather, 60000);
map.on('moveend', () => checkWeather());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { rain.resume(); checkWeather(); } else rain.pause();
});

// ---------- weather + air quality strip ----------
// Auto-updates at most hourly; tapping refreshes only if the data is at least an hour old.
let cond = loadCached(), condBusy = false;
function renderConditions() {
  if (!cond) return;
  $('cond').classList.remove('hidden');
  $('cond-wx-icon').innerHTML = weatherIconSVG(cond.code, cond.day);
  $('cond-temp').textContent = cond.temp != null ? `${Math.round(cond.temp)}°` : '–°';
  $('cond-hum-icon').innerHTML = HUMIDITY_SVG;
  $('cond-hum').textContent = cond.humidity != null ? `${Math.round(cond.humidity)}%` : '–%';
  const band = aqiBand(cond.aqi);
  $('cond-aqi-icon').innerHTML = airIconSVG(band.color);
  $('cond-aqi').textContent = cond.aqi != null ? Math.round(cond.aqi) : '–';
  $('cond-aqi').style.color = band.color;
}
function condPos() {
  if (lastFix && Date.now() - lastFix.t < 600000) return [lastFix.lat, lastFix.lon];
  if (map._loaded && map.getZoom() >= 8) { const c = map.getCenter(); return [c.lat, c.lng]; }
  return null;
}
async function updateConditions(manual = false) {
  const pos = condPos();
  if (!pos || condBusy) return;
  const stale = !cond || Date.now() - cond.at >= REFRESH_MS;
  const far = cond && haversine([cond.lat, cond.lon], pos) > 20000; // somewhere else entirely
  if (!stale && !far) return;
  condBusy = true;
  $('cond').classList.add('loading');
  try {
    cond = await fetchConditions(pos[0], pos[1]);
    saveCached(cond);
    renderConditions();
    if (manual) toast('Weather and air quality updated.');
  } catch (e) {
    if (manual) toast('Could not update weather (offline?).');
  } finally {
    condBusy = false;
    $('cond').classList.remove('loading');
  }
}
$('cond').onclick = () => {
  if (!cond) return updateConditions(true);
  const band = aqiBand(cond.aqi);
  const details = `${conditionName(cond.code)} ${Math.round(cond.temp)}° (feels ${Math.round(cond.feels)}°) · wind ${Math.round(cond.wind)} km/h · ` +
    `air: ${band.label}${cond.pm25 != null ? `, PM2.5 ${Math.round(cond.pm25)}` : ''}`;
  const left = REFRESH_MS - (Date.now() - cond.at);
  if (left > 0) return toast(`${details}\nUpdated ${ageText(cond.at)} · next update in ${Math.ceil(left / 60000)} min`, 6000);
  toast(details, 6000);
  updateConditions(true);
};
renderConditions();
setInterval(() => updateConditions(), 5 * 60000);
map.on('moveend', () => { if (!cond) updateConditions(); });

applyTheme('gta');

(async function boot() {
  await load();
  const active = await db.get('state', 'active');
  const auto = await db.get('state', 'auto');
  const ridden = [...counts.keys()].map((k) => segments.get(k)).filter(Boolean);
  if (active || auto) {
    autoMode = true;
    rec = active || null;
    motion.reset(rec ? 'moving' : 'stopped');
    // give the map a view before anything else — otherwise no tiles load
    const last = rec?.points[rec.points.length - 1];
    if (last) map.setView([last[0], last[1]], 16);
    else if (ridden.length) map.fitBounds(L.latLngBounds(ridden.flatMap((s) => [s.a, s.b])), { maxZoom: 16 });
    else map.setView([30, 10], 3);
    startTracking();
    setMode(rec ? 'recording' : 'waiting');
    toast(rec ? 'Resumed your ride in progress.' : 'Waiting for you to ride on.');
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
  setTimeout(() => checkWeather(true), 1500);
  setTimeout(() => updateConditions(), 1800);
  if (loadSeen() == null) markSeen(awardsNow().earned.map((e) => e.id)); // don't celebrate old trophies
  setTimeout(backfillClimb, 4000);
  addEventListener('online', backfillClimb);
  // ---------- friends & celebrations ----------
  social.initSocial({
    toast, openView, native: NativeShare,
    rerender: () => renderRideList(),
    back: () => $('btn-back').click(),
    rides: () => rides,
    awards: () => awardsNow(),
    shareTrophy,
    busy: () => !!rec || autoMode || measure.active || !$('celebrate').classList.contains('hidden') || intro.tourActive(),
    openSheet: (v) => { viewStack = ['home']; sheetView = v; renderRideList(); $('sheet').classList.remove('hidden'); },
    rideId: () => rec?.id || null,
    saveFile: async (name, text, type) => {
      if (!NativeShare) return download(name, text, type);
      const b64 = btoa(unescape(encodeURIComponent(text)));
      const { uri } = await NativeShare.fs.writeFile({ path: name, data: b64, directory: 'CACHE' });
      await NativeShare.share.share({ title: name, url: uri });
    },
    rerenderHome: () => { if (!$('sheet').classList.contains('hidden') && sheetView === 'home') renderRideList(); },
    onSocial: (data) => {
      localStorage.setItem('ridemap-social', JSON.stringify(data));
      awardsCache = null; renderStats();
      if (!$('sheet').classList.contains('hidden') && sheetView === 'home') renderRideList();
    },
    onSignedIn: () => backup.afterSignIn(),
    notify: (lines) => {
      if (!Notifs) return;
      Notifs.schedule({ notifications: lines.slice(-3).map(([title, body], k) => ({ id: (Date.now() % 2e9) + k, title, body })) }).catch(() => {});
    },
  });
  backup.initBackup({
    rides: () => rides, segments: () => segments, db, toast,
    rerender: () => { if (!$('sheet').classList.contains('hidden') && sheetView === 'home') renderRideList(); },
    busy: () => !!rec || measure.active || intro.tourActive() || !!document.querySelector('.soc-modal:not(.bk-modal)') || !$('celebrate').classList.contains('hidden'),
    afterRestore: async (n) => {
      await load(); matchPending(); awardsCache = null; renderStats();
      // a fresh phone with no GPS fix yet: show the restored streets
      if (n && !(lastFix && Date.now() - lastFix.t < 60000) && rides.length) {
        const b = L.latLngBounds(rides.flatMap((r) => [r.points[0], r.points.at(-1)].map((p) => [p[0], p[1]])));
        map.fitBounds(b, { padding: [40, 40], maxZoom: 15 });
      }
    },
  });
  intro.initIntro({
    map, L, gl: () => gtaLayer,
    center: () => (lastFix && Date.now() - lastFix.t < 600000 ? [lastFix.lat, lastFix.lon] : null),
    isBusy: () => !!rec || autoMode || measure.active || !$('celebrate').classList.contains('hidden') || !!document.querySelector('.soc-modal'),
    openActivity: () => { sheetView = 'home'; viewStack = []; goalsOpen = false; renderRideList(); $('sheet').classList.remove('hidden'); },
    closeSheet: () => $('sheet').classList.add('hidden'),
    rideCount: () => rides.length,
    signedIn: () => !!JSON.parse(localStorage.getItem('ridemap-account') || 'null')?.userId,
    grantRookie: () => {
      const s = intro.introState();
      if (!s.rookieAt) localStorage.setItem('ridemap-intro', JSON.stringify({ ...s, rookieAt: Date.now() }));
      markSeen(['rookie']); awardsCache = null; renderStats();
      social.onAwardsChanged?.(awardsNow());
    },
    scheduleComeback,
  });
  dayview.initDayView({ map, L, riddenLayer, renderer, fmtDay: fmtDayLong, toggleBasemap, isSat: () => satellite,
    setDayMode: (on) => document.body.classList.toggle('day-mode', on) });
  window.ridemap.showDay = (k, auto) => dayview.showDay(k, dailyStats(rides, segments).get(k)?.rides || [], { autoplay: auto });
  window.ridemap.playIntro = (o) => intro.playIntro(o);
  window.ridemap.episode2 = () => intro.maybeEpisode2([...rides].at(-1));
  window.ridemap.episode3 = () => intro.maybeEpisode3();
  // first launch: the intro movie (once); otherwise maybe the Friends episode
  if (!intro.introState().doneAt) setTimeout(() => intro.playIntro(), 1500);
  else setTimeout(() => intro.maybeEpisode3(), 2500);
  setTimeout(() => social.checkPending(), 3000);
  const linkUser = new URLSearchParams(location.search).get('u');
  if (linkUser) setTimeout(() => social.openProfileLink(linkUser), 800);
  const joinCode = new URLSearchParams(location.search).get('j');
  if (joinCode) setTimeout(() => social.openJoin(joinCode), 900);
  if (NATIVE) {
    const AppPlugin = registerPlugin('App');
    // Android back key: close the top-most thing, step back inside the Activity sheet, otherwise leave the app
    AppPlugin.addListener('backButton', () => {
      const modal = document.querySelector('.soc-modal');
      if (document.querySelector('.tour')) return document.querySelector('.tour-skip')?.click();
      if (modal) return (modal.querySelector('[data-x], [data-later], [data-next]'))?.click();
      if (!$('celebrate').classList.contains('hidden')) { $('celebrate').classList.add('hidden'); return; }
      if (dayview.dayActive()) return document.getElementById('day-close')?.click();
      if (measure.active) return $('measure-exit').click();
      if (!$('sheet').classList.contains('hidden')) {
        if (viewStack.length || sheetView !== 'home') return $('btn-back').click();
        return $('btn-close-sheet').click();
      }
      AppPlugin.minimizeApp().catch(() => {});
    }).catch(() => {});
    AppPlugin.addListener('appUrlOpen', ({ url }) => {
      const m = /^ridemap:\/\/u\/([a-z0-9_.]+)/i.exec(url) || /\/u\/([a-z0-9_.]+)/i.exec(url);
      if (m) social.openProfileLink(m[1]);
      const j = /^ridemap:\/\/join\/([a-z0-9]+)/i.exec(url) || /\/j\/([a-z0-9]+)/i.exec(url);
      if (j) social.openJoin(j[1]);
    }).catch(() => {});
  }
})();

