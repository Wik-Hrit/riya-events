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
