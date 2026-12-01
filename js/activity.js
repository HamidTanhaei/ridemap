// Activity view: Apple-Fitness-style rings per day + day detail. Pure rendering (returns HTML strings).
import { haversine } from './geo.js';

export const RING_COLORS = ['#fa114f', '#a6ff00', '#00e0ff']; // distance, ride time, new streets
export const DEFAULT_GOALS = { km: 10, min: 30, newKm: 1 };

export function loadGoals() {
  try { return { ...DEFAULT_GOALS, ...JSON.parse(localStorage.getItem('ridemap-goals') || '{}') }; } catch { return { ...DEFAULT_GOALS }; }
}
export function saveGoals(g) { localStorage.setItem('ridemap-goals', JSON.stringify(g)); }

export const dayKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const keyToDate = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };

// Per-day totals. "New streets" = street pieces ridden for the first time ever on that day.
export function dailyStats(rides, segments) {
  const days = new Map();
  const seen = new Set();
  for (const r of [...rides].sort((a, b) => a.start - b.start)) {
    const k = dayKey(r.start);
    let d = days.get(k);
    if (!d) days.set(k, (d = { key: k, km: 0, min: 0, newKm: 0, rides: [] }));
    d.rides.push(r);
    d.km += (r.distance || 0) / 1000;
    d.min += (r.duration || 0) / 60000;
    for (const p of Object.keys(r.pieces || {})) {
      if (seen.has(p)) continue;
      seen.add(p);
      d.newKm += (segments.get(p)?.len || 0) / 1000;
    }
  }
  return days;
}

export function ringValues(d, goals) {
  return d ? [d.km / goals.km, d.min / goals.min, d.newKm / goals.newKm] : [0, 0, 0];
}

// Three concentric rings. Progress over 100% keeps drawing a second lap on top (like Apple).
export function ringsSVG(values, size = 120) {
  const stroke = size * 0.105, gap = stroke * 0.18;
  const parts = values.map((v, i) => {
    const r = size / 2 - stroke / 2 - i * (stroke + gap);
    const c = RING_COLORS[i];
    const pct = Math.max(0, v) * 100;
    const lap1 = Math.min(pct, 100), lap2 = Math.min(Math.max(pct - 100, 0), 100);
    const common = `cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke-width="${stroke}" pathLength="100"`;
    return `<circle ${common} stroke="${c}" opacity=".22"/>` +
      (lap1 > 0 ? `<circle ${common} stroke="${c}" stroke-linecap="round" stroke-dasharray="${lap1} 100" class="ring-arc" style="--len:${lap1}"/>` : '') +
      (lap2 > 0 ? `<circle ${common} stroke="${c}" stroke-linecap="round" stroke-dasharray="${lap2} 100" class="ring-arc" style="filter:drop-shadow(0 0 ${stroke * 0.25}px rgba(0,0,0,.8))"/>` : '');
  }).join('');
  return `<svg class="rings" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}"><g transform="rotate(-90 ${size / 2} ${size / 2})">${parts}</g></svg>`;
}

// Small route outline for a ride card.
export function thumbSVG(points, size = 56) {
  if (!points || points.length < 2) return `<svg width="${size}" height="${size}"></svg>`;
  const lat0 = points[0][0], k = Math.cos((lat0 * Math.PI) / 180);
  const xy = points.map((p) => [p[1] * k, -p[0]]);
  const xs = xy.map((p) => p[0]), ys = xy.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const span = Math.max(maxX - minX, maxY - minY) || 1e-9, pad = 6, s = (size - pad * 2) / span;
  const ox = (size - (maxX - minX) * s) / 2, oy = (size - (maxY - minY) * s) / 2;
  const step = Math.max(1, Math.floor(xy.length / 150));
  const pts = xy.filter((_, i) => i % step === 0 || i === xy.length - 1)
    .map((p) => `${(ox + (p[0] - minX) * s).toFixed(1)},${(oy + (p[1] - minY) * s).toFixed(1)}`).join(' ');
  const [sx, sy] = pts.split(' ')[0].split(','), [ex, ey] = pts.split(' ').at(-1).split(',');
  return `<svg class="thumb" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">
    <polyline points="${pts}" fill="none" stroke="${RING_COLORS[0]}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${sx}" cy="${sy}" r="3" fill="${RING_COLORS[1]}"/><circle cx="${ex}" cy="${ey}" r="3" fill="#fff"/></svg>`;
}

export function maxSpeedKmh(points) {
  let best = 0;
  for (let i = 3; i < points.length; i++) {
    const a = points[i - 3], b = points[i];
    const dt = (b[2] - a[2]) / 1000;
    if (dt >= 4) best = Math.max(best, (haversine(a, b) / dt) * 3.6);
  }
  return best;
}
