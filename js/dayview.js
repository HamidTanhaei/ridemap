// "Show this day on the map" + Playback.
// Day mode hides every other day's coloured streets and shows only that day's routes.
// Playback animates a bike along the day's GPS points; the bike stays centred and the map moves.
// The rider can pan/zoom freely — after 5 s with no touch the camera flies back to the bike at the default zoom.
import { elevationAt, gradeColor } from './elevation.js';

const FOLLOW_ZOOM = 16;
const RETURN_MS = 5000;
const CAM_SMOOTH_MS = 500; // camera follow time-constant (higher = softer)
const L_ = (q) => ({ lat: q[0], lng: q[1] });
const SPEEDS = [1, 2, 4];

// playback marker: a calm, non-rotating lime dot with a bike glyph and a soft pulse
const MARKER_HTML = `<div class="pb-dot"><canvas class="pb-fx" width="168" height="168"></canvas><i class="pb-pulse"></i><span class="pb-core"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#0A1020" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
  <circle cx="6" cy="16" r="3.4"/><circle cx="18" cy="16" r="3.4"/><path d="M6 16l3.6-7h4.8l3.6 7M9.6 9 8.4 6.6H6.8M14.4 9l1-2.6h1.8M12 16l2.4-7"/></svg></span></div>`;
let H = null;          // { map, L, riddenLayer, renderer, setDayMode(bool), fmtDay(key) }
let day = null;        // { key, rides, layer, bar }
let play = null;       // playback state

export function initDayView(hooks) {
  H = hooks;
  // any touch / wheel on the map = the rider is looking around → pause following
  const el = H.map.getContainer();
  const mark = () => { if (play) { play.following = false; play.lastTouch = performance.now(); showRecenter(true); } };
  const rb = document.createElement('button');
  rb.id = 'pb-recenter'; rb.className = 'pb-recenter glass hidden'; rb.setAttribute('aria-label', 'Re-center');
  rb.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="2" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg><span>Re-center</span>';
  rb.onclick = (e) => { e.stopPropagation(); recenter(); };
  document.body.appendChild(rb);
  for (const ev of ['pointerdown', 'wheel', 'touchstart']) el.addEventListener(ev, mark, { passive: true });
  el.addEventListener('pointermove', (e) => { if (play && e.buttons) mark(); }, { passive: true });
}
export const dayActive = () => !!day;

const bar = () => document.getElementById('day-bar');
const recenterBtn = () => document.getElementById('pb-recenter');
function showRecenter(on) { recenterBtn()?.classList.toggle('hidden', !on); }
function recenter() {
  if (!play) return;
  play.returning = true;
  H.map.panTo(play.marker.getLatLng(), { animate: true, duration: 0.5 }); // keep the rider's zoom
  H.map.once('moveend', () => { if (play) { play.following = true; play.returning = false; } });
  showRecenter(false);
}
const CLOCK = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }); // built once: toLocaleTimeString per frame is slow
const fmtClock = (t) => CLOCK.format(t);

export function showDay(key, rides, { autoplay = false, onClose = null } = {}) {
  hideDay(false);
  const list = [...rides].filter((r) => r.points?.length > 1).sort((a, b) => a.start - b.start);
  if (!list.length) return;
  const { map, L } = H;
  const layer = L.layerGroup().addTo(map);
  for (const r of list) L.polyline(r.points.map((p) => [p[0], p[1]]), { renderer: H.renderer, color: '#C6F432', weight: 5, opacity: 0.9, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(layer);
  map.removeLayer(H.riddenLayer);
  H.setDayMode(true);
  const km = list.reduce((s, r) => s + (r.distance || 0), 0) / 1000;
  day = { key, rides: list, layer, km, onClose };
  const b = bar();
  b.innerHTML = `
    <div class="day-info"><b>${H.fmtDay(key)}</b><span id="day-sub">${km.toFixed(1)} km · ${list.length} ride${list.length > 1 ? 's' : ''}</span></div>
    <button class="day-btn btn-basemap${H.isSat() ? ' active' : ''}" id="day-layer" aria-label="Map or satellite"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3 2.5 8 12 13l9.5-5z"/><path d="m2.5 12.5 9.5 5 9.5-5M2.5 16.5l9.5 5 9.5-5"/></svg></button>
    <button class="day-btn" id="day-speed" hidden>1×</button>
    <button class="day-btn play" id="day-play" aria-label="Play"><svg viewBox="0 0 24 24" width="22" height="22"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" fill="currentColor"/></svg></button>
    <button class="day-btn" id="day-close" aria-label="Close day view"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
    <div class="day-progress"><i id="day-prog"></i></div>`;
  b.classList.remove('hidden');
  b.querySelector('#day-layer').onclick = () => H.toggleBasemap();
  b.querySelector('#day-close').onclick = () => { const back = day?.onClose; hideDay(); back?.(key); };
  b.querySelector('#day-play').onclick = () => (play ? (play.paused ? resume() : pause()) : startPlayback());
  b.querySelector('#day-speed').onclick = () => {
    if (!play) return;
    play.speed = SPEEDS[(SPEEDS.indexOf(play.speed) + 1) % SPEEDS.length];
    b.querySelector('#day-speed').textContent = `${play.speed}×`;
  };
  if (autoplay) startPlayback();
  else map.fitBounds(L.latLngBounds(list.flatMap((r) => r.points.map((p) => [p[0], p[1]]))), { padding: [50, 50] });
}

export function hideDay(restore = true) {
  stopPlayback();
  if (!day) return;
  day.layer.remove();
  if (!H.map.hasLayer(H.riddenLayer)) H.riddenLayer.addTo(H.map);
  day = null;
  bar().classList.add('hidden');
  if (restore) H.setDayMode(false);
}

// ---------- playback ----------

function startPlayback() {
  if (!day) return;
  const { map, L } = H;
  // one continuous path through the day's rides; gaps between rides are jumped over
  const pts = [], cum = [], times = [], speeds = [], rideEnds = [];
  let d = 0;
  for (const r of day.rides) {
    r.points.forEach((p, i) => {
      if (pts.length && i > 0) d += map.distance(pts[pts.length - 1], [p[0], p[1]]);
      pts.push([p[0], p[1]]); cum.push(d); times.push(p[2]); speeds.push(p[4] ?? null);
    });
    rideEnds.push(d); // distance where this ride finishes
  }
  const bounds = rideEnds.map((e, r) => [r ? rideEnds[r - 1] : 0, e]); // [startDist, endDist] per ride
  rideEnds.pop(); // no stop after the last ride
  const total = d || 1;
  // a whole day plays in 30–90 s at 1× (≈ 6 s per km)
  const duration = Math.min(90000, Math.max(30000, (total / 1000) * 6000));
  const icon = L.divIcon({ className: 'me-wrap', html: MARKER_HTML, iconSize: [50, 50] });
  const marker = L.marker(pts[0], { icon, interactive: false, zIndexOffset: 2000 }).addTo(map);
  // the played trail changes every frame: give it its own SVG layer so it stays glued to the map while it pans
  const trailRenderer = L.svg({ padding: 0.5 });
  const trail = L.polyline([], { renderer: trailRenderer, color: '#FFFFFF', weight: 4, opacity: 0.95, lineCap: 'round', lineJoin: 'round', interactive: false, smoothFactor: 0 }).addTo(map);
  const redrawTrail = () => trail.redraw();
  map.on('moveend zoomend', redrawTrail);
  play = { bounds, profs: [], ride: -1, redrawTrail, speeds, pts, cum, times, rideEnds, nextEnd: 0, holdUntil: 0, total, duration, marker, trail, k: 0, speed: 1, paused: false, following: true, lastTouch: 0, last: performance.now(), heading: 0, idx: 1 };
  map.setView(pts[0], FOLLOW_ZOOM, { animate: true });
  document.body.classList.add('day-playing');
  const b = bar();
  b.querySelector('#day-speed').hidden = false;
  b.querySelector('#day-speed').textContent = '1×';
  setPlayIcon(false);
  mountChart();
  loadProfiles(play);
  play.raf = requestAnimationFrame(frame);
}

// ---------- speed ring: a green arc orbits the bike, faster when the rider was faster; comet sparks above 15 km/h ----------

const SPARK_KMH = 15;
// the rider's real speed (km/h) around point i, from the recorded positions and times (±2 points)
function speedAt(p, i) {
  const a = Math.max(0, i - 2), b = Math.min(p.pts.length - 1, i + 2);
  // rides recorded since v1.0.55 carry the phone's own speed for every second
  let sum = 0, n = 0;
  for (let k = a; k <= b; k++) if (p.speeds[k] != null) { sum += p.speeds[k]; n++; }
  if (n >= 2) return sum / n;
  const dt = (p.times[b] - p.times[a]) / 1000;
  if (dt <= 0 || dt > 60) return 0; // gap between rides / long pause
  return ((p.cum[b] - p.cum[a]) / dt) * 3.6;
}

// Everything around the bike is painted on ONE small canvas per frame (no DOM churn, no CSS filters):
// a solid crescent like a tyre stripe, needle-thin tail, plus comet stars above 15 km/h.
const FX = 84, FC = FX / 2, RR = 22.8, W = 3.2;
function orbit(p, dot, i, dt) {
  if (!dot) return;
  const raw = p.holdUntil || p.paused ? 0 : speedAt(p, i);
  p.kmh = (p.kmh ?? raw) + (raw - (p.kmh ?? raw)) * Math.min(1, dt / 250); // ease changes
  const kmh = p.kmh;
  p.angle = ((p.angle || 0) + (kmh * 19 * dt) / 1000) % 360; // 10 km/h ≈ ½ turn/s
  const cv = p.fx || (p.fx = dot.querySelector('.pb-fx'));
  if (!cv) return;
  const ctx = p.fxCtx || (p.fxCtx = cv.getContext('2d'));
  const s = cv.width / FX;
  ctx.setTransform(s, 0, 0, s, 0, 0);
  ctx.clearRect(0, 0, FX, FX);
  // crescent
  const tail = (70 + Math.min(1, kmh / 35) * 170) * Math.PI / 180, head = p.angle * Math.PI / 180;
  const N = 28, xy = (a, r) => [FC + r * Math.sin(a), FC - r * Math.cos(a)];
  ctx.globalAlpha = kmh < 1 ? 0.35 : 1;
  ctx.beginPath();
  for (let k = 0; k <= N; k++) { const t = k / N, w = W * Math.sin((Math.PI / 2) * t) ** 1.3; const [x, y] = xy(head - tail * (1 - t), RR + w / 2); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
  for (let k = N; k >= 0; k--) { const t = k / N, w = W * Math.sin((Math.PI / 2) * t) ** 1.3; const [x, y] = xy(head - tail * (1 - t), RR - w / 2); ctx.lineTo(x, y); }
  ctx.closePath();
  ctx.fillStyle = 'rgba(166,255,0,.28)'; ctx.lineWidth = 2.5; ctx.strokeStyle = 'rgba(166,255,0,.22)'; ctx.stroke(); // cheap glow
  ctx.fillStyle = '#C6FF1A'; ctx.fill();
  const [hx, hy] = xy(head, RR); ctx.beginPath(); ctx.arc(hx, hy, W / 2, 0, Math.PI * 2); ctx.fill();
  // comet stars
  const sp = p.sparks || (p.sparks = []);
  if (kmh >= SPARK_KMH && !p.paused) {
    p.sparkAcc = (p.sparkAcc || 0) + (dt / 1000) * (12 + (kmh - SPARK_KMH) * 4);
    while (p.sparkAcc >= 1) {
      p.sparkAcc -= 1;
      if (sp.length >= 30) continue;
      const a = head + (Math.random() * 6 - 4) * Math.PI / 180, r = RR + Math.random() * 2, v = 6 + Math.random() * 9;
      const [x, y] = xy(a, r);
      sp.push({ x, y, vx: Math.sin(a) * v, vy: -Math.cos(a) * v + 4, age: 0, life: 700 + Math.random() * 600, size: 2 + Math.random() * 2, rot: Math.random() * 3 });
    }
  }
  ctx.fillStyle = '#EFFF9E';
  for (let k = sp.length - 1; k >= 0; k--) {
    const q = sp[k]; q.age += dt;
    if (q.age >= q.life) { sp.splice(k, 1); continue; }
    const t = q.age / q.life, x = q.x + q.vx * t, y = q.y + q.vy * t, r = q.size * (1.1 - 0.85 * t), ro = q.rot + t * 2.4;
    ctx.globalAlpha = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
    ctx.beginPath(); // 4-point star
    for (let m = 0; m < 8; m++) { const rr = m % 2 ? r * 0.35 : r, aa = ro + (m * Math.PI) / 4; ctx.lineTo(x + rr * Math.cos(aa), y + rr * Math.sin(aa)); }
    ctx.closePath(); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // speed readout: touch the DOM only when the number changes
  const v = Math.round(kmh), fast = kmh >= SPARK_KMH;
  if (v !== p.shownKmh || fast !== p.shownFast) {
    p.shownKmh = v; p.shownFast = fast;
    const sv = document.getElementById('pb-speed-v');
    if (sv) { sv.textContent = v; sv.parentElement.classList.toggle('fast', fast); }
  }
}

// ---------- up/down chart of the current ride, with a wheel that follows the playback ----------

const CH_H = 64, PAD_T = 8, PAD_B = 6;

function mountSpeed() {
  let el = document.getElementById('pb-speed');
  if (!el) { el = document.createElement('div'); el.id = 'pb-speed'; el.className = 'pb-speed glass'; document.body.appendChild(el); }
  el.innerHTML = '<b id="pb-speed-v">0</b><span>km/h</span>';
}
function mountChart() {
  mountSpeed();
  let el = document.getElementById('pb-chart');
  if (!el) { el = document.createElement('div'); el.id = 'pb-chart'; el.className = 'pb-chart glass'; document.body.appendChild(el); }
  el.innerHTML = '<div class="pb-ch-head"><b id="pb-ch-title">Ride 1</b><span id="pb-ch-stat">loading heights…</span></div><div class="pb-ch-body" id="pb-ch-body"></div>';
  el.classList.remove('hidden');
}
function unmountChart() { document.getElementById('pb-chart')?.remove(); document.getElementById('pb-speed')?.remove(); }

// sample terrain height along each ride (≈ every 20 m, up to 160 samples), lightly smoothed
async function loadProfiles(p) {
  for (let r = 0; r < p.bounds.length; r++) {
    const [s, e] = p.bounds[r], len = Math.max(1, e - s);
    const n = Math.max(12, Math.min(160, Math.round(len / 20)));
    const xs = Array.from({ length: n }, (_, i) => (len * i) / (n - 1));
    const raw = await Promise.all(xs.map((x) => { const q = pointAt(p, s + x); return elevationAt(q[0], q[1]).catch(() => null); }));
    if (play !== p) return;
    if (raw.some((v) => v == null)) { p.profs[r] = null; continue; }
    const ele = raw.map((_, i) => { const w = raw.slice(Math.max(0, i - 2), i + 3); return w.reduce((a, v) => a + v, 0) / w.length; });
    let up = 0, down = 0;
    for (let i = 1; i < n; i++) { const dv = ele[i] - ele[i - 1]; if (dv > 0) up += dv; else down -= dv; }
    p.profs[r] = { xs, ele, len, up, down, min: Math.min(...ele), max: Math.max(...ele) };
    if (p.ride === r) drawChart(p, r);
  }
}

function pointAt(p, dist) {
  let i = 1;
  while (i < p.cum.length - 1 && p.cum[i] < dist) i++;
  const a = p.pts[i - 1], b = p.pts[i], f = Math.max(0, Math.min(1, (dist - p.cum[i - 1]) / ((p.cum[i] - p.cum[i - 1]) || 1)));
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}

const WHEEL_SVG = `<g id="pb-ch-wheel"><circle r="9" class="w-tyre"/><g class="w-spokes">${[0, 45, 90, 135].map((a) => `<line x1="0" y1="-7" x2="0" y2="7" transform="rotate(${a})"/>`).join('')}</g><circle r="2.2" class="w-hub"/></g>`;

function drawChart(p, r) {
  const body = document.getElementById('pb-ch-body');
  const title = document.getElementById('pb-ch-title'), stat = document.getElementById('pb-ch-stat');
  if (!body) return;
  if (title) title.textContent = p.bounds.length > 1 ? `Ride ${r + 1} of ${p.bounds.length}` : 'Up & down';
  const pr = p.profs[r];
  if (!pr) { body.innerHTML = ''; if (stat) stat.textContent = pr === null ? 'heights unavailable' : 'loading heights…'; return; }
  if (stat) stat.textContent = `↑ ${Math.round(pr.up)} m  ↓ ${Math.round(pr.down)} m`;
  const w = body.clientWidth || 320, span = Math.max(pr.max - pr.min, 8);
  const X = (x) => 10 + (x / pr.len) * (w - 20), Y = (e) => PAD_T + (1 - (e - pr.min) / span) * (CH_H - PAD_T - PAD_B - 10) + 9;
  let stops = '';
  for (let i = 0; i < pr.xs.length; i++) {
    const a = Math.max(0, i - 3), b = Math.min(pr.xs.length - 1, i + 3);
    stops += `<stop offset="${((pr.xs[i] / pr.len) * 100).toFixed(1)}%" stop-color="${gradeColor((pr.ele[b] - pr.ele[a]) / ((pr.xs[b] - pr.xs[a]) || 1))}"/>`;
  }
  const line = pr.xs.map((x, i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)},${Y(pr.ele[i]).toFixed(1)}`).join(' ');
  body.innerHTML = `<svg width="${w}" height="${CH_H}" viewBox="0 0 ${w} ${CH_H}">
    <defs><linearGradient id="pbch-g" gradientUnits="userSpaceOnUse" x1="10" x2="${w - 10}" y1="0" y2="0">${stops}</linearGradient>
      <linearGradient id="pbch-f" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".16"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
      <clipPath id="pbch-done"><rect id="pbch-done-r" x="0" y="0" width="0" height="${CH_H}"/></clipPath></defs>
    <path d="M10,${CH_H} ${line.replace(/^M/, 'L')} L${w - 10},${CH_H} Z" fill="url(#pbch-f)"/>
    <path d="${line}" fill="none" stroke="url(#pbch-g)" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round" opacity=".45"/>
    <path d="${line}" fill="none" stroke="url(#pbch-g)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" clip-path="url(#pbch-done)"/>
    <line id="pb-ch-cursor" x1="0" x2="0" y1="4" y2="${CH_H}" stroke="rgba(255,255,255,.35)" stroke-dasharray="2 3"/>
    ${WHEEL_SVG}</svg>`;
  pr.X = X; pr.Y = Y;
}

// wheel colour follows the slope continuously, like the chart line: green downhill → yellow flat → orange on steep climbs
function wheelColor(g) {
  if (g <= 0.03) return gradeColor(g);
  const t = Math.min(1, (g - 0.03) / 0.05), A = [255, 230, 0], B = [255, 138, 61];
  return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',')})`;
}
// move the wheel along the chart
function updateChart(p, dist, textDue = true) {
  let r = 0;
  while (r < p.bounds.length - 1 && dist > p.bounds[r][1] + 0.01) r++;
  if (r !== p.ride) { p.ride = r; drawChart(p, r); }
  const pr = p.profs[r];
  const wheel = document.getElementById('pb-ch-wheel');
  if (!pr || !pr.X || !wheel) return;
  const x = Math.max(0, Math.min(pr.len, dist - p.bounds[r][0]));
  let i = 1;
  while (i < pr.xs.length - 1 && pr.xs[i] < x) i++;
  const f = (x - pr.xs[i - 1]) / ((pr.xs[i] - pr.xs[i - 1]) || 1);
  const e = pr.ele[i - 1] + (pr.ele[i] - pr.ele[i - 1]) * f;
  const a = Math.max(0, i - 2), b = Math.min(pr.xs.length - 1, i + 1);
  const grade = (pr.ele[b] - pr.ele[a]) / ((pr.xs[b] - pr.xs[a]) || 1);
  const cx = pr.X(x), cy = pr.Y(e) - 9;
  wheel.setAttribute('transform', `translate(${cx.toFixed(1)},${cy.toFixed(1)})`);
  wheel.querySelector('.w-spokes')?.setAttribute('transform', `rotate(${(((cx - 10) / 9) * 57.2958 % 360).toFixed(1)})`); // rolls: angle = distance / radius
  const col = wheelColor(grade);
  wheel.style.setProperty('--wc', col);
  document.getElementById('pbch-done-r')?.setAttribute('width', cx.toFixed(1));
  const cur = document.getElementById('pb-ch-cursor');
  if (cur) { cur.setAttribute('x1', cx.toFixed(1)); cur.setAttribute('x2', cx.toFixed(1)); }
  const stat = textDue && document.getElementById('pb-ch-stat');
  if (stat) stat.textContent = `${Math.round(e)} m · ${grade >= 0 ? '+' : ''}${(grade * 100).toFixed(1)}%`;
}

function frame(now) {
  if (!play) return;
  const p = play;
  const dt = Math.min(100, now - p.last); p.last = now; // a dropped/background frame must not jump the ride ahead
  const dot = p.marker.getElement()?.firstElementChild;
  // end of a ride: stop there for half a second, flash orange, then roll on to the next ride
  if (p.holdUntil) {
    if (now < p.holdUntil) { p.raf = requestAnimationFrame(frame); return; }
    p.holdUntil = 0; dot?.classList.remove('ride-end');
  } else if (!p.paused) {
    p.k = Math.min(1, p.k + (dt * p.speed) / p.duration);
    const end = p.rideEnds[p.nextEnd];
    if (end != null && p.k * p.total >= end) {
      p.k = end / p.total; p.nextEnd++;
      p.holdUntil = now + 500;
      dot?.classList.add('ride-end');
    }
  }
  const dist = p.k * p.total;
  while (p.idx < p.cum.length - 1 && p.cum[p.idx] < dist) p.idx++;
  const i = p.idx, a = p.pts[i - 1] || p.pts[0], b = p.pts[i];
  const seg = (p.cum[i] - p.cum[i - 1]) || 1;
  const f = Math.max(0, Math.min(1, (dist - p.cum[i - 1]) / seg));
  const pos = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  p.marker.setLatLng(pos);
  orbit(p, dot, i, dt);
  if (now - (p.trailAt || 0) > 66 || i !== p.trailIdx) {
    const tp = p.trailPts || (p.trailPts = []);
    while (tp.length < i) tp.push(p.pts[tp.length]); // passed points are appended once
    tp.push(pos);
    p.trail.setLatLngs(p.trailPts); p.trailPts.pop();
    p.trailAt = now; p.trailIdx = i;
  }
  // camera: keep the bike centred, unless the rider is looking around
  if (p.following) {
    // soft camera: glide towards the bike (≈0.5 s lag) so GPS wobble and side-to-side pedalling don't shake the map
    const cam = p.cam || (p.cam = H.map.getCenter());
    const k = 1 - Math.exp(-dt / CAM_SMOOTH_MS);
    const tgt = [cam.lat + (pos[0] - cam.lat) * k, cam.lng + (pos[1] - cam.lng) * k];
    const m = H.map, a = m.latLngToContainerPoint(cam), b = m.latLngToContainerPoint(tgt);
    if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) > 0.3) { m.setView(tgt, m.getZoom(), { animate: false }); p.cam = L_(tgt); }
  } else if (performance.now() - p.lastTouch > RETURN_MS && !p.returning) {
    p.returning = true;
    H.map.panTo(pos, { animate: true, duration: 0.6 }); // back to the bike, same zoom
    H.map.once('moveend', () => { if (play) { play.following = true; play.returning = false; play.cam = null; } });
    showRecenter(false);
  }
  if (!p.following) p.cam = null;
  // HUD
  const hudDue = now - (p.hudAt || 0) > 120 || p.k >= 1;
  if (hudDue) p.hudAt = now;
  const t = p.times[i - 1] + (p.times[i] - p.times[i - 1]) * f;
  const sub = hudDue && document.getElementById('day-sub');
  if (sub) sub.textContent = `${fmtClock(t)} · ${(dist / 1000).toFixed(1)} / ${(p.total / 1000).toFixed(1)} km`;
  const prog = hudDue && document.getElementById('day-prog');
  if (prog) prog.style.transform = `scaleX(${p.k})`;
  updateChart(p, dist, hudDue);
  if (p.k >= 1) { finishPlayback(); return; }
  p.raf = requestAnimationFrame(frame);
}

function setPlayIcon(paused) {
  const btn = document.getElementById('day-play');
  if (!btn) return;
  btn.innerHTML = paused
    ? '<svg viewBox="0 0 24 24" width="22" height="22"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" fill="currentColor"/></svg>'
    : '<svg viewBox="0 0 24 24" width="22" height="22"><rect x="6" y="5" width="4.2" height="14" rx="1.4" fill="currentColor"/><rect x="13.8" y="5" width="4.2" height="14" rx="1.4" fill="currentColor"/></svg>';
  btn.setAttribute('aria-label', paused ? 'Play' : 'Pause');
}
function pause() { if (play) { play.paused = true; setPlayIcon(true); } }
function resume() {
  if (!play) return;
  if (play.k >= 1) { stopPlayback(); return startPlayback(); }
  play.paused = false; play.last = performance.now(); setPlayIcon(false);
}
function finishPlayback() {
  play.paused = true; setPlayIcon(true);
  cancelAnimationFrame(play.raf);
  // show the whole day once it's done
  H.map.fitBounds(play.trail.getBounds(), { padding: [50, 50] });
  const sub = document.getElementById('day-sub');
  if (sub && day) sub.textContent = `${day.km.toFixed(1)} km · finished`;
}
function stopPlayback() {
  if (!play) return;
  cancelAnimationFrame(play.raf);
  H.map.off('moveend zoomend', play.redrawTrail);
  play.marker.remove(); play.trail.remove();
  play = null;
  unmountChart();
  showRecenter(false);
  document.body.classList.remove('day-playing');
}
