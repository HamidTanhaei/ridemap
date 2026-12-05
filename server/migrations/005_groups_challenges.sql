-- 005 groups, group feed, challenges (generic rule engine, see server/src/challenges.js)
alter table groups add column if not exists color text not null default 'c2';
alter table groups add column if not exists description text not null default '';

create table group_events (
  id bigserial primary key,
  group_id uuid not null references groups(id) on delete cascade,
  user_id uuid references users(id) on delete set null,
  kind text not null,              -- created | joined | left | ride | badge | challenge_new | challenge_finish | challenge_closed | leader
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index group_events_feed on group_events (group_id, id desc);

create table challenges (
  id uuid primary key default gen_random_uuid(),
  group_id uuid references groups(id) on delete cascade,      -- null = friends challenge (invite list)
  created_by uuid references users(id) on delete set null,
  preset text not null,
  rule jsonb not null,
  title text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'open' check (status in ('open', 'closed', 'cancelled')),
  team_value double precision,
  team_finished_at timestamptz,
  reminded boolean not null default false,
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  check (ends_at > starts_at)
);
create index challenges_group on challenges (group_id, ends_at desc);
create index challenges_open on challenges (status, ends_at);

create table challenge_invites (
  challenge_id uuid not null references challenges(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  primary key (challenge_id, user_id)
);
create index challenge_invites_user on challenge_invites (user_id);

create table challenge_entries (
  challenge_id uuid not null references challenges(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  value double precision not null default 0,
  finished_at timestamptz,
  riding_s integer not null default 0,
  distance_m integer not null default 0,
  avg_kmh real,
  rank integer,
  ride_ids text[] not null default '{}',
  half_notified boolean not null default false,
  primary key (challenge_id, user_id)
);
create index challenge_entries_user on challenge_entries (user_id);
