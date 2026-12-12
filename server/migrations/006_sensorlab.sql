-- 006 cadence lab (phase 1): raw gyro/accel sessions recorded with the phone in a pocket.
create table sensor_sessions (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  started_at timestamptz not null,
  ended_at timestamptz,
  duration_ms bigint,
  device jsonb not null default '{}'::jsonb,     -- model, android, sensor names/resolution/minDelay, foreground type …
  units jsonb not null default '{}'::jsonb,
  labels text[] not null default '{}',            -- stationary | coasting | walking | steady | changing | uphill | downhill | rough
  position text,                                  -- phone orientation / pocket
  notes text,
  manual_revs integer,                            -- complete pedal revolutions counted by the rider
  reference jsonb,                                -- optional reference cadence sensor data
  ride_id text,
  source text not null default 'android',        -- android | web
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index sensor_sessions_user on sensor_sessions (user_id, started_at desc);

create table sensor_batches (
  user_id uuid not null references users(id) on delete cascade,
  session_id uuid not null references sensor_sessions(id) on delete cascade,
  batch_index integer not null,
  data bytea not null,               -- gzip(JSON {sessionId, batchIndex, samples:[{tMs,sensor,x,y,z}]})
  samples integer not null,
  gyro integer not null,
  accel integer not null,
  t_first double precision,
  t_last double precision,
  created_at timestamptz not null default now(),
  primary key (user_id, session_id, batch_index)
) partition by hash (user_id);
do $$ begin
  for i in 0..31 loop
    execute format('create table sensor_batches_p%s partition of sensor_batches for values with (modulus 32, remainder %s)', lpad(i::text, 2, '0'), i);
  end loop;
end $$;
