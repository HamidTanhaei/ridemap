// server-save-routes: per-rider route backup + restore.
// Tracks arrive already compressed by the app (gzip, see js/track-codec.js); the server stores them opaque.
const MAX_B64 = 6_000_000;            // ~4.5 MB per blob after base64 — a 10 h ride at 1 Hz is ~60 KB
const RATE_PER_HOUR = 3000;            // uploads per rider per hour (a first backfill of years of rides fits)
const PAGE = 500;

export function registerBackup(app, { q, one, auth, ts, now, HttpError }) {
  const bad = (code, msg) => new HttpError(400, code, msg);
  const hits = new Map(); // uid → { hour, n }   (single api instance; good enough until sharded)
  const limit = (uid) => {
    const hour = Math.floor(now() / 3600_000), h = hits.get(uid);
    if (!h || h.hour !== hour) { hits.set(uid, { hour, n: 1 }); return; }
    if (++h.n > RATE_PER_HOUR) throw new HttpError(429, 'rate_limited', 'Too many uploads — try again later');
  };
  const b64 = (s, field) => {
    if (s == null) return null;
    if (typeof s !== 'string' || s.length > MAX_B64 || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) throw bad('invalid', `${field} must be base64`);
    const buf = Buffer.from(s, 'base64');
    if (buf.length < 18 || buf[0] !== 0x1f || buf[1] !== 0x8b) throw bad('invalid', `${field} must be gzip`);
    return buf;
  };
  const enabled = async (uid) => (await one('select backup_routes from users where id=$1', [uid]))?.backup_routes === true;

  // status for the Settings card
  app.get('/v1/backup', { onRequest: auth }, async (req) => {
    const u = await one('select backup_routes, backup_consent_at from users where id=$1', [req.uid]);
    const s = await one(`select count(*)::int n, coalesce(sum(bytes),0)::bigint bytes, max(updated_at) last_at
      from ride_tracks where user_id=$1 and deleted_at is null`, [req.uid]);
    return { enabled: u?.backup_routes ?? null, consentAt: u?.backup_consent_at || null, rides: s.n, bytes: Number(s.bytes), lastAt: s.last_at };
  });

  // the rider's choice; turning off can also wipe what is stored
  app.post('/v1/backup/consent', { onRequest: auth, schema: { body: { type: 'object', required: ['enabled'],
    properties: { enabled: { type: 'boolean' }, deleteExisting: { type: 'boolean' } } } } }, async (req) => {
    await q('update users set backup_routes=$2, backup_consent_at=$3 where id=$1', [req.uid, req.body.enabled, ts()]);
    await q('insert into shard_map (user_id) values ($1) on conflict do nothing', [req.uid]);
    let deleted = 0;
    if (!req.body.enabled && req.body.deleteExisting) deleted = (await q('delete from ride_tracks where user_id=$1 returning 1', [req.uid])).length;
    return { enabled: req.body.enabled, deleted };
  });

  // upsert one ride (idempotent on version)
  app.put('/v1/backup/rides/:rideId', { onRequest: auth, bodyLimit: 2 * MAX_B64 + 200_000, schema: { body: { type: 'object',
    required: ['version', 'track'], properties: {
      version: { type: 'string', maxLength: 80 }, codec: { type: 'string', enum: ['t1'] },
      meta: { type: 'object' }, track: { type: 'string' }, extra: { type: ['string', 'null'] },
      points: { type: 'integer', minimum: 0, maximum: 500000 } } } } }, async (req) => {
    const id = String(req.params.rideId);
    if (!/^[A-Za-z0-9_.:-]{1,60}$/.test(id)) throw bad('invalid', 'bad ride id');
    if (!(await enabled(req.uid))) throw new HttpError(409, 'backup_off', 'Route backup is switched off');
    limit(req.uid);
    const cur = await one('select version, deleted_at from ride_tracks where user_id=$1 and ride_id=$2', [req.uid, id]);
    if (cur && cur.version === req.body.version && !cur.deleted_at) return { saved: false, same: true };
    const track = b64(req.body.track, 'track'), extra = b64(req.body.extra, 'extra');
    const meta = req.body.meta || {};
    const metaJson = JSON.stringify(meta);
    if (metaJson.length > 20_000) throw bad('invalid', 'meta too large');
    const started = Number.isFinite(meta.start) ? ts(meta.start) : null;
    const bytes = track.length + (extra?.length || 0);
    await q(`insert into ride_tracks (user_id, ride_id, version, codec, meta, track, extra, point_count, bytes, started_at, updated_at, deleted_at)
      values ($1,$2,$3,'t1',$4,$5,$6,$7,$8,$9,$10,null)
      on conflict (user_id, ride_id) do update set version=excluded.version, codec=excluded.codec, meta=excluded.meta, track=excluded.track,
        extra=excluded.extra, point_count=excluded.point_count, bytes=excluded.bytes, started_at=excluded.started_at,
        updated_at=excluded.updated_at, deleted_at=null`,
    [req.uid, id, req.body.version, metaJson, track, extra, req.body.points || 0, bytes, started, ts()]);
    return { saved: true, bytes };
  });

  // paged change list for restore / sync: everything changed after `after` (ISO time) — tombstones included
  app.get('/v1/backup/rides', { onRequest: auth }, async (req) => {
    const after = req.query.after ? new Date(String(req.query.after)) : new Date(0);
    if (Number.isNaN(after.getTime())) throw bad('invalid', 'bad after');
    const afterId = String(req.query.afterId || '');
    const rows = await q(`select ride_id, version, bytes, point_count, updated_at, deleted_at, started_at from ride_tracks
      where user_id=$1 and (updated_at > $2 or (updated_at = $2 and ride_id > $3)) order by updated_at, ride_id limit $4`,
    [req.uid, after.toISOString(), afterId, PAGE + 1]);
    const more = rows.length > PAGE, page = rows.slice(0, PAGE), last = page.at(-1);
    return {
      items: page.map((r) => ({ id: r.ride_id, version: r.version, bytes: r.bytes, points: r.point_count, startAt: r.started_at, updatedAt: r.updated_at, deleted: !!r.deleted_at })),
      next: more ? { after: new Date(last.updated_at).toISOString(), afterId: last.ride_id } : null,
    };
  });

  app.get('/v1/backup/rides/:rideId', { onRequest: auth }, async (req) => {
    const r = await one('select * from ride_tracks where user_id=$1 and ride_id=$2 and deleted_at is null', [req.uid, String(req.params.rideId)]);
    if (!r) throw new HttpError(404, 'not_found');
    return { id: r.ride_id, version: r.version, codec: r.codec, meta: r.meta, track: Buffer.from(r.track).toString('base64'),
      extra: r.extra ? Buffer.from(r.extra).toString('base64') : null };
  });

  // a ride deleted on the phone: keep a tombstone (no data) so a restore elsewhere drops it too
  app.delete('/v1/backup/rides/:rideId', { onRequest: auth }, async (req) => {
    const id = String(req.params.rideId);
    await q(`insert into ride_tracks (user_id, ride_id, version, track, extra, bytes, updated_at, deleted_at) values ($1,$2,'deleted',null,null,0,$3,$3)
      on conflict (user_id, ride_id) do update set track=null, extra=null, bytes=0, meta='{}'::jsonb, updated_at=$3, deleted_at=$3`, [req.uid, id, ts()]);
    return { ok: true };
  });

  // wipe every backed-up route of this rider (real delete)
  app.delete('/v1/backup/rides', { onRequest: auth }, async (req) => {
    const n = (await q('delete from ride_tracks where user_id=$1 returning 1', [req.uid])).length;
    return { deleted: n };
  });
}
