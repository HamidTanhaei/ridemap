// Cadence lab, phase 1: raw sensor sessions (gyro rad/s + accel m/s²) uploaded in batches, owner-only.
import { gunzipSync, gzipSync } from 'node:zlib';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LABELS = ['stationary', 'coasting', 'walking', 'steady', 'changing', 'uphill', 'downhill', 'rough'];
const MAX_SAMPLES = 20000;   // per batch (10 s × 2 sensors × 50 Hz = 1000 expected)
const MAX_GZ = 1_500_000;

export function registerSensorLab(app, { q, one, auth, ts, HttpError }) {
  const bad = (code, msg) => new HttpError(400, code, msg);
  const notFound = () => new HttpError(404, 'not_found');
  const mine = async (id, uid) => {
    if (!UUID.test(String(id))) throw notFound();
    const s = await one('select * from sensor_sessions where id=$1', [id]);
    if (!s || s.user_id !== uid) throw notFound();
    return s;
  };
  const cleanLabels = (l) => (Array.isArray(l) ? [...new Set(l.filter((x) => LABELS.includes(x)))] : null);
  const pub = (s) => ({ id: s.id, startedAt: s.started_at, endedAt: s.ended_at, durationMs: s.duration_ms == null ? null : Number(s.duration_ms),
    device: s.device, units: s.units, labels: s.labels, position: s.position, notes: s.notes, manualRevs: s.manual_revs,
    hasReference: s.reference != null, rideId: s.ride_id, source: s.source });

  app.post('/v1/sensor/sessions', { onRequest: auth, schema: { body: { type: 'object', required: ['id', 'startedAt'], properties: {
    id: { type: 'string' }, startedAt: { type: 'number' }, device: { type: 'object' }, units: { type: 'object' }, labels: { type: 'array' },
    position: { type: ['string', 'null'], maxLength: 60 }, rideId: { type: ['string', 'null'], maxLength: 60 }, source: { type: 'string', enum: ['android', 'web'] } } } } }, async (req) => {
    const b = req.body;
    if (!UUID.test(b.id)) throw bad('invalid', 'id must be a uuid');
    const prev = await one('select user_id from sensor_sessions where id=$1', [b.id]);
    if (prev && prev.user_id !== req.uid) throw new HttpError(409, 'conflict');
    if (!prev) {
      const device = JSON.stringify(b.device || {}), units = JSON.stringify(b.units || { gyro: 'rad/s', accel: 'm/s^2' });
      if (device.length > 20000) throw bad('invalid', 'device too large');
      await q(`insert into sensor_sessions (id, user_id, started_at, device, units, labels, position, ride_id, source, created_at, updated_at)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10) on conflict (id) do nothing`,
      [b.id, req.uid, ts(b.startedAt), device, units, cleanLabels(b.labels) || [], b.position || null, b.rideId || null, b.source || 'android', ts()]);
    }
    return pub(await one('select * from sensor_sessions where id=$1', [b.id]));
  });

  app.patch('/v1/sensor/sessions/:id', { onRequest: auth, bodyLimit: 3_000_000, schema: { body: { type: 'object', properties: {
    endedAt: { type: ['number', 'null'] }, durationMs: { type: ['number', 'null'] }, labels: { type: 'array' }, position: { type: ['string', 'null'], maxLength: 60 },
    notes: { type: ['string', 'null'], maxLength: 2000 }, manualRevs: { type: ['integer', 'null'], minimum: 0, maximum: 100000 },
    reference: {}, device: { type: 'object' } } } } }, async (req) => {
    const s = await mine(req.params.id, req.uid);
    const b = req.body || {};
    const sets = [], vals = [s.id];
    const set = (col, v) => { vals.push(v); sets.push(`${col}=$${vals.length}`); };
    if ('endedAt' in b) set('ended_at', b.endedAt == null ? null : ts(b.endedAt));
    if ('durationMs' in b) set('duration_ms', b.durationMs == null ? null : Math.round(b.durationMs));
    if (b.labels) set('labels', cleanLabels(b.labels));
    if ('position' in b) set('position', b.position || null);
    if ('notes' in b) set('notes', b.notes || null);
    if ('manualRevs' in b) set('manual_revs', b.manualRevs);
    if ('reference' in b) {
      const r = b.reference == null ? null : JSON.stringify(b.reference);
      if (r && r.length > 2_500_000) throw bad('invalid', 'reference data too large');
      set('reference', r);
    }
    if (b.device) set('device', JSON.stringify({ ...s.device, ...b.device }));
    if (sets.length) { set('updated_at', ts()); await q(`update sensor_sessions set ${sets.join(', ')} where id=$1`, vals); }
    return pub(await one('select * from sensor_sessions where id=$1', [s.id]));
  });

  // one batch, idempotent on (session, batchIndex). Body: {sessionId, batchIndex, encoding:'gzip-json', data:<base64>}
  // or the plain PRD shape {sessionId, batchIndex, samples:[{tMs, sensor, x, y, z}]}.
  app.put('/v1/sensor/sessions/:id/batches/:index', { onRequest: auth, bodyLimit: 4_000_000 }, async (req) => {
    const s = await mine(req.params.id, req.uid);
    const index = Number(req.params.index);
    if (!Number.isInteger(index) || index < 0 || index > 1_000_000) throw bad('invalid', 'bad batch index');
    const b = req.body || {};
    let payload, gz;
    if (b.encoding === 'gzip-json') {
      if (typeof b.data !== 'string' || b.data.length > MAX_GZ * 1.4) throw bad('invalid', 'bad data');
      gz = Buffer.from(b.data, 'base64');
      try { payload = JSON.parse(gunzipSync(gz, { maxOutputLength: 20_000_000 }).toString()); } catch { throw bad('invalid', 'data must be gzip JSON'); }
    } else payload = b;
    const samples = payload?.samples;
    if (!Array.isArray(samples) || !samples.length || samples.length > MAX_SAMPLES) throw bad('invalid', 'samples must be a non-empty array');
    if ((payload.sessionId && payload.sessionId !== s.id) || (payload.batchIndex != null && Number(payload.batchIndex) !== index)) throw bad('invalid', 'sessionId/batchIndex mismatch');
    let gyro = 0, accel = 0, tFirst = Infinity, tLast = -Infinity;
    for (const x of samples) {
      if (!x || (x.sensor !== 'gyro' && x.sensor !== 'accel') || ![x.tMs, x.x, x.y, x.z].every(Number.isFinite)) throw bad('invalid', 'every sample needs tMs, sensor gyro|accel, x, y, z');
      if (x.sensor === 'gyro') gyro++; else accel++;
      if (x.tMs < tFirst) tFirst = x.tMs;
      if (x.tMs > tLast) tLast = x.tMs;
    }
    if (!gz) gz = gzipSync(JSON.stringify({ sessionId: s.id, batchIndex: index, samples }));
    const ins = await q(`insert into sensor_batches (user_id, session_id, batch_index, data, samples, gyro, accel, t_first, t_last, created_at)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict do nothing returning batch_index`,
    [req.uid, s.id, index, gz, samples.length, gyro, accel, tFirst, tLast, ts()]);
    return { ok: true, duplicate: !ins.length, samples: samples.length };
  });

  app.get('/v1/sensor/sessions', { onRequest: auth }, async (req) => {
    const rows = await q(`select s.*, coalesce(b.n,0)::int batches, coalesce(b.samples,0)::bigint samples
      from sensor_sessions s left join (select session_id, count(*) n, sum(samples) samples from sensor_batches where user_id=$1 group by 1) b on b.session_id=s.id
      where s.user_id=$1 order by s.started_at desc limit 200`, [req.uid]);
    return { sessions: rows.map((r) => ({ ...pub(r), batches: r.batches, samples: Number(r.samples) })) };
  });

  const loadSamples = async (s) => {
    const rows = await q('select batch_index, data from sensor_batches where user_id=$1 and session_id=$2 order by batch_index', [s.user_id, s.id]);
    const all = [];
    for (const r of rows) for (const x of JSON.parse(gunzipSync(r.data).toString()).samples) all.push(x);
    return { rows, samples: all };
  };

  // quality: per-sensor rate and gaps, so missing samples and rate variation are measurable
  function quality(samples, indexes) {
    const out = {};
    for (const sensor of ['gyro', 'accel']) {
      const t = samples.filter((x) => x.sensor === sensor).map((x) => x.tMs).sort((a, b) => a - b);
      if (t.length < 2) { out[sensor] = { samples: t.length }; continue; }
      const d = [];
      for (let i = 1; i < t.length; i++) d.push(t[i] - t[i - 1]);
      const sorted = [...d].sort((a, b) => a - b), median = sorted[Math.floor(sorted.length / 2)] || 0;
      const gaps = median ? d.filter((x) => x > 3 * median) : [];
      const span = t.at(-1) - t[0];
      out[sensor] = {
        samples: t.length, spanS: Math.round(span) / 1000, meanHz: span ? Math.round(((t.length - 1) / span) * 10000) / 10 : null,
        medianIntervalMs: Math.round(median * 1000) / 1000, p95IntervalMs: Math.round(sorted[Math.floor(sorted.length * 0.95)] * 1000) / 1000,
        maxIntervalMs: Math.round(sorted.at(-1) * 1000) / 1000, gaps: gaps.length,
        estMissing: median ? Math.round(gaps.reduce((a, g) => a + g / median - 1, 0)) : 0,
        duplicates: d.filter((x) => x === 0).length,
      };
    }
    const max = indexes.length ? Math.max(...indexes) : -1, have = new Set(indexes);
    out.missingBatches = [];
    for (let i = 0; i <= max; i++) if (!have.has(i)) out.missingBatches.push(i);
    return out;
  }

  app.get('/v1/sensor/sessions/:id', { onRequest: auth }, async (req) => {
    const s = await mine(req.params.id, req.uid);
    const { rows, samples } = await loadSamples(s);
    return { session: { ...pub(s), reference: s.reference }, batches: rows.length, samples: samples.length, quality: quality(samples, rows.map((r) => r.batch_index)) };
  });

  app.get('/v1/sensor/sessions/:id/export', { onRequest: auth }, async (req, reply) => {
    const s = await mine(req.params.id, req.uid);
    const { rows, samples } = await loadSamples(s);
    const name = `ridemap-sensors-${new Date(s.started_at).toISOString().slice(0, 16).replace(/[:T]/g, '-')}-${s.id.slice(0, 8)}`;
    if (req.query.format === 'csv') {
      const lines = ['tMs,sensor,x,y,z'];
      for (const x of samples) lines.push(`${x.tMs},${x.sensor},${x.x},${x.y},${x.z}`);
      reply.header('content-disposition', `attachment; filename="${name}.csv"`).type('text/csv; charset=utf-8');
      return lines.join('\n') + '\n';
    }
    reply.header('content-disposition', `attachment; filename="${name}.json"`);
    return { session: { ...pub(s), reference: s.reference }, quality: quality(samples, rows.map((r) => r.batch_index)), samples };
  });

  app.delete('/v1/sensor/sessions/:id', { onRequest: auth }, async (req) => {
    const s = await mine(req.params.id, req.uid);
    await q('delete from sensor_batches where user_id=$1 and session_id=$2', [req.uid, s.id]);
    await q('delete from sensor_sessions where id=$1', [s.id]);
    return { ok: true };
  });
}
