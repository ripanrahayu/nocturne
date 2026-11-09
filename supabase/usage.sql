-- Usage logging for the shared River test balance.
--
-- Run this once in the Supabase SQL editor. Safe to re-run.
--
-- Design notes:
--  * Rows are written by the Vercel proxy using the SERVICE ROLE key, because
--    anon users must never be able to forge usage. Reads are allowed for your
--    own rows only, so the /usage page works without any extra backend.
--  * Tokens are counted per request; cost is stored so old rows keep their
--    price even if River changes its rates later.

create table if not exists public.river_usage (
  id          bigint generated always as identity primary key,
  user_id     uuid references auth.users (id) on delete set null,
  email       text,
  model       text not null,
  status      integer not null,
  input_tokens  integer not null default 0,
  output_tokens integer not null default 0,
  cost_usd    numeric(12, 6) not null default 0,
  duration_ms integer not null default 0,
  created_at  timestamptz not null default now()
);

create index if not exists river_usage_created_at_idx on public.river_usage (created_at desc);
create index if not exists river_usage_user_idx on public.river_usage (user_id, created_at desc);

alter table public.river_usage enable row level security;

-- Read only your own usage. No insert/update/delete policy exists on purpose:
-- the anon key therefore cannot write here, only the proxy can.
drop policy if exists "read own usage" on public.river_usage;
create policy "read own usage" on public.river_usage
  for select to authenticated
  using (auth.uid() = user_id);

-- Refusals (403/429) have no user_id yet in some paths, so they are not
-- readable by anyone; that is deliberate. They still exist for the owner to
-- inspect from the dashboard.

-- Diagnostic columns (2026-11-09).
--
-- A garbled reply is invisible in a token count, so the proxy records how much
-- text came back, how much of it was hidden reasoning, and how many characters
-- were CJK or Cyrillic. Without these the only evidence of a bad answer was a
-- word count, which led to two wrong diagnoses in a row.
--
-- These must exist before the proxy sends them: a PostgREST insert with an
-- unknown column is rejected outright, and the logger swallows its errors, so
-- every call silently stopped being recorded.
alter table public.river_usage add column if not exists content_chars   integer not null default 0;
alter table public.river_usage add column if not exists reasoning_chars integer not null default 0;
alter table public.river_usage add column if not exists foreign_chars   integer not null default 0;
-- What the client asked for, which shows whether an attachment reached the model.
alter table public.river_usage add column if not exists request_chars  integer not null default 0;
alter table public.river_usage add column if not exists wire_chars     integer not null default 0;
