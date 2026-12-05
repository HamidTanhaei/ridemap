import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { pgliteDb, migrate } from '../src/db.js';
import { encodeTrack, encodeJSON, decodeTrack, toB64, fromB64 } from '../../js/track-codec.js';

let clock = Date.parse('2026-12-05T08:00:00Z');
const db = await pgliteDb();
await migrate(db);
const app = buildApp({ db, secret: 'test-secret', now: () => clock });
const call = async (method, url, body, token) => {
  const r = await app.inject({ method, url, payload: body, headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
};
const reg = async (handle) => {
  const r = await call('POST', '/v1/auth/register', { displayName: handle, handle, deviceKey: 'k'.repeat(30) + handle.padStart(6, '0'), password: 'secret1' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { ...r.body.user, token: r.body.token };
};
const mina = await reg('mina'), reza = await reg('reza');
const pts = Array.from({ length: 900 }, (_, i) => [35.7 + i * 1e-5, 51.4 + i * 2e-5, clock + i * 1000, 5, 20]);
const body = async (version = 'v1') => ({ version, codec: 't1', points: pts.length, meta: { start: pts[0][2], end: pts.at(-1)[2], distance: 2100 },
  track: toB64(await encodeTrack(pts)), extra: toB64(await encodeJSON({ pieces: { s1: 1 }, segs: [{ key: 's1', a: [35.7, 51.4], b: [35.71, 51.41], len: 900 }] })) });

test('partitioned tables exist (32 hash partitions each)', async () => {
  const r = await db.query(`select parent.relname p, count(*)::int n from pg_inherits i join pg_class parent on parent.oid=i.inhparent
    where parent.relname in ('rides','ride_tracks') group by 1 order by 1`);
  assert.deepEqual(r.rows, [{ p: 'ride_tracks', n: 32 }, { p: 'rides', n: 32 }]);
});

test('consent gates uploads; upload, list, download round-trip', async () => {
  assert.equal((await call('GET', '/v1/backup', null, mina.token)).body.enabled, null); // not asked yet
  assert.equal((await call('PUT', '/v1/backup/rides/r1', await body(), mina.token)).status, 409); // off until consent
  assert.equal((await call('POST', '/v1/backup/consent', { enabled: true }, mina.token)).status, 200);
  const up = await call('PUT', '/v1/backup/rides/r1', await body(), mina.token);
  assert.equal(up.status, 200, JSON.stringify(up.body)); assert.equal(up.body.saved, true);
  assert.equal((await call('PUT', '/v1/backup/rides/r1', await body(), mina.token)).body.same, true); // idempotent
  const st = (await call('GET', '/v1/backup', null, mina.token)).body;
  assert.equal(st.enabled, true); assert.equal(st.rides, 1); assert.ok(st.bytes > 100 && st.bytes < 20000);
  const list = (await call('GET', '/v1/backup/rides', null, mina.token)).body;
  assert.deepEqual(list.items.map((i) => [i.id, i.version, i.deleted]), [['r1', 'v1', false]]);
  const got = (await call('GET', '/v1/backup/rides/r1', null, mina.token)).body;
  assert.equal(got.meta.distance, 2100);
  const back = await decodeTrack(fromB64(got.track));
  assert.equal(back.length, 900); assert.equal(back[5][2], pts[5][2]);
});

test('riders are isolated; garbage is rejected', async () => {
  assert.equal((await call('GET', '/v1/backup/rides/r1', null, reza.token)).status, 404);
  assert.equal((await call('GET', '/v1/backup/rides', null, reza.token)).body.items.length, 0);
  assert.equal((await call('GET', '/v1/backup/rides/r1')).status, 401);
  const b = await body('v2');
  assert.equal((await call('PUT', '/v1/backup/rides/r2', { ...b, track: 'bm90IGd6aXA=' }, mina.token)).status, 400); // not gzip
  assert.equal((await call('PUT', '/v1/backup/rides/..%2Fx', b, mina.token)).status, 400);
});

test('change list pages by time, tombstones for deletes, delete-all', async () => {
  for (let i = 2; i <= 6; i++) { clock += 1000; assert.equal((await call('PUT', `/v1/backup/rides/r${i}`, await body(), mina.token)).status, 200); }
  clock += 1000;
  const mark = new Date(clock).toISOString();
  clock += 1000;
  await call('DELETE', '/v1/backup/rides/r3', null, mina.token);
  const changed = (await call('GET', `/v1/backup/rides?after=${encodeURIComponent(mark)}`, null, mina.token)).body.items;
  assert.deepEqual(changed.map((i) => [i.id, i.deleted]), [['r3', true]]);
  assert.equal((await call('GET', '/v1/backup/rides/r3', null, mina.token)).status, 404);
  assert.equal((await call('GET', '/v1/backup', null, mina.token)).body.rides, 5);
  // switching off with "delete existing" wipes everything
  const off = await call('POST', '/v1/backup/consent', { enabled: false, deleteExisting: true }, mina.token);
  assert.equal(off.body.deleted, 6);
  assert.equal((await call('GET', '/v1/backup', null, mina.token)).body.rides, 0);
});

test('existing ride summaries survived the partitioning migration path', async () => {
  const r = await call('POST', '/v1/rides/batch', [{ id: 'x1', startAt: clock, endAt: clock + 3600e3, distanceM: 15000, movingS: 3000 }], reza.token);
  assert.equal(r.body.saved, 1);
  assert.equal((await db.query("select count(*)::int n from rides where id='x1'")).rows[0].n, 1);
});
