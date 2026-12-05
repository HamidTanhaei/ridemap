// server-save-routes (client): backs every ride up to RideMap's server and restores it on a new phone.
// Opt-in per rider ("Back up my rides" / "Keep on this phone only"), switchable any time.
// Rides are compared by a version fingerprint, so any change (trim, re-match, climb) re-uploads that ride only.
import { api, signedIn } from './api.js';
import { encodeTrack, decodeTrack, encodeJSON, decodeJSON, toB64, fromB64, rideVersion } from './track-codec.js';

const KEY = 'ridemap-backup';
const HEAVY = new Set(['points', 'pieces', 'parallel']);
let host = null;
let server = null;        // last GET /v1/backup
let syncing = null;
let progress = null;      // { kind: 'up'|'down', done, total }
let menuOpen = false;
const deletedNow = new Set(); // deleted on this phone this session: never re-upload, even from a stale list

const load = () => { try { return { mode: null, backed: {}, del: [], cursor: null, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return { mode: null, backed: {}, del: [], cursor: null }; } };
const save = (s) => localStorage.setItem(KEY, JSON.stringify(s));
const patch = (fn) => { const s = load(); fn(s); save(s); return s; };
export const backupMode = () => load().mode;

export function initBackup(h) {
  host = h;
  addEventListener('online', () => sync());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
  setInterval(() => { if (document.visibilityState === 'visible') sync(); }, 10 * 60_000);
  if (signedIn()) setTimeout(() => afterSignIn({ quiet: true }), 5000);
}

// called on app start (quiet) and right after creating a profile / signing in
export async function afterSignIn({ quiet = false } = {}) {
  if (!signedIn()) return;
  try { await refreshStatus(); } catch (e) { console.warn('backup status', e.message); return; }
  const s = load();
  if (s.mode === 'on') { await restore({ quiet }); return sync(); }
  if (s.mode === null) ask();
}

async function refreshStatus() {
  server = await api('GET', '/v1/backup');
  // new phone: the rider already chose on the old one
  if (load().mode === null && server.enabled !== null) patch((s) => { s.mode = server.enabled ? 'on' : 'off'; });
  host?.rerender?.();
  return server;
}

export async function enable() {
  await api('POST', '/v1/backup/consent', { enabled: true });
  patch((s) => { s.mode = 'on'; });
  await refreshStatus();
  await restore({ quiet: false });
  await sync({ loud: true });
}
export async function disable(deleteExisting) {
  const r = await api('POST', '/v1/backup/consent', { enabled: false, deleteExisting: !!deleteExisting });
  patch((s) => { s.mode = 'off'; if (deleteExisting) { s.backed = {}; s.cursor = null; s.del = []; } });
  await refreshStatus().catch(() => {});
  return r;
}

// local deletes: remember them so the server copy goes too (only rides that were backed up)
export function onRideDeleted(id) {
  deletedNow.add(id);
  patch((s) => { if (s.backed[id]) { s.del.push(id); delete s.backed[id]; } });
  sync();
}
export function onAllDeleted(alsoServer) {
  for (const r of host.rides()) deletedNow.add(r.id);
  patch((s) => { if (alsoServer) s.del.push(...Object.keys(s.backed)); s.backed = {}; });
  sync();
}

// ---------- upload ----------
export function sync({ loud = false } = {}) {
  if (!signedIn() || load().mode !== 'on' || !navigator.onLine) return Promise.resolve(false);
  if (syncing) return syncing;
  syncing = (async () => {
    for (const id of [...load().del]) {
      await api('DELETE', `/v1/backup/rides/${encodeURIComponent(id)}`);
      patch((s) => { s.del = s.del.filter((x) => x !== id); });
    }
    const backed = load().backed;
    const todo = host.rides().filter((r) => !deletedNow.has(r.id) && r.end && r.points?.length > 1 && backed[r.id] !== rideVersion(r));
    if (!todo.length) return true;
    progress = { kind: 'up', done: 0, total: todo.length };
    for (const r of todo) {
      try { await upload(r); } catch (e) {
        if (e.code === 'backup_off') { patch((s) => { s.mode = 'off'; }); break; }
        if (e.status === 429) break;
        throw e;
      }
      progress.done++;
      if (loud || todo.length > 3) host.toast(`Backing up rides ${progress.done}/${progress.total}…`, 0);
    }
    if (loud || todo.length > 3) host.toast(`All ${host.rides().length} rides are backed up ✓`, 3000);
    patch((s) => { s.lastAt = Date.now(); });
    return true;
  })().catch((e) => { console.warn('backup sync', e.message); return false; })
    .finally(() => { syncing = null; progress = null; refreshStatus().catch(() => {}); });
  return syncing;
}

async function upload(r) {
  const version = rideVersion(r);
  const meta = Object.fromEntries(Object.entries(r).filter(([k]) => !HEAVY.has(k)));
  const keys = [...Object.keys(r.pieces || {}), ...Object.keys(r.parallel || {})];
  const segs = keys.map((k) => host.segments().get(k)).filter(Boolean);
  const body = {
    version, codec: 't1', meta, points: r.points.length,
    track: toB64(await encodeTrack(r.points)),
    extra: toB64(await encodeJSON({ pieces: r.pieces || {}, parallel: r.parallel || {}, segs })),
  };
  // the proxy accepts ≤ 2 MB: a huge ride ships without street geometry (re-matched after a restore)
  if (body.track.length + body.extra.length > 1_500_000) body.extra = toB64(await encodeJSON({ pieces: {}, parallel: {}, segs: [] }));
  await api('PUT', `/v1/backup/rides/${encodeURIComponent(r.id)}`, body);
  patch((s) => { s.backed[r.id] = version; });
}

// ---------- restore (new phone, or changes made on the other phone) ----------
async function restore({ quiet }) {
  const local = new Map(host.rides().map((r) => [r.id, r]));
  const s0 = load();
  let cursor = s0.cursor, fetchList = [], drop = [];
  for (;;) {
    const qs = cursor ? `?after=${encodeURIComponent(cursor.after)}&afterId=${encodeURIComponent(cursor.afterId)}` : '';
    const page = await api('GET', `/v1/backup/rides${qs}`);
    for (const it of page.items) {
      const mine = local.get(it.id);
      if (it.deleted) { if (mine && s0.backed[it.id]) drop.push(it.id); continue; }
      if (!mine) fetchList.push(it);
      // changed elsewhere and untouched here since our last upload → take the server copy
      else if (it.version !== rideVersion(mine) && s0.backed[it.id] === rideVersion(mine)) fetchList.push(it);
    }
    const last = page.items.at(-1);
    if (last) cursor = { after: new Date(last.updatedAt).toISOString(), afterId: last.id };
    if (!page.next) break;
  }
  if (!fetchList.length && !drop.length) { patch((s) => { s.cursor = cursor; }); return 0; }
  progress = { kind: 'down', done: 0, total: fetchList.length };
  const toast = (t, ms) => { if (!quiet || fetchList.length > 2) host.toast(t, ms); };
  for (const id of drop) { await host.db.del('rides', id); patch((s) => { delete s.backed[id]; }); }
  const queue = [...fetchList];
  const worker = async () => {
    for (let it = queue.shift(); it; it = queue.shift()) {
      const got = await api('GET', `/v1/backup/rides/${encodeURIComponent(it.id)}`);
      const points = await decodeTrack(fromB64(got.track));
      const extra = got.extra ? await decodeJSON(fromB64(got.extra)) : {};
      const ride = { ...got.meta, id: got.id, points, pieces: extra.pieces || {}, parallel: extra.parallel || {} };
      if (ride.matched && !Object.keys(ride.pieces).length) ride.matched = false;
      if (extra.segs?.length) await host.db.putMany('segments', extra.segs);
      await host.db.put('rides', ride);
      patch((s) => { s.backed[ride.id] = got.version; });
      progress.done++;
      toast(`Restoring your rides ${progress.done}/${progress.total}…`, 0);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  patch((s) => { s.cursor = cursor; });
  progress = null;
  await host.afterRestore(fetchList.length);
  toast(fetchList.length ? `Restored ${fetchList.length} ride${fetchList.length > 1 ? 's' : ''} from your backup ✓` : 'Backup synced ✓', 4000);
  return fetchList.length;
}

// ---------- UI: consent prompt + Activity card ----------
function ask() {
  if (document.querySelector('.bk-modal') || host.busy?.()) { setTimeout(ask, 20_000); return; }
  const n = host.rides().length;
  const m = document.createElement('div');
  m.className = 'soc-modal bk-modal';
  m.innerHTML = `<section class="kd-pop kd-glass bk-pop">
    <div class="kd-ribbon pink">KEEP YOUR RIDES SAFE</div>
    <div class="bk-icon">${CLOUD(56)}</div>
    <b class="kd-h2">Back up your rides?</b>
    <p class="kd-p">Right now your ${n ? `${n} ride${n > 1 ? 's' : ''} and` : ''} ridden-streets map live only on this phone — lose the phone or reinstall, and they’re gone.
      Back them up to RideMap and they come back when you sign in on any phone.</p>
    <p class="kd-hint">Only you can see your routes. You can switch this off and delete the copies any time.</p>
    <button class="kd-btn lime" data-bk="yes" style="width:100%">BACK UP MY RIDES</button>
    <button class="kd-link" data-bk="no">Keep them on this phone only</button></section>`;
  document.body.appendChild(m);
  const close = () => { m.classList.add('out'); setTimeout(() => m.remove(), 250); };
  m.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-bk]');
    if (!b) return;
    b.classList.add('busy');
    try {
      if (b.dataset.bk === 'yes') { close(); await enable(); }
      else { await disable(false); close(); host.toast('OK — your rides stay on this phone. Turn backup on any time in Activity.', 5000); }
    } catch (err) { b.classList.remove('busy'); host.toast(`Couldn’t reach RideMap — ${err.message}`); }
  });
}

const CLOUD = (s) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 18.5h10.5a4 4 0 0 0 .6-7.96A6 6 0 0 0 6.6 9.3 4.6 4.6 0 0 0 7 18.5z"/><path d="m9.5 13.5 2 2 3.5-4"/></svg>`;
const fmtBytes = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
const ago = (t) => { const m = Math.round((Date.now() - new Date(t)) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };

export function homeCardHTML() {
  try { return cardHTML(); } catch (e) { console.warn('backup card', e); return ''; }
}
function cardHTML() {
  if (!signedIn()) {
    return `<div class="bk-card warn"><span class="bk-ic">${CLOUD(26)}</span><div><b>Your rides live only on this phone</b>
      <span>Create a free profile to back them up — they come back on any phone.</span></div>
      <button class="bk-btn" data-act="soc-setup">Back up</button></div>`;
  }
  const s = load();
  if (s.mode !== 'on') {
    return `<div class="bk-card warn"><span class="bk-ic">${CLOUD(26)}</span><div><b>Ride backup is off</b>
      <span>Your rides live only on this phone.</span></div><button class="bk-btn" data-act="bk-on">Turn on</button></div>`;
  }
  const local = (host?.rides?.() || []).filter((r) => r.end && r.points?.length > 1);
  const pending = local.filter((r) => s.backed[r.id] !== rideVersion(r)).length;
  const line = progress ? `${progress.kind === 'up' ? 'Backing up' : 'Restoring'} ${progress.done}/${progress.total}…`
    : pending ? `${pending} ride${pending > 1 ? 's' : ''} waiting to upload${navigator.onLine ? '' : ' (offline)'}`
      : `All ${local.length} rides backed up${server?.lastAt ? ` · ${ago(server.lastAt)}` : ''}${server?.bytes ? ` · ${fmtBytes(server.bytes)}` : ''}`;
  return `<div class="bk-card ${pending ? '' : 'ok'}"><span class="bk-ic">${CLOUD(26)}</span><div><b>Ride backup is on</b><span>${line}</span></div>
    <button class="bk-btn ghost" data-act="bk-menu">${menuOpen ? 'Done' : 'Manage'}</button>
    ${menuOpen ? `<div class="bk-menu"><button data-act="bk-now">Back up now</button><button data-act="bk-off">Turn off (keep copies)</button>
      <button class="danger" data-act="bk-wipe">Turn off &amp; delete my routes from the server</button></div>` : ''}</div>`;
}

export async function onBackupClick(t) {
  const act = t.dataset.act;
  if (!act?.startsWith('bk-')) return false;
  const run = async (fn) => { t.classList.add('busy'); try { await fn(); } catch (e) { host.toast(`Couldn’t do that — ${e.message}`); } finally { t.classList.remove('busy'); host.rerender(); } };
  if (act === 'bk-on') await run(() => enable());
  else if (act === 'bk-menu') { menuOpen = !menuOpen; host.rerender(); }
  else if (act === 'bk-now') await run(() => sync({ loud: true }));
  else if (act === 'bk-off') { menuOpen = false; await run(async () => { await disable(false); host.toast('Backup is off. Your existing copies are kept.'); }); }
  else if (act === 'bk-wipe') {
    if (!confirm('Delete every backed-up route from RideMap’s server? The rides on this phone stay.')) return true;
    menuOpen = false;
    await run(async () => { const r = await disable(true); host.toast(`Backup is off · ${r.deleted} routes deleted from the server.`, 5000); });
  }
  return true;
}
