// Compact, lossless-enough GPS track codec shared by the app (browser/WebView) and the server tests (Node).
//
// Points are [lat, lon, tMs, accM, speedKmh?]. Encoding "t1":
//   varint version(1) · varint flags (bit0 = has speed) · varint count
//   then per point zigzag-varint DELTAS of: lat·1e7, lon·1e7, t (ms), acc (m), [speed·10 + 1, 0 = unknown]
// and the whole buffer is gzip'd (CompressionStream — Chrome 80+/Node 18+).
// A 1 h ride at 1 Hz (3,600 points) is ≈ 15–25 KB, ~10–20× smaller than JSON.

export const CODEC = 't1';

function pushVarint(out, n) { // n: non-negative integer (may exceed 2^31)
  while (n >= 128) { out.push((n % 128) | 128); n = Math.floor(n / 128); }
  out.push(n);
}
const zig = (n) => (n >= 0 ? n * 2 : -n * 2 - 1);
const unzig = (n) => (n % 2 === 0 ? n / 2 : -(n + 1) / 2);

export function packPoints(points) {
  const hasSpeed = points.some((p) => p[4] != null);
  const out = [];
  pushVarint(out, 1); pushVarint(out, hasSpeed ? 1 : 0); pushVarint(out, points.length);
  let pl = 0, pn = 0, pt = 0, pa = 0, ps = 0;
  for (const p of points) {
    const la = Math.round(p[0] * 1e7), lo = Math.round(p[1] * 1e7), t = Math.round(p[2]), a = Math.max(0, Math.round(p[3] || 0));
    pushVarint(out, zig(la - pl)); pushVarint(out, zig(lo - pn)); pushVarint(out, zig(t - pt)); pushVarint(out, zig(a - pa));
    pl = la; pn = lo; pt = t; pa = a;
    if (hasSpeed) { const s = p[4] == null || !Number.isFinite(p[4]) ? 0 : Math.max(0, Math.round(p[4] * 10)) + 1; pushVarint(out, zig(s - ps)); ps = s; }
  }
  return Uint8Array.from(out);
}

export function unpackPoints(bytes) {
  let i = 0;
  const read = () => { let n = 0, m = 1, b; do { b = bytes[i++]; if (b === undefined) throw new Error('truncated track'); n += (b & 127) * m; m *= 128; } while (b & 128); return n; };
  const version = read();
  if (version !== 1) throw new Error(`unknown track version ${version}`);
  const hasSpeed = read() & 1, count = read(), pts = new Array(count);
  let la = 0, lo = 0, t = 0, a = 0, s = 0;
  for (let k = 0; k < count; k++) {
    la += unzig(read()); lo += unzig(read()); t += unzig(read()); a += unzig(read());
    const p = [la / 1e7, lo / 1e7, t, a];
    if (hasSpeed) { s += unzig(read()); if (s > 0) p[4] = (s - 1) / 10; }
    pts[k] = p;
  }
  return pts;
}

async function pipe(bytes, stream) {
  const body = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(body).arrayBuffer());
}
export const gzip = (bytes) => pipe(bytes, new CompressionStream('gzip'));
export const gunzip = (bytes) => pipe(bytes, new DecompressionStream('gzip'));

export const encodeTrack = async (points) => gzip(packPoints(points));
export const decodeTrack = async (bytes) => unpackPoints(await gunzip(bytes));
export const encodeJSON = async (obj) => gzip(new TextEncoder().encode(JSON.stringify(obj)));
export const decodeJSON = async (bytes) => JSON.parse(new TextDecoder().decode(await gunzip(bytes)));

export function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromB64(b64) {
  const s = atob(b64), out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// Changes whenever a ride's content changes (trim, re-match, climb added …) → triggers a re-upload.
export const rideVersion = (r) => `${r.points?.length || 0}.${r.end || 0}.${Math.round(r.distance || 0)}.${r.matched ? 1 : 0}.${r.climb ?? ''}`;
