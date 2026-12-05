// node test/track-codec.test.mjs
import assert from 'node:assert/strict';
import { packPoints, unpackPoints, encodeTrack, decodeTrack, encodeJSON, decodeJSON, toB64, fromB64, rideVersion } from '../js/track-codec.js';

// 1 h ride at 1 Hz with stops (duplicate coordinates) and device speed
const pts = [];
let lat = 35.6985, lon = 51.205, t = Date.parse('2026-12-05T06:00:00Z');
for (let i = 0; i < 3600; i++) {
  const stopped = i % 600 > 560;
  if (!stopped) { lat += 0.00003 + Math.sin(i / 50) * 0.00001; lon += 0.00004; }
  pts.push([+lat.toFixed(7), +lon.toFixed(7), t, 4 + (i % 7), stopped ? 0 : 18 + (i % 13) / 10]);
  t += 1000;
}
pts[10][4] = undefined; // unknown speed

const back = unpackPoints(packPoints(pts));
assert.equal(back.length, pts.length);
for (let i = 0; i < pts.length; i++) {
  assert.ok(Math.abs(back[i][0] - pts[i][0]) < 1e-7 && Math.abs(back[i][1] - pts[i][1]) < 1e-7, `latlon ${i}`);
  assert.equal(back[i][2], pts[i][2]); assert.equal(back[i][3], pts[i][3]);
  assert.equal(back[i][4], pts[i][4] == null ? undefined : Math.round(pts[i][4] * 10) / 10, `speed ${i}`);
}

// old 4-field points (no speed) round-trip without a speed field
const old = [[35.7, 51.4, 1000, 5], [35.70001, 51.40002, 2000, 6]];
assert.deepEqual(unpackPoints(packPoints(old)), old);
assert.deepEqual(unpackPoints(packPoints([])), []);

const gz = await encodeTrack(pts);
const json = JSON.stringify(pts).length;
console.log(`3600-pt ride: ${gz.length} B gzip-varint vs ${json} B JSON (${(json / gz.length).toFixed(1)}×)`);
assert.ok(gz.length < 30000, 'a 1 h ride must stay under 30 KB');
assert.equal((await decodeTrack(fromB64(toB64(gz)))).length, 3600);

const extra = { pieces: { a: 2, b: 1 }, segs: [{ key: 'a', a: [35.1, 51.2], b: [35.2, 51.3], len: 12, name: 'خیابان آزادی' }] };
assert.deepEqual(await decodeJSON(await encodeJSON(extra)), extra);

assert.notEqual(rideVersion({ points: pts, end: 1, distance: 5 }), rideVersion({ points: pts, end: 1, distance: 6 }));
console.log('track codec tests passed');
