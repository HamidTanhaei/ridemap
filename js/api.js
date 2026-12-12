// RideMap online API client: device account, tokens, offline outbox for rides + trophies.
// Everything here is optional — the app works fully offline without an account.
const ACCOUNT_KEY = 'ridemap-account';
const OUTBOX_KEY = 'ridemap-outbox';
export const API_BASE = localStorage.getItem('ridemap-api') || 'https://ridemap.kharejikala.com';
export const SHARE_BASE = API_BASE;

export const account = () => { try { return JSON.parse(localStorage.getItem(ACCOUNT_KEY)); } catch { return null; } };
const saveAccount = (a) => localStorage.setItem(ACCOUNT_KEY, JSON.stringify(a));
export const signedIn = () => !!account()?.userId;

class ApiError extends Error { constructor(status, body) { super(body?.message || body?.error || `HTTP ${status}`); this.status = status; this.code = body?.error; } }

async function raw(method, path, body, token) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(API_BASE + path, {
      method, signal: ctl.signal,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = r.status === 204 ? null : await r.json().catch(() => null);
    if (!r.ok) throw new ApiError(r.status, data);
    return data;
  } finally { clearTimeout(timer); }
}

async function token(force = false) {
  const a = account();
  if (!a) throw new ApiError(401, { error: 'no_account' });
  if (!force && a.token && a.tokenAt && Date.now() - a.tokenAt < 20 * 86400_000) return a.token;
  const { token: t } = await raw('POST', '/v1/auth/token', { userId: a.userId, deviceKey: a.deviceKey });
  saveAccount({ ...account(), token: t, tokenAt: Date.now() });
  return t;
}

// text responses (CSV export)
export async function apiText(path) {
  const go = async (t) => {
    const r = await fetch(API_BASE + path, { headers: { authorization: `Bearer ${t}` } });
    if (!r.ok) throw new ApiError(r.status, await r.json().catch(() => null));
    return r.text();
  };
  try { return await go(await token()); } catch (e) { if (e.status !== 401) throw e; return go(await token(true)); }
}

export async function api(method, path, body) {
  try { return await raw(method, path, body, await token()); } catch (e) {
    if (e.status !== 401) throw e;
    return raw(method, path, body, await token(true));
  }
}

const newDeviceKey = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');

export async function register({ displayName, handle, avatar, password }) {
  const deviceKey = newDeviceKey();
  const r = await raw('POST', '/v1/auth/register', { displayName, handle, avatar, deviceKey, password });
  saveAccount({ userId: r.user.id, deviceKey, token: r.token, tokenAt: Date.now(), ...r.user });
  return r; // includes recoveryCode (shown once)
}

export async function recover({ handle, recoveryCode }) {
  const deviceKey = newDeviceKey();
  const r = await raw('POST', '/v1/auth/recover', { handle, recoveryCode, deviceKey });
  saveAccount({ userId: r.user.id, deviceKey, token: r.token, tokenAt: Date.now(), ...r.user });
  return r;
}

// sign in on a new phone with username + password
export async function login({ handle, password }) {
  const deviceKey = newDeviceKey();
  const r = await raw('POST', '/v1/auth/login', { handle, password, deviceKey });
  saveAccount({ userId: r.user.id, deviceKey, token: r.token, tokenAt: Date.now(), ...r.user });
  return r;
}

export const handleAvailable = (h) => raw('GET', `/v1/handles/${encodeURIComponent(h)}`);
export function updateLocalProfile(user) { saveAccount({ ...account(), ...user }); }
export function signOutLocal() { localStorage.removeItem(ACCOUNT_KEY); localStorage.removeItem(OUTBOX_KEY); localStorage.removeItem('ridemap-backup'); }

// ---------- outbox: ride summaries + trophies wait here until the server has them ----------
const outbox = () => { try { return JSON.parse(localStorage.getItem(OUTBOX_KEY)) || { rides: {}, trophies: {} }; } catch { return { rides: {}, trophies: {} }; } };
const saveOutbox = (o) => localStorage.setItem(OUTBOX_KEY, JSON.stringify(o));

export function rideSummary(r) {
  return { id: r.id, startAt: r.start, endAt: r.end, distanceM: Math.round(r.distance || 0), movingS: Math.round((r.duration || 0) / 1000),
    climbM: r.climb ?? null, newM: r.newKm != null ? Math.round(r.newKm * 1000) : null };
}
export function queueRides(list) { const o = outbox(); for (const r of list) if (r.end) o.rides[r.id] = rideSummary(r); saveOutbox(o); }
export function queueTrophies(earned) {
  const o = outbox();
  const sent = new Set(JSON.parse(localStorage.getItem('ridemap-trophies-sent') || '[]'));
  for (const e of earned) if (!sent.has(e.id) && !e.id.match(/^(cheer|crowd|lightning|hype|goodfriend|rally)-/)) o.trophies[e.id] = { trophyId: e.id, earnedAt: e.at, rideId: e.rideId || null };
  saveOutbox(o);
}

let flushing = null;
let challengeHook = null;
export const setChallengeHook = (fn) => { challengeHook = fn; };
export function flush() {
  if (!signedIn() || !navigator.onLine) return Promise.resolve(false);
  if (flushing) return flushing;
  flushing = (async () => {
    const o = outbox();
    const rides = Object.values(o.rides), trophies = Object.values(o.trophies);
    for (let i = 0; i < rides.length; i += 200) {
      const part = rides.slice(i, i + 200);
      const res = await api('POST', '/v1/rides/batch', part);
      if (res?.challenges?.length) challengeHook?.(res.challenges);
      const cur = outbox(); for (const r of part) delete cur.rides[r.id]; saveOutbox(cur);
    }
    if (trophies.length) {
      await api('POST', '/v1/trophies/batch', trophies);
      const cur = outbox(); for (const t of trophies) delete cur.trophies[t.trophyId]; saveOutbox(cur);
      const sent = new Set(JSON.parse(localStorage.getItem('ridemap-trophies-sent') || '[]'));
      for (const t of trophies) sent.add(t.trophyId);
      localStorage.setItem('ridemap-trophies-sent', JSON.stringify([...sent]));
    }
    return true;
  })().catch((e) => { console.warn('sync', e.message); return false; }).finally(() => { flushing = null; });
  return flushing;
}
