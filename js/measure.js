// Distance meter: tap the map to drop points; each leg shows its length, total in the corner.
// Legs are coloured by steepness (yellow = flat → orange = steep) from DEM elevation,
// with climb/descent per leg and an elevation profile for the whole line.
import { haversine } from './geo.js';
import { profile, gradeColor } from './elevation.js';

export const fmtDist = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 2 : 1)} km`);

export function createMeasure(map, { onChange } = {}) {
  const layer = L.layerGroup();
  let pts = [];       // L.Marker vertices
  let active = false;
  let version = 0, timer = null;
  const cache = new Map(); // "lat,lon|lat,lon" -> profile

  const vertexIcon = (i) => L.divIcon({ className: 'measure-vertex', html: `<span>${i + 1}</span>`, iconSize: [22, 22] });
  const legKey = (a, b) => `${a.lat.toFixed(6)},${a.lng.toFixed(6)}|${b.lat.toFixed(6)},${b.lng.toFixed(6)}`;

  function legs() {
    const out = [];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1].getLatLng(), b = pts[i].getLatLng();
      out.push({ a, b, d: haversine([a.lat, a.lng], [b.lat, b.lng]) });
    }
    return out;
  }

  function label(latlng, html) {
    L.marker(latlng, { interactive: false, icon: L.divIcon({ className: 'measure-label', html: `<span>${html}</span>`, iconSize: null }) }).addTo(layer);
  }

  // Draw immediately (white dashed lines); elevation colours follow once loaded.
  function redraw(withElevation = true) {
    layer.eachLayer((l) => { if (!pts.includes(l)) layer.removeLayer(l); });
    const ls = legs();
    let total = 0, up = 0, down = 0, ready = ls.length > 0;
    const all = [];
    for (const { a, b, d } of ls) {
      const prof = cache.get(legKey(a, b));
      const mid = L.latLng((a.lat + b.lat) / 2, (a.lng + b.lng) / 2);
      L.polyline([a, b], { color: '#0b0d0f', weight: 8, opacity: 0.6, interactive: false }).addTo(layer);
      if (prof) {
        let lu = 0, ld = 0;
        for (let i = 1; i < prof.pts.length; i++) {
          const dh = prof.ele[i] - prof.ele[i - 1], dx = prof.dist[i] - prof.dist[i - 1];
          if (dh > 0) lu += dh; else ld -= dh;
          L.polyline([prof.pts[i - 1], prof.pts[i]], { color: gradeColor(dx ? dh / dx : 0), weight: 5, lineCap: 'butt', interactive: false }).addTo(layer);
        }
        up += lu; down += ld;
        all.push(...prof.ele.map((e, i) => ({ x: total + prof.dist[i], e })));
        label(mid, `${fmtDist(d)}<em>↑${Math.round(lu)} m ↓${Math.round(ld)} m</em>`);
      } else {
        ready = false;
        L.polyline([a, b], { color: '#ffffff', weight: 3, dashArray: '8 6', interactive: false }).addTo(layer);
        label(mid, fmtDist(d));
      }
      total += d;
    }
    pts.forEach((m, i) => m.setIcon(vertexIcon(i)));
    onChange?.({ total, count: pts.length, up, down, profile: ready ? all : null, loading: !ready && ls.length > 0 });
    if (withElevation && !ready) loadElevation();
  }

  function loadElevation() {
    clearTimeout(timer);
    const v = ++version;
    timer = setTimeout(async () => {
      for (const { a, b, d } of legs()) {
        const k = legKey(a, b);
        if (cache.has(k)) continue;
        const p = await profile([a.lat, a.lng], [b.lat, b.lng], d);
        if (v !== version) return; // points changed meanwhile
        if (p) cache.set(k, p);
      }
      redraw(false);
    }, 250);
  }

  function add(latlng) {
    const m = L.marker(latlng, { draggable: true, icon: vertexIcon(pts.length), zIndexOffset: 2000 });
    m.on('drag', () => redraw(false));
    m.on('dragend', () => redraw());
    m.on('click', (e) => { // tap a point to remove it
      L.DomEvent.stopPropagation(e);
      pts = pts.filter((p) => p !== m);
      layer.removeLayer(m);
      redraw();
    });
    pts.push(m);
    m.addTo(layer);
    redraw();
  }

  function onMapClick(e) { if (active) add(e.latlng); }

  return {
    get active() { return active; },
    start() {
      active = true;
      layer.addTo(map);
      map.on('click', onMapClick);
      redraw();
    },
    stop() {
      active = false;
      map.off('click', onMapClick);
      this.clear();
      map.removeLayer(layer);
    },
    undo() {
      const m = pts.pop();
      if (m) layer.removeLayer(m);
      redraw();
    },
    clear() {
      pts = [];
      layer.clearLayers();
      redraw();
    },
  };
}

// Small elevation profile (SVG), coloured by steepness.
export function profileSVG(prof, w = 190, h = 46) {
  if (!prof || prof.length < 2) return '';
  const es = prof.map((p) => p.e);
  const maxX = prof[prof.length - 1].x || 1, minE = Math.min(...es), maxE = Math.max(...es);
  const span = Math.max(maxE - minE, 10);
  const X = (x) => (x / maxX) * w, Y = (e) => h - 3 - ((e - minE) / span) * (h - 14);
  let segs = '';
  for (let i = 1; i < prof.length; i++) {
    const dx = prof[i].x - prof[i - 1].x;
    const g = dx ? (prof[i].e - prof[i - 1].e) / dx : 0;
    segs += `<line x1="${X(prof[i - 1].x).toFixed(1)}" y1="${Y(prof[i - 1].e).toFixed(1)}" x2="${X(prof[i].x).toFixed(1)}" y2="${Y(prof[i].e).toFixed(1)}" stroke="${gradeColor(g)}"/>`;
  }
  const area = `M0,${h} ` + prof.map((p) => `L${X(p.x).toFixed(1)},${Y(p.e).toFixed(1)}`).join(' ') + ` L${w},${h} Z`;
  return `<svg class="measure-profile" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
    <path d="${area}" fill="rgba(255,190,60,.18)"/><g stroke-width="2.2" stroke-linecap="round">${segs}</g>
    <text x="${w - 2}" y="9" text-anchor="end">${Math.round(maxE)} m</text><text x="${w - 2}" y="${h - 2}" text-anchor="end">${Math.round(minE)} m</text></svg>`;
}
