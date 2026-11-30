// Node test: route a real bike ride with OSRM, download OSM roads, match.
// Run: NODE_USE_ENV_PROXY=1 node test/match.test.mjs
import { buildPieces, matchTrack, tilesForTrack, tileBBox, trackLength } from '../js/geo.js';
import { overpassQuery, osmApiToWays } from '../js/roads-query.js';

const A = [52.3600, 4.8852], B = [52.3578, 4.8690]; // Amsterdam
async function route(a, b) {
  const u = `https://router.project-osrm.org/route/v1/bike/${a[1]},${a[0]};${b[1]},${b[0]}?overview=full&geometries=geojson`;
  const j = await (await fetch(u)).json();
  return j.routes[0].geometry.coordinates.map(([lon, lat]) => [lat, lon]);
}
// add ~5m GPS noise and resample every ~6m like a phone would
function simulate(line) {
  const out = [];
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const d = Math.hypot((b[0] - a[0]) * 111000, (b[1] - a[1]) * 68000);
    const n = Math.max(1, Math.round(d / 6));
    for (let s = 0; s < n; s++) {
      const t = s / n;
      out.push([a[0] + (b[0] - a[0]) * t + (Math.random() - 0.5) * 8e-5, a[1] + (b[1] - a[1]) * t + (Math.random() - 0.5) * 1.2e-4]);
    }
  }
  return out;
}

const there = await route(A, B);
const ride1 = simulate(there);
const ride2 = simulate([...there].reverse());
console.log('ride km', (trackLength(ride1) / 1000).toFixed(2), 'points', ride1.length);

const tiles = tilesForTrack(ride1);
console.log('tiles', tiles);
const ways = new Map();
for (const t of tiles) {
  const [S, W, N, E] = tileBBox(t);
  const r = await fetch(`https://api.openstreetmap.org/api/0.6/map.json?bbox=${W},${S},${E},${N}`, { headers: { 'User-Agent': 'RideMap-test/1.0 (hamidt.com@gmail.com)' } });
  const j = { elements: osmApiToWays(await r.json()) };
  console.log('tile', t, j.elements.length);
  for (const e of j.elements) ways.set(e.id, e);
}
const pieces = buildPieces([...ways.values()]);
console.log('ways', ways.size, 'pieces', pieces.size);

const m1 = matchTrack(ride1, pieces);
const m2 = matchTrack(ride2, pieces);
const counts = {};
for (const m of [m1, m2]) for (const [k, v] of Object.entries({ ...m.parallel, ...m.pieces })) counts[k] = (counts[k] || 0) + v;
const hist = {};
for (const v of Object.values(counts)) hist[v] = (hist[v] || 0) + 1;
console.log('ride1 matched m', m1.matchedMeters.toFixed(0), 'of route m', trackLength(there).toFixed(0));
console.log('ride2 matched m', m2.matchedMeters.toFixed(0));
console.log('pieces by count after 2 rides', hist);
const names = new Set(Object.keys(m1.pieces).map((k) => pieces.get(k).name).filter(Boolean));
console.log('streets', [...names].join(', '));

// accuracy vs. the true route: a matched piece is "false" if its midpoint is >15 m from the route
import { haversine } from '../js/geo.js';
function distToLine(p, line) {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i];
    for (let t = 0; t <= 1; t += 0.1) best = Math.min(best, haversine(p, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]));
  }
  return best;
}
for (const [label, m] of [['ride1', m1], ['ride2', m2]]) {
  let falseM = 0;
  for (const k of Object.keys(m.pieces)) {
    const pc = pieces.get(k);
    if (distToLine([(pc.a[0] + pc.b[0]) / 2, (pc.a[1] + pc.b[1]) / 2], there) > 15) falseM += pc.len;
  }
  console.log(label, 'off-route matched m', falseM.toFixed(0));
}
const ones = Object.entries(counts).filter(([, v]) => v === 1).map(([k]) => {
  const pc = pieces.get(k);
  const mid = [(pc.a[0] + pc.b[0]) / 2, (pc.a[1] + pc.b[1]) / 2];
  return { r: k in m1.pieces ? 1 : 2, hw: pc.hw, len: Math.round(pc.len), d: Math.round(distToLine(mid, there)), name: pc.name, mid: mid.map((x) => x.toFixed(5)).join(',') };
});
const agg = {};
for (const o of ones) { const g = `${o.r} ${o.hw} d${o.d > 15 ? '>15' : '<=15'}`; agg[g] = (agg[g] || 0) + o.len; }
console.log(JSON.stringify(agg));

let m1c = 0, m2c = 0;
for (const [k, v] of Object.entries(counts)) (v === 1 ? (m1c += pieces.get(k).len) : (m2c += pieces.get(k).len));
console.log('metres ridden once', m1c.toFixed(0), 'twice', m2c.toFixed(0));
