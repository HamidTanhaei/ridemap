// Download (and cache) the OpenStreetMap road network around a ride.
// Tiles are fetched in parallel; each tile races Overpass against the main OSM
// API (started a few seconds later) so one overloaded server can't stall a ride.
import { db } from './db.js';
import { tilesForTrack, tileBBox } from './geo.js';
import { overpassQuery, osmApiToWays } from './roads-query.js';

const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
const TILE_TTL = 1000 * 60 * 60 * 24 * 60; // refresh cached roads after 60 days
const CONCURRENCY = 2;
const OSM_API_HEADSTART = 6000; // ms Overpass gets before the fallback starts too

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

const sleep = (ms, signal) =>
  new Promise((res, rej) => {
    const t = setTimeout(res, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); rej(new Error('aborted')); });
  });

async function fetchJson(url, opts, ms, signal) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  const onAbort = () => ctl.abort();
  signal?.addEventListener('abort', onAbort);
  try {
    const r = await fetch(url, { ...opts, signal: ctl.signal });
    if (!r.ok) throw new Error(`${new URL(url).host} → ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(t);
    signal?.removeEventListener('abort', onAbort);
  }
}

async function fromOverpass(bbox, signal) {
  const body = new URLSearchParams({ data: overpassQuery(bbox) });
  let lastErr;
  for (const url of OVERPASS) {
    if (signal?.aborted) break;
    try {
      const j = await fetchJson(url, { method: 'POST', body }, 25000, signal);
      if (j.remark && /error|timed out/i.test(j.remark)) throw new Error(j.remark);
      return slim(j.elements || []);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('Overpass unavailable');
}

async function fromOsmApi([s, w, n, e], signal) {
  await sleep(OSM_API_HEADSTART, signal);
  const j = await fetchJson(`https://api.openstreetmap.org/api/0.6/map.json?bbox=${w},${s},${e},${n}`, {}, 90000, signal);
  return slim(osmApiToWays(j));
}

async function downloadTile(key) {
  const bbox = tileBBox(key);
  const ctl = new AbortController();
  try {
    return await Promise.any([fromOverpass(bbox, ctl.signal), fromOsmApi(bbox, ctl.signal)]);
  } catch (e) {
    throw new Error(`Street data unavailable (${e.errors?.map((x) => x.message).join('; ') || e.message})`);
  } finally {
    ctl.abort(); // stop the slower source
  }
}

const inflight = new Map(); // tile key -> Promise<tile>

function getTile(key) {
  if (inflight.has(key)) return inflight.get(key);
  const p = (async () => {
    const cached = await db.get('tiles', key);
    if (cached && Date.now() - cached.fetched < TILE_TTL) return cached;
    try {
      const tile = { key, ways: await downloadTile(key), fetched: Date.now() };
      await db.put('tiles', tile);
      return tile;
    } catch (e) {
      if (cached) return cached; // stale is better than nothing
      throw e;
    }
  })().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function getTiles(keys, onProgress = () => {}) {
  const out = [];
  let i = 0, done = 0;
  onProgress(0, keys.length);
  async function worker() {
    while (i < keys.length) {
      const key = keys[i++];
      out.push(await getTile(key));
      onProgress(++done, keys.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, keys.length) }, worker));
  return out;
}

// Returns all road ways covering the given track. onProgress(done, total)
export async function roadsForTrack(points, onProgress) {
  const tiles = await getTiles(tilesForTrack(points), onProgress);
  const ways = new Map();
  for (const t of tiles) for (const w of t.ways) ways.set(w.id, w);
  return [...ways.values()];
}

// Called while riding: quietly download streets for the area we're in now,
// so that matching is instant when the ride is finished.
const prefetched = new Set();
export function prefetchAround(point) {
  for (const key of tilesForTrack([point], 0.003)) {
    if (prefetched.has(key)) continue;
    prefetched.add(key);
    getTile(key).catch(() => prefetched.delete(key));
  }
}
