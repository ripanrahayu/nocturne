-- Nocturne — stop publishing the share index
--
-- Run once in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- Safe to run twice.
--
-- The old policy was:
--
--   create policy "read shared by token" on public.shared_chats
--     for select using (true);
--
-- USING (true) is not "read by token". It is "read every row", and the token
-- filter in the client is just a query the client chose to write. Anyone with
-- the publishable key — which ships in the bundle, by design — could ask for
-- `shared_chats?select=token,title,payload` and page through every share on the
-- instance. A link that cannot be found by counting is not worth much if it can
-- be listed instead.
--
-- The fix is an RPC rather than a looser policy, because RLS cannot see the
-- token the caller meant: a SELECT policy is evaluated per row and has no way
-- to know that this particular request came from a link. Moving the read into a
-- SECURITY DEFINER function lets us require the token as an argument, so a
-- request without one cannot match anything.
--
-- The table-level SELECT policy is dropped entirely. Owners still read their own
-- links through "own shares", and everyone else goes through the function.

drop policy if exists "read shared by token" on public.shared_chats;

/*
 * SECURITY DEFINER so the function can read a row the caller cannot select.
 * The body returns at most one row and takes the token as a required argument,
 * and it is STRICT, so a null token returns nothing rather than falling through
 * to a scan.
 *
 * search_path is pinned: a SECURITY DEFINER function inherits the caller's
 * search_path unless told otherwise, which is how a function like this becomes a
 * way to run someone else's `shared_chats` table.
 */
create or replace function public.get_shared_chat(p_token text)
returns table (title text, payload jsonb, created_at timestamptz)
language sql
security definer
set search_path = public
stable
strict
as $$
  select s.title, s.payload, s.created_at
  from public.shared_chats s
  where s.token = p_token
    and char_length(p_token) = 64
    and p_token ~ '^[0-9a-f]{64}$'
$$;

/*
 * Callable by anyone, including the anonymous role: that is the whole point of
 * a share link. It returns one row for one token, so "anyone" here means
 * "anyone holding a link".
 */
revoke all on function public.get_shared_chat(text) from public;
grant execute on function public.get_shared_chat(text) to anon, authenticated;

-- ------------------------------------------------------------------ verify
--
-- Before: shared_chats?select=token  as anon  → every token on the instance.
-- After:  the same request            as anon  → [] (the policy is gone), while
--         rpc/get_shared_chat?p_token=<real token> still returns exactly that row.
--
-- Run this to see it:
--
--   select policyname, cmd, qual from pg_policies
--   where tablename = 'shared_chats';
--
-- Expect "own shares" (ALL, auth.uid() = owner) and nothing else.
