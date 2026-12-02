-- 001: accounts, follows, groups, ride + trophy sync, celebrations (cheers), kudos, inbox
create table users (
  id uuid primary key default gen_random_uuid(),
  handle text not null unique,                 -- lowercase, [a-z0-9_.]{3,20}
  display_name text not null,
  avatar text not null default '🚲',
  device_key_hash text not null,
  recovery_hash text not null,
  celebrations_paused boolean not null default false,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create table follows (
  follower_id uuid not null references users(id) on delete cascade,
  followee_id uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);
create index follows_followee on follows (followee_id);

create table blocks (
  blocker_id uuid not null references users(id) on delete cascade,
  blocked_id uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id)
);

create table groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  invite_code text not null unique,
  leader_id uuid not null references users(id),
  created_at timestamptz not null default now()
);
create table group_members (
  group_id uuid not null references groups(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  role text not null default 'member' check (role in ('leader', 'member')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index group_members_user on group_members (user_id);

create table rides (
  user_id uuid not null references users(id) on delete cascade,
  id text not null,                            -- the app's ride id
  start_at timestamptz not null,
  end_at timestamptz not null,
  distance_m integer not null,
  moving_s integer not null,
  avg_kmh real not null,
  climb_m integer,
  new_m integer,
  flagged boolean not null default false,      -- fails fair-play checks: excluded from rankings
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index rides_user_start on rides (user_id, start_at);

create table user_trophies (
  user_id uuid not null references users(id) on delete cascade,
  trophy_id text not null,
  earned_at timestamptz not null,
  ride_id text,
  announce boolean not null default true,      -- false for trophies earned before the account existed
  synced_at timestamptz not null default now(),
  primary key (user_id, trophy_id)
);
create index user_trophies_recent on user_trophies (synced_at);

create table cheers (
  owner_id uuid not null references users(id) on delete cascade,
  trophy_id text not null,
  from_id uuid not null references users(id) on delete cascade,
  reaction text not null check (reaction in ('party', 'fire', 'clap', 'rocket')),
  mega boolean not null default false,
  first boolean not null default false,
  combo integer not null default 1,
  created_at timestamptz not null default now(),
  primary key (owner_id, trophy_id, from_id)
);
create index cheers_from on cheers (from_id, created_at);

create table kudos_ledger (
  id bigserial primary key,
  user_id uuid not null references users(id) on delete cascade,
  amount integer not null,
  reason text not null,
  ref text,
  day date not null,                           -- Asia/Tehran day, for the daily cap
  created_at timestamptz not null default now()
);
create index kudos_user_day on kudos_ledger (user_id, day);

create table user_social (
  user_id uuid primary key references users(id) on delete cascade,
  kudos integer not null default 0,
  cheer_streak integer not null default 0,
  best_cheer_streak integer not null default 0,
  last_cheer_day date,
  megas_day date,
  megas_used integer not null default 0,
  best_combo integer not null default 0
);

create table seen (
  user_id uuid not null references users(id) on delete cascade,
  kind text not null,
  ref text not null,
  seen_at timestamptz not null default now(),
  primary key (user_id, kind, ref)
);

create table inbox (
  id bigserial primary key,
  user_id uuid not null references users(id) on delete cascade,
  kind text not null,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index inbox_user on inbox (user_id, id);
