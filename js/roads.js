// Download (and cache) the OpenStreetMap road network around a ride.
import { db } from './db.js';
import { tilesForTrack, tileBBox } from './geo.js';
import { overpassQuery } from './roads-query.js';

const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const TILE_TTL = 1000 * 60 * 60 * 24 * 60; // refresh cached roads after 60 days

function slim(ways) {
  return ways
    .filter((w) => w.type === 'way' && w.nodes && w.geometry)
    .map((w) => ({
      id: w.id,
      nodes: w.nodes,
      geometry: w.geometry.map((g) => (g ? { lat: g.lat, lon: g.lon } : null)),
      tags: { highway: w.tags?.highway, name: w.tags?.name, footway: w.tags?.footway },
    }));
}

async function fetchWithTimeout(url, opts, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctl.signal });
  } finally {
    clearTimeout(t);
  }
}

async function fromOverpass(bbox) {
  const body = new URLSearchParams({ data: overpassQuery(bbox) });
  let lastErr;
  for (let round = 0; round < 2; round++) {
    for (const url of OVERPASS) {
      try {
        const r = await fetchWithTimeout(url, { method: 'POST', body }, 90000);
        if (!r.ok) throw new Error(`${url} → ${r.status}`);
        const j = await r.json();
        if (j.remark && /error|timed out/i.test(j.remark) && !j.elements?.length) throw new Error(j.remark);
        return slim(j.elements || []);
      } catch (e) {
        lastErr = e;
      }
    }
  }
  throw lastErr || new Error('Overpass unavailable');
}

// Fallback: the main OSM API (returns everything in the bbox; we keep highways only).
async function fromOsmApi([s, w, n, e]) {
  const r = await fetchWithTimeout(
    `https://api.openstreetmap.org/api/0.6/map.json?bbox=${w},${s},${e},${n}`,
    {},
    120000,
  );
  if (!r.ok) throw new Error(`OSM API ${r.status}`);
  const j = await r.json();
  const nodes = new Map();
  for (const el of j.elements) if (el.type === 'node') nodes.set(el.id, el);
  const ways = j.elements
    .filter((el) => el.type === 'way' && el.tags?.highway && el.tags.area !== 'yes')
    .map((el) => ({
      ...el,
      geometry: el.nodes.map((id) => {
        const nd = nodes.get(id);
        return nd ? { lat: nd.lat, lon: nd.lon } : null;
      }),
    }));
  return slim(ways);
}

// Returns all road ways covering the given track. onProgress(done, total)
export async function roadsForTrack(points, onProgress = () => {}) {
  const keys = tilesForTrack(points);
  const ways = new Map();
  let done = 0;
  onProgress(done, keys.length);
  for (const key of keys) {
    let tile = await db.get('tiles', key);
    if (!tile || Date.now() - tile.fetched > TILE_TTL) {
      const bbox = tileBBox(key);
      let w;
      try {
        w = await fromOverpass(bbox);
      } catch (e) {
        console.warn('Overpass failed, trying OSM API', e);
        w = await fromOsmApi(bbox);
      }
      tile = { key, ways: w, fetched: Date.now() };
      await db.put('tiles', tile);
    }
    for (const w of tile.ways) ways.set(w.id, w);
    onProgress(++done, keys.length);
  }
  return [...ways.values()];
}
