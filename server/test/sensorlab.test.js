import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { pgliteDb, migrate } from '../src/db.js';

const db = await pgliteDb();
await migrate(db);
const app = buildApp({ db, secret: 'test-secret', now: () => Date.parse('2026-12-12T08:00:00Z') });
const call = async (method, url, body, token) => {
  const r = await app.inject({ method, url, payload: body, headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: r.statusCode, body: r.headers['content-type']?.includes('json') ? JSON.parse(r.body) : r.body };
};
const reg = async (h) => { const r = await call('POST', '/v1/auth/register', { displayName: h, handle: h, deviceKey: 's'.repeat(30) + h.padStart(6, '0'), password: 'secret1' }); return r.body.token; };
const mina = await reg('mina'), reza = await reg('reza');

// 10 s of 50 Hz gyro + 50 Hz accel with jitter; batch 2 drops 30 gyro samples (a 0.6 s hole)
const batch = (sessionId, i, { hole = false } = {}) => {
  const samples = [];
  for (let k = 0; k < 500; k++) {
    const t = i * 10000 + k * 20;
    if (!(hole && k >= 100 && k < 130)) samples.push({ tMs: t + (k % 3) * 0.4, sensor: 'gyro', x: Math.sin(k / 8), y: 0.1, z: -0.2 });
    samples.push({ tMs: t + 7.3, sensor: 'accel', x: 0.3, y: 9.78, z: Math.cos(k / 8) });
  }
  return { sessionId, batchIndex: i, encoding: 'gzip-json', data: gzipSync(JSON.stringify({ sessionId, batchIndex: i, samples })).toString('base64') };
};

test('cadence lab: session → batches (deduped) → quality → export; owner only', async () => {
  const id = randomUUID();
  const s = await call('POST', '/v1/sensor/sessions', { id, startedAt: Date.now(), device: { model: 'Pixel 7', gyro: { name: 'LSM6DSO' } }, labels: ['steady', 'bogus'], position: 'front-right, screen in' }, mina);
  assert.equal(s.status, 200, JSON.stringify(s.body)); assert.deepEqual(s.body.labels, ['steady']);
  assert.equal((await call('POST', '/v1/sensor/sessions', { id, startedAt: Date.now() }, reza)).status, 409);
  for (const i of [0, 1, 3]) assert.equal((await call('PUT', `/v1/sensor/sessions/${id}/batches/${i}`, batch(id, i, { hole: i === 1 }), mina)).body.duplicate, false);
  assert.equal((await call('PUT', `/v1/sensor/sessions/${id}/batches/1`, batch(id, 1), mina)).body.duplicate, true); // retry → ignored
  // plain PRD payload works too
  const plain = await call('PUT', `/v1/sensor/sessions/${id}/batches/4`, { sessionId: id, batchIndex: 4, samples: [{ tMs: 40000, sensor: 'gyro', x: 0.1, y: 0.2, z: 0.3 }, { tMs: 40002, sensor: 'accel', x: 0.2, y: 9.7, z: 0.1 }] }, mina);
  assert.equal(plain.status, 200);
  assert.equal((await call('PUT', `/v1/sensor/sessions/${id}/batches/5`, { samples: [{ tMs: 1, sensor: 'mag', x: 1, y: 1, z: 1 }] }, mina)).status, 400);
  assert.equal((await call('PUT', `/v1/sensor/sessions/${id}/batches/6`, batch(id, 6), reza)).status, 404);
  const p = await call('PATCH', `/v1/sensor/sessions/${id}`, { endedAt: Date.now() + 50000, durationMs: 50000, manualRevs: 61, notes: 'flat road', reference: [{ tMs: 1000, rpm: 72 }] }, mina);
  assert.equal(p.body.manualRevs, 61); assert.equal(p.body.hasReference, true);

  const d = (await call('GET', `/v1/sensor/sessions/${id}`, null, mina)).body;
  assert.equal(d.batches, 4); assert.equal(d.samples, 500 + 470 + 1000 + 1000 + 2);
  assert.deepEqual(d.quality.missingBatches, [2]);
  assert.ok(d.quality.gyro.meanHz > 30 && d.quality.accel.medianIntervalMs === 20, JSON.stringify(d.quality));
  assert.ok(d.quality.gyro.gaps >= 1 && d.quality.gyro.estMissing >= 29, JSON.stringify(d.quality.gyro));
  assert.deepEqual(d.session.reference, [{ tMs: 1000, rpm: 72 }]);

  const csv = await call('GET', `/v1/sensor/sessions/${id}/export?format=csv`, null, mina);
  const lines = csv.body.trim().split('\n');
  assert.equal(lines[0], 'tMs,sensor,x,y,z'); assert.equal(lines.length, d.samples + 1);
  const json = (await call('GET', `/v1/sensor/sessions/${id}/export`, null, mina)).body;
  assert.equal(json.samples.length, d.samples); assert.equal(json.session.device.model, 'Pixel 7');
  assert.equal((await call('GET', `/v1/sensor/sessions/${id}/export?format=csv`, null, reza)).status, 404);
  assert.equal((await call('GET', `/v1/sensor/sessions/${id}`)).status, 401);
  const list = (await call('GET', '/v1/sensor/sessions', null, mina)).body.sessions;
  assert.equal(list[0].batches, 4);
  assert.equal((await call('DELETE', `/v1/sensor/sessions/${id}`, null, mina)).status, 200);
  assert.equal((await call('GET', '/v1/sensor/sessions', null, mina)).body.sessions.length, 0);
});
