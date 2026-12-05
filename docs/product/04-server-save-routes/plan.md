# server-save-routes

Status: **shipped 2026-12-06 (v1.0.55)** — server live on ridemap.kharejikala.com (migration 004), app opt-in backup + restore,
1 Hz recording with device speed, nightly dump + off-site copy to the Canada VPS. See §Build notes at the end.

## Problem
Rides (GPS points) live only in the phone's IndexedDB. Uninstall, a lost phone or "clear data"
erases every ride, street count, streak and trophy history. The server holds only social data.

## Goal
Back up every ride to the server automatically and restore it on a new phone after sign-in —
while letting privacy-minded riders keep routes on the phone only.

## User experience
- **Default ON for signed-in users**, asked once with a clear choice:
  "Back up your rides to RideMap's server? You can switch this off any time."
  [Back up my rides] [Keep on this phone only]
- Settings → **Ride backup** toggle + status line ("312 rides backed up · last 2 min ago").
- Turning it OFF asks: "Also delete the copies already on the server?" [Delete] [Keep].
- Not signed in → a gentle card "Your rides live only on this phone — create a profile to back them up".
- New phone: sign in → "Restoring 312 rides…" progress, then the map repaints.
- "Download my data" (JSON/GPX export) and "Delete all my rides from the server" — always available.
- Opt-out users: nothing leaves the phone except what the friends features already send.

## Data model (Postgres)
- `rides` — one row per ride (metadata, small): `user_id, ride_id (client uuid), started_at, ended_at,
  distance_m, duration_s, climb_m, bbox, point_count, version, deleted_at, created_at, updated_at`.
  PK `(user_id, ride_id)`.
- `ride_tracks` — the heavy part: `user_id, ride_id, codec, data bytea` where data = delta-encoded,
  zigzag-varint, gzip'd points (lat/lon 1e-7, t in s, acc, optional speed). ~10–20× smaller than JSON:
  a 1 h ride ≈ 3,600 pts ≈ 15–25 KB.
- Rides are immutable after finish (edit = new version); sync is idempotent on `(user_id, ride_id, version)`.

## Sharding / growth
Estimate: 10k active users × 300 rides/yr × 20 KB ≈ 60 GB/yr of tracks — trivial for metadata, real for tracks.
1. **Hash-partition by user_id** (Postgres native partitioning, 32 partitions on `rides` and `ride_tracks`).
   Every query is per-user, so one user's data always sits in one partition; vacuum/index stay small.
2. **Shard key = user_id** everywhere, plus a `shard_map(user_id → shard)` lookup table from day one, so
   partitions can later move to separate Postgres hosts without changing the API (app-level routing).
3. **Cold tracks to object storage** when the DB outgrows the Tehran disk: tracks older than N months move
   to S3-compatible storage (MinIO on the Tehran host, or ArvanCloud object storage), row keeps a pointer.
   Metadata always stays in Postgres.
4. Street-count tiles are **not** stored server-side; the phone recomputes them from restored tracks.

## API
- `PUT  /v1/rides/:rideId` (body: metadata + encoded track, ≤ 2 MB) — upsert, idempotent.
- `GET  /v1/rides?since=<updated_at>&cursor=` — paged metadata list for sync/restore.
- `GET  /v1/rides/:rideId/track` — encoded track.
- `DELETE /v1/rides/:rideId` (soft delete, purged after 30 days) · `DELETE /v1/rides` (all).
- `GET  /v1/me/export` — full export.
- Rate limits per user; auth = existing session token; one device rule stays.

## Client sync
- Outbox in IndexedDB: each finished/edited/deleted ride queues a job; background upload with retry +
  backoff, Wi-Fi/any-network setting, resumes after app restart.
- First enable: backfill all existing rides oldest→newest, chunked, with progress.
- Restore: list → download tracks in parallel (4 at a time) → write to IndexedDB → recompute streets/awards.
- Conflict rule: server never edits tracks; same ride_id+version = skip.

## Privacy & security
- Explicit consent stored server-side with timestamp; toggle OFF stops uploads immediately.
- Optional "hide start/end 200 m" zone already respected when shared with friends; backups store raw.
- TLS via Cloudflare; at-rest encryption for the Postgres volume + object storage; per-user delete is real delete.
- Privacy text in the app + on ridemap.kharejikala.com.

## Ops
- Nightly `pg_dump` of the ridemap DB to a second location (Canada VPS) — the backup itself needs a backup.
- Disk alert at 70% on the Tehran host; metrics: rides uploaded/day, sync failures, restore time.

## Out of scope (later)
Web viewer of rides, sharing a single ride by link, end-to-end encrypted backups.

## Build notes (2026-12-06)
- **Codec** `js/track-codec.js` (shared app/server tests): varint-delta + gzip. Measured 3,600-point (1 h, 1 Hz) ride = 4.8 KB vs 152 KB JSON (32×).
- **Server** `server/src/backup.js` + `migrations/004_route_backup.sql`:
  - `GET /v1/backup`, `POST /v1/backup/consent {enabled, deleteExisting}`,
    `PUT|GET|DELETE /v1/backup/rides/:id`, `GET /v1/backup/rides?after=&afterId=` (paged change list incl. tombstones), `DELETE /v1/backup/rides`.
  - `ride_tracks` (track + street-matching blobs) and `rides` (summaries) are hash-partitioned by user_id into 32 partitions; `shard_map` ready for multi-host.
  - Consent stored per user (`users.backup_routes`, `backup_consent_at`); uploads refused (409) while off; 3,000 uploads/h/rider; nginx limit 2 MB per ride (huge rides ship without street geometry and re-match after restore).
  - Migration drill on a copy of the prod dump: 21/21 ride summaries kept, 32 partitions each.
- **App** `js/backup.js`: consent prompt after creating a profile (or first start when signed in); Activity card (off / on / progress / Manage: back up now, turn off, turn off + delete server copies);
  signed-out card "Your rides live only on this phone"; restore after sign-in on a new phone (4 parallel downloads, street geometry included so no OSM re-download);
  deletes propagate as tombstones; "Delete all" asks whether to also wipe the backup. Export (JSON/GPX) stays on the phone.
- **Recording**: one point per second including stops (jitter < 3 m repeats the last position → no fake distance) + the phone's own speed (km/h, 0.1) as the 5th field; playback uses it for the speed ring.
- **Ops**: `server/ops/backup.sh` (installed at /srv/ridemap/backup.sh, cron 03:30): dump → integrity gate → keep 14 days → rsync to Canada VPS `~/ridemap-offsite` (write-only rrsync key, VPS prunes after 30 days) → `backups/status.json` (disk %, ok, offsite).
- **Tests**: `test/track-codec.test.mjs`, `server/test/backup.test.js` (5 tests), e2e `pptr/backup-e2e.mjs` (15 checks: consent, upload, compact storage, delete tombstone, restore on a new phone with speed/climb/streets, opt-out sends nothing).
- Not done: cold-track move to object storage (R3.2, only needed at ~100 GB).
