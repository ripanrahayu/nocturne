-- Nocturne — make the owner column self-filling
--
-- Run once in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- Safe to run twice.
--
-- Why: `memories` (and the other new tables) required `owner` but had no
-- default, so an INSERT that did not name the column was rejected before RLS
-- was even consulted — "new row violates row-level security policy", which
-- sounds like a policy problem and was a missing default.
--
-- Filling it in the database rather than in the client is deliberate. An owner
-- the client sets is an owner the client can get wrong, and the failure mode of
-- getting it wrong is either a rejected row or, if the policy is ever loosened,
-- one user's rows written under another's id. `auth.uid()` cannot be spoofed by
-- the caller; this way it is the only value the column can take.

alter table public.memories
  alter column owner set default auth.uid();

alter table public.projects
  alter column owner set default auth.uid();

alter table public.project_files
  alter column owner set default auth.uid();

alter table public.shared_chats
  alter column owner set default auth.uid();

-- PostgREST caches the schema; without this the change is invisible until the
-- next restart.
notify pgrst, 'reload schema';
