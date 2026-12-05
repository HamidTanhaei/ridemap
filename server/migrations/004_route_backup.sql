-- 004 server-save-routes: full GPS route backups + restore.
--
-- Growth plan ("sharding"):
--  * Every per-rider table is HASH-PARTITIONED BY user_id into 32 partitions. All queries are per rider,
--    so one rider's data always lives in one partition and vacuum / indexes stay small as data grows.
--  * user_id is the shard key everywhere. shard_map(user_id → shard) exists from day one; today every rider
--    is on shard 0 (this database). When one host is not enough, partitions move to more Postgres hosts and
--    the API routes by shard_map — no app or schema change.
--  * Track bytes are opaque gzip blobs; later, old blobs can move to object storage with a pointer in the row.

alter table users add column if not exists backup_routes boolean;          -- null = not asked yet
alter table users add column if not exists backup_consent_at timestamptz;

create table shard_map (
  user_id uuid primary key references users(id) on delete cascade,
  shard smallint not null default 0,
  moved_at timestamptz
);

create table ride_tracks (
  user_id uuid not null references users(id) on delete cascade,
  ride_id text not null,
  version text not null,
  codec text not null default 't1',
  meta jsonb not null default '{}'::jsonb,   -- small ride fields (start, end, distance, climb …)
  track bytea,                               -- gzip(varint deltas) of the GPS points; null once deleted
  extra bytea,                               -- gzip(JSON) street matching (pieces + segment geometry)
  point_count integer not null default 0,
  bytes integer not null default 0,
  started_at timestamptz,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,                    -- tombstone so the rider's other phone drops it too
  primary key (user_id, ride_id)
) partition by hash (user_id);
do $$ begin
  for i in 0..31 loop
    execute format('create table ride_tracks_p%s partition of ride_tracks for values with (modulus 32, remainder %s)', lpad(i::text, 2, '0'), i);
  end loop;
end $$;
create index ride_tracks_sync on ride_tracks (user_id, updated_at);

-- ride summaries (leaderboards / challenges) move onto the same partitioning
alter table rides rename to rides_old;
alter table rides_old rename constraint rides_pkey to rides_old_pkey;
alter index rides_user_start rename to rides_old_user_start;
create table rides (
  user_id uuid not null references users(id) on delete cascade,
  id text not null,
  start_at timestamptz not null,
  end_at timestamptz not null,
  distance_m integer not null,
  moving_s integer not null,
  avg_kmh real not null,
  climb_m integer,
  new_m integer,
  flagged boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (user_id, id)
) partition by hash (user_id);
do $$ begin
  for i in 0..31 loop
    execute format('create table rides_p%s partition of rides for values with (modulus 32, remainder %s)', lpad(i::text, 2, '0'), i);
  end loop;
end $$;
insert into rides (user_id, id, start_at, end_at, distance_m, moving_s, avg_kmh, climb_m, new_m, flagged, created_at)
  select user_id, id, start_at, end_at, distance_m, moving_s, avg_kmh, climb_m, new_m, flagged, created_at from rides_old;
drop table rides_old;
create index rides_user_start on rides (user_id, start_at);
