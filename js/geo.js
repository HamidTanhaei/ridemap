// Pure geometry + road-matching logic (no DOM) — also runs in Node for tests.

const R = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;

export function haversine(a, b) {
  const dLat = rad(b[0] - a[0]);
  const dLon = rad(b[1] - a[1]);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function trackLength(points) {
  let d = 0;
  for (let i = 1; i < points.length; i++) d += haversine(points[i - 1], points[i]);
  return d;
}

// Local equirectangular projection to metres (accurate enough for city scale).
function projector(lat0) {
  const k = Math.cos(rad(lat0));
  return (p) => [rad(p[1]) * R * k, rad(p[0]) * R];
}

const lerp = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];

// ---- Road network ---------------------------------------------------------

export const PIECE_LEN = 20; // roads are cut into pieces of at most this many metres

// Penalise sidewalks/footways so a road beside them wins when both are close.
function penaltyFor(tags = {}) {
  const hw = tags.highway;
  if (tags.footway === 'sidewalk' || tags.footway === 'crossing') return 8;
  if (hw === 'footway' || hw === 'steps' || hw === 'pedestrian' || hw === 'corridor') return 5;
  return 0;
}

// ways: [{id, nodes:[ids], geometry:[{lat,lon}], tags}] (Overpass `out geom`)
// Returns Map key -> {key, a:[lat,lon], b:[lat,lon], len, name, hw, pen}
// Keys are direction-independent and stable across downloads (node-id based),
// so the same stretch of street always gets the same key.
export function buildPieces(ways) {
  const pieces = new Map();
  for (const w of ways) {
    if (!w.nodes || !w.geometry) continue;
    const tags = w.tags || {};
    // sidewalks/crossings are drawn beside/across real streets and only add noise
    if (tags.footway === 'sidewalk' || tags.footway === 'crossing') continue;
    const pen = penaltyFor(tags);
    for (let i = 0; i < w.nodes.length - 1; i++) {
      let n1 = w.nodes[i], n2 = w.nodes[i + 1];
      const g1 = w.geometry[i], g2 = w.geometry[i + 1];
      if (!g1 || !g2 || n1 === n2) continue;
      let p1 = [g1.lat, g1.lon], p2 = [g2.lat, g2.lon];
      if (n1 > n2) { [n1, n2] = [n2, n1]; [p1, p2] = [p2, p1]; }
      const L = haversine(p1, p2);
      const k = Math.max(1, Math.ceil(L / PIECE_LEN));
      for (let j = 0; j < k; j++) {
        const key = `${n1}_${n2}_${j}`;
        if (pieces.has(key)) continue;
        pieces.set(key, {
          key,
          a: lerp(p1, p2, j / k),
          b: lerp(p1, p2, (j + 1) / k),
          len: L / k,
          n1,
          n2,
          name: tags.name || '',
          hw: tags.highway || '',
          pen,
        });
      }
    }
  }
  return pieces;
}

// ---- GPS cleanup ----------------------------------------------------------

// Drop points closer than minGap metres to the previous kept point (removes
// jitter while standing still) so headings between points are meaningful.
export function thin(points, minGap = 8) {
  if (!points.length) return [];
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    if (haversine(out[out.length - 1], points[i]) >= minGap) out.push(points[i]);
  }
  if (out.length > 1 && out[out.length - 1] !== points[points.length - 1]) {
    const last = points[points.length - 1];
    if (haversine(out[out.length - 1], last) > 2) out.push(last);
  }
  return out;
}

// ---- Map matching ---------------------------------------------------------

// Snap a GPS track onto road pieces.
// Returns { pieces: {key: passes}, parallel: {key: passes}, matchedMeters }
//   passes = how many separate times this ride went over the piece.
export function matchTrack(rawPoints, pieces, opts = {}) {
  const maxDist = opts.maxDist ?? 20;   // metres from road centreline
  const maxAngle = opts.maxAngle ?? 40; // heading tolerance (degrees)
  const step = opts.step ?? 4;          // sample spacing along track (m)
  const passGap = opts.passGap ?? 12;   // samples away before a re-visit counts as new pass
  const maxJump = opts.maxJump ?? 250;  // GPS gaps longer than this are not interpolated
  const stickBonus = opts.stickBonus ?? 7; // prefer staying on the road we were just on

  const points = thin(rawPoints.map((p) => [p[0], p[1]]));
  const result = { pieces: {}, parallel: {}, matchedMeters: 0 };
  if (points.length < 2 || !pieces.size) return result;

  const P = projector(points[0][0]);
  const CELL = 50;
  const grid = new Map();
  const cellKey = (x, y) => `${x},${y}`;
  const proj = [];
  for (const pc of pieces.values()) {
    const a = P(pc.a), b = P(pc.b);
    const hd = Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI;
    const item = { pc, a, b, hd };
    proj.push(item);
    const x0 = Math.floor((Math.min(a[0], b[0]) - maxDist) / CELL);
    const x1 = Math.floor((Math.max(a[0], b[0]) + maxDist) / CELL);
    const y0 = Math.floor((Math.min(a[1], b[1]) - maxDist) / CELL);
    const y1 = Math.floor((Math.max(a[1], b[1]) + maxDist) / CELL);
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++) {
        const k = cellKey(x, y);
        let arr = grid.get(k);
        if (!arr) grid.set(k, (arr = []));
        arr.push(item);
      }
  }

  const angleDiff = (h1, h2) => {
    let d = Math.abs(h1 - h2) % 180;
    return Math.min(d, 180 - d);
  };

  function segDist(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const L2 = dx * dx + dy * dy;
    let t = L2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    const x = a[0] + t * dx - p[0], y = a[1] + t * dy - p[1];
    return Math.sqrt(x * x + y * y);
  }

  // per piece: list of passes, each = number of samples in that pass
  const state = new Map(); // key -> {last, passes:[hits]}
  let sampleIdx = 0;
  let prev = null; // last matched piece
  const connected = (pc) => prev && (pc.n1 === prev.n1 || pc.n1 === prev.n2 || pc.n2 === prev.n1 || pc.n2 === prev.n2);

  for (let i = 1; i < points.length; i++) {
    const p = P(points[i - 1]), q = P(points[i]);
    const dx = q[0] - p[0], dy = q[1] - p[1];
    const d = Math.hypot(dx, dy);
    if (d > maxJump) { sampleIdx += passGap + 1; prev = null; continue; }
    const hd = Math.atan2(dx, dy) * 180 / Math.PI;
    const n = Math.max(1, Math.ceil(d / step));
    for (let s = 0; s < n; s++) {
      const t = s / n;
      const sp = [p[0] + dx * t, p[1] + dy * t];
      const cands = grid.get(cellKey(Math.floor(sp[0] / CELL), Math.floor(sp[1] / CELL)));
      sampleIdx++;
      if (!cands) continue;
      let best = null, bestScore = Infinity;
      for (const it of cands) {
        if (angleDiff(hd, it.hd) > maxAngle) continue;
        const dist = segDist(sp, it.a, it.b);
        if (dist > maxDist) continue;
        const score = dist + it.pc.pen - (connected(it.pc) ? stickBonus : 0);
        if (score < bestScore) { bestScore = score; best = it; }
      }
      if (!best) { prev = null; continue; }
      prev = best.pc;
      const key = best.pc.key;
      let st = state.get(key);
      if (!st) state.set(key, (st = { last: -Infinity, passes: [] }));
      if (sampleIdx - st.last > passGap) st.passes.push(0);
      st.passes[st.passes.length - 1]++;
      st.last = sampleIdx;
    }
  }

  const matched = [];
  for (const [key, st] of state) {
    const pc = pieces.get(key);
    const expected = pc.len / step;
    const need = Math.max(1, Math.min(3, Math.floor(expected * 0.5)));
    let passes = st.passes.filter((h) => h >= need).length;
    if (!passes && st.passes.reduce((a, b) => a + b, 0) >= need) passes = 1;
    if (passes) {
      result.pieces[key] = passes;
      result.matchedMeters += pc.len;
      matched.push([pc, passes]);
    }
  }

  // GPS can't tell a street from the cycle track running 5 m beside it, so a
  // ride credits parallel roads/cycleways within `parallelDist` too. That keeps
  // repeat counts consistent no matter which of the two a given ride snapped to.
  const parallelDist = opts.parallelDist ?? 15;
  const byKey = new Map(proj.map((it) => [it.pc.key, it]));
  for (const [pc, passes] of matched) {
    const it = byKey.get(pc.key);
    const mid = [(it.a[0] + it.b[0]) / 2, (it.a[1] + it.b[1]) / 2];
    const cands = grid.get(cellKey(Math.floor(mid[0] / CELL), Math.floor(mid[1] / CELL))) || [];
    for (const o of cands) {
      if (o.pc.pen || o.pc.key in result.pieces || o.pc.key in result.parallel) continue;
      if (angleDiff(it.hd, o.hd) > 20) continue;
      const om = [(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2];
      if (segDist(om, it.a, it.b) > parallelDist && segDist(mid, o.a, o.b) > parallelDist) continue;
      result.parallel[o.pc.key] = passes;
    }
  }
  return result;
}

// ---- Tiles for road downloads ---------------------------------------------

export const TILE_DEG = 0.01;

// Tiles (TILE_DEG grid) touched by the track, padded so roads near tile edges are included.
export function tilesForTrack(points, padDeg = 0.0006) {
  const set = new Set();
  for (const p of points) {
    for (const dl of [-padDeg, 0, padDeg])
      for (const dn of [-padDeg, 0, padDeg]) {
        const ty = Math.floor((p[0] + dl) / TILE_DEG);
        const tx = Math.floor((p[1] + dn) / TILE_DEG);
        set.add(`${ty}:${tx}`);
      }
  }
  return [...set];
}

export function tileBBox(key) {
  const [ty, tx] = key.split(':').map(Number);
  const s = +(ty * TILE_DEG).toFixed(6), w = +(tx * TILE_DEG).toFixed(6);
  return [s, w, +(s + TILE_DEG).toFixed(6), +(w + TILE_DEG).toFixed(6)];
}
