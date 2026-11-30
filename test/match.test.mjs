// Node test: route a real bike ride with OSRM, download OSM roads, match.
// Run: NODE_USE_ENV_PROXY=1 node test/match.test.mjs
import { buildPieces, matchTrack, tilesForTrack, tileBBox, trackLength } from '../js/geo.js';
import { overpassQuery } from '../js/roads-query.js';

const A = [52.3702, 4.8952], B = [52.3600, 4.8852]; // Amsterdam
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
  let j;
  for (let attempt = 0; attempt < 6 && !j; attempt++) {
    const u = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'][attempt % 3];
    try {
      const r = await fetch(u, { method: 'POST', body: new URLSearchParams({ data: overpassQuery(tileBBox(t)) }), headers: { 'User-Agent': 'RideMap-test/1.0 (hamidt.com@gmail.com)' } });
      if (r.ok) j = await r.json(); else console.log(u, r.status);
    } catch (e) { console.log(u, e.message); }
  }
  for (const e of j.elements) ways.set(e.id, e);
}
const pieces = buildPieces([...ways.values()]);
console.log('ways', ways.size, 'pieces', pieces.size);

const m1 = matchTrack(ride1, pieces);
const m2 = matchTrack(ride2, pieces);
const counts = {};
for (const m of [m1, m2]) for (const [k, v] of Object.entries(m.pieces)) counts[k] = (counts[k] || 0) + v;
const hist = {};
for (const v of Object.values(counts)) hist[v] = (hist[v] || 0) + 1;
console.log('ride1 matched m', m1.matchedMeters.toFixed(0), 'of route m', trackLength(there).toFixed(0));
console.log('ride2 matched m', m2.matchedMeters.toFixed(0));
console.log('pieces by count after 2 rides', hist);
const names = new Set(Object.keys(m1.pieces).map((k) => pieces.get(k).name).filter(Boolean));
console.log('streets', [...names].join(', '));
