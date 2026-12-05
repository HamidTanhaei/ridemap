# server-save-routes

Status: **planned — not started** (do not implement until Hamid says go).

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
