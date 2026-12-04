// "Show this day on the map" + Playback.
// Day mode hides every other day's coloured streets and shows only that day's routes.
// Playback animates a bike along the day's GPS points; the bike stays centred and the map moves.
// The rider can pan/zoom freely — after 5 s with no touch the camera flies back to the bike at the default zoom.
const FOLLOW_ZOOM = 16;
const RETURN_MS = 5000;
const SPEEDS = [1, 2, 4];

const WHEEL_HTML = `<div class="pb-wheel"><svg viewBox="0 0 48 48" width="46" height="46">
  <circle cx="24" cy="24" r="21" fill="rgba(10,16,32,.55)" stroke="#1F3300" stroke-width="6"/>
  <circle cx="24" cy="24" r="21" fill="none" stroke="#C6F432" stroke-width="4"/>
  <g class="pb-spokes" stroke="#fff" stroke-width="1.6" stroke-linecap="round">${[0, 30, 60, 90, 120, 150].map((a) => `<line x1="24" y1="6" x2="24" y2="42" transform="rotate(${a} 24 24)"/>`).join('')}</g>
  <circle cx="24" cy="24" r="4.2" fill="#C6F432" stroke="#1F3300" stroke-width="1.5"/></svg></div>`;

let H = null;          // { map, L, riddenLayer, renderer, setDayMode(bool), fmtDay(key) }
let day = null;        // { key, rides, layer, bar }
let play = null;       // playback state

export function initDayView(hooks) {
  H = hooks;
  // any touch / wheel on the map = the rider is looking around → pause following
  const el = H.map.getContainer();
  const mark = () => { if (play) { play.following = false; play.lastTouch = performance.now(); } };
  for (const ev of ['pointerdown', 'wheel', 'touchstart']) el.addEventListener(ev, mark, { passive: true });
  el.addEventListener('pointermove', (e) => { if (play && e.buttons) mark(); }, { passive: true });
}
export const dayActive = () => !!day;

const bar = () => document.getElementById('day-bar');
const fmtClock = (t) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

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
    <button class="day-btn" id="day-speed" hidden>1×</button>
    <button class="day-btn play" id="day-play" aria-label="Play"><svg viewBox="0 0 24 24" width="22" height="22"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" fill="currentColor"/></svg></button>
    <button class="day-btn" id="day-close" aria-label="Close day view"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
    <div class="day-progress"><i id="day-prog"></i></div>`;
  b.classList.remove('hidden');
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
  const pts = [], cum = [], times = [];
  let d = 0;
  for (const r of day.rides) {
    r.points.forEach((p, i) => {
      if (pts.length && i > 0) d += map.distance(pts[pts.length - 1], [p[0], p[1]]);
      pts.push([p[0], p[1]]); cum.push(d); times.push(p[2]);
    });
  }
  const total = d || 1;
  // a whole day plays in 15–45 s at 1× (≈ 3 s per km)
  const duration = Math.min(45000, Math.max(15000, (total / 1000) * 3000));
  const icon = L.divIcon({ className: 'me-wrap', html: WHEEL_HTML, iconSize: [46, 46] });
  const marker = L.marker(pts[0], { icon, interactive: false, zIndexOffset: 2000 }).addTo(map);
  const trail = L.polyline([], { renderer: H.renderer, color: '#FFFFFF', weight: 4, opacity: 0.95, lineCap: 'round', interactive: false }).addTo(map);
  play = { pts, cum, times, total, duration, marker, trail, k: 0, speed: 1, paused: false, following: true, lastTouch: 0, last: performance.now(), heading: 0, idx: 1 };
  map.setView(pts[0], FOLLOW_ZOOM, { animate: true });
  document.body.classList.add('day-playing');
  const b = bar();
  b.querySelector('#day-speed').hidden = false;
  b.querySelector('#day-speed').textContent = '1×';
  setPlayIcon(false);
  play.raf = requestAnimationFrame(frame);
}

function frame(now) {
  if (!play) return;
  const p = play;
  const dt = Math.min(100, now - p.last); p.last = now; // a dropped/background frame must not jump the ride ahead
  if (!p.paused) p.k = Math.min(1, p.k + (dt * p.speed) / p.duration);
  const dist = p.k * p.total;
  while (p.idx < p.cum.length - 1 && p.cum[p.idx] < dist) p.idx++;
  const i = p.idx, a = p.pts[i - 1] || p.pts[0], b = p.pts[i];
  const seg = (p.cum[i] - p.cum[i - 1]) || 1;
  const f = Math.max(0, Math.min(1, (dist - p.cum[i - 1]) / seg));
  const pos = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  p.marker.setLatLng(pos);
  p.marker.getElement()?.firstElementChild?.classList.toggle('rolling', !p.paused);
  p.trail.setLatLngs([...p.pts.slice(0, i), pos]);
  // camera: keep the bike centred, unless the rider is looking around
  if (p.following) H.map.setView(pos, H.map.getZoom(), { animate: false });
  else if (performance.now() - p.lastTouch > RETURN_MS && !p.returning) {
    p.returning = true;
    H.map.flyTo(pos, FOLLOW_ZOOM, { duration: 0.8 });
    H.map.once('moveend', () => { if (play) { play.following = true; play.returning = false; } });
  }
  // HUD
  const t = p.times[i - 1] + (p.times[i] - p.times[i - 1]) * f;
  const sub = document.getElementById('day-sub');
  if (sub) sub.textContent = `${fmtClock(t)} · ${(dist / 1000).toFixed(1)} / ${(p.total / 1000).toFixed(1)} km`;
  const prog = document.getElementById('day-prog');
  if (prog) prog.style.width = `${p.k * 100}%`;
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
  play.marker.remove(); play.trail.remove();
  play = null;
  document.body.classList.remove('day-playing');
}
