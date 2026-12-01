// Ground elevation from free Terrarium DEM tiles (AWS open data, CORS-enabled).
// elevation(m) = R*256 + G + B/256 - 32768. Tiles are cached in memory; values are bilinear-sampled.
const Z = 14;
const URL_T = (x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${x}/${y}.png`;
const tiles = new Map(); // "x/y" -> Promise<Uint8ClampedArray | null>

function loadTile(x, y) {
  const k = `${x}/${y}`;
  if (!tiles.has(k)) {
    tiles.set(k, new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = c.height = 256;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        resolve(ctx.getImageData(0, 0, 256, 256).data);
      };
      img.onerror = () => { tiles.delete(k); resolve(null); };
      img.src = URL_T(x, y);
    }));
  }
  return tiles.get(k);
}

function worldPx(lat, lon) {
  const n = 2 ** Z * 256;
  const s = Math.sin((lat * Math.PI) / 180);
  return [((lon + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
}

async function rawAt(px, py) {
  const tx = Math.floor(px / 256), ty = Math.floor(py / 256);
  const d = await loadTile(tx, ty);
  if (!d) return null;
  const i = ((Math.floor(py) - ty * 256) * 256 + (Math.floor(px) - tx * 256)) * 4;
  return d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768;
}

export async function elevationAt(lat, lon) {
  const [x, y] = worldPx(lat, lon);
  const x0 = Math.floor(x - 0.5) + 0.5, y0 = Math.floor(y - 0.5) + 0.5;
  const fx = x - x0, fy = y - y0;
  const [a, b, c, d] = await Promise.all([rawAt(x0, y0), rawAt(x0 + 1, y0), rawAt(x0, y0 + 1), rawAt(x0 + 1, y0 + 1)]);
  if ([a, b, c, d].some((v) => v == null)) return null;
  return a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + d * fx * fy;
}

// Elevation profile along a straight leg: samples every ~step metres, lightly smoothed.
export async function profile(a, b, lengthM, step = 15) {
  const n = Math.max(2, Math.min(200, Math.round(lengthM / step) + 1));
  const pts = Array.from({ length: n }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / (n - 1), a[1] + ((b[1] - a[1]) * i) / (n - 1)]);
  const raw = await Promise.all(pts.map((p) => elevationAt(p[0], p[1])));
  if (raw.some((v) => v == null)) return null;
  const ele = raw.map((_, i) => {
    const w = raw.slice(Math.max(0, i - 2), i + 3); // ~60 m window
    return w.reduce((s, v) => s + v, 0) / w.length;
  });
  return { pts, ele, dist: Array.from({ length: n }, (_, i) => (lengthM * i) / (n - 1)) };
}

// Direction-aware colour along the line: going up = yellow, going down = green (#24B400),
// flat = the blend in between. Full colour at ±3 % grade (already noticeable on a bike).
export const UP_COLOR = '#ffe600', DOWN_COLOR = '#24b400';
const UP = [255, 230, 0], DOWN = [36, 180, 0];
export function gradeColor(grade) {
  const t = Math.max(0, Math.min(1, (grade + 0.03) / 0.06)); // 0 = steep down, 1 = steep up
  const c = DOWN.map((v, i) => Math.round(v + (UP[i] - v) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

// Total climb (m) of a recorded ride: resample the track every ~25 m, read terrain heights,
// smooth, then count rises with a 3 m hysteresis. Returns null if terrain data is unavailable.
export async function rideClimb(points) {
  if (!points || points.length < 2) return 0;
  const R = 6371008.8, rad = Math.PI / 180;
  const dist = (a, b) => {
    const dLat = (b[0] - a[0]) * rad, dLon = (b[1] - a[1]) * rad;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  };
  let total = 0;
  for (let i = 1; i < points.length; i++) total += dist(points[i - 1], points[i]);
  const step = Math.max(25, total / 800);
  const samples = [[points[0][0], points[0][1]]];
  let acc = 0;
  for (let i = 1; i < points.length; i++) {
    acc += dist(points[i - 1], points[i]);
    if (acc >= step) { samples.push([points[i][0], points[i][1]]); acc = 0; }
  }
  const raw = await Promise.all(samples.map((p) => elevationAt(p[0], p[1])));
  if (raw.some((v) => v == null)) return null;
  const ele = raw.map((_, i) => { const w = raw.slice(Math.max(0, i - 2), i + 3); return w.reduce((a, b) => a + b, 0) / w.length; });
  let up = 0, ref = ele[0];
  for (const e of ele) {
    if (e - ref >= 3) { up += e - ref; ref = e; } else if (ref - e >= 3) ref = e;
  }
  return Math.round(up);
}
