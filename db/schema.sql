-- Every event we have accepted, exactly as it arrived.
create table if not exists events (
  id              bigint generated always as identity primary key,
  sender          text not null,
  sender_event_id text not null,
  type            text not null,
  customer        text,
  headers         jsonb not null,
  body            text not null,
  received_at     timestamptz not null default now(),
  -- Senders repeat themselves. This keeps one copy of each event.
  unique (sender, sender_event_id)
);

-- Supabase can expose tables through its public API. This closes that door.
-- Our server connects as the table owner, so it is not affected.
alter table events enable row level security;

-- The apps that receive events.
create table if not exists apps (
  id              text primary key,
  name            text not null,
  url             text not null,
  secret          text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  practice_mode   text not null default 'ok' check (practice_mode in ('ok', 'down', 'slow')),
  last_success_at timestamptz,
  down_since      timestamptz,
  next_test_at    timestamptz,
  -- Only one worker sends to an app at a time. If it crashes, its turn runs out.
  turn            uuid,
  turn_ends_at    timestamptz
);

-- One row per event per app, so each app succeeds or fails on its own.
create table if not exists deliveries (
  id            bigint generated always as identity primary key,
  event_id      bigint not null references events on delete cascade,
  app_id        text not null references apps,
  status        text not null default 'waiting' check (status in ('waiting', 'delivered', 'needs_riya')),
  tries         int not null default 0,
  created_at    timestamptz not null default now(),
  last_tried_at timestamptz,
  next_try_at   timestamptz not null default now(),
  delivered_at  timestamptz,
  unique (event_id, app_id)
);

-- Every try and what came back. A try with no finished_at was cut off by a crash.
create table if not exists attempts (
  id            bigint generated always as identity primary key,
  delivery_id   bigint not null references deliveries on delete cascade,
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  answer_status int,
  answer        text
);
create index if not exists attempts_delivery on attempts (delivery_id);

-- The password the alarm clock uses to wake the worker.
create table if not exists alarm (
  only_one boolean primary key default true check (only_one),
  password text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
insert into alarm default values on conflict do nothing;

insert into apps (id, name, url) values
  ('store', 'Store app', '/api/practice/store'),
  ('email', 'Email app', '/api/practice/email')
on conflict do nothing;

alter table apps enable row level security;
alter table deliveries enable row level security;
alter table attempts enable row level security;
alter table alarm enable row level security;

-- When each app stopped answering and when it came back.
create table if not exists outages (
  id         bigint generated always as identity primary key,
  app_id     text not null references apps,
  started_at timestamptz not null,
  ended_at   timestamptz
);
create unique index if not exists outages_one_open on outages (app_id) where ended_at is null;
alter table outages enable row level security;

-- What a payment was worth, in the currency's smallest unit (4900 is $49.00).
alter table events add column if not exists amount bigint;
alter table events add column if not exists currency text;

create index if not exists events_received on events (received_at);
create index if not exists deliveries_app_created on deliveries (app_id, created_at);
create index if not exists deliveries_undelivered on deliveries (app_id, next_try_at) where status <> 'delivered';
drop index if exists deliveries_waiting;

-- Counts an event's tries once we know the app is accepting others, so the event itself is the problem.
alter table deliveries add column if not exists refusals int not null default 0;

-- True for a try that Riya started by pressing "Send again".
alter table attempts add column if not exists by_hand boolean not null default false;

-- Practice: makes an app refuse payments that use one coupon, whatever its mode.
alter table apps add column if not exists practice_refuses boolean not null default false;

-- Practice: the events each app has handled, so it can ignore repeats as a real app should.
create table if not exists practice_handled (
  app_id   text not null references apps,
  event_id text not null,
  primary key (app_id, event_id)
);
alter table practice_handled enable row level security;

-- One row per problem that needs Riya, so each problem sends one message and no more.
create table if not exists alerts (
  id          bigint generated always as identity primary key,
  app_id      text not null references apps,
  kind        text not null check (kind in ('refused', 'down')),
  started_at  timestamptz not null default now(),
  resolved_at timestamptz,
  claimed_at  timestamptz,
  sent_at     timestamptz,
  held_back   boolean not null default false,
  error       text
);
create unique index if not exists alerts_one_open on alerts (app_id, kind) where resolved_at is null;
alter table alerts enable row level security;
