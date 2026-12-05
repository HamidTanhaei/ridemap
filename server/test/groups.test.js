import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { pgliteDb, migrate } from '../src/db.js';
import { evaluate, rank, ruleFromPreset, evaluateTeam, periodStart } from '../src/challenges.js';

// ---------- engine (pure) ----------
const H = 3600_000, D = 86400_000;
const T0 = Date.parse('2026-12-06T04:30:00Z'); // Sat 08:00 Tehran
const ride = (id, dayOff, hourTehran, km, extra = {}) => {
  const start = T0 - 8 * H + dayOff * D + hourTehran * H;
  return { id, start, end: start + H, distance_m: km * 1000, moving_s: km * 180, climb_m: 0, new_m: 0, avg_kmh: 20, flagged: false, ...extra };
};
const W = { startsAt: T0 - 8 * H, endsAt: T0 + 7 * D, joinedAt: T0 - 8 * H }; // Sat 00:00 Tehran → next Sat

test('engine: distance race finishes on the ride that crosses the target', () => {
  const rule = ruleFromPreset('km-target', { target: 20 });
  const r = evaluate(rule, [ride('a', 0, 9, 8), ride('b', 1, 9, 9), ride('c', 2, 9, 6), ride('d', 3, 9, 10)], W);
  assert.equal(r.value, 33000);
  assert.equal(r.finishedAt, ride('c', 2, 9, 6).end);
  assert.deepEqual(r.rideIds, ['a', 'b', 'c']);
  assert.equal(r.distanceM, 23000); assert.equal(r.avgKmh, 20);
});
test('engine: filters — before start, flagged, car speed, early-bird hours, min distance', () => {
  const rides = [ride('early', -1, 9, 50), ride('car', 0, 9, 30, { avg_kmh: 60 }), ride('flag', 0, 10, 30, { flagged: true }),
    ride('am', 0, 6, 5), ride('pm', 1, 18, 5), ride('am2', 2, 8, 3), ride('short', 3, 7, 1)];
  assert.equal(evaluate(ruleFromPreset('km-most'), rides, W).value, 14000);
  assert.equal(evaluate(ruleFromPreset('early-bird'), rides, W).value, 2); // 'short' is under 2 km
  assert.equal(evaluate(ruleFromPreset('days-target', { target: 3 }), rides, W).finishedAt, ride('am2', 2, 8, 3).end);
});
test('engine: joining late counts rides from then on (day-1 grace)', () => {
  const rides = [ride('a', 0, 9, 10), ride('b', 2, 9, 10)];
  assert.equal(evaluate(ruleFromPreset('km-most'), rides, { ...W, joinedAt: T0 + 10 * H }).value, 20000); // within first day
  assert.equal(evaluate(ruleFromPreset('km-most'), rides, { ...W, joinedAt: T0 + 30 * H }).value, 10000);
});
test('engine: best ride + ranking', () => {
  const rule = ruleFromPreset('fastest', { minKm: 10 });
  assert.equal(evaluate(rule, [ride('a', 0, 9, 12, { avg_kmh: 24 }), ride('b', 1, 9, 8, { avg_kmh: 30 })], W).value, 24);
  const race = ruleFromPreset('km-target', { target: 20 });
  const ranked = rank([{ id: 'x', value: 25000, finishedAt: 500 }, { id: 'y', value: 30000, finishedAt: 300 }, { id: 'z', value: 12000 }, { id: 'w', value: 0 }], race);
  assert.deepEqual(ranked.map((e) => [e.id, e.rank]), [['y', 1], ['x', 2], ['z', 3], ['w', null]]);
});
test('engine: team goal + Saturday weeks', () => {
  const rule = ruleFromPreset('team-km', { target: 30 });
  const t = evaluateTeam(rule, [{ userId: 'a', rides: [ride('a1', 0, 9, 12)], window: W }, { userId: 'b', rides: [ride('b1', 1, 9, 20)], window: W }]);
  assert.equal(t.value, 32000); assert.equal(t.finishedAt, ride('b1', 1, 9, 20).end);
  // Wed 2026-12-09 12:00 Tehran → week began Sat 2026-12-05 00:00 Tehran = Fri 20:30 UTC
  assert.equal(new Date(periodStart('week', Date.parse('2026-12-09T08:30:00Z'))).toISOString(), '2026-12-04T20:30:00.000Z');
  assert.equal(new Date(periodStart('month', Date.parse('2026-12-09T08:30:00Z'))).toISOString(), '2026-11-30T20:30:00.000Z');
});

// ---------- API ----------
let clock = T0;
const db = await pgliteDb();
await migrate(db);
const app = buildApp({ db, secret: 'test-secret', now: () => clock });
const call = async (method, url, body, token) => {
  const r = await app.inject({ method, url, payload: body, headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: r.statusCode, body: r.body && r.body[0] === '{' ? JSON.parse(r.body) : r.body };
};
const reg = async (h) => { const r = await call('POST', '/v1/auth/register', { displayName: h[0].toUpperCase() + h.slice(1), handle: h, deviceKey: 'd'.repeat(30) + h.padStart(6, '0'), password: 'secret1' }); return { ...r.body.user, token: r.body.token }; };
const [ali, sara, reza, nima] = [await reg('ali'), await reg('sara'), await reg('reza'), await reg('nima')];
const upload = (u, id, km, at, extra = {}) => call('POST', '/v1/rides/batch', [{ id, startAt: at, endAt: at + H, distanceM: km * 1000, movingS: km * 150, ...extra }], u.token);
const inboxKinds = async (u) => (await call('GET', '/v1/inbox', null, u.token)).body.items.map((i) => i.kind);
let G;

test('groups: create, join by code, limits, feed, leader handover', async () => {
  const g = await call('POST', '/v1/groups', { name: 'Tehran Riders', color: 'c4' }, ali.token);
  assert.equal(g.status, 200); assert.equal(g.body.myRole, 'leader'); assert.match(g.body.group.inviteCode, /^[A-Z2-9]{6}$/);
  G = g.body.group;
  assert.equal((await call('POST', '/v1/groups/join', { code: 'nope00' }, sara.token)).status, 404);
  const j = await call('POST', '/v1/groups/join', { code: G.inviteCode.toLowerCase() }, sara.token);
  assert.equal(j.status, 200); assert.equal(j.body.members.length, 2);
  await call('POST', '/v1/groups/join', { code: G.inviteCode }, reza.token);
  assert.ok((await inboxKinds(ali)).includes('group_join'));
  assert.equal((await call('GET', `/v1/groups/${G.id}`, null, nima.token)).status, 404); // not a member
  assert.equal((await call('PATCH', `/v1/groups/${G.id}`, { name: 'x' }, sara.token)).status, 403);
  const list = (await call('GET', '/v1/groups', null, sara.token)).body.groups;
  assert.equal(list[0].name, 'Tehran Riders'); assert.equal(list[0].members, 3); assert.equal(list[0].faces.length, 3);
  const feed = (await call('GET', `/v1/groups/${G.id}/feed`, null, sara.token)).body.items.map((i) => i.kind);
  assert.deepEqual(feed, ['joined', 'joined', 'created']);
  assert.equal((await call('GET', `/j/${G.inviteCode}`)).body.includes('Tehran Riders'), true);
});

let C;
test('group challenge: create, auto-join creator, others join, live progress, finish order, results', async () => {
  const p = (await call('GET', '/v1/challenge-presets')).body.presets;
  assert.ok(p.find((x) => x.id === 'km-target' && x.target === 20 && x.unit === 'km'));
  const c = await call('POST', `/v1/groups/${G.id}/challenges`, { preset: 'km-target', target: 20, days: 7 }, sara.token);
  assert.equal(c.status, 200, JSON.stringify(c.body)); C = c.body.challenge;
  assert.equal(C.title, 'Ride 20 km'); assert.equal(c.body.entries.length, 1); assert.equal(c.body.joined, true);
  assert.ok((await inboxKinds(ali)).includes('challenge_new'));
  assert.equal((await call('POST', `/v1/challenges/${C.id}/join`, null, ali.token)).body.joined, true);
  await call('POST', `/v1/challenges/${C.id}/join`, null, reza.token);
  assert.equal((await call('POST', `/v1/challenges/${C.id}/join`, null, nima.token)).status, 404); // not in the group

  clock = T0 + 2 * H;
  const up = await upload(ali, 'a1', 12, T0 + H);
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.deepEqual(up.body.challenges.map((x) => [x.title, x.value, x.target, x.gained]), [['Ride 20 km', 12, 20, 12]]);
  assert.ok((await inboxKinds(ali)).includes('challenge_half'));
  clock = T0 + 5 * H;
  await upload(sara, 's1', 21, T0 + 3 * H);           // sara finishes first
  clock = T0 + 30 * H;
  const fin = await upload(ali, 'a2', 9, T0 + 28 * H); // ali finishes second
  assert.equal(fin.body.challenges[0].justFinished, true); assert.equal(fin.body.challenges[0].rank, 2);
  await upload(reza, 'r1', 5, T0 + 29 * H);
  assert.ok((await inboxKinds(reza)).includes('challenge_finish'));
  const d = (await call('GET', `/v1/challenges/${C.id}`, null, reza.token)).body;
  assert.deepEqual(d.entries.map((e) => [e.user.handle, e.rank, e.value, !!e.finishedAt]), [['sara', 1, 21, true], ['ali', 2, 21, true], ['reza', 3, 5, false]]);
  assert.equal(d.entries[0].timeToFinishS, 4 * 3600); assert.equal(d.entries[0].avgKmh, 24);
  const feed = (await call('GET', `/v1/groups/${G.id}/feed`, null, ali.token)).body.items.map((i) => i.kind);
  assert.ok(feed.includes('ride') && feed.includes('challenge_finish') && feed.includes('challenge_new'));

  // deadline passes → closed, results to everyone
  clock = T0 + 7 * D + 60_000;
  assert.equal(await app.closeDueChallenges(), 1);
  const res = (await call('GET', '/v1/inbox', null, reza.token)).body.items.filter((i) => i.kind === 'challenge_result');
  assert.equal(res.length, 1); assert.equal(res[0].rank, 3); assert.equal(res[0].winner.handle, 'sara');
  assert.equal((await call('GET', `/v1/challenges/${C.id}`, null, ali.token)).body.challenge.status, 'closed');
  assert.equal((await call('POST', `/v1/challenges/${C.id}/join`, null, ali.token)).status, 400);
});

test('leaderboard: week / all, metrics, ties', async () => {
  const lb = (await call('GET', `/v1/groups/${G.id}/leaderboard?period=all&metric=km`, null, ali.token)).body;
  assert.deepEqual(lb.rows.map((r) => [r.user.handle, r.value, r.rank]), [['ali', 21, 1], ['sara', 21, 1], ['reza', 5, 3]]);
  assert.equal(lb.rows.find((r) => r.me).user.handle, 'ali');
  const rides = (await call('GET', `/v1/groups/${G.id}/leaderboard?period=all&metric=rides`, null, ali.token)).body;
  assert.equal(rides.rows[0].user.handle, 'ali'); assert.equal(rides.rows[0].value, 2);
  const wk = (await call('GET', `/v1/groups/${G.id}/leaderboard?period=week&metric=km`, null, ali.token)).body; // a week later: empty
  assert.ok(wk.rows.every((r) => r.value === 0));
});

test('team goal + friends challenge + cancel', async () => {
  const t = await call('POST', `/v1/groups/${G.id}/challenges`, { preset: 'team-km', target: 30, days: 14 }, ali.token);
  assert.equal(t.status, 200, JSON.stringify(t.body));
  const T = t.body.challenge;
  await call('POST', `/v1/challenges/${T.id}/join`, null, sara.token);
  clock += 2 * H;
  await upload(ali, 'a3', 18, clock - H);
  const done = await upload(sara, 's2', 15, clock - H / 2);
  assert.equal(done.body.challenges.find((x) => x.id === T.id).value, 33);
  assert.ok((await inboxKinds(ali)).includes('challenge_team_done'));
  // friends challenge needs mutual follows
  assert.equal((await call('POST', '/v1/challenges', { preset: 'km-most', days: 3, inviteUserIds: [nima.id] }, ali.token)).status, 400);
  await call('POST', `/v1/follows/${nima.id}`, {}, ali.token); await call('POST', `/v1/follows/${ali.id}`, {}, nima.token);
  const f = await call('POST', '/v1/challenges', { preset: 'km-most', days: 3, inviteUserIds: [nima.id] }, ali.token);
  assert.equal(f.status, 200, JSON.stringify(f.body)); assert.equal(f.body.invited[0].handle, 'nima');
  assert.ok((await inboxKinds(nima)).includes('challenge_invite'));
  const mine = (await call('GET', '/v1/challenges', null, nima.token)).body.challenges;
  assert.equal(mine.length, 1); assert.equal(mine[0].me, null);
  assert.equal((await call('GET', `/v1/challenges/${f.body.challenge.id}`, null, reza.token)).status, 404); // not invited
  assert.equal((await call('DELETE', `/v1/challenges/${f.body.challenge.id}`, null, nima.token)).status, 403);
  assert.equal((await call('DELETE', `/v1/challenges/${f.body.challenge.id}`, null, ali.token)).status, 200);
  assert.equal((await call('GET', `/v1/challenges/${f.body.challenge.id}`, null, nima.token)).body.challenge.status, 'cancelled');
});

test('leaving: leader leaves → longest member leads; last one out deletes the group', async () => {
  assert.equal((await call('DELETE', `/v1/groups/${G.id}/members/${sara.id}`, null, reza.token)).status, 403);
  await call('DELETE', `/v1/groups/${G.id}/members/${ali.id}`, null, ali.token);
  const d = (await call('GET', `/v1/groups/${G.id}`, null, sara.token)).body;
  assert.equal(d.myRole, 'leader'); assert.equal(d.members.length, 2);
  assert.equal((await call('DELETE', `/v1/groups/${G.id}/members/${reza.id}`, null, sara.token)).status, 200); // leader removes
  assert.equal((await call('DELETE', `/v1/groups/${G.id}/members/${sara.id}`, null, sara.token)).body.deleted, true);
  assert.equal((await call('GET', '/v1/groups', null, sara.token)).body.groups.length, 0);
});
