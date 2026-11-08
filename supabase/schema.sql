-- Nocturne — Supabase schema
--
-- Run this once in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- Safe to run twice (everything is IF NOT EXISTS / OR REPLACE).
--
-- Storage model: each conversation is one row holding the whole message tree as
-- JSON. That keeps sync to a single upsert per chat, costs a fraction of the
-- space a per-message table would, and matches the client's data model exactly.
-- The client keeps its own copy in localStorage, so this is a backup + sync
-- layer, not the source of truth while you are offline.

-- ---------------------------------------------------------------- profiles

create table if not exists public.profiles (
  id          uuid primary key references auth.users on delete cascade,
  email       text,
  plan        text not null default 'free' check (plan in ('free', 'pro')),
  -- null means "no expiry"; a date in the past means the plan lapsed
  plan_until  timestamptz,
  created_at  timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "own profile read"   on public.profiles;
drop policy if exists "own profile write"  on public.profiles;

create policy "own profile read" on public.profiles
  for select using (auth.uid() = id);

-- A user may create their own row, and may change email — but the plan columns
-- are protected by the trigger below, so nobody can grant themselves Pro.
create policy "own profile write" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, email)
  values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Users may only ever move themselves *off* Pro. Upgrading is a server-side
-- action (service role key), which is what a payment webhook would use.
create or replace function public.protect_plan()
returns trigger
language plpgsql
as $$
begin
  if new.plan is distinct from old.plan or new.plan_until is distinct from old.plan_until then
    if current_setting('role', true) <> 'service_role' then
      new.plan := old.plan;
      new.plan_until := old.plan_until;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists protect_plan on public.profiles;
create trigger protect_plan
  before update on public.profiles
  for each row execute function public.protect_plan();

-- ----------------------------------------------------------- conversations

create table if not exists public.conversations (
  owner            uuid not null references auth.users on delete cascade,
  conversation_id  text not null,
  title            text not null default 'New chat',
  -- client clock; last writer wins when two devices disagree
  updated_at       bigint not null default 0,
  deleted          boolean not null default false,
  payload          jsonb not null,
  primary key (owner, conversation_id)
);

create index if not exists conversations_owner_updated
  on public.conversations (owner, updated_at desc);

alter table public.conversations enable row level security;

drop policy if exists "own conversations" on public.conversations;

create policy "own conversations" on public.conversations
  for all using (auth.uid() = owner) with check (auth.uid() = owner);

-- ---------------------------------------------------------------- presets

create table if not exists public.presets (
  owner       uuid primary key references auth.users on delete cascade,
  payload     jsonb not null default '[]'::jsonb,
  updated_at  bigint not null default 0
);

alter table public.presets enable row level security;

drop policy if exists "own presets" on public.presets;

create policy "own presets" on public.presets
  for all using (auth.uid() = owner) with check (auth.uid() = owner);

-- ----------------------------------------------------------------- notes
--
-- API keys are deliberately NOT stored here. They stay in the browser's
-- localStorage on each device, so a database leak can never expose a provider
-- key. This is the single most important security property of the design.
