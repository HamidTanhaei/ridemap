import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { pgliteDb, migrate } from '../src/db.js';

let clock = Date.parse('2026-12-02T08:00:00Z');
const db = await pgliteDb();
await migrate(db);
const app = buildApp({ db, secret: 'test-secret', now: () => clock });

const call = async (method, url, body, token) => {
  const r = await app.inject({ method, url, payload: body, headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body.startsWith('<') ? '{}' : r.body) : null };
};
const key = (n) => 'k'.repeat(30) + n.padStart(4, '0');
async function register(handle, name = handle) {
  const r = await call('POST', '/v1/auth/register', { displayName: name, handle, deviceKey: key(handle) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { ...r.body.user, token: r.body.token, recovery: r.body.recoveryCode };
}

const sara = await register('sara', 'Sara');
const ali = await register('ali', 'Ali');

test('accounts: handle rules, token refresh, recovery', async () => {
  assert.equal((await call('POST', '/v1/auth/register', { displayName: 'x', handle: 'Sara', deviceKey: key('x') })).status, 409);
  assert.equal((await call('POST', '/v1/auth/register', { displayName: 'x', handle: 'a!', deviceKey: key('x') })).status, 400);
  assert.equal((await call('GET', '/v1/handles/sara')).body.available, false);
  assert.equal((await call('GET', '/v1/handles/newname')).body.available, true);
  const t = await call('POST', '/v1/auth/token', { userId: sara.id, deviceKey: key('sara') });
  assert.ok(t.body.token);
  assert.equal((await call('POST', '/v1/auth/token', { userId: sara.id, deviceKey: key('nope') })).status, 401);
  assert.equal((await call('GET', '/v1/me')).status, 401);
  // recovery moves the account to a new device key and rotates the code
  const rec = await call('POST', '/v1/auth/recover', { handle: 'ali', recoveryCode: ali.recovery.toLowerCase(), deviceKey: key('ali2') });
  assert.equal(rec.status, 200);
  assert.notEqual(rec.body.recoveryCode, ali.recovery);
  assert.equal((await call('POST', '/v1/auth/token', { userId: ali.id, deviceKey: key('ali') })).status, 401);
  ali.token = rec.body.token;
});

test('follow, friends, search, block', async () => {
  assert.equal((await call('POST', `/v1/follows/${sara.id}`, {}, ali.token)).status, 200);
  let p = await call('GET', '/v1/users/sara', null, ali.token);
  assert.equal(p.body.isFollowing, true); assert.equal(p.body.followsMe, false); assert.equal(p.body.followers, 1);
  // sara gets a follow notification with a follow-back hint
  const inbox = await call('GET', '/v1/inbox', null, sara.token);
  assert.equal(inbox.body.items.at(-1).kind, 'follow'); assert.equal(inbox.body.items.at(-1).followBack, true);
  await call('POST', `/v1/follows/${ali.id}`, {}, sara.token);
  const followers = await call('GET', '/v1/me/followers', null, sara.token);
  assert.equal(followers.body.users[0].isFollowing, true); // mutual = friends
  assert.equal((await call('GET', '/v1/users?q=al', null, sara.token)).body.users[0].handle, 'ali');
  // block removes follows both ways and hides the profile
  const bob = await register('bob');
  await call('POST', `/v1/follows/${sara.id}`, {}, bob.token);
  await call('POST', `/v1/blocks/${bob.id}`, {}, sara.token);
  assert.equal((await call('GET', '/v1/users/sara', null, bob.token)).status, 404);
  assert.equal((await call('POST', `/v1/follows/${sara.id}`, {}, bob.token)).status, 404);
});

test('ride sync is idempotent and flags car-speed rides', async () => {
  const r = { id: 'r1', startAt: clock - 3600_000, endAt: clock - 600_000, distanceM: 12000, movingS: 2700 };
  await call('POST', '/v1/rides/batch', [r], sara.token);
  await call('POST', '/v1/rides/batch', [r, { id: 'car', startAt: clock - 3600_000, endAt: clock, distanceM: 60000, movingS: 3000 }], sara.token);
  const rows = (await db.query("select id, flagged from rides where user_id=$1 order by id", [sara.id])).rows;
  assert.deepEqual(rows.map((x) => [x.id, x.flagged]), [['car', true], ['r1', false]]);
});

test('badge → friend sees it → celebrate → owner sees who celebrated', async () => {
  // old trophy (before the account existed) is stored silently
  await call('POST', '/v1/trophies/batch', [{ trophyId: 'dist-10', earnedAt: clock - 30 * 86400_000 }], sara.token);
  let pend = await call('GET', '/v1/me/pending', null, ali.token);
  assert.equal(pend.body.friendBadges.length, 0);
  // new trophy is announced
  clock += 60_000;
  const add = await call('POST', '/v1/trophies/batch', [{ trophyId: 'long-50', earnedAt: clock - 1000, rideId: 'r1' }], sara.token);
  assert.equal(add.body.added, 1);
  pend = await call('GET', '/v1/me/pending', null, ali.token);
  assert.equal(pend.body.friendBadges.length, 1);
  assert.equal(pend.body.friendBadges[0].trophyId, 'long-50');
  assert.equal(pend.body.friendBadges[0].firstAvailable, true);
  assert.equal((await call('GET', '/v1/inbox', null, ali.token)).body.items.at(-1).kind, 'badge');

  // Mega rocket cheer, first within the hour, combo 1
  const c = await call('POST', '/v1/cheers', { ownerId: sara.id, trophyId: 'long-50', reaction: 'rocket', mega: true, combo: 1 }, ali.token);
  assert.equal(c.status, 200);
  assert.equal(c.body.first, true); assert.equal(c.body.mega, true);
  assert.equal(c.body.kudosGained, 5 * 2 + 10); // mega doubles the base, +10 first
  assert.equal(c.body.megasLeft, 2); assert.equal(c.body.cheerStreak, 1);
  // duplicate cheer is a no-op
  assert.equal((await call('POST', '/v1/cheers', { ownerId: sara.id, trophyId: 'long-50' }, ali.token)).body.duplicate, true);
  // it's gone from ali's pending list
  assert.equal((await call('GET', '/v1/me/pending', null, ali.token)).body.friendBadges.length, 0);

  // sara sees "Ali celebrated your long-50" with the reaction, until she marks it seen
  pend = await call('GET', '/v1/me/pending', null, sara.token);
  assert.equal(pend.body.cheersForMe.length, 1);
  const g = pend.body.cheersForMe[0];
  assert.equal(g.trophyId, 'long-50'); assert.equal(g.cheers[0].user.handle, 'ali'); assert.equal(g.cheers[0].reaction, 'rocket');
  assert.equal(g.cheers[0].mega, true); assert.equal(g.total, 1);
  const me = await call('GET', '/v1/me', null, sara.token);
  assert.equal(me.body.social.kudos, 20); // receive 10 × mega
  await call('POST', '/v1/seen', [{ kind: 'cheers', ref: 'long-50' }], sara.token);
  assert.equal((await call('GET', '/v1/me/pending', null, sara.token)).body.cheersForMe.length, 0);
  // a later cheer shows the badge again
  const carol = await register('carol');
  await call('POST', `/v1/follows/${sara.id}`, {}, carol.token);
  clock += 2 * 3600_000;
  const c2 = await call('POST', '/v1/cheers', { ownerId: sara.id, trophyId: 'long-50', reaction: 'clap', combo: 3 }, carol.token);
  assert.equal(c2.body.first, false);
  assert.equal(c2.body.kudosGained, 5 + 2 * 2); // combo ×3 → +4
  pend = await call('GET', '/v1/me/pending', null, sara.token);
  assert.equal(pend.body.cheersForMe[0].cheers.length, 1); assert.equal(pend.body.cheersForMe[0].total, 2);
});

test('limits: 3 megas a day, kudos cap, streak across days', async () => {
  const fans = [];
  for (let i = 0; i < 4; i++) fans.push(await register(`fan${i}`));
  const dan = await register('dan');
  for (const f of fans) await call('POST', `/v1/follows/${f.id}`, {}, dan.token);
  for (const f of fans) await call('POST', '/v1/trophies/batch', [{ trophyId: 'dist-50', earnedAt: clock }], f.token);
  const results = [];
  for (const f of fans) results.push((await call('POST', '/v1/cheers', { ownerId: f.id, trophyId: 'dist-50', mega: true }, dan.token)).body);
  assert.deepEqual(results.map((r) => r.mega), [true, true, true, false]);
  // next Tehran day → streak 2 and megas reset
  clock += 24 * 3600_000;
  await call('POST', '/v1/trophies/batch', [{ trophyId: 'dist-100', earnedAt: clock }], fans[0].token);
  const r = (await call('POST', '/v1/cheers', { ownerId: fans[0].id, trophyId: 'dist-100' }, dan.token)).body;
  assert.equal(r.cheerStreak, 2); assert.equal(r.megasLeft, 3);
});

test('Team Spirit trophy after 10 celebrations given, announced to followers', async () => {
  const giver = await register('giver');
  const watcher = await register('watcher');
  await call('POST', `/v1/follows/${giver.id}`, {}, watcher.token);
  let last;
  for (let i = 0; i < 10; i++) {
    const f = await register(`star${i}`);
    await call('POST', '/v1/trophies/batch', [{ trophyId: 'long-5', earnedAt: clock }], f.token);
    last = (await call('POST', '/v1/cheers', { ownerId: f.id, trophyId: 'long-5', reaction: 'party' }, giver.token)).body;
  }
  assert.deepEqual(last.newTrophies, ['cheer-10']);
  const pend = await call('GET', '/v1/me/pending', null, watcher.token);
  assert.ok(pend.body.friendBadges.some((b) => b.trophyId === 'cheer-10' && b.user.handle === 'giver'));
  const social = await call('GET', '/v1/me/social', null, giver.token);
  assert.equal(social.body.progress['cheer-50'].value, 10);
});

test('share page', async () => {
  const r = await app.inject({ method: 'GET', url: '/u/sara' });
  assert.equal(r.statusCode, 200); assert.match(r.body, /ridemap:\/\/u\/sara/);
});

test('friend lists carry km this week, streak, last badge; nudges once a day', async () => {
  const mina = await register('mina', 'Mina');
  await call('POST', `/v1/follows/${mina.id}`, undefined, sara.token);
  const day = 86400_000;
  const rides = [0, 1, 2].map((k) => ({ id: `m${k}`, startAt: clock - k * day - 3600_000, endAt: clock - k * day - 1800_000, distanceM: 10_000, movingS: 1800 }));
  assert.equal((await call('POST', '/v1/rides/batch', rides, mina.token)).status, 200);
  await call('POST', '/v1/trophies/batch', [{ trophyId: 'dist-10', earnedAt: clock - day }], mina.token);
  const f = (await call('GET', '/v1/me/following', undefined, sara.token)).body.users.find((u) => u.handle === 'mina');
  assert.equal(f.kmWeek, 30);
  assert.equal(f.streak, 3);
  assert.equal(f.lastTrophy.id, 'dist-10');
  assert.ok(f.lastRideAt);
  assert.equal((await call('POST', `/v1/nudges/${mina.id}`, undefined, sara.token)).body.nudged, true);
  assert.equal((await call('POST', `/v1/nudges/${mina.id}`, undefined, sara.token)).body.already, true);
  const inbox = (await call('GET', '/v1/inbox', undefined, mina.token)).body.items;
  assert.ok(inbox.some((i) => i.kind === 'nudge' && i.from.handle === 'sara'));
  // new reaction kinds from the redesigned picker
  assert.equal((await call('POST', '/v1/cheers', { ownerId: mina.id, trophyId: 'dist-10', reaction: 'love' }, sara.token)).status, 200);
});

test('passwords: register with one, log in on a new phone, lockout, set/change for old accounts', async () => {
  const r = await call('POST', '/v1/auth/register', { displayName: 'Pia', handle: 'pia', deviceKey: key('pia'), password: 'pedal-pedal' });
  assert.equal(r.status, 200);
  assert.equal(r.body.recoveryCode, undefined);
  assert.equal((await call('POST', '/v1/auth/register', { displayName: 'X', handle: 'shortpw', deviceKey: key('sp'), password: '123' })).status, 400);
  const bad = await call('POST', '/v1/auth/login', { handle: 'pia', password: 'nope-nope', deviceKey: key('pia2') });
  assert.equal(bad.status, 401);
  const ok = await call('POST', '/v1/auth/login', { handle: 'PIA', password: 'pedal-pedal', deviceKey: key('pia2') });
  assert.equal(ok.status, 200);
  assert.ok(ok.body.token);
  // the old phone's key no longer works, the new one does
  assert.equal((await call('POST', '/v1/auth/token', { userId: ok.body.user.id, deviceKey: key('pia') })).status, 401);
  assert.equal((await call('POST', '/v1/auth/token', { userId: ok.body.user.id, deviceKey: key('pia2') })).status, 200);
  assert.equal((await call('GET', '/v1/me', undefined, ok.body.token)).body.user.hasPassword, true);
  // lockout after 8 wrong tries, even with the right password
  for (let i = 0; i < 8; i++) await call('POST', '/v1/auth/login', { handle: 'pia', password: 'wrong-' + i, deviceKey: key('pia3') });
  assert.equal((await call('POST', '/v1/auth/login', { handle: 'pia', password: 'pedal-pedal', deviceKey: key('pia3') })).status, 429);
  clock += 16 * 60_000;
  assert.equal((await call('POST', '/v1/auth/login', { handle: 'pia', password: 'pedal-pedal', deviceKey: key('pia3') })).status, 200);
  // an old (code-only) account sets its first password without a current one, then changing needs the current one
  assert.equal((await call('POST', '/v1/auth/login', { handle: 'sara', password: 'whatever1', deviceKey: key('s9') })).body.error, 'no_password');
  assert.equal((await call('POST', '/v1/me/password', { password: 'sara-rides' }, sara.token)).status, 200);
  assert.equal((await call('POST', '/v1/me/password', { password: 'sara-rides2' }, sara.token)).status, 403);
  assert.equal((await call('POST', '/v1/me/password', { password: 'sara-rides2', current: 'sara-rides' }, sara.token)).status, 200);
  const s2 = await call('POST', '/v1/auth/login', { handle: 'sara', password: 'sara-rides2', deviceKey: key('sara') });
  assert.equal(s2.status, 200);
  sara.token = s2.body.token;
});
