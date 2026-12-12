// Cadence lab, phase 1 (docs/product/05-cadence): record raw gyroscope + accelerometer with the phone in a
// trouser pocket, keep 10-second batches on the phone until the server acknowledges them, label the session
// (situation, phone position, counted pedal revolutions, notes, optional reference cadence file).
// Android: native SensorRecorder plugin (foreground service, works with the screen off).
// Browser: DeviceMotionEvent fallback (foreground only) with the same batch format, kept in IndexedDB.
import { Capacitor, registerPlugin } from '../vendor/capacitor-core.js';
import { api, apiText, signedIn } from './api.js';
import { encodeJSON, toB64 } from './track-codec.js';
import { esc, ago, ic } from './social-ui.js';

const KEY = 'ridemap-sensorlab';
const LABELS = [['stationary', 'Stationary'], ['coasting', 'Coasting'], ['walking', 'Walking'], ['steady', 'Steady pedaling'],
  ['changing', 'Changing cadence'], ['uphill', 'Uphill'], ['downhill', 'Downhill'], ['rough', 'Rough road']];
const POSITIONS = [['front-screen-in', 'Front pocket · screen to leg'], ['front-screen-out', 'Front pocket · screen out'],
  ['front-upside-down', 'Front pocket · upside down'], ['back', 'Back pocket'], ['other', 'Other']];
const NATIVE = Capacitor.isNativePlatform();
const Rec = NATIVE ? registerPlugin('SensorRecorder') : null;

let host = null;
let pumping = null;
let ui = { labels: new Set(['steady']), position: 'front-screen-in', side: 'right' };
let live = null;          // { t, gyro, accel } last status sample for Hz
let tick = null;

const load = () => { try { return { sessions: {}, active: null, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return { sessions: {}, active: null }; } };
const save = (s) => localStorage.setItem(KEY, JSON.stringify(s));
const patch = (fn) => { const s = load(); fn(s); save(s); return s; };
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16); }));

// ---------- browser fallback recorder (DeviceMotion) ----------
const web = (() => {
  let st = null;
  const idb = () => new Promise((res, rej) => { const r = indexedDB.open('ridemap-sensorlab', 1); r.onupgradeneeded = () => r.result.createObjectStore('batches', { keyPath: 'k' }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = async (mode, fn) => { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction('batches', mode); const out = fn(t.objectStore('batches')); t.oncomplete = () => res(out?.result ?? out); t.onerror = () => rej(t.error); }); };
  const flush = async () => {
    if (!st || !st.buf.length) return;
    const csv = st.buf.join('\n') + '\n', index = st.index++;
    st.buf = []; st.batchT0 = null; st.batches++;
    await tx('readwrite', (os) => os.put({ k: `${st.id}:${index}`, sessionId: st.id, index, csv }));
  };
  const onMotion = (e) => {
    if (!st) return;
    const t = Math.round((performance.now() - st.t0) * 1000) / 1000;
    if (st.batchT0 == null) st.batchT0 = t;
    const r = e.rotationRate, a = e.accelerationIncludingGravity, k = Math.PI / 180;
    if (r && r.alpha != null) { st.buf.push(`g,${t},${(r.beta || 0) * k},${(r.gamma || 0) * k},${(r.alpha || 0) * k}`); st.gyro++; }
    if (a && a.x != null) { st.buf.push(`a,${t},${a.x},${a.y},${a.z}`); st.accel++; }
    if (t - st.batchT0 >= 10000) flush();
  };
  return {
    async available() { return { gyro: 'DeviceMotionEvent' in window, accel: 'DeviceMotionEvent' in window }; },
    async start({ sessionId }) { st = { id: sessionId, t0: performance.now(), buf: [], index: 0, batches: 0, gyro: 0, accel: 0, batchT0: null }; addEventListener('devicemotion', onMotion); },
    async stop() { removeEventListener('devicemotion', onMotion); await flush(); st = null; return { ok: true }; },
    async status() { return st ? { running: true, sessionId: st.id, gyro: st.gyro, accel: st.accel, batches: st.batches, elapsedMs: performance.now() - st.t0, foreground: false } : { running: false }; },
    async listSessions() {
      const all = await tx('readonly', (os) => os.getAll());
      const by = {};
      for (const b of all) (by[b.sessionId] ||= []).push(b.index);
      return { sessions: Object.entries(by).map(([sessionId, batches]) => ({ sessionId, batches: batches.sort((x, y) => x - y) })) };
    },
    async readBatch({ sessionId, index }) { const r = await tx('readonly', (os) => os.get(`${sessionId}:${index}`)); return { csv: r.csv }; },
    async ackBatch({ sessionId, index }) { await tx('readwrite', (os) => os.delete(`${sessionId}:${index}`)); return { ok: true }; },
    async deleteSession() { return { ok: true }; },
    _motion: onMotion, // test hook
  };
})();
const R = () => Rec || web;
if (!NATIVE) window.__sensorlabWeb = web;

export function initSensorLab(h) {
  host = h;
  addEventListener('online', () => pump());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { pump(); resumeIfRunning(); } });
  setInterval(() => { if (document.visibilityState === 'visible') pump(); }, 15000);
  setTimeout(() => { resumeIfRunning(); pump(); }, 4000);
}
async function resumeIfRunning() {
  try { const st = await R().status(); if (st.running && !load().active) patch((s) => { s.active = st.sessionId; }); } catch { /* plugin missing on old builds */ }
}

// ---------- recording ----------
async function start() {
  const av = await R().available().catch(() => ({ gyro: false, accel: false }));
  if (!av.gyro && !av.accel) return host.toast('This phone has no motion sensors available.');
  if (!av.gyro) host.toast('No gyroscope on this phone — recording the accelerometer only.');
  const id = uuid();
  const sess = { id, startedAt: Date.now(), labels: [...ui.labels], position: `${ui.position}${ui.position.startsWith('front') || ui.position === 'back' ? `-${ui.side}` : ''}`,
    source: NATIVE ? 'android' : 'web', rideId: host.rideId?.() || null, created: false, dirty: false, uploaded: 0, phase: 'recording' };
  patch((s) => { s.sessions[id] = sess; s.active = id; });
  try { await R().start({ sessionId: id }); } catch (e) {
    patch((s) => { delete s.sessions[id]; s.active = null; });
    return host.toast(`Couldn’t start the sensors — ${e.message}`);
  }
  live = null;
  host.toast('Recording — put the phone in your pocket. The screen can be off.', 5000);
  host.rerender();
  pump();
}
async function stop() {
  const id = load().active;
  await R().stop().catch(() => {});
  patch((s) => { const x = s.sessions[id]; if (x) { x.endedAt = Date.now(); x.durationMs = x.endedAt - x.startedAt; x.phase = 'label'; x.dirty = true; } s.active = null; s.labelling = id; });
  host.rerender();
  pump();
}

// ---------- upload ----------
const parseCSV = (csv) => csv.split('\n').filter(Boolean).map((l) => {
  const [s, t, x, y, z] = l.split(',');
  return { tMs: +t, sensor: s === 'g' ? 'gyro' : 'accel', x: +x, y: +y, z: +z };
});
export function pump() {
  if (!signedIn() || !navigator.onLine) return Promise.resolve(false);
  if (pumping) return pumping;
  pumping = (async () => {
    const local = await R().listSessions().catch(() => ({ sessions: [] }));
    const pending = new Map(local.sessions.map((x) => [x.sessionId, x]));
    const state = load();
    for (const sess of Object.values(state.sessions)) {
      if (!sess.created) {
        const native = pending.get(sess.id);
        let meta = {};
        try { meta = native?.meta ? JSON.parse(native.meta) : {}; } catch { /* ignore */ }
        await api('POST', '/v1/sensor/sessions', { id: sess.id, startedAt: sess.startedAt, labels: sess.labels, position: sess.position, rideId: sess.rideId, source: sess.source,
          device: NATIVE ? meta : { userAgent: navigator.userAgent, platform: navigator.platform }, units: { gyro: 'rad/s', accel: 'm/s^2 (incl. gravity)', tMs: 'ms since start, monotonic' } });
        patch((s) => { if (s.sessions[sess.id]) s.sessions[sess.id].created = true; });
      }
      const p = pending.get(sess.id);
      const running = state.active === sess.id;
      for (const index of p?.batches || []) {
        const { csv } = await R().readBatch({ sessionId: sess.id, index });
        const samples = parseCSV(csv);
        if (samples.length) {
          const data = toB64(await encodeJSON({ sessionId: sess.id, batchIndex: index, samples }));
          await api('PUT', `/v1/sensor/sessions/${sess.id}/batches/${index}`, { sessionId: sess.id, batchIndex: index, encoding: 'gzip-json', data });
        }
        await R().ackBatch({ sessionId: sess.id, index });
        patch((s) => { if (s.sessions[sess.id]) s.sessions[sess.id].uploaded = (s.sessions[sess.id].uploaded || 0) + 1; });
      }
      const cur = load().sessions[sess.id];
      if (cur?.dirty && !running) {
        let meta = null;
        try { meta = p?.meta ? JSON.parse(p.meta) : null; } catch { /* ignore */ }
        await api('PATCH', `/v1/sensor/sessions/${sess.id}`, { endedAt: cur.endedAt, durationMs: cur.durationMs, labels: cur.labels, position: cur.position,
          notes: cur.notes ?? null, manualRevs: cur.manualRevs ?? null, ...(cur.reference !== undefined ? { reference: cur.reference } : {}), ...(meta ? { device: meta } : {}) });
        patch((s) => { if (s.sessions[sess.id]) s.sessions[sess.id].dirty = false; });
      }
      const after = load().sessions[sess.id];
      if (after && !running && after.phase === 'done' && !after.dirty && !(pending.get(sess.id)?.batches?.length)) {
        await R().deleteSession({ sessionId: sess.id }).catch(() => {});
        patch((s) => { s.sessions[sess.id].synced = true; });
      }
    }
    return true;
  })().catch((e) => { console.warn('sensorlab upload', e.message); return false; })
    .finally(() => { pumping = null; if (document.querySelector('.lab-page')) host.rerender(); });
  return pumping;
}

// ---------- UI ----------
export const handles = (kind) => kind === 'lab' || kind === 'labs';
const fmtDur = (ms) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const chip = (on, act, val, label) => `<button class="${on ? 'on' : ''}" data-act="${act}" data-v="${val}">${label}</button>`;

export async function renderView(el, kind, arg, setTitle) {
  clearInterval(tick);
  if (kind === 'labs') return renderDetail(el, arg, setTitle);
  setTitle('Cadence lab');
  const st = await R().status().catch(() => ({ running: false }));
  const state = load();
  if (st.running && !state.active) patch((s) => { s.active = st.sessionId; });
  el.innerHTML = `<div class="kd-page lab-page">${st.running ? recordingHTML(st) : (state.labelling && state.sessions[state.labelling]?.phase === 'label') ? labelHTML(state.sessions[state.labelling]) : startHTML()}${sessionsHTML()}</div>`;
  if (st.running) {
    tick = setInterval(async () => {
      if (!document.querySelector('.lab-rec')) return clearInterval(tick);
      const s = await R().status().catch(() => null);
      if (!s?.running) { clearInterval(tick); return host.rerender(); }
      const now = performance.now();
      const hz = (k) => (live ? Math.round(((s[k] - live[k]) / ((now - live.t) / 1000)) * 10) / 10 : '…');
      const box = document.querySelector('.lab-rec');
      box.querySelector('[data-f="t"]').textContent = fmtDur(s.elapsedMs);
      box.querySelector('[data-f="g"]').textContent = hz('gyro');
      box.querySelector('[data-f="a"]').textContent = hz('accel');
      box.querySelector('[data-f="n"]').textContent = (s.gyro + s.accel).toLocaleString('en-US');
      box.querySelector('[data-f="b"]').textContent = s.batches;
      live = { t: now, gyro: s.gyro, accel: s.accel };
    }, 1000);
  }
}

function startHTML() {
  return `<section class="kd-card kd-glass lab-intro">
      <b class="kd-h2" style="font-size:22px">Help RideMap learn your cadence</b>
      <p class="kd-p">Record the phone’s motion sensors while you ride with the phone in your trouser pocket. We use these recordings to build cadence (pedal RPM) detection — no extra hardware.</p>
    </section>
    <h2 class="kd-label">What will you record?</h2>
    <div class="gr-chips static lab-chips">${LABELS.map(([k, l]) => chip(ui.labels.has(k), 'lab-label', k, l)).join('')}</div>
    <h2 class="kd-label">Where is the phone?</h2>
    <div class="gr-chips static lab-chips">${POSITIONS.map(([k, l]) => chip(ui.position === k, 'lab-pos', k, l)).join('')}</div>
    <div class="gr-chips static lab-chips">${chip(ui.side === 'left', 'lab-side', 'left', 'Left leg')}${chip(ui.side === 'right', 'lab-side', 'right', 'Right leg')}</div>
    <p class="kd-hint" style="margin:0 4px">Tip: if you can, count complete pedal revolutions (e.g. every time your right foot is at the bottom) — you’ll enter the number when you stop.</p>
    <button class="kd-btn lime" data-act="lab-start">START RECORDING</button>
    ${signedIn() ? '' : '<p class="kd-hint" style="margin:0 4px">Create a profile (Friends) to upload recordings. Until then they wait safely on this phone.</p>'}`;
}
function recordingHTML(st) {
  const sess = load().sessions[st.sessionId];
  return `<section class="kd-card kd-glass lab-rec">
      <div class="lab-rec-top"><i class="lab-dot"></i><b>Recording</b><span data-f="t">${fmtDur(st.elapsedMs || 0)}</span></div>
      <div class="kd-tiles">
        <div class="kd-tile"><b data-f="g">…</b><span>Gyro Hz</span></div><div class="kd-tile"><b data-f="a">…</b><span>Accel Hz</span></div>
        <div class="kd-tile"><b data-f="n">${((st.gyro || 0) + (st.accel || 0)).toLocaleString('en-US')}</b><span>Samples</span></div><div class="kd-tile"><b data-f="b">${st.batches || 0}</b><span>Batches</span></div></div>
      <p class="kd-p">${sess ? esc(sess.labels.map((l) => LABELS.find((x) => x[0] === l)?.[1] || l).join(' · ')) : ''}<br>Phone in your pocket — the screen can be off.${NATIVE && st.foreground === false ? '<br><b style="color:#FFB340">Background recording unavailable on this phone: keep the app open.</b>' : ''}</p>
      <button class="kd-btn md lab-stop" data-act="lab-stop">STOP</button></section>`;
}
function labelHTML(sess) {
  return `<section class="kd-card kd-glass lab-label-card">
      <b class="kd-h2" style="font-size:22px">Recording saved · ${fmtDur(sess.durationMs || 0)}</b>
      <label class="kd-form-lbl">Pedal revolutions you counted <small style="opacity:.6">(optional)</small><span class="kd-field"><input id="lab-revs" type="number" inputmode="numeric" min="0" placeholder="e.g. 312"></span></label>
      <label class="kd-form-lbl">Notes <small style="opacity:.6">(optional)</small><span class="kd-field"><input id="lab-notes" maxlength="2000" placeholder="Road, bike, gear, anything unusual"></span></label>
      <label class="kd-form-lbl">Reference cadence file <small style="opacity:.6">(optional CSV from a cadence sensor)</small><span class="kd-field"><input id="lab-ref" type="file" accept=".csv,text/csv,text/plain"></span></label>
      <button class="kd-btn lime md" data-act="lab-save" data-id="${sess.id}" style="width:100%">SAVE</button></section>`;
}
function sessionsHTML() {
  const list = Object.values(load().sessions).sort((a, b) => b.startedAt - a.startedAt);
  if (!list.length) return '';
  return `<h2 class="kd-label">Recordings · ${list.length}</h2><div class="kd-list">${list.map((s) => {
    const state = s.phase === 'recording' ? 'Recording…' : s.synced ? 'Uploaded ✓' : !signedIn() ? 'Waiting for a profile' : navigator.onLine ? `Uploading… ${s.uploaded || 0} batches sent` : 'Waiting for internet';
    return `<button class="kd-row kd-glass" data-act="lab-open" data-id="${s.id}"><span class="kd-coin ${s.synced ? 'k' : 'cyan'}" style="--c:40px">${ic('power', 18)}</span>
      <div class="kd-who"><span class="name">${new Date(s.startedAt).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}${s.durationMs ? ` · ${fmtDur(s.durationMs)}` : ''}</span>
        <span class="sub">${esc(s.labels.map((l) => LABELS.find((x) => x[0] === l)?.[1] || l).join(', ') || '—')} · ${state}</span></div></button>`;
  }).join('')}</div>`;
}

async function renderDetail(el, id, setTitle) {
  setTitle('Recording');
  const local = load().sessions[id];
  el.innerHTML = '<div class="soc-loading"><i></i></div>';
  let d = null;
  try { d = await api('GET', `/v1/sensor/sessions/${id}`); } catch (e) { if (e.status !== 404) { el.innerHTML = `<div class="kd-err">Couldn’t load — ${esc(e.message)}</div>`; return; } }
  const q = d?.quality;
  const row = (k, l) => { const x = q?.[k]; return x?.samples > 1 ? `<div class="lab-q"><b>${l}</b><span>${x.meanHz} Hz avg · ${x.medianIntervalMs} ms median · p95 ${x.p95IntervalMs} ms</span>
    <span>${x.samples.toLocaleString('en-US')} samples · ${x.gaps} gaps · ~${x.estMissing} missing · longest ${x.maxIntervalMs} ms</span></div>` : `<div class="lab-q"><b>${l}</b><span>${x?.samples ? 'too few samples' : 'no data'}</span></div>`; };
  const s = d?.session || local;
  el.innerHTML = `<div class="kd-page lab-page">
    <section class="kd-card kd-glass">
      <b class="kd-h2" style="font-size:22px">${new Date(s.startedAt).toLocaleString()}</b>
      <span class="kd-p">${esc((s.labels || []).map((l) => LABELS.find((x) => x[0] === l)?.[1] || l).join(', '))} · ${esc(s.position || '')}</span>
      ${s.durationMs ? `<span class="kd-p">Duration ${fmtDur(s.durationMs)}${s.manualRevs != null ? ` · ${s.manualRevs} revolutions counted (≈ ${Math.round(s.manualRevs / (s.durationMs / 60000))} rpm avg)` : ''}</span>` : ''}
      ${s.notes ? `<span class="kd-p">“${esc(s.notes)}”</span>` : ''}
      ${s.device?.model ? `<span class="kd-hint">${esc(s.device.manufacturer || '')} ${esc(s.device.model)} · Android ${esc(s.device.android || '')} · gyro: ${esc(s.device.gyro?.name || '–')}</span>` : ''}
    </section>
    ${d ? `<h2 class="kd-label">Data quality · ${d.batches} batches${q.missingBatches.length ? ` · missing ${q.missingBatches.length}` : ''}</h2>
      <div class="kd-card kd-glass">${row('gyro', 'Gyroscope')}${row('accel', 'Accelerometer')}</div>
      <div class="gr-home-btns"><button class="kd-btn cyan sm" data-act="lab-export" data-id="${id}" data-f="csv">EXPORT CSV</button><button class="kd-btn ghost sm" data-act="lab-export" data-id="${id}" data-f="json">EXPORT JSON</button></div>`
    : `<div class="kd-empty"><p>Not on the server yet — ${signedIn() ? 'it uploads automatically when online.' : 'create a profile to upload it.'}</p></div>`}
    <button class="kd-link danger" data-act="lab-delete" data-id="${id}">Delete this recording</button></div>`;
}

function parseReference(text, name) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return null;
  const sep = lines[0].includes(';') ? ';' : lines[0].includes('\t') ? '\t' : ',';
  const cols = lines[0].split(sep).map((c) => c.trim());
  const rows = lines.slice(1, 50001).map((l) => l.split(sep).map((v) => { const n = Number(v); return v.trim() !== '' && Number.isFinite(n) ? n : v.trim(); }));
  return { fileName: name, columns: cols, rows };
}

export async function onClick(t) {
  const act = t.dataset.act;
  if (!act?.startsWith('lab-')) return false;
  const run = async (fn) => { t.classList.add('busy'); try { await fn(); } catch (e) { host.toast(`Couldn’t do that — ${e.message}`); } finally { t.classList.remove('busy'); } };
  switch (act) {
    case 'lab-home': host.openView('social:lab'); break;
    case 'lab-label': { const v = t.dataset.v; if (ui.labels.has(v)) ui.labels.delete(v); else ui.labels.add(v); t.classList.toggle('on', ui.labels.has(v)); break; }
    case 'lab-pos': ui.position = t.dataset.v; t.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === t)); break;
    case 'lab-side': ui.side = t.dataset.v; t.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === t)); break;
    case 'lab-start': if (!ui.labels.size) { host.toast('Pick at least one situation.'); break; } await run(start); break;
    case 'lab-stop': await run(stop); break;
    case 'lab-save': await run(async () => {
      const root = t.closest('.lab-label-card'), id = t.dataset.id;
      const revs = root.querySelector('#lab-revs').value, notes = root.querySelector('#lab-notes').value.trim();
      const f = root.querySelector('#lab-ref').files?.[0];
      let reference;
      if (f) { reference = parseReference(await f.text(), f.name); if (!reference) return host.toast('That reference file looks empty.'); }
      patch((s) => { const x = s.sessions[id]; x.manualRevs = revs === '' ? null : Math.max(0, Math.round(Number(revs))); x.notes = notes || null; if (reference) x.reference = reference; x.phase = 'done'; x.dirty = true; s.labelling = null; });
      host.toast('Saved — thanks! It uploads in the background.');
      host.rerender();
      pump();
    }); break;
    case 'lab-open': host.openView(`social:labs:${t.dataset.id}`); break;
    case 'lab-export': await run(async () => {
      const csv = t.dataset.f === 'csv';
      const text = csv ? await apiText(`/v1/sensor/sessions/${t.dataset.id}/export?format=csv`) : JSON.stringify(await api('GET', `/v1/sensor/sessions/${t.dataset.id}/export`));
      await host.saveFile(`ridemap-sensors-${t.dataset.id.slice(0, 8)}.${csv ? 'csv' : 'json'}`, text, csv ? 'text/csv' : 'application/json');
    }); break;
    case 'lab-delete': if (confirm('Delete this recording from the phone and the server?')) await run(async () => {
      const id = t.dataset.id;
      if (signedIn()) await api('DELETE', `/v1/sensor/sessions/${id}`).catch((e) => { if (e.status !== 404) throw e; });
      const p = await R().listSessions().catch(() => ({ sessions: [] }));
      for (const idx of p.sessions.find((x) => x.sessionId === id)?.batches || []) await R().ackBatch({ sessionId: id, index: idx });
      await R().deleteSession({ sessionId: id }).catch(() => {});
      patch((s) => { delete s.sessions[id]; if (s.labelling === id) s.labelling = null; });
      host.back();
    }); break;
    default: return false;
  }
  return true;
}
