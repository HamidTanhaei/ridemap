// Distance meter: tap the map to drop points; each leg shows its length, total in the corner.
// Legs are coloured by direction and steepness (yellow = going up → green = going down) from DEM elevation,
// with climb/descent per leg and an elevation profile for the whole line.
import { haversine } from './geo.js';
import { profile, gradeColor, UP_COLOR, DOWN_COLOR } from './elevation.js';

export const fmtDist = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 2 : 1)} km`);

export function createMeasure(map, { onChange } = {}) {
  const layer = L.layerGroup();
  let pts = [];       // L.Marker vertices
  let active = false;
  let reversed = false; // show the way back: last point → first point
  let version = 0, timer = null;
  const cache = new Map(); // "lat,lon|lat,lon" -> profile

  const vertexIcon = (i) => L.divIcon({ className: 'measure-vertex', html: `<span>${i + 1}</span>`, iconSize: [22, 22] });
  const legKey = (a, b) => `${a.lat.toFixed(6)},${a.lng.toFixed(6)}|${b.lat.toFixed(6)},${b.lng.toFixed(6)}`;

  function legs() {
    const out = [];
    const order = reversed ? [...pts].reverse() : pts;
    for (let i = 1; i < order.length; i++) {
      const a = order[i - 1].getLatLng(), b = order[i].getLatLng();
      out.push({ a, b, d: haversine([a.lat, a.lng], [b.lat, b.lng]) });
    }
    return out;
  }

  // A leg's profile in the direction of travel; the way back reuses the forward data flipped.
  function getProfile(a, b) {
    const p = cache.get(legKey(a, b));
    if (p) return p;
    const r = cache.get(legKey(b, a));
    if (!r) return null;
    const L0 = r.dist[r.dist.length - 1];
    // way back: climbs become descents and vice versa (exactly, so the numbers mirror)
    const flipped = { pts: [...r.pts].reverse(), ele: [...r.ele].reverse(), dist: [...r.dist].reverse().map((d) => L0 - d), up: r.down, down: r.up };
    cache.set(legKey(a, b), flipped);
    return flipped;
  }

  // small chevron showing which way the leg is travelled
  function chevron(a, b) {
    const at = L.latLng(a.lat + (b.lat - a.lat) * 0.25, a.lng + (b.lng - a.lng) * 0.25);
    const pa = map.latLngToLayerPoint(a), pb = map.latLngToLayerPoint(b);
    const deg = (Math.atan2(pb.y - pa.y, pb.x - pa.x) * 180) / Math.PI;
    L.marker(at, { interactive: false, icon: L.divIcon({ className: 'measure-chevron', html: `<span style="transform:translate(-50%,-50%) rotate(${deg}deg)">➤</span>`, iconSize: null }) }).addTo(layer);
  }

  // Smooth up(yellow)/down(green) flow: steepness per point (smoothed), then many short pieces whose
  // colours blend from point to point, drawn with round caps so the joins disappear.
  function drawGradientLine(prof) {
    const n = prof.pts.length;
    const seg = [];
    for (let i = 1; i < n; i++) {
      const dx = prof.dist[i] - prof.dist[i - 1];
      seg.push(dx ? (prof.ele[i] - prof.ele[i - 1]) / dx : 0);
    }
    const vg = prof.pts.map((_, i) => { // grade at each point = mean of nearby slices
      const w = seg.slice(Math.max(0, i - 5), Math.min(seg.length, i + 4)); // ~130 m window
      return w.length ? w.reduce((a, b) => a + b, 0) / w.length : 0;
    });
    const SUB = 6;
    for (let i = 1; i < n; i++) {
      const a = prof.pts[i - 1], b = prof.pts[i];
      for (let k = 0; k < SUB; k++) {
        const t0 = k / SUB, t1 = (k + 1) / SUB, tm = (t0 + t1) / 2;
        const g = vg[i - 1] + (vg[i] - vg[i - 1]) * tm;
        L.polyline([
          [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0],
          [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1],
        ], { color: gradeColor(g), weight: 5, lineCap: 'round', interactive: false }).addTo(layer);
      }
    }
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
      const prof = getProfile(a, b);
      const mid = L.latLng((a.lat + b.lat) / 2, (a.lng + b.lng) / 2);
      L.polyline([a, b], { color: '#0b0d0f', weight: 8, opacity: 0.6, interactive: false }).addTo(layer);
      if (prof) {
        const lu = prof.up, ld = prof.down;
        drawGradientLine(prof);
        up += lu; down += ld;
        all.push(...prof.ele.map((e, i) => ({ x: total + prof.dist[i], e })));
        label(mid, `${fmtDist(d)}<em><b style="color:${UP_COLOR}">↑${Math.round(lu)} m</b> <b style="color:${DOWN_COLOR}">↓${Math.round(ld)} m</b></em>`);
      } else {
        ready = false;
        L.polyline([a, b], { color: '#ffffff', weight: 3, dashArray: '8 6', interactive: false }).addTo(layer);
        label(mid, fmtDist(d));
      }
      chevron(a, b);
      total += d;
    }
    pts.forEach((m, i) => m.setIcon(vertexIcon(i)));
    onChange?.({ total, count: pts.length, up, down, profile: ready ? all : null, loading: !ready && ls.length > 0, reversed });
    if (withElevation && !ready) loadElevation();
  }

  function loadElevation() {
    clearTimeout(timer);
    const v = ++version;
    timer = setTimeout(async () => {
      for (const { a, b, d } of legs()) {
        const k = legKey(a, b);
        if (getProfile(a, b)) continue;
        const p = await profile([a.lat, a.lng], [b.lat, b.lng], d);
        if (v !== version) return; // points changed meanwhile
        if (p) {
          // climb/descent with a 3 m hysteresis so terrain-data noise doesn't add up
          let up = 0, down = 0, ref = p.ele[0];
          for (const e of p.ele) {
            if (e - ref >= 3) { up += e - ref; ref = e; } else if (ref - e >= 3) { down += ref - e; ref = e; }
          }
          cache.set(k, { ...p, up, down });
        }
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
      reversed = false;
      map.off('click', onMapClick);
      this.clear();
      map.removeLayer(layer);
    },
    reverse() {
      reversed = !reversed;
      redraw();
      return reversed;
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
  // one smooth stroke with a horizontal gradient: a colour stop at every sample
  let stops = '';
  for (let i = 0; i < prof.length; i++) {
    const a = prof[Math.max(0, i - 4)], b = prof[Math.min(prof.length - 1, i + 4)];
    const g = b.x - a.x ? (b.e - a.e) / (b.x - a.x) : 0;
    stops += `<stop offset="${((prof[i].x / maxX) * 100).toFixed(1)}%" stop-color="${gradeColor(g)}"/>`;
  }
  const line = prof.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p.e).toFixed(1)}`).join(' ');
  const area = `M0,${h} ` + prof.map((p) => `L${X(p.x).toFixed(1)},${Y(p.e).toFixed(1)}`).join(' ') + ` L${w},${h} Z`;
  return `<svg class="measure-profile" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
    <defs><linearGradient id="mp-grad" x1="0" x2="${w}" y1="0" y2="0" gradientUnits="userSpaceOnUse">${stops}</linearGradient>
      <linearGradient id="mp-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#c8ff4d" stop-opacity=".3"/><stop offset="1" stop-color="#c8ff4d" stop-opacity="0"/></linearGradient></defs>
    <path d="${area}" fill="url(#mp-fill)"/>
    <path d="${line}" fill="none" stroke="url(#mp-grad)" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>
    <text x="${w - 2}" y="9" text-anchor="end">${Math.round(maxE)} m</text><text x="${w - 2}" y="${h - 2}" text-anchor="end">${Math.round(minE)} m</text></svg>`;
}
