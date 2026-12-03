// The intro "movie" with Pedal + sequel episodes. Scene list: docs/product/03-intro/plan.md
import { runTour, tourActive } from './tour.js';
import { playReaction } from './fx.js';

const KEY = 'ridemap-intro';
export const introState = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const saveState = (patch) => localStorage.setItem(KEY, JSON.stringify({ ...introState(), ...patch }));
export { tourActive };

let H = null; // hooks from app.js
export function initIntro(hooks) { H = hooks; }
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TEHRAN = [35.7006, 51.3900];

// ---------- a road-following path near the centre, from the vector map's rendered streets ----------
function demoPath(center) {
  const L = H.L, map = H.map;
  try {
    const gl = H.gl()?.getMaplibreMap?.();
    if (gl) {
      const feats = gl.queryRenderedFeatures({ layers: ['road-minor', 'road-major', 'road-path'].filter((l) => gl.getLayer(l)) });
      const c = map.latLngToContainerPoint(center);
      let best = null, bestScore = -Infinity;
      for (const f of feats) {
        const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [];
        for (const coords of lines) {
          if (coords.length < 2) continue;
          let len = 0;
          for (let i = 1; i < coords.length; i++) len += map.distance([coords[i - 1][1], coords[i - 1][0]], [coords[i][1], coords[i][0]]);
          const mid = coords[coords.length >> 1], pm = map.latLngToContainerPoint([mid[1], mid[0]]);
          const score = Math.min(len, 900) - pm.distanceTo(c) * 1.5;
          if (len > 250 && score > bestScore) { bestScore = score; best = coords; }
        }
      }
      if (best) return best.map(([lon, lat]) => [lat, lon]);
    }
  } catch (e) { console.warn('demo path', e); }
  // fallback: an L-shaped "street" around the centre
  const [la, lo] = [center.lat ?? center[0], center.lng ?? center[1]];
  return [[la - 0.003, lo - 0.004], [la - 0.003, lo + 0.001], [la + 0.002, lo + 0.001], [la + 0.002, lo + 0.005]];
}

// draw a path progressively over `ms`; returns { layer, stop(), done }
function animateLine(points, ms, style, onTick) {
  const L = H.L;
  const glow = L.polyline([], { ...style, weight: (style.weight || 6) + 10, opacity: 0.25, interactive: false }).addTo(H.map);
  const line = L.polyline([], { ...style, interactive: false }).addTo(H.map);
  const seg = [0]; for (let i = 1; i < points.length; i++) seg.push(seg[i - 1] + H.map.distance(points[i - 1], points[i]));
  const total = seg[seg.length - 1] || 1;
  let stopped = false, raf;
  const t0 = performance.now();
  const done = new Promise((res) => {
    const step = (now) => {
      const k = stopped ? 1 : Math.min(1, (now - t0) / ms), d = k * total;
      const out = [points[0]];
      let i = 1;
      for (; i < points.length && seg[i] <= d; i++) out.push(points[i]);
      if (i < points.length) { const f = (d - seg[i - 1]) / (seg[i] - seg[i - 1] || 1); out.push([points[i - 1][0] + (points[i][0] - points[i - 1][0]) * f, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * f]); }
      line.setLatLngs(out); glow.setLatLngs(out);
      onTick?.(k, d, out[out.length - 1]);
      if (k < 1) raf = requestAnimationFrame(step); else res();
    };
    raf = requestAnimationFrame(step);
  });
  return { remove: () => { cancelAnimationFrame(raf); line.remove(); glow.remove(); }, stop: () => { stopped = true; }, done, total };
}

// ---------- the demo ride: real Start/End buttons, fake GPS ----------
let demo = null;
function startDemoRide(path) {
  document.body.classList.add('recording', 'demo-ride');
  $('btn-start').classList.add('hidden');
  $('rec-panel').classList.remove('hidden');
  $('rec-title').textContent = 'Demo ride';
  $('rec-gps').textContent = 'DEMO';
  $('rec-gps').classList.remove('bad');
  $('finish-label').textContent = 'End';
  const RIDE_S = 6 * 60 + 24; // pretend 6:24 of riding, fast-forwarded
  H.map.flyTo(path[0], 16, { duration: 0.8 });
  const anim = animateLine(path, 7000, { color: '#C6F432', weight: 6, opacity: 0.95, lineCap: 'round' }, (k, d, head) => {
    const s = Math.round(k * RIDE_S);
    $('rec-time').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    $('rec-dist').textContent = (d / 1000).toFixed(2);
    $('rec-speed').textContent = k > 0 && k < 1 ? (16 + Math.sin(k * 20) * 2.5).toFixed(1) : '0.0';
    if (k < 1 && Math.round(k * 1000) % 50 === 0) H.map.panTo(head, { animate: true, duration: 0.5 });
  });
  demo = { anim, km: anim.total / 1000 };
  return demo;
}
function endDemoRide() {
  demo?.anim.stop();
  document.body.classList.remove('recording', 'demo-ride');
  $('rec-panel').classList.add('hidden');
  $('btn-start').classList.remove('hidden');
}
function cleanupDemo() { demo?.anim.remove(); demo = null; }

const rookieCard = () => `<div class="tour-reveal">
  <div class="kd-ribbon pink" style="position:relative;top:0;left:0;transform:none;display:inline-block">NEW BADGE!</div>
  <div class="kd-stage" style="height:250px"><i class="kd-rays" style="--r:320px;--ray:rgba(232,80,220,.32)"></i><i class="kd-glow" style="--glow:rgba(198,244,50,.45)"></i>
    <span class="tr-medal"><img src="badges/rookie.webp" width="210" height="210" alt="Rookie badge"><i class="tr-shine" style="--badge:url(badges/rookie.webp)"></i></span></div>
  <h2 class="kd-name">Rookie</h2>
  <div class="kd-tierline"><span class="kd-tier special">Special</span><span>Finished your first ride with Pedal</span></div>
  <button class="kd-btn lime" style="margin-top:22px" data-value="next">AWESOME!</button></div>`;

const endCard = () => `<div class="tour-reveal">
  <img src="mascot/ride.webp" width="220" height="220" alt="" style="filter:drop-shadow(0 12px 30px rgba(0,0,0,.5))">
  <h2 class="kd-big" style="font-size:34px;margin-top:6px">YOUR CITY AWAITS</h2>
  <p class="kd-sub" style="max-width:300px;margin:10px auto 0">30,000 streets · 3 rings a day · 46 badges.<br>Your first real ride starts with one tap.</p>
  <button class="kd-btn gold" style="margin-top:24px" data-value="next">LET'S RIDE!</button></div>`;

// ---------- first run ----------
export async function playIntro({ replay = false } = {}) {
  if (tourActive() || H.isBusy()) return;
  H.closeSheet();
  const center = H.center() || TEHRAN;
  let path = null;
  const steps = [
    { // 1. opening shot
      before: async () => { H.map.setView(center, 11, { animate: false }); await sleep(250); H.map.flyTo(center, 16, { duration: 3.2 }); },
      pose: 'wave', text: 'Hi, I’m <b>Pedal</b>! 👋 This city has <b>30,000 streets</b>. You’ve ridden… none of them. <b>Yet.</b>',
    },
    { // 2. the mission: a ghost rider paints a street
      before: async (ctx) => {
        await sleep(400);
        path = demoPath(H.map.getCenter());
        ctx.ghost = animateLine(path, 2600, { color: '#5BD3F0', weight: 6, opacity: 0.9, lineCap: 'round', dashArray: null });
      },
      pose: 'ride', text: 'Every street you ride <b>lights up</b>. Ride it again and it glows <b>brighter</b>. Your mission: <b>paint Tehran</b>! 🎨',
      after: (ctx) => ctx.ghost?.remove(),
    },
    { // 3. tap Start (demo)
      target: '#btn-start', wait: 'click', swallow: true, pose: 'point',
      text: 'Let’s try one together. Tap <b>Start Ride</b>! (Just a demo — no GPS needed.)',
      after: () => { startDemoRide(path || demoPath(H.map.getCenter())); },
    },
    { // 3b. riding (no target, nothing to tap — just watch the street light up)
      wait: 'none', pose: 'ride', text: 'Riding through Tehran… watch your street <b>light up</b>! 🚴💨',
      until: () => Promise.race([demo.anim.done, sleep(7500)]),
    },
    { // 4. finish
      target: '#btn-finish', wait: 'click', swallow: true, pose: 'cheer', round: true,
      text: () => '', // replaced below
      after: () => { endDemoRide(); },
    },
    { // 5. first badge
      before: () => { H.grantRookie(); setTimeout(() => playReaction('party', document.querySelector('.tour-reveal .tr-medal'), {}), 350); },
      card: rookieCard(), pose: 'cheer', text: 'Your first badge! 🏅 <b>45 more</b> are hiding all over Tehran.',
      after: () => { cleanupDemo(); },
    },
    { // 6. Today pill → Activity
      target: '#btn-rides', wait: 'click', pose: 'point', pad: 6,
      text: 'This is <b>Today</b>. Tap it to see your rings.',
    },
    {
      target: '.act-hero', wait: 'next', pose: 'think',
      text: 'Three rings: <b style="color:#fa114f">Distance</b>, <b style="color:#a6ff00">Ride time</b> and <b style="color:#00e0ff">New streets</b>. Close all three every day — and <b>don’t break the chain</b> 🔥',
    },
    {
      target: '[data-act="goals"]', wait: 'next', pose: 'point',
      text: 'Too easy? Too hard? Set <b>your own goals</b> here, anytime.',
    },
    { // 8. trophies
      target: '[data-act="awards"]', wait: 'click', pose: 'point',
      text: 'And this is your <b>trophy room</b>. Tap it!',
    },
    {
      target: () => document.querySelector('.aw-summary'), wait: 'next', pose: 'think', scroll: false,
      text: 'Some badges only appear <b>at night</b> 🌙… some only <b>in the rain</b> 🌧️. Can you find them all?',
    },
    { // 9. back to the map
      target: '#btn-close-sheet', wait: 'click', pose: 'point', round: true,
      text: 'Now back to the map!',
    },
    { // 10. tools
      target: '#btn-measure', wait: 'next', pose: 'think', round: true, optional: true,
      text: 'Planning a route? <b>Measure</b> it first — you’ll see the distance and every climb.',
    },
    {
      target: '#cond', wait: 'next', pose: 'point', optional: true,
      text: 'Check the <b>weather and air quality</b> before you ride.',
    },
    { // 11. ending
      before: () => { H.map.flyTo(center, 14, { duration: 1.6 }); },
      card: endCard(), pose: 'wave', text: 'Ride anywhere — when you’re back, I’ll show you <b>what you painted</b>. 🚴',
    },
  ];
  // step 4 text depends on the demo distance
  steps[4].text = 'Nice riding! 🚴 (I fast-forwarded a bit 😉) Tap <b>End</b> to finish.';
  const out = await runTour(steps, {
    onEnd: async () => {
      endDemoRide(); cleanupDemo();
      H.closeSheet();
      saveState({ doneAt: Date.now() });
      if (!introState().rookieAt) H.grantRookie();
      H.scheduleComeback();
      document.getElementById('btn-start')?.classList.add('glow-once');
      setTimeout(() => document.getElementById('btn-start')?.classList.remove('glow-once'), 6000);
    },
  });
  return out;
}

// ---------- episode 2: after the first real ride ----------
export async function maybeEpisode2(ride) {
  const s = introState();
  if (!s.doneAt || s.e2At || tourActive()) return;
  saveState({ e2At: Date.now() });
  const km = ((ride?.newKm || 0) > 0.05 ? ride.newKm : (ride?.distance || 0) / 1000).toFixed(1);
  await runTour([
    { card: `<div class="tour-reveal"><img src="mascot/cheer.webp" width="200" height="200" alt="">
        <div class="kd-ribbon lime" style="position:relative;top:0;left:0;transform:none;display:inline-block;margin-top:6px">SCENE 2 COMPLETE</div>
        <div class="kd-kudos-line" style="margin-top:16px;--fs:76px;justify-content:center"><span class="kd-plus">${km}</span><span class="kd-plus-u">KM</span></div>
        <p class="kd-sub">of Tehran painted on your first ride 🎨</p>
        <button class="kd-btn lime" style="margin-top:20px" data-value="next">KEEP GOING</button></div>`,
      pose: 'cheer', text: 'You did it! That’s <b>your</b> paint on the map now. Ride a new street tomorrow to make it glow!',
      before: () => setTimeout(() => playReaction('party', document.querySelector('.tour-reveal img'), {}), 300) },
    { target: '#btn-rides', wait: 'next', pose: 'point', pad: 6, text: 'Your rings are filling up here. See you tomorrow? 🔥' },
  ]);
}

// ---------- episode 3: after 3 rides, meet the Friends features ----------
export async function maybeEpisode3() {
  const s = introState();
  if (!s.doneAt || s.e3At || tourActive() || H.isBusy() || H.rideCount() < 3 || H.signedIn()) return;
  saveState({ e3At: Date.now() });
  let choice = null;
  await runTour([
    { pose: 'wave', text: '<b>3 rides!</b> 🎉 You’re a real rider now. Riding is even better <b>with friends</b>…', next: 'SHOW ME' },
    { before: async () => { H.openActivity(); await sleep(450); },
      target: () => document.querySelector('.kd-home'), wait: 'next', pose: 'point',
      text: 'Follow friends, <b>celebrate their badges</b> and earn <b>Kudos</b> when they celebrate yours.',
      buttons: [{ label: 'CREATE PROFILE', value: 'create', kind: 'lime' }, { label: 'LATER', value: 'later', kind: 'ghost' }],
      after: (ctx, r) => { choice = r; } },
  ]);
  if (choice === 'create') document.querySelector('[data-act="soc-setup"]')?.click();
}
