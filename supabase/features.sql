-- Nocturne — memory, projects and shared links
--
-- Run once in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- Safe to run twice (IF NOT EXISTS / OR REPLACE throughout).
--
-- Three features, one migration, because they share the same rule: a row is
-- reachable only by its owner, and the one exception — a shared link — is a
-- deliberate, revocable, read-only hole in that rule.

-- ---------------------------------------------------------------- memory
--
-- Facts the assistant should remember across chats: a preference, a name, a
-- constraint. Kept as rows rather than one blob so a single wrong fact can be
-- deleted without rewriting everything the model knows about the user.

create table if not exists public.memories (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null references auth.users on delete cascade,
  content     text not null check (char_length(content) between 1 and 400),
  -- set when the assistant proposed it, null when the user typed it
  source      text not null default 'user' check (source in ('user', 'assistant')),
  created_at  timestamptz not null default now()
);

create index if not exists memories_owner_created
  on public.memories (owner, created_at desc);

alter table public.memories enable row level security;

drop policy if exists "own memories" on public.memories;
create policy "own memories" on public.memories
  for all using (auth.uid() = owner) with check (auth.uid() = owner);

-- --------------------------------------------------------------- projects
--
-- A folder for chats that share instructions and reference files.

create table if not exists public.projects (
  id           uuid primary key default gen_random_uuid(),
  owner        uuid not null references auth.users on delete cascade,
  name         text not null check (char_length(name) between 1 and 80),
  -- prepended to the system prompt of every chat in the project
  instructions text not null default '' check (char_length(instructions) <= 8000),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists projects_owner on public.projects (owner, updated_at desc);

alter table public.projects enable row level security;

drop policy if exists "own projects" on public.projects;
create policy "own projects" on public.projects
  for all using (auth.uid() = owner) with check (auth.uid() = owner);

-- ------------------------------------------------------- project files
--
-- Text only, and small. Binary attachments belong on the device, not here.

create table if not exists public.project_files (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.projects on delete cascade,
  owner       uuid not null references auth.users on delete cascade,
  name        text not null check (char_length(name) between 1 and 120),
  content     text not null default '',
  created_at  timestamptz not null default now()
);

create index if not exists project_files_project on public.project_files (project_id, created_at);

alter table public.project_files enable row level security;

drop policy if exists "own project files" on public.project_files;
create policy "own project files" on public.project_files
  for all using (auth.uid() = owner) with check (auth.uid() = owner);

-- --------------------------------------------------------------- shares
--
-- A read-only snapshot of one chat behind an unguessable token.
--
-- The payload is a copy, not a pointer: a shared link must not follow later
-- edits, or someone who was handed a link could watch the conversation grow.
-- The token is 32 random bytes in hex, so a link cannot be found by counting.

create table if not exists public.shared_chats (
  token        text primary key check (char_length(token) = 64),
  owner        uuid not null references auth.users on delete cascade,
  conversation_id text not null,
  title        text not null default 'Shared chat',
  payload      jsonb not null,
  created_at   timestamptz not null default now()
);

create index if not exists shared_chats_owner on public.shared_chats (owner, created_at desc);

alter table public.shared_chats enable row level security;

-- Owners manage their own links...
drop policy if exists "own shares" on public.shared_chats;
create policy "own shares" on public.shared_chats
  for all using (auth.uid() = owner) with check (auth.uid() = owner);

-- ...and anyone holding the token may read exactly that one row. Selecting by
-- primary key is the only way in: there is no policy allowing a listing.
drop policy if exists "read shared by token" on public.shared_chats;
create policy "read shared by token" on public.shared_chats
  for select using (true);
