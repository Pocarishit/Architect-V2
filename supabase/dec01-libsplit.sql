-- Architect — Variables Library out of the hot rows (Dec 1o)
-- Run once in Supabase -> SQL Editor -> New query -> Run. Safe to re-run.
--
-- Why: a chat's Library (its Zone Cubes) carries full copies of the content — one account's Variables row had
-- grown to ~5 MB, almost all of it Libraries, and a shared category held another ~5 MB copy. Every small edit
-- (a note, an idea moving) rewrote and re-downloaded those megabytes, which stalled the whole database for
-- seconds at a time — and board and Path saves timed out behind it.
-- Now each big Library lives in its own row here and is only written when that Library actually changes; the
-- Variables row keeps a small marker in its place. The app moves existing Libraries over by itself on the next
-- save — nothing to do by hand.

create table if not exists public.architect_var_libs (
  owner_key   text not null,             -- 'u:<user id>' for your own Variables, 's:<shared item id>' for a shared category
  entry_id    text not null,             -- the chat it belongs to
  data        jsonb not null default '{}'::jsonb,
  h           text,                      -- content fingerprint (the marker in the Variables row carries the same)
  user_id     uuid default auth.uid(),   -- who wrote it last
  updated_at  timestamptz not null default now(),
  primary key (owner_key, entry_id)
);

alter table public.architect_var_libs enable row level security;

-- Your own Libraries, and the Libraries of shared categories you own or are a member of.
create or replace function public.var_lib_can(k text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select k = 'u:' || auth.uid()::text
      or (k like 's:%' and exists (
            select 1 from public.shared_items s
             where s.id::text = substr(k, 3)
               and (s.user_id = auth.uid() or auth.uid() = any (s.members))));
$$;
grant execute on function public.var_lib_can(text) to authenticated;

drop policy if exists "var libs: owner or member" on public.architect_var_libs;
create policy "var libs: owner or member" on public.architect_var_libs
  for all to authenticated using (public.var_lib_can(owner_key)) with check (public.var_lib_can(owner_key));

grant select, insert, update, delete on public.architect_var_libs to authenticated;

-- Write one Library (insert or replace).
create or replace function public.var_lib_put(k text, e text, d jsonb, hh text)
returns timestamptz
language sql
security invoker
set search_path = public
as $$
  insert into public.architect_var_libs (owner_key, entry_id, data, h, updated_at)
  values (k, e, d, hh, now())
  on conflict (owner_key, entry_id) do update set data = excluded.data, h = excluded.h, user_id = auth.uid(), updated_at = now()
  returning updated_at;
$$;
grant execute on function public.var_lib_put(text, text, jsonb, text) to authenticated;

-- Big Variables rows rewrite a lot on every save: let Postgres clean up after them sooner.
alter table public.architect_variables set (autovacuum_vacuum_scale_factor = 0.05, autovacuum_vacuum_threshold = 20);
alter table public.shared_items       set (autovacuum_vacuum_scale_factor = 0.05, autovacuum_vacuum_threshold = 20);
