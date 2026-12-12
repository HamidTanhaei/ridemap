// RideMap API (v1). buildApp({ db, secret, now }) → Fastify instance (no listen) — tests use app.inject.
import Fastify from 'fastify';
import cors from '@fastify/cors';
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import {
  REACTIONS, MEGAS_PER_DAY, FIRST_WINDOW_MS, tehranDay, prevDay, giveKudos, receiveKudos, capKudos, nextStreak,
  socialEarned, socialProgress,
} from './social.js';
import { registerBackup } from './backup.js';
import { registerGroups } from './groups.js';
import { registerSensorLab } from './sensorlab.js';
import { periodStart } from './challenges.js';

const HANDLE_RE = /^[a-z0-9_.]{3,20}$/;
const TOKEN_TTL_MS = 30 * 86400_000;

const hashSecret = (s) => { const salt = randomBytes(12).toString('hex'); return `${salt}:${scryptSync(s, salt, 32).toString('hex')}`; };
const checkSecret = (s, stored) => {
  const [salt, h] = String(stored).split(':');
  if (!salt || !h) return false;
  const a = scryptSync(s, salt, 32), b = Buffer.from(h, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
};
const recoveryCode = () => randomBytes(10).toString('base64url').toUpperCase().replace(/[^A-Z0-9]/g, 'X').slice(0, 12).replace(/(.{4})(?!$)/g, '$1-');

const PASSWORD_MIN = 6, PASSWORD_MAX = 128;
const validPassword = (pw) => typeof pw === 'string' && pw.length >= PASSWORD_MIN && pw.length <= PASSWORD_MAX;

class HttpError extends Error { constructor(status, code, message) { super(message || code); this.status = status; this.code = code; } }
const bad = (code, msg) => new HttpError(400, code, msg);

export function buildApp({ db, secret, now = () => Date.now(), logger = false, publicOrigin = '' }) {
  if (!secret) throw new Error('secret required');
  const app = Fastify({ logger, bodyLimit: 1_000_000 });
  app.register(cors, { origin: true, methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'], allowedHeaders: ['content-type', 'authorization'], maxAge: 86400 });
  const q = (sql, params) => db.query(sql, params).then((r) => r.rows);
  const one = async (sql, params) => (await q(sql, params))[0] || null;
  const ts = (ms = now()) => new Date(ms).toISOString();

  // ---------- tokens ----------
  const sign = (payload) => {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
  };
  const verify = (token) => {
    const [body, sig] = String(token || '').split('.');
    if (!body || !sig) return null;
    const want = createHmac('sha256', secret).update(body).digest('base64url');
    if (want.length !== sig.length || !timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.exp > now() ? p : null;
  };
  const tokenFor = (uid) => sign({ uid, exp: now() + TOKEN_TTL_MS });

  app.decorateRequest('uid', null);
  const auth = async (req) => {
    const p = verify((req.headers.authorization || '').replace(/^Bearer /, ''));
    if (!p) throw new HttpError(401, 'unauthorized');
    req.uid = p.uid;
  };

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.code, message: err.message });
    if (err.validation) return reply.code(400).send({ error: 'invalid', message: err.message });
    if (err.code === '23505') return reply.code(409).send({ error: 'conflict' });
    req.log.error(err);
    return reply.code(500).send({ error: 'server' });
  });

  const publicUser = (u) => u && ({ id: u.id, handle: u.handle, displayName: u.display_name, avatar: u.avatar });
  const blockedEitherWay = async (a, b) =>
    !!(await one('select 1 from blocks where (blocker_id=$1 and blocked_id=$2) or (blocker_id=$2 and blocked_id=$1)', [a, b]));

  // ---------- health + share page ----------
  app.get('/v1/health', async () => ({ ok: true, time: ts() }));
  app.get('/u/:handle', async (req, reply) => {
    const u = await one('select handle, display_name, avatar from users where handle=$1', [String(req.params.handle).toLowerCase()]);
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    const name = u ? `${esc(u.avatar)} ${esc(u.display_name)}` : 'RideMap';
    reply.type('text/html; charset=utf-8').send(`<!doctype html><meta name=viewport content="width=device-width,initial-scale=1">
<title>${u ? esc(u.display_name) + ' on RideMap' : 'RideMap'}</title>
<body style="font:16px -apple-system,Segoe UI,Roboto,sans-serif;background:#000;color:#fff;text-align:center;padding:48px 20px">
<div style="font-size:56px">${u ? esc(u.avatar) : '🚲'}</div><h1 style="margin:8px 0">${name}</h1>
<p style="color:#98989f">${u ? '@' + esc(u.handle) + ' rides with RideMap' : 'User not found'}</p>
${u ? `<a href="ridemap://u/${esc(u.handle)}" style="display:inline-block;margin:18px 0;padding:14px 30px;border-radius:999px;background:#a6ff00;color:#000;font-weight:700;text-decoration:none">Open in RideMap &amp; follow</a>` : ''}
<p><a style="color:#00e0ff" href="https://github.com/HamidTanhaei/ridemap/releases/latest/download/RideMap.apk">Get the app (Android)</a></p></body>`);
  });

  // ---------- accounts ----------
  app.get('/v1/handles/:handle', async (req) => {
    const h = String(req.params.handle).toLowerCase();
    if (!HANDLE_RE.test(h)) return { available: false, reason: 'format' };
    return { available: !(await one('select 1 from users where handle=$1', [h])) };
  });

  app.post('/v1/auth/register', {
    schema: { body: { type: 'object', required: ['displayName', 'handle', 'deviceKey'], properties: {
      displayName: { type: 'string', minLength: 1, maxLength: 40 }, handle: { type: 'string' },
      avatar: { type: 'string', maxLength: 16 }, deviceKey: { type: 'string', minLength: 32, maxLength: 200 },
      password: { type: 'string', maxLength: PASSWORD_MAX } } } },
  }, async (req) => {
    const { displayName, deviceKey, password } = req.body;
    if (password != null && !validPassword(password)) throw bad('password', `Password: at least ${PASSWORD_MIN} characters`);
    const handle = req.body.handle.toLowerCase();
    if (!HANDLE_RE.test(handle)) throw bad('handle_format', 'Handle: 3–20 letters, numbers, _ or .');
    if (await one('select 1 from users where handle=$1', [handle])) throw new HttpError(409, 'handle_taken');
    const code = recoveryCode();
    const u = await one(`insert into users (handle, display_name, avatar, device_key_hash, recovery_hash, password_hash, created_at, last_seen_at)
      values ($1,$2,$3,$4,$5,$6,$7,$7) returning *`, [handle, displayName.trim(), req.body.avatar || 'c0', hashSecret(deviceKey), hashSecret(code.replace(/-/g, '')),
      password ? hashSecret(password) : null, ts()]);
    await q('insert into user_social (user_id) values ($1)', [u.id]);
    // with a password there is no code to show; older clients without one still get the shown-once recovery code
    return { user: publicUser(u), token: tokenFor(u.id), ...(password ? { hasPassword: true } : { recoveryCode: code }) };
  });

  app.post('/v1/auth/token', async (req) => {
    const { userId, deviceKey } = req.body || {};
    const u = userId && /^[0-9a-f-]{36}$/.test(userId) ? await one('select * from users where id=$1', [userId]) : null;
    if (!u || !checkSecret(String(deviceKey || ''), u.device_key_hash)) throw new HttpError(401, 'bad_device_key');
    await q('update users set last_seen_at=$2 where id=$1', [u.id, ts()]);
    return { token: tokenFor(u.id) };
  });

  // move the account to a new phone: handle + recovery code → new device key, new recovery code
  app.post('/v1/auth/recover', async (req) => {
    const { handle, recoveryCode: code, deviceKey } = req.body || {};
    const u = await one('select * from users where handle=$1', [String(handle || '').toLowerCase()]);
    if (!u || !checkSecret(String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''), u.recovery_hash)) throw new HttpError(401, 'bad_recovery');
    if (String(deviceKey || '').length < 32) throw bad('device_key');
    const next = recoveryCode();
    await q('update users set device_key_hash=$2, recovery_hash=$3 where id=$1', [u.id, hashSecret(deviceKey), hashSecret(next.replace(/-/g, ''))]);
    return { user: publicUser(u), token: tokenFor(u.id), recoveryCode: next };
  });

  // sign in on a new phone with username + password → this phone's device key becomes the account's key
  const fails = new Map(); // handle → { n, until }: 8 wrong passwords lock the username for 15 minutes
  const LOCK_N = 8, LOCK_MS = 15 * 60_000;
  app.post('/v1/auth/login', async (req) => {
    const { handle, password, deviceKey } = req.body || {};
    const h = String(handle || '').toLowerCase();
    const f = fails.get(h);
    if (f && f.n >= LOCK_N && f.until > now()) throw new HttpError(429, 'locked', 'Too many tries. Wait 15 minutes and try again.');
    if (String(deviceKey || '').length < 32) throw bad('device_key');
    const u = await one('select * from users where handle=$1', [h]);
    if (!u || !u.password_hash || !checkSecret(String(password || ''), u.password_hash)) {
      const n = (f && f.until > now() ? f.n : 0) + 1;
      fails.set(h, { n, until: now() + LOCK_MS });
      throw new HttpError(401, u && !u.password_hash ? 'no_password' : 'bad_login', u && !u.password_hash ? 'This profile has no password yet — use your secret key.' : 'Wrong username or password.');
    }
    fails.delete(h);
    await q('update users set device_key_hash=$2, last_seen_at=$3 where id=$1', [u.id, hashSecret(deviceKey), ts()]);
    return { user: publicUser(u), token: tokenFor(u.id), hasPassword: true };
  });

  // set (first time) or change (needs the current one) the password from a signed-in phone
  app.post('/v1/me/password', { onRequest: auth }, async (req) => {
    const { password, current } = req.body || {};
    if (!validPassword(password)) throw bad('password', `Password: at least ${PASSWORD_MIN} characters`);
    const u = await one('select * from users where id=$1', [req.uid]);
    if (u.password_hash && !checkSecret(String(current || ''), u.password_hash)) throw new HttpError(403, 'bad_current', 'Current password is wrong.');
    await q('update users set password_hash=$2 where id=$1', [req.uid, hashSecret(password)]);
    return { ok: true, hasPassword: true };
  });

  const socialStats = async (uid) => {
    const s = await one('select * from user_social where user_id=$1', [uid]);
    const c = await one(`select
        (select count(*)::int from cheers where from_id=$1) given,
        (select count(*)::int from cheers where owner_id=$1) received,
        (select count(*)::int from cheers where from_id=$1 and first) firsts,
        (select coalesce(max(n),0)::int from (select count(*) n from cheers where owner_id=$1 group by trophy_id) x) max_one`, [uid]);
    return {
      kudos: s?.kudos || 0, cheerStreak: s?.cheer_streak || 0, bestStreak: s?.best_cheer_streak || 0,
      lastCheerDay: s?.last_cheer_day || null, bestCombo: s?.best_combo || 0,
      megasLeft: s?.megas_day === tehranDay(now()) ? Math.max(0, MEGAS_PER_DAY - s.megas_used) : MEGAS_PER_DAY,
      given: c.given, received: c.received, firsts: c.firsts, maxOnOneBadge: c.max_one,
    };
  };
  const counts = async (uid) => one(`select (select count(*)::int from follows where followee_id=$1) followers,
      (select count(*)::int from follows where follower_id=$1) following`, [uid]);

  app.get('/v1/me', { onRequest: auth }, async (req) => {
    const u = await one('select * from users where id=$1', [req.uid]);
    if (!u) throw new HttpError(401, 'unauthorized');
    await q('update users set last_seen_at=$2 where id=$1', [req.uid, ts()]);
    const social = await socialStats(req.uid);
    return { user: { ...publicUser(u), celebrationsPaused: u.celebrations_paused, hasPassword: !!u.password_hash }, ...(await counts(req.uid)), social, socialProgress: socialProgress(social) };
  });

  app.patch('/v1/me', { onRequest: auth }, async (req) => {
    const b = req.body || {};
    if (b.displayName != null && !(String(b.displayName).trim().length > 0 && String(b.displayName).length <= 40)) throw bad('display_name');
    if (b.avatar != null && String(b.avatar).length > 16) throw bad('avatar');
    const u = await one(`update users set display_name=coalesce($2, display_name), avatar=coalesce($3, avatar),
        celebrations_paused=coalesce($4, celebrations_paused) where id=$1 returning *`,
      [req.uid, b.displayName?.trim() ?? null, b.avatar ?? null, typeof b.celebrationsPaused === 'boolean' ? b.celebrationsPaused : null]);
    return { user: { ...publicUser(u), celebrationsPaused: u.celebrations_paused } };
  });

  // ---------- people ----------
  app.get('/v1/users', { onRequest: auth }, async (req) => {
    const s = String(req.query.q || '').toLowerCase().replace(/^@/, '').trim();
    if (s.length < 2) return { users: [] };
    const rows = await q(`select u.*, exists(select 1 from follows f where f.follower_id=$2 and f.followee_id=u.id) is_following
      from users u where (u.handle like $1 or lower(u.display_name) like $1) and u.id<>$2
        and not exists(select 1 from blocks b where (b.blocker_id=u.id and b.blocked_id=$2) or (b.blocker_id=$2 and b.blocked_id=u.id))
      order by (u.handle = $3) desc, u.handle limit 20`, [s.replace(/[%_]/g, '') + '%', req.uid, s]);
    return { users: rows.map((u) => ({ ...publicUser(u), isFollowing: u.is_following })) };
  });

  app.get('/v1/users/:handle', { onRequest: auth }, async (req) => {
    const u = await one('select * from users where handle=$1', [String(req.params.handle).toLowerCase().replace(/^@/, '')]);
    if (!u || await blockedEitherWay(u.id, req.uid)) throw new HttpError(404, 'not_found');
    const rel = await one(`select exists(select 1 from follows where follower_id=$1 and followee_id=$2) is_following,
      exists(select 1 from follows where follower_id=$2 and followee_id=$1) follows_me`, [req.uid, u.id]);
    const trophies = await q(`select t.trophy_id, t.earned_at, (select count(*)::int from cheers c where c.owner_id=t.user_id and c.trophy_id=t.trophy_id) cheers,
        exists(select 1 from cheers c where c.owner_id=t.user_id and c.trophy_id=t.trophy_id and c.from_id=$2) cheered_by_me
      from user_trophies t where t.user_id=$1 order by t.earned_at desc`, [u.id, req.uid]);
    const social = await socialStats(u.id);
    return {
      user: publicUser(u), ...(await counts(u.id)), isFollowing: rel.is_following, followsMe: rel.follows_me,
      kudos: social.kudos, cheerStreak: social.cheerStreak,
      trophies: trophies.map((t) => ({ id: t.trophy_id, earnedAt: t.earned_at, cheers: t.cheers, cheeredByMe: t.cheered_by_me })),
    };
  });

  const userParam = (req) => {
    const id = String(req.params.userId);
    if (!/^[0-9a-f-]{36}$/.test(id)) throw bad('user_id');
    return id;
  };
  app.post('/v1/follows/:userId', { onRequest: auth }, async (req) => {
    const id = userParam(req);
    if (id === req.uid) throw bad('self');
    if (!(await one('select 1 from users where id=$1', [id])) || await blockedEitherWay(id, req.uid)) throw new HttpError(404, 'not_found');
    const ins = await q('insert into follows (follower_id, followee_id, created_at) values ($1,$2,$3) on conflict do nothing returning 1', [req.uid, id, ts()]);
    if (ins.length) {
      const me = await one('select * from users where id=$1', [req.uid]);
      const back = !!(await one('select 1 from follows where follower_id=$1 and followee_id=$2', [id, req.uid]));
      await q('insert into inbox (user_id, kind, payload, created_at) values ($1,$2,$3,$4)', [id, 'follow', JSON.stringify({ from: publicUser(me), followBack: !back }), ts()]);
    }
    return { following: true };
  });
  app.delete('/v1/follows/:userId', { onRequest: auth }, async (req) => {
    await q('delete from follows where follower_id=$1 and followee_id=$2', [req.uid, userParam(req)]);
    return { following: false };
  });
  app.delete('/v1/followers/:userId', { onRequest: auth }, async (req) => {
    await q('delete from follows where follower_id=$2 and followee_id=$1', [req.uid, userParam(req)]);
    return { ok: true };
  });
  app.post('/v1/blocks/:userId', { onRequest: auth }, async (req) => {
    const id = userParam(req);
    if (id === req.uid) throw bad('self');
    await db.tx(async (t) => {
      await t('insert into blocks (blocker_id, blocked_id) values ($1,$2) on conflict do nothing', [req.uid, id]);
      await t('delete from follows where (follower_id=$1 and followee_id=$2) or (follower_id=$2 and followee_id=$1)', [req.uid, id]);
    });
    return { blocked: true };
  });
  app.delete('/v1/blocks/:userId', { onRequest: auth }, async (req) => {
    await q('delete from blocks where blocker_id=$1 and blocked_id=$2', [req.uid, userParam(req)]);
    return { blocked: false };
  });

  // per-person activity for friend lists: km this week, last ride, riding streak (days), latest badge
  const peopleStats = async (ids) => {
    const out = new Map(ids.map((id) => [id, { kmWeek: 0, lastRideAt: null, streak: 0, lastTrophy: null }]));
    if (!ids.length) return out;
    const since = new Date(now() - 60 * 86400_000).toISOString();
    const weekStart = periodStart('week', now());
    const rides = await q(`select user_id, end_at, distance_m from rides where user_id = any($1::uuid[]) and end_at > $2 and not flagged`, [ids, since]);
    const days = new Map();
    for (const r of rides) {
      const s = out.get(r.user_id), t = new Date(r.end_at).getTime();
      if (t >= weekStart) s.kmWeek += r.distance_m / 1000; // same Sat–Fri Tehran week as the group ranking
      if (!s.lastRideAt || t > new Date(s.lastRideAt).getTime()) s.lastRideAt = new Date(t).toISOString();
      if (r.distance_m >= 1000) { if (!days.has(r.user_id)) days.set(r.user_id, new Set()); days.get(r.user_id).add(tehranDay(t)); }
    }
    const today = tehranDay(now());
    for (const [id, set] of days) {
      let d = set.has(today) ? today : prevDay(today), n = 0;
      while (set.has(d)) { n++; d = prevDay(d); }
      out.get(id).streak = n;
    }
    const trophies = await q(`select distinct on (user_id) user_id, trophy_id, earned_at from user_trophies
      where user_id = any($1::uuid[]) order by user_id, earned_at desc`, [ids]);
    for (const t of trophies) out.get(t.user_id).lastTrophy = { id: t.trophy_id, at: t.earned_at };
    for (const s of out.values()) s.kmWeek = Math.round(s.kmWeek * 10) / 10;
    return out;
  };
  const listPeople = (sql) => async (req) => {
    const rows = await q(sql, [req.uid]);
    const stats = await peopleStats(rows.map((u) => u.id));
    return { users: rows.map((u) => ({ ...publicUser(u), isFollowing: u.is_following, followsMe: u.follows_me, ...stats.get(u.id) })) };
  };
  // groups, feed, leaderboards, challenges
  const groups = registerGroups(app, { q, one, auth, ts, now, HttpError, publicUser, peopleStats });
  app.decorate('closeDueChallenges', groups.closeDue);

  // "Nudge" a friend who hasn't ridden lately: one per person per Tehran day
  app.post('/v1/nudges/:userId', { onRequest: auth }, async (req) => {
    const id = userParam(req);
    if (id === req.uid) throw bad('self');
    if (await blockedEitherWay(req.uid, id)) throw bad('blocked');
    if (!(await one('select 1 from users where id=$1', [id]))) { const e = new Error('not found'); e.statusCode = 404; throw e; }
    const day = tehranDay(now());
    const dup = await one(`select 1 from inbox where user_id=$1 and kind='nudge' and payload->'from'->>'id' = $2 and payload->>'day' = $3`, [id, req.uid, day]);
    if (dup) return { nudged: false, already: true };
    const me = await one('select * from users where id=$1', [req.uid]);
    await q('insert into inbox (user_id, kind, payload, created_at) values ($1,$2,$3,$4)', [id, 'nudge', JSON.stringify({ from: publicUser(me), day }), ts()]);
    return { nudged: true };
  });
  app.get('/v1/me/following', { onRequest: auth }, listPeople(`select u.*, true is_following,
      exists(select 1 from follows b where b.follower_id=u.id and b.followee_id=$1) follows_me
    from follows f join users u on u.id=f.followee_id where f.follower_id=$1 order by u.display_name`));
  app.get('/v1/me/followers', { onRequest: auth }, listPeople(`select u.*, true follows_me,
      exists(select 1 from follows b where b.follower_id=$1 and b.followee_id=u.id) is_following
    from follows f join users u on u.id=f.follower_id where f.followee_id=$1 order by u.display_name`));

  // ---------- sync: rides + trophies ----------
  app.post('/v1/rides/batch', { onRequest: auth, schema: { body: { type: 'array', maxItems: 500, items: { type: 'object',
    required: ['id', 'startAt', 'endAt', 'distanceM', 'movingS'], properties: {
      id: { type: 'string', maxLength: 40 }, startAt: { type: 'number' }, endAt: { type: 'number' },
      distanceM: { type: 'number', minimum: 0 }, movingS: { type: 'number', minimum: 0 },
      climbM: { type: ['number', 'null'] }, newM: { type: ['number', 'null'] } } } } } }, async (req) => {
    let n = 0;
    const fresh = [];
    for (const r of req.body) {
      const avg = r.movingS > 0 ? (r.distanceM / 1000) / (r.movingS / 3600) : 0;
      const flagged = avg > 45 || r.endAt < r.startAt || r.movingS > (r.endAt - r.startAt) / 1000 + 120;
      const existed = await one('select 1 from rides where user_id=$1 and id=$2', [req.uid, r.id]);
      await q(`insert into rides (user_id,id,start_at,end_at,distance_m,moving_s,avg_kmh,climb_m,new_m,flagged,created_at)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        on conflict (user_id,id) do update set end_at=excluded.end_at, distance_m=excluded.distance_m, moving_s=excluded.moving_s,
          avg_kmh=excluded.avg_kmh, climb_m=excluded.climb_m, new_m=excluded.new_m, flagged=excluded.flagged`,
      [req.uid, r.id, ts(r.startAt), ts(r.endAt), Math.round(r.distanceM), Math.round(r.movingS), avg, r.climbM == null ? null : Math.round(r.climbM),
        r.newM == null ? null : Math.round(r.newM), flagged, ts()]);
      if (!existed) fresh.push({ ...r, flagged });
      n++;
    }
    // group feed + challenge progress (returned so the app can say "+8.2 km in Dec 20 km — 14.5 / 20")
    const challenges = await groups.afterRides(req.uid, fresh);
    return { saved: n, challenges };
  });

  // Trophies earned on the phone. Ones earned before the account existed are stored silently.
  app.post('/v1/trophies/batch', { onRequest: auth, schema: { body: { type: 'array', maxItems: 200, items: { type: 'object',
    required: ['trophyId', 'earnedAt'], properties: { trophyId: { type: 'string', maxLength: 40 }, earnedAt: { type: 'number' },
      rideId: { type: ['string', 'null'], maxLength: 40 } } } } } }, async (req) => {
    const u = await one('select * from users where id=$1', [req.uid]);
    const created = new Date(u.created_at).getTime();
    const fresh = [];
    for (const t of req.body) {
      if (t.trophyId.startsWith('cheer-') || t.trophyId.startsWith('crowd-')) continue; // server-owned
      const announce = t.earnedAt >= created - 5 * 60_000;
      const ins = await q(`insert into user_trophies (user_id, trophy_id, earned_at, ride_id, announce, synced_at)
        values ($1,$2,$3,$4,$5,$6) on conflict do nothing returning trophy_id`, [req.uid, t.trophyId, ts(t.earnedAt), t.rideId || null, announce, ts()]);
      if (ins.length && announce) fresh.push(t.trophyId);
    }
    if (fresh.length) await notifyBadges(req.uid, fresh);
    return { added: fresh.length };
  });

  // one inbox item per follower per batch: "Sara earned Half Century" / "Sara earned 3 awards"
  async function notifyBadges(uid, trophyIds) {
    const me = await one('select * from users where id=$1', [uid]);
    const fans = await q(`select distinct f.follower_id id from follows f where f.followee_id=$1
      union select distinct m2.user_id from group_members m1 join group_members m2 on m2.group_id=m1.group_id
        where m1.user_id=$1 and m2.user_id<>$1`, [uid]);
    for (const f of fans)
      await q('insert into inbox (user_id, kind, payload, created_at) values ($1,$2,$3,$4)',
        [f.id, 'badge', JSON.stringify({ from: publicUser(me), trophyIds }), ts()]);
    // and in each group's feed
    for (const g of await q('select group_id from group_members where user_id=$1', [uid]))
      await q('insert into group_events (group_id, user_id, kind, payload, created_at) values ($1,$2,$3,$4,$5)', [g.group_id, uid, 'badge', JSON.stringify({ trophyIds }), ts()]);
  }

  // ---------- what to show when the app opens ----------
  app.get('/v1/me/pending', { onRequest: auth }, async (req) => {
    const me = await one('select * from users where id=$1', [req.uid]);
    // celebrations received since last seen, grouped per badge
    const cheerRows = await q(`select c.*, u.handle, u.display_name, u.avatar, s.seen_at
      from cheers c join users u on u.id=c.from_id
      left join seen s on s.user_id=c.owner_id and s.kind='cheers' and s.ref=c.trophy_id
      where c.owner_id=$1 and (s.seen_at is null or c.created_at > s.seen_at)
      order by c.created_at`, [req.uid]);
    const byTrophy = new Map();
    for (const c of cheerRows) {
      if (!byTrophy.has(c.trophy_id)) byTrophy.set(c.trophy_id, []);
      byTrophy.get(c.trophy_id).push({ user: publicUser({ id: c.from_id, handle: c.handle, display_name: c.display_name, avatar: c.avatar }),
        reaction: c.reaction, mega: c.mega, first: c.first, at: c.created_at });
    }
    const cheersForMe = [];
    for (const [trophyId, list] of byTrophy) {
      const total = (await one('select count(*)::int n from cheers where owner_id=$1 and trophy_id=$2', [req.uid, trophyId])).n;
      const followBack = await q(`select from_id from cheers c where owner_id=$1 and trophy_id=$2
        and not exists(select 1 from follows f where f.follower_id=$1 and f.followee_id=c.from_id)`, [req.uid, trophyId]);
      cheersForMe.push({ trophyId, cheers: list, total, notFollowedBack: followBack.map((r) => r.from_id) });
    }
    // friends' new badges (people I follow + group mates), last 14 days, not seen / not cheered yet
    const friendBadges = me.celebrations_paused ? [] : (await q(`select t.user_id, t.trophy_id, t.earned_at, t.synced_at, u.handle, u.display_name, u.avatar,
        (select count(*)::int from cheers c where c.owner_id=t.user_id and c.trophy_id=t.trophy_id) cheers
      from user_trophies t join users u on u.id=t.user_id
      where t.announce and t.synced_at > $2::timestamptz - interval '14 days'
        and (exists(select 1 from follows f where f.follower_id=$1 and f.followee_id=t.user_id and f.created_at <= t.synced_at)
          or exists(select 1 from group_members a join group_members b on a.group_id=b.group_id
                    where a.user_id=$1 and b.user_id=t.user_id and greatest(a.joined_at,b.joined_at) <= t.synced_at))
        and not exists(select 1 from seen s where s.user_id=$1 and s.kind='badge' and s.ref = t.user_id::text || ':' || t.trophy_id)
        and not exists(select 1 from cheers c where c.owner_id=t.user_id and c.trophy_id=t.trophy_id and c.from_id=$1)
        and not exists(select 1 from blocks b where (b.blocker_id=$1 and b.blocked_id=t.user_id) or (b.blocker_id=t.user_id and b.blocked_id=$1))
      order by t.synced_at desc limit 12`, [req.uid, ts()])).map((t) => ({
      user: publicUser({ id: t.user_id, handle: t.handle, display_name: t.display_name, avatar: t.avatar }),
      trophyId: t.trophy_id, earnedAt: t.earned_at, cheers: t.cheers,
      firstAvailable: t.cheers === 0 && now() - new Date(t.synced_at).getTime() <= FIRST_WINDOW_MS,
    }));
    const social = await socialStats(req.uid);
    return { cheersForMe, friendBadges, social: { kudos: social.kudos, megasLeft: social.megasLeft, cheerStreak: social.cheerStreak } };
  });

  app.post('/v1/seen', { onRequest: auth, schema: { body: { type: 'array', maxItems: 100, items: { type: 'object',
    required: ['kind', 'ref'], properties: { kind: { enum: ['badge', 'cheers'] }, ref: { type: 'string', maxLength: 100 } } } } } }, async (req) => {
    for (const s of req.body)
      await q(`insert into seen (user_id, kind, ref, seen_at) values ($1,$2,$3,$4)
        on conflict (user_id, kind, ref) do update set seen_at=excluded.seen_at`, [req.uid, s.kind, s.ref, ts()]);
    return { ok: true };
  });

  // ---------- celebrate a friend's badge ----------
  app.post('/v1/cheers', { onRequest: auth, schema: { body: { type: 'object', required: ['ownerId', 'trophyId'], properties: {
    ownerId: { type: 'string' }, trophyId: { type: 'string', maxLength: 40 }, reaction: { enum: REACTIONS },
    mega: { type: 'boolean' }, combo: { type: 'integer', minimum: 1, maximum: 50 } } } } }, async (req) => {
    const { ownerId, trophyId } = req.body;
    const reaction = req.body.reaction || 'party', combo = req.body.combo || 1;
    if (ownerId === req.uid) throw bad('self');
    if (!/^[0-9a-f-]{36}$/.test(ownerId)) throw bad('owner_id');
    const t = await one('select * from user_trophies where user_id=$1 and trophy_id=$2', [ownerId, trophyId]);
    if (!t || await blockedEitherWay(ownerId, req.uid)) throw new HttpError(404, 'not_found');
    const day = tehranDay(now());

    const result = await db.tx(async (tq) => {
      const one_ = async (sql, p) => (await tq(sql, p)).rows[0] || null;
      const existing = await one_('select * from cheers where owner_id=$1 and trophy_id=$2 and from_id=$3', [ownerId, trophyId, req.uid]);
      if (existing) return { duplicate: true };
      const prior = await one_('select count(*)::int n from cheers where owner_id=$1 and trophy_id=$2', [ownerId, trophyId]);
      const first = prior.n === 0 && now() - new Date(t.synced_at).getTime() <= FIRST_WINDOW_MS;
      const soc = await one_('select * from user_social where user_id=$1 for update', [req.uid]);
      const megaDay = soc.megas_day;
      const megasUsed = megaDay === day ? soc.megas_used : 0;
      const mega = !!req.body.mega && megasUsed < MEGAS_PER_DAY;
      await tq(`insert into cheers (owner_id, trophy_id, from_id, reaction, mega, first, combo, created_at)
        values ($1,$2,$3,$4,$5,$6,$7,$8)`, [ownerId, trophyId, req.uid, reaction, mega, first, combo, ts()]);

      // kudos, capped per day
      const award = async (uid, amount, reason) => {
        const got = await one_('select coalesce(sum(amount),0)::int s from kudos_ledger where user_id=$1 and day=$2', [uid, day]);
        const a = capKudos(amount, got.s);
        if (a > 0) {
          await tq('insert into kudos_ledger (user_id, amount, reason, ref, day) values ($1,$2,$3,$4,$5)', [uid, a, reason, `${ownerId}:${trophyId}`, day]);
          await tq('update user_social set kudos = kudos + $2 where user_id=$1', [uid, a]);
        }
        return a;
      };
      const gained = await award(req.uid, giveKudos({ mega, first, combo }), 'cheer_given');
      const ownerGained = await award(ownerId, receiveKudos({ mega }), 'cheer_received');

      // cheer streak, megas, best combo
      const prevDayStr = soc.last_cheer_day;
      const { streak } = nextStreak({ last_cheer_day: prevDayStr, cheer_streak: soc.cheer_streak }, day);
      await tq(`update user_social set cheer_streak=$2, best_cheer_streak=greatest(best_cheer_streak,$2), last_cheer_day=$3,
        megas_day=$3, megas_used=$4, best_combo=greatest(best_combo,$5) where user_id=$1`,
      [req.uid, streak, day, megasUsed + (mega ? 1 : 0), combo]);
      return { first, mega, gained, ownerGained, streak };
    });
    if (result.duplicate) return { duplicate: true };

    // Team Spirit trophies for both sides
    const newTrophies = await grantSocial(req.uid);
    await grantSocial(ownerId);
    const me = await one('select * from users where id=$1', [req.uid]);
    await q('insert into inbox (user_id, kind, payload, created_at) values ($1,$2,$3,$4)', [ownerId, 'cheer',
      JSON.stringify({ from: publicUser(me), trophyId, reaction, mega: result.mega }), ts()]);
    const social = await socialStats(req.uid);
    return { first: result.first, mega: result.mega, combo, kudosGained: result.gained, kudos: social.kudos,
      cheerStreak: result.streak, megasLeft: social.megasLeft, newTrophies };
  });

  async function grantSocial(uid) {
    const stats = await socialStats(uid);
    const earned = socialEarned(stats);
    const fresh = [];
    for (const id of earned) {
      const ins = await q(`insert into user_trophies (user_id, trophy_id, earned_at, announce, synced_at) values ($1,$2,$3,true,$3)
        on conflict do nothing returning trophy_id`, [uid, id, ts()]);
      if (ins.length) fresh.push(id);
    }
    if (fresh.length) {
      await q('insert into inbox (user_id, kind, payload, created_at) values ($1,$2,$3,$4)', [uid, 'trophy', JSON.stringify({ trophyIds: fresh }), ts()]);
      await notifyBadges(uid, fresh);
    }
    return fresh;
  }

  app.get('/v1/trophies/:ownerId/:trophyId/cheers', { onRequest: auth }, async (req) => {
    const rows = await q(`select c.*, u.handle, u.display_name, u.avatar from cheers c join users u on u.id=c.from_id
      where c.owner_id=$1 and c.trophy_id=$2 order by c.created_at`, [req.params.ownerId, req.params.trophyId]);
    return { cheers: rows.map((c) => ({ user: publicUser({ id: c.from_id, handle: c.handle, display_name: c.display_name, avatar: c.avatar }),
      reaction: c.reaction, mega: c.mega, first: c.first, at: c.created_at })) };
  });

  app.get('/v1/me/social', { onRequest: auth }, async (req) => {
    const social = await socialStats(req.uid);
    const trophies = await q("select trophy_id, earned_at from user_trophies where user_id=$1 and (trophy_id like 'cheer-%' or trophy_id like 'crowd-%' or trophy_id in ('lightning-25','hype-10','goodfriend-7','rally-5'))", [req.uid]);
    return { social, progress: socialProgress(social), trophies: trophies.map((t) => ({ id: t.trophy_id, earnedAt: new Date(t.earned_at).getTime() })) };
  });

  // ---------- inbox (notifications, polled by the app) ----------
  app.get('/v1/inbox', { onRequest: auth }, async (req) => {
    const after = Number(req.query.after || 0);
    const rows = await q('select id, kind, payload, created_at, read_at from inbox where user_id=$1 and id>$2 order by id limit 100', [req.uid, after]);
    return { items: rows.map((r) => ({ id: Number(r.id), kind: r.kind, ...r.payload, at: r.created_at, read: !!r.read_at })) };
  });
  app.post('/v1/inbox/read', { onRequest: auth }, async (req) => {
    await q('update inbox set read_at=$3 where user_id=$1 and id<=$2 and read_at is null', [req.uid, Number(req.body?.upTo || 0), ts()]);
    return { ok: true };
  });

  // ---------- route backup (server-save-routes) ----------
  registerBackup(app, { q, one, auth, ts, now, HttpError });
  // cadence lab: raw sensor sessions
  registerSensorLab(app, { q, one, auth, ts, HttpError });

  return app;
}
