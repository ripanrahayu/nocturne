-- Marks a call whose reply was thrown away as mixed-language noise.
--
-- Those calls are still billed, but counting them as ordinary spend made the
-- numbers look wrong: most of the output tokens were text nobody ever read.
-- With this column the usage screen can show them as wasted instead.
alter table public.river_usage add column if not exists discarded boolean not null default false;

-- Adding a column does not refresh PostgREST's cache on its own, and without
-- this every insert naming the column is rejected with PGRST204.
notify pgrst, 'reload schema';
